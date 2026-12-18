import { randomUUID } from 'node:crypto';
import OpenAI from 'openai';
import {
  billed,
  callsOf,
  codeForStatus,
  isAbort,
  parseCall,
  providerError,
  rawFor,
  saidNothing,
  ProviderError,
  TOOL_CUT_OFF,
  TOOLS_REFUSED,
  type AIProvider,
  type AiChatEvents,
  type AiChatMessage,
  type AiChatRequest,
  type AiChatResult,
  type AiImage,
  type AiTextRequest,
  type AiTextResult,
  type AiToolCall,
  type AiWebSearchRequest,
  type AiWebSearchResult,
  type AiWebSource,
  unavailable,
  opened,
} from '../provider.js';
import type { AdapterOptions } from './anthropic.js';
import { effectiveTimeout, fetchRelayModels } from './relay-models.js';

const dataUrl = (image: AiImage): string => `data:${image.mimeType};base64,${image.data}`;

const argumentsOf = (call: AiToolCall): string =>
  typeof call.input === 'string' ? call.input : JSON.stringify(call.input);

/**
 * The messages as Responses input (QC-285). Nothing is kept on OpenAI's side
 * (`store: false`), so every output item goes back as it came, encrypted
 * reasoning and `phase` included.
 */
function toInput(messages: readonly AiChatMessage[]): OpenAI.Responses.ResponseInput {
  return messages.flatMap((m): OpenAI.Responses.ResponseInput => {
    if (m.role === 'user') return [{ role: 'user', content: m.text }];
    if (m.role === 'tool') {
      return m.results.map((r) => ({
        type: 'function_call_output',
        call_id: r.id,
        output: r.content,
      }));
    }
    // Its reasoning too: that is refused when it comes back alone.
    if (saidNothing(m)) return [];
    const raw = rawFor('openai', m.raw) as OpenAI.Responses.ResponseInput | undefined;
    if (raw !== undefined) return raw;
    return [
      ...(m.text.trim() === '' ? [] : [{ role: 'assistant' as const, content: m.text }]),
      ...(m.calls ?? []).map((c) => ({
        type: 'function_call' as const,
        call_id: c.id,
        name: c.name,
        arguments: argumentsOf(c),
      })),
    ];
  });
}

/** A relay's assistant message with what some models add to it (see `relayTurn`). */
type RelayTurn = OpenAI.Chat.Completions.ChatCompletionAssistantMessageParam & {
  reasoning_content?: string;
};
type RelayCall = OpenAI.Chat.Completions.ChatCompletionMessageFunctionToolCall & {
  extra_content?: unknown;
};

/** The messages as Chat Completions messages (QC-285). */
function toCompletion(
  messages: readonly AiChatMessage[],
): OpenAI.Chat.Completions.ChatCompletionMessageParam[] {
  return messages.flatMap((m): OpenAI.Chat.Completions.ChatCompletionMessageParam[] => {
    if (m.role === 'user') return [{ role: 'user', content: m.text }];
    if (m.role === 'tool') {
      return m.results.map((r) => ({ role: 'tool', tool_call_id: r.id, content: r.content }));
    }
    if (saidNothing(m)) return [];
    const raw = rawFor('new-api', m.raw);
    if (raw !== undefined) return [raw as RelayTurn];
    const calls = (m.calls ?? []).map((c) => ({
      id: c.id,
      type: 'function' as const,
      function: { name: c.name, arguments: argumentsOf(c) },
    }));
    return [
      { role: 'assistant', content: m.text, ...(calls.length > 0 ? { tool_calls: calls } : {}) },
    ];
  });
}

/**
 * The GPT-5 family takes `reasoning.effort` low, medium and high
 * (developers.openai.com, reasoning, 2026-12-17); its pro models only high.
 */
const REASONS = /^gpt-5(?:\.\d+)?(?:-(?:mini|nano))?(?:-\d{4}-\d{2}-\d{2})?$/u;

/** GPT via the official `openai` SDK (Responses API). */
export class OpenAIProvider implements AIProvider {
  readonly id = 'openai' as const;

