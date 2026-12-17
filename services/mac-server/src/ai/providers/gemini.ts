import { randomUUID } from 'node:crypto';
import {
  ApiError,
  FunctionCallingConfigMode,
  GoogleGenAI,
  ThinkingLevel,
  type Content,
  type GenerateContentResponse,
  type Part,
} from '@google/genai';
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
  type AiEffort,
  type AiTextRequest,
  type AiTextResult,
  type AiToolCall,
  unavailable,
  opened,
} from '../provider.js';
import type { AdapterOptions } from './anthropic.js';
import { effectiveTimeout, fetchModelList } from './relay-models.js';

/** Finish reasons that mean the content was blocked rather than completed. */
const BLOCKED_FINISH = new Set([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'IMAGE_SAFETY',
  'IMAGE_PROHIBITED_CONTENT',
]);

/** Ids of calls Gemini gave none: they tell our own records apart and are not sent. */
const OWN_ID = 'own_';
/** What Google documents for calls that come from another model and have no signature. */
const NO_SIGNATURE = 'skip_thought_signature_validator';

/**
 * The messages as Gemini contents (QC-285). Every part of an answer goes back
 * where it was, with its `thoughtSignature`: a call of the current turn without
 * one is refused.
 */
function toContents(messages: readonly AiChatMessage[]): Content[] {
  const sent = messages.filter((m) => m.role !== 'assistant' || !saidNothing(m));
  return sent.map((m): Content => {
    if (m.role === 'user') return { role: 'user', parts: [{ text: m.text }] };
    if (m.role === 'tool') {
      return {
        role: 'user',
        parts: m.results.map((r) => ({
          functionResponse: {
            ...(r.id.startsWith(OWN_ID) ? {} : { id: r.id }),
            name: r.name,
            response: r.failed ? { error: r.content } : { output: r.content },
          },
        })),
      };
    }
    const raw = rawFor('gemini', m.raw);
    if (raw !== undefined) return { role: 'model', parts: raw as Part[] };
    const calls = (m.calls ?? []).map((c, i): Part => ({
      functionCall: {
        ...(c.id.startsWith(OWN_ID) ? {} : { id: c.id }),
        name: c.name,
        args: c.invalid ? {} : (c.input as Record<string, unknown>),
      },
      ...(i === 0 ? { thoughtSignature: NO_SIGNATURE } : {}),
    }));
    return {
      role: 'model',
      parts: [...(m.text === '' && calls.length > 0 ? [] : [{ text: m.text }]), ...calls],
    };
  });
}

const LEVELS = {
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
} as const;
/**
 * `thinkingLevel` is for Gemini 3 and later; an earlier model answers it with
 * an error, and 3 Pro has no `medium` (ai.google.dev, thinking, 2026-12-17).
 */
const takesLevel = (model: string, effort: AiEffort): boolean =>
  /^gemini-(?:[3-9]|\d{2})(?:\.\d+)?-/u.test(model) &&
  !(effort === 'medium' && /^gemini-3-pro/u.test(model));

/** Gemini via the official `@google/genai` SDK (Gemini Developer API, `generateContent`). */
export class GeminiProvider implements AIProvider {
  readonly id = 'gemini' as const;

  constructor(private readonly options: AdapterOptions) {}

  /** `GET /v1beta/models` (QC-057 connection test); free, sends no content. Ids drop `models/`. */
  listModels(apiKey: string, _baseUrl?: string, timeoutMs?: number): Promise<string[]> {
    const origin = (this.options.baseUrl ?? 'https://generativelanguage.googleapis.com').replace(
      /\/+$/,
      '',
    );
    return fetchModelList({
      url: `${origin}/v1beta/models?pageSize=1000`,
      headers: { 'x-goog-api-key': apiKey },
      timeoutMs: effectiveTimeout(this.options.timeoutMs, timeoutMs),
      listKey: 'models',
      idKey: 'name',
    });
  }

