import { createHash, randomUUID } from 'node:crypto';
import {
  ApiError,
  FunctionCallingConfigMode,
  GoogleGenAI,
  ThinkingLevel,
  type Content,
  type GenerateContentResponse,
  type Part,
  type Tool as GeminiTool,
  type ToolConfig,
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
  type AiWebSearchRequest,
  type AiWebSearchResult,
  type AiWebSource,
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

const DEFAULT_ORIGIN = 'https://generativelanguage.googleapis.com';
/** Explicit context caching is supported on Gemini 2.5 and 3.x; Gemini 4 uses implicit caching only. */
const EXPLICIT_CACHE_MODEL = /^gemini-(?:2\.5|3(?:\.\d+)?)-/u;
const CACHE_TTL = '3600s';
const CACHE_TTL_MS = 3_600_000;
const CACHE_REUSE_MARGIN_MS = 30_000;

interface ExplicitCacheEntry {
  /** Null when this exact prompt/tools payload was rejected (e.g. under 4,096 tokens). */
  name: string | null;
  expiresAt: number;
}

const explicitCaches = new Map<string, ExplicitCacheEntry>();
const unsupportedCacheOrigins = new Set<string>();
const inflightCaches = new Map<string, Promise<string | null>>();

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const bareModel = (model: string): string => model.replace(/^models\//u, '');
const isApiKeyInvalid = (err: ApiError): boolean =>
  err.status === 401 ||
  err.status === 403 ||
  (err.status === 400 && /API_KEY_INVALID|API key not valid/iu.test(err.message));

/** Clear in-process explicit cache entries (for unit tests). */
export function resetGeminiExplicitCaches(): void {
  explicitCaches.clear();
  unsupportedCacheOrigins.clear();
  inflightCaches.clear();
}

async function resolveExplicitCache(
  ai: GoogleGenAI,
  origin: string,
  apiKey: string,
  req: AiChatRequest,
  tools: GeminiTool[],
  toolConfig: ToolConfig,
): Promise<{ cacheKey: string | null; cacheName: string | null }> {
  if (
    req.loop !== true ||
    !req.system ||
    !req.tools?.length ||
    !EXPLICIT_CACHE_MODEL.test(req.model)
  ) {
    return { cacheKey: null, cacheName: null };
  }
  const originKey = `${origin}:${sha256(apiKey).slice(0, 16)}`;
  if (unsupportedCacheOrigins.has(originKey)) return { cacheKey: null, cacheName: null };
  const displayName = `qc-bot-${sha256(
    JSON.stringify({ model: req.model, system: req.system, tools }),
  ).slice(0, 24)}`;
  const cacheKey = `${originKey}:${displayName}`;
  const now = Date.now();
  const hit = explicitCaches.get(cacheKey);
  if (hit !== undefined && hit.expiresAt > now + CACHE_REUSE_MARGIN_MS) {
    return { cacheKey, cacheName: hit.name };
  }
  let pending = inflightCaches.get(cacheKey);
  if (pending === undefined) {
    pending = (async (): Promise<string | null> => {
      try {
        const listed = await ai.caches.list({
          config: { pageSize: 100, abortSignal: req.signal },
        });
        let bestName: string | null = null;
        let bestExp = 0;
        const minExp = Date.now() + CACHE_REUSE_MARGIN_MS;
        for (const item of listed.page) {
          if (item.displayName !== displayName || typeof item.name !== 'string' || item.name === '')
            continue;
          if (item.model !== undefined && bareModel(item.model) !== bareModel(req.model)) continue;
          const exp = item.expireTime === undefined ? 0 : Date.parse(item.expireTime);
          if (Number.isFinite(exp) && exp > minExp && exp > bestExp) {
            bestName = item.name;
            bestExp = exp;
          }
        }
        if (bestName !== null) {
          explicitCaches.set(cacheKey, { name: bestName, expiresAt: bestExp });
          return bestName;
        }
        const created = await ai.caches.create({
          model: req.model,
          config: {
            displayName,
            systemInstruction: req.system,
            tools,
            toolConfig,
            ttl: CACHE_TTL,
            abortSignal: req.signal,
          },
        });
        if (typeof created.name === 'string' && created.name !== '') {
          const parsedExp =
            created.expireTime === undefined ? Number.NaN : Date.parse(created.expireTime);
          const expiresAt = Number.isFinite(parsedExp) ? parsedExp : Date.now() + CACHE_TTL_MS;
          explicitCaches.set(cacheKey, { name: created.name, expiresAt });
          return created.name;
        }
        return null;
      } catch (err) {
        if (isAbort(err, req.signal)) throw err;
        if (err instanceof ApiError && !isApiKeyInvalid(err)) {
          if (err.status === 404 || err.status === 405 || err.status === 501) {
            unsupportedCacheOrigins.add(originKey);
          } else if (err.status === 400) {
            explicitCaches.set(cacheKey, { name: null, expiresAt: Date.now() + CACHE_TTL_MS });
          }
        }
        return null;
      }
    })();
    inflightCaches.set(cacheKey, pending);
    void pending
      .finally(() => {
        if (inflightCaches.get(cacheKey) === pending) inflightCaches.delete(cacheKey);
      })
      .catch(() => undefined);
  }
  return { cacheKey, cacheName: await pending };
}

/** Gemini via the official `@google/genai` SDK (Gemini Developer API, `generateContent`). */
export class GeminiProvider implements AIProvider {
  readonly id = 'gemini' as const;

  constructor(private readonly options: AdapterOptions) {}

  /** `GET /v1beta/models` (QC-057 connection test); free, sends no content. Ids drop `models/`. */
  listModels(apiKey: string, _baseUrl?: string, timeoutMs?: number): Promise<string[]> {
    const origin = (this.options.baseUrl ?? DEFAULT_ORIGIN).replace(/\/+$/, '');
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
    const origin = (this.options.baseUrl ?? DEFAULT_ORIGIN).replace(/\/+$/u, '');
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        ...(this.options.baseUrl === undefined ? {} : { baseUrl: this.options.baseUrl }),
        timeout: this.options.timeoutMs,
        retryOptions: { attempts: 1 },
      },
    });
    const tools: GeminiTool[] | undefined =
      req.tools === undefined
        ? undefined
        : [
            {
              functionDeclarations: req.tools.map((tool) => ({
                name: tool.name,
                description: tool.description,
                parametersJsonSchema: tool.schema,
              })),
            },
          ];
    const toolConfig: ToolConfig | undefined =
      tools === undefined
        ? undefined
        : {
            functionCallingConfig: { mode: FunctionCallingConfigMode.AUTO },
          };
    const contents = toContents(opened(req.context, req.messages));
    const thinking =
      req.effort !== undefined && takesLevel(req.model, req.effort)
        ? { thinkingConfig: { thinkingLevel: LEVELS[req.effort] } }
        : {};
    const text: string[] = [];
    const calls: AiToolCall[] = [];
    const parts: Part[] = [];
    let last: GenerateContentResponse | undefined;

    const runStream = async (cachedContent: string | null): Promise<void> => {
      const stream = await ai.models.generateContentStream({
        model: req.model,
        contents,
        config: {
          maxOutputTokens: req.maxOutputTokens,
          abortSignal: req.signal,
          ...thinking,
          ...(cachedContent !== null
            ? { cachedContent }
            : {
                systemInstruction: req.system,
                ...(tools === undefined ? {} : { tools, toolConfig }),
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
    };

    try {
      const { cacheKey, cacheName } =
        tools !== undefined && toolConfig !== undefined
          ? await resolveExplicitCache(ai, origin, apiKey, req, tools, toolConfig)
          : { cacheKey: null, cacheName: null };
      try {
        await runStream(cacheName);
      } catch (err) {
        const canRetryInline =
          cacheName !== null &&
          !isAbort(err, req.signal) &&
          text.length === 0 &&
          calls.length === 0 &&
          err instanceof ApiError &&
          !isApiKeyInvalid(err) &&
          (err.status === 404 || err.status === 400);
        if (!canRetryInline) throw err;
        if (cacheKey !== null) explicitCaches.delete(cacheKey);
        parts.length = 0;
        last = undefined;
        await runStream(null);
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

  async webSearch(req: AiWebSearchRequest, apiKey: string): Promise<AiWebSearchResult> {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        ...(this.options.baseUrl === undefined ? {} : { baseUrl: this.options.baseUrl }),
        timeout: this.options.timeoutMs,
        retryOptions: { attempts: 1 },
      },
    });
    let response: GenerateContentResponse;
    try {
      response = await ai.models.generateContent({
        model: req.model,
        contents: req.query,
        config: {
          maxOutputTokens: req.maxOutputTokens,
          abortSignal: req.signal,
          tools: [{ googleSearch: {} }],
        },
      });
    } catch (err) {
      throw classify(err, req.signal);
    }
    const base = toTextResult(response, req.model);
    const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
    const seen = new Set<string>();
    const sources: AiWebSource[] = [];
    for (const chunk of chunks) {
      const uri = chunk.web?.uri;
      if (typeof uri !== 'string' || !/^https?:\/\//iu.test(uri) || seen.has(uri)) continue;
      seen.add(uri);
      let site: string;
      try {
        site = new URL(uri).hostname;
      } catch {
        continue;
      }
      const title = chunk.web?.title?.trim() || site;
      sources.push({ title, url: uri, site });
    }
    return { ...base, sources };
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