  constructor(private readonly options: AdapterOptions) {}

  /** `GET /v1/models` (QC-057 connection test). */
  listModels(apiKey: string, _baseUrl?: string, timeoutMs?: number): Promise<string[]> {
    return fetchRelayModels(
      this.options.baseUrl ?? 'https://api.openai.com/v1',
      apiKey,
      effectiveTimeout(this.options.timeoutMs, timeoutMs),
    );
  }

  /** QC-208 頁間: one streamed Responses turn (`store: false`), the tool optional. */
  async streamChat(
    req: AiChatRequest,
    apiKey: string,
    _baseUrl: string | undefined,
    events: AiChatEvents,
  ): Promise<AiChatResult> {
    const client = new OpenAI({
      apiKey,
      ...(this.options.baseUrl === undefined ? {} : { baseURL: this.options.baseUrl }),
      maxRetries: 0,
      timeout: this.options.timeoutMs,
    });
    let final: OpenAI.Responses.Response | undefined;
    const text: string[] = [];
    try {
      const stream = await client.responses.create(
        {
          model: req.model,
          instructions: req.system,
          input: toInput(opened(req.context, req.messages)),
          max_output_tokens: req.maxOutputTokens,
          ...(req.effort !== undefined && REASONS.test(req.model)
            ? { reasoning: { effort: req.effort } }
            : {}),
          ...(req.tools === undefined
            ? {}
            : {
                tools: req.tools.map((tool) => ({
                  type: 'function' as const,
                  name: tool.name,
                  description: tool.description,
                  parameters: tool.schema,
                  strict: req.loop !== true,
                })),
              }),
          ...(req.loop === true ? { include: ['reasoning.encrypted_content' as const] } : {}),
          store: false,
          stream: true,
        },
        { signal: req.signal },
      );
      for await (const event of stream) {
        if (event.type === 'response.output_text.delta') {
          text.push(event.delta);
          events.text(event.delta);
        } else if (
          event.type === 'response.output_item.added' &&
          event.item.type === 'function_call'
        ) {
          events.toolStarted(event.item.name);
        } else if (event.type === 'response.completed' || event.type === 'response.incomplete') {
          final = event.response;
        } else if (event.type === 'response.failed' || event.type === 'error') {
          throw providerError('provider_unavailable', 'the response failed');
        }
      }
    } catch (err) {
      throw classify(err, req.signal);
    }
    if (final === undefined) throw providerError('provider_unavailable', 'the stream ended early');
    const usage = {
      input_tokens: final.usage?.input_tokens ?? 0,
      output_tokens: final.usage?.output_tokens ?? 0,
    };
    const calls: AiToolCall[] = [];
    for (const item of final.output) {
      if (item.type === 'message') {
        for (const content of item.content) {
          if (content.type === 'refusal') throw billed(providerError('content_blocked'), usage);
        }
      } else if (item.type === 'function_call') {
        calls.push(parseCall(item.call_id, item.name, item.arguments));
      }
    }
    const reason = final.incomplete_details?.reason;
    if (reason === 'content_filter') throw billed(providerError('content_blocked'), usage);
    if (reason === 'max_output_tokens' && calls.length > 0) {
      throw billed(providerError('invalid_output', TOOL_CUT_OFF), usage);
    }
    return {
      text: text.join(''),
      ...callsOf(calls, req.loop),
      raw: { provider: 'openai', items: final.output },
      model: final.model,
      usage,
      finish: reason === 'max_output_tokens' ? 'max_tokens' : 'stop',
    };
  }

