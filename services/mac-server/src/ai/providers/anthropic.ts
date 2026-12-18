import Anthropic from '@anthropic-ai/sdk';
import {
  billed,
  callsOf,
  isAbort,
  providerError,
  rawFor,
  saidNothing,
  ProviderError,
  TOOL_CUT_OFF,
  type AIProvider,
  type AiChatEvents,
  type AiChatMessage,
  type AiChatRequest,
  type AiChatResult,
  type AiTextRequest,
  type AiTextResult,
  type AiWebSearchRequest,
  type AiWebSearchResult,
  type AiWebSource,
  unavailable,
} from '../provider.js';
import { effectiveTimeout, fetchModelList } from './relay-models.js';

/**
 * Models that accept server-side refusal fallbacks (`fallbacks: "default"`,
 * beta `server-side-fallback-2026-07-01`). On a policy decline the API reruns
 * the request on a fallback model in the same call; `response.model` then
 * names the model that served it, and cost is priced from that.
 */
const FALLBACK_MODELS = new Set([
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-sonnet-5-5',
  'claude-fable-5-1',
  'claude-fable-5-2',
]);

export interface AdapterOptions {
  /** Override the API origin, e.g. a local fake server in tests. */
  baseUrl?: string | undefined;
  timeoutMs: number;
}

/** Claude via the official `@anthropic-ai/sdk` (Messages API). */
export class AnthropicProvider implements AIProvider {
  readonly id = 'anthropic' as const;

  constructor(private readonly options: AdapterOptions) {}

  /** `GET /v1/models` (QC-057 connection test); free, sends no content. */
  listModels(apiKey: string, _baseUrl?: string, timeoutMs?: number): Promise<string[]> {
    const origin = (this.options.baseUrl ?? 'https://api.anthropic.com').replace(/\/+$/, '');
    return fetchModelList({
      url: `${origin}/v1/models?limit=1000`,
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      timeoutMs: effectiveTimeout(this.options.timeoutMs, timeoutMs),
      listKey: 'data',
      idKey: 'id',
    });
  }

  streamChat(
    req: AiChatRequest,
    apiKey: string,
    _baseUrl: string | undefined,
    events: AiChatEvents,
  ): Promise<AiChatResult> {
    return streamChat(this.options, req, apiKey, events);
  }

  async generateText(req: AiTextRequest, apiKey: string): Promise<AiTextResult> {
    const client = new Anthropic({
      apiKey,
      ...(this.options.baseUrl === undefined ? {} : { baseURL: this.options.baseUrl }),
      // The AI job runner owns retries and backoff.
      maxRetries: 0,
      timeout: this.options.timeoutMs,
    });
    let response: Anthropic.Beta.BetaMessage;
    try {
      response = await client.beta.messages.create(
        {
          model: req.model,
          max_tokens: req.maxOutputTokens,
          ...(req.system === undefined ? {} : { system: req.system }),
          messages: [
            {
              role: 'user',
              content:
                req.images === undefined || req.images.length === 0
                  ? req.prompt
                  : [
                      ...req.images.map((image) => ({
                        type: 'image' as const,
                        source: {
                          type: 'base64' as const,
                          media_type: image.mimeType,
                          data: image.data,
                        },
                      })),
                      { type: 'text' as const, text: req.prompt },
                    ],
            },
          ],
          ...(req.jsonSchema === undefined
            ? {}
            : { output_config: { format: { type: 'json_schema', schema: req.jsonSchema } } }),
          ...(FALLBACK_MODELS.has(req.model)
            ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
            : {}),
        },
        { signal: req.signal },
      );
    } catch (err) {
      throw classify(err, req.signal);
    }
    if (response.stop_reason === 'refusal') {
      const category = response.stop_details?.category ?? null;
      throw billed(
        providerError('content_blocked', category === null ? undefined : `category ${category}`),
        usageOf(response),
      );
    }
    const text = response.content
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('');
    return {
      text,
      model: response.model,
      usage: usageOf(response),
      finish:
        response.stop_reason === 'max_tokens' ||
        response.stop_reason === 'model_context_window_exceeded'
          ? 'max_tokens'
          : 'stop',
    };
  }

