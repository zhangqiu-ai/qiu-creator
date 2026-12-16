import Anthropic from '@anthropic-ai/sdk';
import {
  isAbort,
  providerError,
  ProviderError,
  TOOL_CUT_OFF,
  type AIProvider,
  type AiChatEvents,
  type AiChatRequest,
  type AiChatResult,
  type AiTextRequest,
  type AiTextResult,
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
      throw providerError(
        'content_blocked',
        category === null ? undefined : `category ${category}`,
      );
    }
    const text = response.content
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('');
    return {
      text,
      model: response.model,
      usage: {
        input_tokens:
          response.usage.input_tokens +
          (response.usage.cache_creation_input_tokens ?? 0) +
          (response.usage.cache_read_input_tokens ?? 0),
        output_tokens: response.usage.output_tokens,
      },
      finish:
        response.stop_reason === 'max_tokens' ||
        response.stop_reason === 'model_context_window_exceeded'
          ? 'max_tokens'
          : 'stop',
    };
  }
}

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
          { type: 'text', text: req.system },
          { type: 'text', text: req.context, cache_control: { type: 'ephemeral' } },
        ],
        messages: req.messages.map((m) => ({ role: m.role, content: m.text })),
        ...(req.tools === undefined
          ? {}
          : {
              tools: req.tools.map((tool) => ({
                name: tool.name,
                description: tool.description,
                input_schema: { type: 'object' as const, ...tool.schema },
                strict: true,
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
    throw providerError('content_blocked', category === null ? undefined : `category ${category}`);
  }
  const call = response.content.find((block) => block.type === 'tool_use');
  const cut =
    response.stop_reason === 'max_tokens' ||
    response.stop_reason === 'model_context_window_exceeded';
  // A tool input cut off at max_tokens can still look valid: never use it.
  if (call !== undefined && cut) throw providerError('invalid_output', TOOL_CUT_OFF);
  return {
    text: response.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join(''),
    toolInput: call === undefined ? null : call.input,
    toolName: call?.name ?? null,
    model: response.model,
    usage: {
      input_tokens:
        response.usage.input_tokens +
        (response.usage.cache_creation_input_tokens ?? 0) +
        (response.usage.cache_read_input_tokens ?? 0),
      output_tokens: response.usage.output_tokens,
    },
    finish: cut ? 'max_tokens' : 'stop',
  };
}

function classify(err: unknown, signal: AbortSignal): Error {
  if (isAbort(err, signal) || err instanceof Anthropic.APIUserAbortError) {
    return err instanceof Error ? err : new Error('aborted');
  }
  if (err instanceof Anthropic.APIConnectionTimeoutError) return providerError('timeout');
  if (err instanceof Anthropic.APIConnectionError) return providerError('provider_unavailable');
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