  async generateText(req: AiTextRequest, apiKey: string): Promise<AiTextResult> {
    const client = new OpenAI({
      apiKey,
      // The base URL includes the version path, e.g. `https://api.openai.com/v1`.
      ...(this.options.baseUrl === undefined ? {} : { baseURL: this.options.baseUrl }),
      maxRetries: 0,
      timeout: this.options.timeoutMs,
    });
    let response: OpenAI.Responses.Response;
    try {
      response = await client.responses.create(
        {
          model: req.model,
          input:
            req.images === undefined || req.images.length === 0
              ? req.prompt
              : [
                  {
                    role: 'user',
                    content: [
                      { type: 'input_text', text: req.prompt },
                      ...req.images.map((image) => ({
                        type: 'input_image' as const,
                        image_url: dataUrl(image),
                        detail: 'auto' as const,
                      })),
                    ],
                  },
                ],
          max_output_tokens: req.maxOutputTokens,
          ...(req.system === undefined ? {} : { instructions: req.system }),
          ...(req.jsonSchema === undefined
            ? {}
            : {
                text: {
                  format: {
                    type: 'json_schema',
                    name: 'result',
                    schema: req.jsonSchema,
                    strict: true,
                  },
                },
              }),
          // Do not keep the conversation on OpenAI's side.
          store: false,
        },
        { signal: req.signal },
      );
    } catch (err) {
      throw classify(err, req.signal);
    }

    const usage = {
      input_tokens: response.usage?.input_tokens ?? 0,
      output_tokens: response.usage?.output_tokens ?? 0,
    };
    const parts: string[] = [];
    for (const item of response.output) {
      if (item.type !== 'message') continue;
      for (const content of item.content) {
        if (content.type === 'refusal') throw billed(providerError('content_blocked'), usage);
        else parts.push(content.text);
      }
    }
    const reason = response.incomplete_details?.reason;
    if (reason === 'content_filter') throw billed(providerError('content_blocked'), usage);
    return {
      text: parts.join(''),
      model: response.model,
      usage,
      finish: reason === 'max_output_tokens' ? 'max_tokens' : 'stop',
    };
  }

  async webSearch(req: AiWebSearchRequest, apiKey: string): Promise<AiWebSearchResult> {
    const client = new OpenAI({
      apiKey,
      ...(this.options.baseUrl === undefined ? {} : { baseURL: this.options.baseUrl }),
      maxRetries: 0,
      timeout: this.options.timeoutMs,
    });
    let response: OpenAI.Responses.Response;
    try {
      response = await client.responses.create(
        {
          model: req.model,
          input: req.query,
          max_output_tokens: req.maxOutputTokens,
          tools: [{ type: 'web_search' }],
          store: false,
        },
        { signal: req.signal },
      );
    } catch (err) {
      throw classify(err, req.signal);
    }
    const usage = {
      input_tokens: response.usage?.input_tokens ?? 0,
      output_tokens: response.usage?.output_tokens ?? 0,
    };
    const parts: string[] = [];
    const seen = new Set<string>();
    const sources: AiWebSource[] = [];
    for (const item of response.output) {
      if (item.type !== 'message') continue;
      for (const content of item.content) {
        if (content.type === 'refusal') throw billed(providerError('content_blocked'), usage);
        parts.push(content.text);
        for (const ann of content.annotations) {
          if (ann.type !== 'url_citation') continue;
          const url = ann.url;
          if (!/^https?:\/\//iu.test(url) || seen.has(url)) continue;
          seen.add(url);
          let site: string;
          try {
            site = new URL(url).hostname;
          } catch {
            continue;
          }
          const title = ann.title.trim() || site;
          sources.push({ title, url, site });
        }
      }
    }
    const reason = response.incomplete_details?.reason;
    if (reason === 'content_filter') throw billed(providerError('content_blocked'), usage);
    return {
      text: parts.join(''),
      model: response.model,
      usage,
      finish: reason === 'max_output_tokens' ? 'max_tokens' : 'stop',
      sources,
    };
  }
}

/** New API via its OpenAI-compatible Chat Completions endpoint. */
export class NewApiProvider implements AIProvider {
  readonly id = 'new-api' as const;

  constructor(private readonly options: AdapterOptions) {}

  /** `GET {base}/models` with the stored key (QC-054); the adapter's base URL wins in tests. */
  listModels(apiKey: string, baseUrl?: string, timeoutMs?: number): Promise<string[]> {
    const base = this.options.baseUrl ?? baseUrl;
    if (base === undefined) return Promise.reject(providerError('missing_key'));
    return fetchRelayModels(base, apiKey, effectiveTimeout(this.options.timeoutMs, timeoutMs));
  }