  /** QC-208 頁間: one streamed turn (`generateContentStream`), the tool optional. */
  async streamChat(
    req: AiChatRequest,
    apiKey: string,
    _baseUrl: string | undefined,
    events: AiChatEvents,
  ): Promise<AiChatResult> {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        ...(this.options.baseUrl === undefined ? {} : { baseUrl: this.options.baseUrl }),
        timeout: this.options.timeoutMs,
        retryOptions: { attempts: 1 },
      },
    });
    const text: string[] = [];
    const calls: AiToolCall[] = [];
    const parts: Part[] = [];
    let last: GenerateContentResponse | undefined;
    try {
      const stream = await ai.models.generateContentStream({
        model: req.model,
        contents: toContents(opened(req.context, req.messages)),
        config: {
          maxOutputTokens: req.maxOutputTokens,
          abortSignal: req.signal,
          systemInstruction: req.system,
          ...(req.effort !== undefined && takesLevel(req.model, req.effort)
            ? { thinkingConfig: { thinkingLevel: LEVELS[req.effort] } }
            : {}),
          ...(req.tools === undefined
            ? {}
            : {
                tools: [
                  {
                    functionDeclarations: req.tools.map((tool) => ({
                      name: tool.name,
                      description: tool.description,
                      parametersJsonSchema: tool.schema,
                    })),
                  },
                ],
                toolConfig: {
                  functionCallingConfig: { mode: FunctionCallingConfigMode.AUTO },
                },
              }),
        },
      });
      for await (const chunk of stream) {
        last = chunk;
        const blockReason = chunk.promptFeedback?.blockReason;
        if (blockReason !== undefined) {
          throw billed(providerError('content_blocked', `prompt ${blockReason}`), usageOf(chunk));
        }
        for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
          // An empty text part can carry the signature.
          if (part.text !== '' || part.thoughtSignature !== undefined) parts.push(part);
          if (part.functionCall !== undefined) {
            const { id, name = '', args = {} } = part.functionCall;
            if (calls.length === 0 || req.loop === true) events.toolStarted(name);
            calls.push({ id: id ?? OWN_ID + randomUUID(), name, input: args });
          } else if (part.thought !== true && part.text !== undefined && part.text !== '') {
            text.push(part.text);
            events.text(part.text);
          }
        }
      }
    } catch (err) {
      throw classify(err, req.signal);
    }
    const finish: string | undefined = last?.candidates?.[0]?.finishReason;
    const usage = usageOf(last);
    if (finish !== undefined && BLOCKED_FINISH.has(finish)) {
      throw billed(providerError('content_blocked', finish), usage);
    }
    if (finish === 'MAX_TOKENS' && calls.length > 0) {
      throw billed(providerError('invalid_output', TOOL_CUT_OFF), usage);
    }
    return {
      text: text.join(''),
      ...callsOf(calls, req.loop),
      raw: { provider: 'gemini', items: parts },
      model: last?.modelVersion ?? req.model,
      usage,
      finish: finish === 'MAX_TOKENS' ? 'max_tokens' : 'stop',
    };
  }

  async generateText(req: AiTextRequest, apiKey: string): Promise<AiTextResult> {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        ...(this.options.baseUrl === undefined ? {} : { baseUrl: this.options.baseUrl }),
        timeout: this.options.timeoutMs,
        // The AI job runner owns retries; one attempt here.
        retryOptions: { attempts: 1 },
      },
    });
    let response: GenerateContentResponse;
    try {
      response = await ai.models.generateContent({
        model: req.model,
        contents:
          req.images === undefined || req.images.length === 0
            ? req.prompt
            : [
                {
                  role: 'user',
                  parts: [
                    { text: req.prompt },
                    ...req.images.map(({ mimeType, data }) => ({ inlineData: { mimeType, data } })),
                  ],
                },
              ],
        config: {
          maxOutputTokens: req.maxOutputTokens,
          abortSignal: req.signal,
          ...(req.system === undefined ? {} : { systemInstruction: req.system }),
          ...(req.jsonSchema === undefined
            ? {}
            : { responseMimeType: 'application/json', responseJsonSchema: req.jsonSchema }),
        },
      });
    } catch (err) {
      throw classify(err, req.signal);
    }

    return toTextResult(response, req.model);
  }
}

const usageOf = (response: GenerateContentResponse | undefined) => {
  const usage = response?.usageMetadata;
  return {
    input_tokens: usage?.promptTokenCount ?? 0,
    // Thinking tokens are billed as output.
    output_tokens: (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0),
  };
};

/** Provider-neutral result from a `generateContent` response (blocked content throws). */
export function toTextResult(
  response: GenerateContentResponse,
  requestedModel: string,
): AiTextResult {
  const blockReason = response.promptFeedback?.blockReason;
  if (blockReason !== undefined) {
    throw billed(providerError('content_blocked', `prompt ${blockReason}`), usageOf(response));
  }
  const candidate = response.candidates?.[0];
  const finish: string | undefined = candidate?.finishReason;
  if (finish !== undefined && BLOCKED_FINISH.has(finish)) {
    throw billed(providerError('content_blocked', finish), usageOf(response));
  }
  const text = (candidate?.content?.parts ?? [])
    .flatMap((part) => (part.thought === true || part.text === undefined ? [] : [part.text]))
    .join('');
  return {
    text,
    model: response.modelVersion ?? requestedModel,
    usage: usageOf(response),
    finish: finish === 'MAX_TOKENS' ? 'max_tokens' : 'stop',
  };
}

/** Map an SDK error to a classified `ProviderError` (aborts pass through). */
export function classify(err: unknown, signal: AbortSignal): Error {
  if (isAbort(err, signal)) return err instanceof Error ? err : new Error('aborted');
  // The SDK enforces `httpOptions.timeout` with its own AbortController: an
  // AbortError while our signal is not aborted is a timeout.
  if (err instanceof Error && err.name === 'AbortError') return providerError('timeout');
  if (err instanceof ApiError) {
    const status = err.status;
    // Gemini answers an invalid key with 400 API_KEY_INVALID.
    if (
      status === 401 ||
      status === 403 ||
      (status === 400 && /API_KEY_INVALID|API key not valid/i.test(err.message))
    ) {
      return providerError('invalid_key', undefined, status);
    }
    if (status === 429) return providerError('rate_limited', undefined, status);
    if (status >= 500) return providerError('provider_unavailable', undefined, status);
    return providerError('bad_request', undefined, status);
  }
  if (err instanceof Error && /timed?\s*out|timeout/i.test(`${err.name} ${err.message}`)) {
    return providerError('timeout');
  }
  if (err instanceof TypeError) return unavailable(err);
  return err instanceof ProviderError ? err : providerError('unknown');
}