  async webSearch(req: AiWebSearchRequest, apiKey: string): Promise<AiWebSearchResult> {
    const client = new Anthropic({
      apiKey,
      ...(this.options.baseUrl === undefined ? {} : { baseURL: this.options.baseUrl }),
      maxRetries: 0,
      timeout: this.options.timeoutMs,
    });
    let response: Anthropic.Beta.BetaMessage;
    try {
      response = await client.beta.messages.create(
        {
          model: req.model,
          max_tokens: req.maxOutputTokens,
          messages: [{ role: 'user', content: req.query }],
          tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }],
        },
        { signal: req.signal },
      );
    } catch (err) {
      throw classify(err, req.signal);
    }
    if (response.stop_reason === 'refusal') {
      const category = response.stop_details?.category ?? null;
      throw billed(
        providerError('content_blocked', category === null ? undefined : `category ${category}`),
        usageOf(response),
      );
    }
    const text = response.content
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('');
    const seen = new Set<string>();
    const sources: AiWebSource[] = [];
    const addSource = (url: unknown, title: unknown): void => {
      if (typeof url !== 'string' || !/^https?:\/\//iu.test(url) || seen.has(url)) return;
      seen.add(url);
      let site: string;
      try {
        site = new URL(url).hostname;
      } catch {
        return;
      }
      const cleanTitle = typeof title === 'string' && title.trim() !== '' ? title.trim() : site;
      sources.push({ title: cleanTitle, url, site });
    };
    for (const block of response.content) {
      if (block.type === 'text' && Array.isArray(block.citations)) {
        for (const c of block.citations) {
          if (c.type === 'web_search_result_location') addSource(c.url, c.title);
        }
      } else if (block.type === 'web_search_tool_result' && Array.isArray(block.content)) {
        for (const item of block.content) {
          addSource(item.url, item.title);
        }
      }
    }
    return {
      text,
      model: response.model,
      usage: usageOf(response),
      finish:
        response.stop_reason === 'max_tokens' ||
        response.stop_reason === 'model_context_window_exceeded'
          ? 'max_tokens'
          : 'stop',
      sources,
    };
  }
}

const usageOf = ({ usage }: Anthropic.Beta.BetaMessage) => ({
  input_tokens:
    usage.input_tokens +
    (usage.cache_creation_input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0),
  output_tokens: usage.output_tokens,
});

type Block = Anthropic.Beta.BetaContentBlockParam;

/**
 * The messages in Anthropic's form (QC-285). Results come first in the author's
 * turn right after the calls; thinking blocks go back as they came. The last
 * block marks the cache, so each step of a loop reads the steps before it.
 */
function toMessages(
  messages: readonly AiChatMessage[],
  loop: boolean | undefined,
): Anthropic.Beta.BetaMessageParam[] {
  const sent = messages.filter((m) => m.role !== 'assistant' || !saidNothing(m));
  const out = sent.map((m): { role: 'user' | 'assistant'; content: string | Block[] } => {
    if (m.role === 'user') return { role: 'user', content: m.text };
    if (m.role === 'tool') {
      return {
        role: 'user',
        content: m.results.map((r) => ({
          type: 'tool_result' as const,
          tool_use_id: r.id,
          content: r.content,
          ...(r.failed ? { is_error: true } : {}),
        })),
      };
    }
    const raw = rawFor('anthropic', m.raw);
    if (raw !== undefined) return { role: 'assistant', content: raw as Block[] };
    if (m.calls === undefined || m.calls.length === 0) {
      return { role: 'assistant', content: m.text };
    }
    return {
      role: 'assistant',
      content: [
        ...(m.text.trim() === '' ? [] : [{ type: 'text' as const, text: m.text }]),
        ...m.calls.map((c) => ({
          type: 'tool_use' as const,
          id: c.id,
          name: c.name,
          input: c.invalid ? {} : c.input,
        })),
      ],
    };
  });
  const last = out.at(-1);
  if (loop !== true || last === undefined) return out;
  const blocks: Block[] =
    typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : last.content;
  const end = blocks.at(-1);
  if (end?.type !== 'text' && end?.type !== 'tool_result') return out;
  const marked = [
    ...blocks.slice(0, -1),
    { ...end, cache_control: { type: 'ephemeral' as const } },
  ];
  return [...out.slice(0, -1), { ...last, content: marked }];
}

/**
 * What goes back of an answer. After a refusal fallback, what the first model
 * thought and called before the last hand-over must not (Anthropic's rule).
 */
function toRaw(content: readonly Anthropic.Beta.BetaContentBlock[]) {
  const handover = content.findLastIndex((block) => block.type === 'fallback');
  return content.filter(
    (block, i) =>
      // An empty text block is refused when it comes back.
      !(block.type === 'text' && block.text.trim() === '') &&
      (i >= handover ||
        (block.type !== 'thinking' &&
          block.type !== 'redacted_thinking' &&
          block.type !== 'tool_use')),
  );
}