  /** QC-208 頁間: one streamed Chat Completions turn through the relay. */
  async streamChat(
    req: AiChatRequest,
    apiKey: string,
    baseUrl: string | undefined,
    events: AiChatEvents,
  ): Promise<AiChatResult> {
    const baseURL = this.options.baseUrl ?? baseUrl;
    if (baseURL === undefined) throw providerError('missing_key');
    const client = new OpenAI({
      apiKey,
      baseURL,
      organization: null,
      project: null,
      maxRetries: 0,
      timeout: this.options.timeoutMs,
      fetchOptions: { redirect: 'error' },
    });
    const text: string[] = [];
    const reasoning: string[] = [];
    const parts = new Map<number, { id: string; name: string; args: string; extra?: unknown }>();
    let finish: string | null = null;
    let model = req.model;
    let usage = { input_tokens: 0, output_tokens: 0 };
    try {
      const stream = await client.chat.completions.create(
        {
          model: req.model,
          max_completion_tokens: req.maxOutputTokens,
          messages: [
            { role: 'system' as const, content: req.system },
            ...toCompletion(opened(req.context, req.messages)),
          ],
          ...(req.tools === undefined
            ? {}
            : {
                tools: req.tools.map((tool) => ({
                  type: 'function' as const,
                  function: {
                    name: tool.name,
                    description: tool.description,
                    parameters: tool.schema,
                    ...(req.loop === true ? {} : { strict: true }),
                  },
                })),
              }),
          stream: true,
          stream_options: { include_usage: true },
        },
        { signal: req.signal },
      );
      for await (const chunk of stream) {
        if (chunk.model) model = chunk.model;
        if (chunk.usage) {
          usage = {
            input_tokens: chunk.usage.prompt_tokens,
            output_tokens: chunk.usage.completion_tokens,
          };
        }
        const choice = chunk.choices[0];
        if (choice === undefined) continue;
        const delta: typeof choice.delta & { reasoning_content?: unknown } = choice.delta;
        if (typeof delta.reasoning_content === 'string') reasoning.push(delta.reasoning_content);
        if (typeof delta.content === 'string' && delta.content !== '') {
          text.push(delta.content);
          events.text(delta.content);
        }
        for (const piece of delta.tool_calls ?? []) {
          const given: typeof piece & { extra_content?: unknown } = piece;
          let call = parts.get(piece.index);
          if (call === undefined) {
            call = { id: '', name: '', args: '' };
            parts.set(piece.index, call);
            if (parts.size === 1 || req.loop === true) {
              events.toolStarted(piece.function?.name ?? '');
            }
          }
          // Some relays repeat the id and the name in every piece.
          call.id ||= piece.id ?? '';
          call.name ||= piece.function?.name ?? '';
          call.args += piece.function?.arguments ?? '';
          call.extra ??= given.extra_content;
        }
        if (choice.finish_reason !== null) finish = choice.finish_reason;
      }
    } catch (err) {
      if (err instanceof OpenAI.APIError && typeof err.status === 'number') {
        // The relay's error may echo the configured URL or request content.
        const noTools =
          req.tools !== undefined && err.status < 500 && /tool|function.?call/iu.test(err.message);
        throw providerError(
          codeForStatus(err.status),
          noTools ? TOOLS_REFUSED : undefined,
          err.status,
        );
      }
      throw classify(err, req.signal);
    }
    if (finish === 'content_filter') throw billed(providerError('content_blocked'), usage);
    if (finish === 'length' && parts.size > 0)
      throw billed(providerError('invalid_output', TOOL_CUT_OFF), usage);
    const sorted = [...parts].sort(([a], [b]) => a - b).map(([, part]) => part);
    for (const part of sorted) part.id ||= `call_${randomUUID()}`;
    return {
      text: text.join(''),
      ...callsOf(
        sorted.map((part) => parseCall(part.id, part.name, part.args)),
        req.loop,
      ),
      raw: { provider: 'new-api', items: relayTurn(text.join(''), reasoning.join(''), sorted) },
      model,
      usage,
      finish: finish === 'length' ? 'max_tokens' : 'stop',
    };
  }

