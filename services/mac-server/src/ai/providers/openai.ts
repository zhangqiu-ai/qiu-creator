import OpenAI from 'openai';
import {
  codeForStatus,
  isAbort,
  providerError,
  ProviderError,
  TOOL_CUT_OFF,
  type AIProvider,
  type AiChatEvents,
  type AiChatRequest,
  type AiChatResult,
  type AiImage,
  type AiTextRequest,
  type AiTextResult,
} from '../provider.js';
import type { AdapterOptions } from './anthropic.js';
import { effectiveTimeout, fetchRelayModels } from './relay-models.js';

const dataUrl = (image: AiImage): string => `data:${image.mimeType};base64,${image.data}`;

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
          instructions: `${req.system}\n\n${req.context}`,
          input: req.messages.map((m) => ({ role: m.role, content: m.text })),
          max_output_tokens: req.maxOutputTokens,
          ...(req.tools === undefined
            ? {}
            : {
                tools: req.tools.map((tool) => ({
                  type: 'function' as const,
                  name: tool.name,
                  description: tool.description,
                  parameters: tool.schema,
                  strict: true,
                })),
              }),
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
    let toolInput: unknown = null;
    let toolName: string | null = null;
    for (const item of final.output) {
      if (item.type === 'message') {
        for (const content of item.content) {
          if (content.type === 'refusal') throw providerError('content_blocked');
        }
      } else if (item.type === 'function_call' && toolInput === null) {
        toolInput = parseArguments(item.arguments);
        toolName = item.name;
      }
    }
    const reason = final.incomplete_details?.reason;
    if (reason === 'content_filter') throw providerError('content_blocked');
    if (reason === 'max_output_tokens' && toolInput !== null) {
      throw providerError('invalid_output', TOOL_CUT_OFF);
    }
    return {
      text: text.join(''),
      toolInput,
      toolName,
      model: final.model,
      usage: {
        input_tokens: final.usage?.input_tokens ?? 0,
        output_tokens: final.usage?.output_tokens ?? 0,
      },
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

    const parts: string[] = [];
    for (const item of response.output) {
      if (item.type !== 'message') continue;
      for (const content of item.content) {
        if (content.type === 'refusal') throw providerError('content_blocked');
        else parts.push(content.text);
      }
    }
    const reason = response.incomplete_details?.reason;
    if (reason === 'content_filter') throw providerError('content_blocked');
    return {
      text: parts.join(''),
      model: response.model,
      usage: {
        input_tokens: response.usage?.input_tokens ?? 0,
        output_tokens: response.usage?.output_tokens ?? 0,
      },
      finish: reason === 'max_output_tokens' ? 'max_tokens' : 'stop',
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
    const args: string[] = [];
    let toolName: string | null = null;
    let called = false;
    let finish: string | null = null;
    let model = req.model;
    let usage = { input_tokens: 0, output_tokens: 0 };
    try {
      const stream = await client.chat.completions.create(
        {
          model: req.model,
          max_completion_tokens: req.maxOutputTokens,
          messages: [
            { role: 'system' as const, content: `${req.system}\n\n${req.context}` },
            ...req.messages.map((m) => ({ role: m.role, content: m.text })),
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
                    strict: true,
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
        const delta = choice.delta;
        if (typeof delta.content === 'string' && delta.content !== '') {
          text.push(delta.content);
          events.text(delta.content);
        }
        // Only the first call counts.
        const call = delta.tool_calls?.find((c) => c.index === 0);
        if (call !== undefined) {
          if (!called) {
            called = true;
            toolName = call.function?.name ?? null;
            events.toolStarted(toolName ?? '');
          }
          if (call.function?.arguments !== undefined) args.push(call.function.arguments);
        }
        if (choice.finish_reason !== null) finish = choice.finish_reason;
      }
    } catch (err) {
      if (err instanceof OpenAI.APIError && typeof err.status === 'number') {
        // The relay's error may echo the configured URL or request content.
        throw providerError(codeForStatus(err.status), undefined, err.status);
      }
      throw classify(err, req.signal);
    }
    if (finish === 'content_filter') throw providerError('content_blocked');
    if (finish === 'length' && called) throw providerError('invalid_output', TOOL_CUT_OFF);
    return {
      text: text.join(''),
      toolInput: called ? parseArguments(args.join('')) : null,
      toolName,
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
    // Nothing but thinking, cut off at the limit: the caller asks again with more room.
    if (text === '' && !cut) throw providerError('invalid_output');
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

/** A function call's JSON arguments; unparsable ones are the model's fault (`invalid_output`). */
function parseArguments(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw providerError('invalid_output', 'tool arguments are not JSON');
  }
}

function classify(err: unknown, signal: AbortSignal): Error {
  if (isAbort(err, signal) || err instanceof OpenAI.APIUserAbortError) {
    return err instanceof Error ? err : new Error('aborted');
  }
  if (err instanceof OpenAI.APIConnectionTimeoutError) return providerError('timeout');
  if (err instanceof OpenAI.APIConnectionError) return providerError('provider_unavailable');
  if (err instanceof OpenAI.APIError && typeof err.status === 'number') {
    const status = err.status;
    if (status === 401 || status === 403) return providerError('invalid_key', undefined, status);
    if (status === 429) return providerError('rate_limited', undefined, status);
    if (status >= 500) return providerError('provider_unavailable', undefined, status);
    return providerError('bad_request', err.message, status);
  }
  return err instanceof ProviderError ? err : providerError('unknown');
}