/** Take `output_config.effort` (platform.claude.com, effort, 2026-12-17). */
const EFFORT_MODELS =
  /^claude-(?:(?:fable|mythos)-5|opus-(?:4-[5-8]|5)|sonnet-(?:4-6|5)|haiku-5-5)(?:-|$)/u;

/**
 * QC-208 頁間: one streamed turn. The work (`context`) is its own system block
 * with `cache_control`, so later turns of the conversation read it from the
 * cache; the tool streams its input eagerly and is validated by the caller.
 */
async function streamChat(
  options: AdapterOptions,
  req: AiChatRequest,
  apiKey: string,
  events: AiChatEvents,
): Promise<AiChatResult> {
  const client = new Anthropic({
    apiKey,
    ...(options.baseUrl === undefined ? {} : { baseURL: options.baseUrl }),
    maxRetries: 0,
    timeout: options.timeoutMs,
  });
  let response: Anthropic.Beta.BetaMessage;
  try {
    const stream = client.beta.messages.stream(
      {
        model: req.model,
        max_tokens: req.maxOutputTokens,
        system: [
          // The same for every turn of a tool loop, unlike the context after it.
          {
            type: 'text',
            text: req.system,
            ...(req.loop === true ? { cache_control: { type: 'ephemeral' as const } } : {}),
          },
          { type: 'text', text: req.context, cache_control: { type: 'ephemeral' } },
        ],
        messages: toMessages(req.messages, req.loop),
        ...(req.effort !== undefined && EFFORT_MODELS.test(req.model)
          ? { output_config: { effort: req.effort } }
          : {}),
        ...(req.tools === undefined
          ? {}
          : {
              tools: req.tools.map((tool) => ({
                name: tool.name,
                description: tool.description,
                input_schema: { type: 'object' as const, ...tool.schema },
                ...(req.loop === true ? {} : { strict: true }),
                eager_input_streaming: true,
              })),
            }),
        ...(FALLBACK_MODELS.has(req.model)
          ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
          : {}),
      },
      { signal: req.signal },
    );
    stream.on('text', (delta) => {
      events.text(delta);
    });
    stream.on('streamEvent', (event) => {
      if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') {
        events.toolStarted(event.content_block.name);
      }
    });
    response = await stream.finalMessage();
  } catch (err) {
    throw classify(err, req.signal);
  }
  if (response.stop_reason === 'refusal') {
    const category = response.stop_details?.category ?? null;
    throw billed(
      providerError('content_blocked', category === null ? undefined : `category ${category}`),
      usageOf(response),
    );
  }
  const content = toRaw(response.content);
  const calls = content.flatMap((block) =>
    block.type === 'tool_use' ? [{ id: block.id, name: block.name, input: block.input }] : [],
  );
  const cut =
    response.stop_reason === 'max_tokens' ||
    response.stop_reason === 'model_context_window_exceeded';
  // A tool input cut off at max_tokens can still look valid: never use it.
  if (calls.length > 0 && cut)
    throw billed(providerError('invalid_output', TOOL_CUT_OFF), usageOf(response));
  return {
    text: response.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join(''),
    ...callsOf(calls, req.loop),
    raw: { provider: 'anthropic', items: content },
    model: response.model,
    usage: usageOf(response),
    finish: cut ? 'max_tokens' : 'stop',
  };
}

function classify(err: unknown, signal: AbortSignal): Error {
  if (isAbort(err, signal) || err instanceof Anthropic.APIUserAbortError) {
    return err instanceof Error ? err : new Error('aborted');
  }
  if (err instanceof Anthropic.APIConnectionTimeoutError) return providerError('timeout');
  if (err instanceof Anthropic.APIConnectionError) return unavailable(err);
  if (err instanceof Anthropic.APIError && typeof err.status === 'number') {
    return statusError(err.status, apiMessage(err.error));
  }
  return err instanceof ProviderError ? err : providerError('unknown');
}

/** `529 overloaded_error` is an unavailable provider, like other 5xx. */
function statusError(status: number, detail: string | undefined): ProviderError {
  if (status === 401 || status === 403) return providerError('invalid_key', undefined, status);
  if (status === 429) return providerError('rate_limited', undefined, status);
  if (status >= 500) return providerError('provider_unavailable', detail, status);
  return providerError('bad_request', detail, status);
}

function apiMessage(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null || !('error' in body)) return undefined;
  const inner = body.error;
  if (typeof inner === 'object' && inner !== null && 'message' in inner) {
    return typeof inner.message === 'string' ? inner.message : undefined;
  }
  return undefined;
}