  async generateText(req: AiTextRequest, apiKey: string, baseUrl?: string): Promise<AiTextResult> {
    const baseURL = this.options.baseUrl ?? baseUrl;
    if (baseURL === undefined) throw providerError('missing_key');
    const client = new OpenAI({
      apiKey,
      baseURL,
      organization: null,
      project: null,
      maxRetries: 0,
      timeout: this.options.timeoutMs,
      fetchOptions: { redirect: 'error' },
    });
    let response: OpenAI.Chat.Completions.ChatCompletion;
    try {
      response = await client.chat.completions.create(
        {
          model: req.model,
          max_completion_tokens: req.maxOutputTokens,
          messages: [
            ...(req.system === undefined ? [] : [{ role: 'system' as const, content: req.system }]),
            {
              role: 'user',
              content:
                req.images === undefined || req.images.length === 0
                  ? req.prompt
                  : [
                      { type: 'text', text: req.prompt },
                      ...req.images.map((image) => ({
                        type: 'image_url' as const,
                        image_url: { url: dataUrl(image) },
                      })),
                    ],
            },
          ],
          ...(req.jsonSchema === undefined
            ? {}
            : {
                response_format: {
                  type: 'json_schema',
                  json_schema: { name: 'result', schema: req.jsonSchema, strict: true },
                },
              }),
        },
        { signal: req.signal },
      );
    } catch (err) {
      if (err instanceof OpenAI.APIError && typeof err.status === 'number') {
        // The relay's error may echo the configured URL or request content.
        throw providerError(codeForStatus(err.status), undefined, err.status);
      }
      throw classify(err, req.signal);
    }

    const choice = response.choices[0];
    if (choice?.finish_reason === 'content_filter' || choice?.message.refusal) {
      throw providerError('content_blocked');
    }
    const cut = choice?.finish_reason === 'length';
    const text = choice?.message.content ?? '';
    // An empty answer was paid for too: the caller says what it means, as with the others.
    return {
      text,
      model: response.model || req.model,
      usage: {
        input_tokens: response.usage?.prompt_tokens ?? 0,
        output_tokens: response.usage?.completion_tokens ?? 0,
      },
      finish: cut ? 'max_tokens' : 'stop',
    };
  }
}

/**
 * What goes back of a relay's answer. DeepSeek's thinking models refuse the
 * next step without `reasoning_content`; Gemini behind a relay keeps its
 * signature in the call's `extra_content`.
 */
function relayTurn(
  content: string,
  reasoning: string,
  calls: readonly { id: string; name: string; args: string; extra?: unknown }[],
): RelayTurn {
  const tool_calls = calls.map((call): RelayCall => ({
    id: call.id,
    type: 'function',
    function: { name: call.name, arguments: call.args || '{}' },
    ...(call.extra === undefined ? {} : { extra_content: call.extra }),
  }));
  return {
    role: 'assistant',
    content,
    ...(reasoning === '' ? {} : { reasoning_content: reasoning }),
    ...(tool_calls.length > 0 ? { tool_calls } : {}),
  };
}

function classify(err: unknown, signal: AbortSignal): Error {
  if (isAbort(err, signal) || err instanceof OpenAI.APIUserAbortError) {
    return err instanceof Error ? err : new Error('aborted');
  }
  if (err instanceof OpenAI.APIConnectionTimeoutError) return providerError('timeout');
  if (err instanceof OpenAI.APIConnectionError) return unavailable(err);
  if (err instanceof OpenAI.APIError && typeof err.status === 'number') {
    const status = err.status;
    if (status === 401 || status === 403) return providerError('invalid_key', undefined, status);
    if (status === 429) return providerError('rate_limited', undefined, status);
    if (status >= 500) return providerError('provider_unavailable', undefined, status);
    return providerError('bad_request', err.message, status);
  }
  return err instanceof ProviderError ? err : providerError('unknown');
}
