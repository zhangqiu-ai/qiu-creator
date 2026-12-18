import {
  AI_NOTHING_SUPPORTED,
  type AiFailureCode,
  type AiProvider,
  type AiUsage,
} from '@qiu-creator/contracts';

/** One text generation request, provider-neutral. */
export interface AiTextRequest {
  model: string;
  system?: string | undefined;
  prompt: string;
  /** Pictures the prompt is about, in order (QC-266). */
  images?: readonly AiImage[] | undefined;
  /** JSON Schema: ask for structured output (the adapter uses the provider's native mode). */
  jsonSchema?: Record<string, unknown> | undefined;
  maxOutputTokens: number;
  signal: AbortSignal;
}

export interface AiImage {
  mimeType: 'image/jpeg';
  /** Base64. */
  data: string;
}

export interface AiTextResult {
  text: string;
  usage: AiUsage;
  /** Model that actually served the request (may differ, e.g. after a refusal fallback). */
  model: string;
  /** `max_tokens`: the output was cut off at `maxOutputTokens`. */
  finish: 'stop' | 'max_tokens';
  /**
   * Cost worked out by the task itself (QC-070: images × `per_image_usd`);
   * when absent, the cost comes from `usage` and the token price.
   */
  costUsd?: number | null;
}

/** One call to a tool, as the model wrote it: check `input` against the tool before running it. */
export interface AiToolCall {
  /** The provider's id, or one of ours when it gives none. Goes back with the result. */
  id: string;
  name: string;
  input: unknown;
  /** The input was not JSON (`loop` only): say so to the model. */
  invalid?: true;
}

export interface AiToolResult {
  id: string;
  name: string;
  /** What the model reads: JSON or a sentence. */
  content: string;
  failed: boolean;
}

/**
 * An answer exactly as the provider gave it, reasoning signatures included.
 * Never read, only sent back: Gemini and Anthropic refuse the next step of a
 * tool loop without it. Useless to another provider, which gets `text` and
 * `calls` instead.
 */
export interface AiRawTurn {
  provider: AiProvider;
  items: unknown;
}

export type AiChatMessage =
  | { role: 'user'; text: string }
  | {
      role: 'assistant';
      text: string;
      calls?: readonly AiToolCall[] | undefined;
      raw?: AiRawTurn | undefined;
    }
  /** The results of every call of the message before it, in its order. */
  | { role: 'tool'; results: readonly AiToolResult[] };

/**
 * A streamed chat turn (QC-208 頁間): the conversation so far, oldest first,
 * ending with the author's message or with tool results (QC-285). `context` is the work (its Markdown and
 * the target): long and the same for every turn of a conversation, so
 * Anthropic caches it (`cache_control`); the other providers get it at the
 * start of the first message (`opened`).
 */
/**
 * The context put before the first message, not in the system prompt: what
 * changes between turns (the time, the library, memories) must come after the
 * instructions and the tools, which are the same word for word, or the
 * provider's cache of them is never used (QC-289).
 */
export function opened(
  context: string,
  messages: readonly AiChatMessage[],
): readonly AiChatMessage[] {
  if (context === '') return messages;
  const [first, ...rest] = messages;
  return first?.role === 'user'
    ? [{ ...first, text: `${context}\n\n${first.text}` }, ...rest]
    : [{ role: 'user', text: context }, ...messages];
}

export interface AiChatRequest {
  model: string;
  system: string;
  context: string;
  messages: readonly AiChatMessage[];
  /**
   * A tool loop (QC-285): every call counts, an input that is not JSON is
   * handed on as `invalid`, and the schemas need not be strict (Anthropic takes
   * at most 20 strict tools), so the caller checks every input.
   */
  loop?: boolean | undefined;
  /**
   * The tools the model may call, or none; without `loop` only its first call counts. The
   * model decides whether to call one (`auto`): forced tool use is refused by some
   * models, and commands that must rewrite are sent without a tool instead.
   */
  tools?: readonly AiChatTool[] | undefined;
  /**
   * How long the model may think first (QC-289). Only sent to models that are
   * known to take it; left out, the provider's default counts.
   */
  effort?: AiEffort | undefined;
  maxOutputTokens: number;
  signal: AbortSignal;
}

/** The levels every provider with such a setting has. */
export type AiEffort = 'low' | 'medium' | 'high';

export interface AiChatTool {
  name: string;
  description: string;
  /** JSON Schema of the input: an object, and without `loop` every property required, no others. */
  schema: Record<string, unknown>;
}

export interface AiChatEvents {
  /** More reply text. */
  text: (delta: string) => void;
  /** The model started calling a tool (its input is still being written). */
  toolStarted: (name: string) => void;
}

export interface AiChatResult extends AiTextResult {
  /** The tool's input as the model wrote it (parsed JSON, not yet validated); null without a call. */
  toolInput: unknown;
  /** The tool it called; null without a call. */
  toolName: string | null;
  /** Every call, in order (QC-285). */
  calls: readonly AiToolCall[];
  raw: AiRawTurn;
}

/** The part of a result that comes from the calls. Without `loop` a bad input is the model's fault. */
export function callsOf(
  calls: readonly AiToolCall[],
  loop: boolean | undefined,
): Pick<AiChatResult, 'calls' | 'toolInput' | 'toolName'> {
  const first = calls[0];
  if (first?.invalid && loop !== true) {
    throw providerError('invalid_output', 'tool arguments are not JSON');
  }
  return { calls, toolInput: first?.input ?? null, toolName: first?.name ?? null };
}

/** The input of a call from its JSON text; no text is no arguments. */
export function parseCall(id: string, name: string, text: string): AiToolCall {
  if (text.trim() === '') return { id, name, input: {} };
  try {
    return { id, name, input: JSON.parse(text) as unknown };
  } catch {
    return { id, name, input: text, invalid: true };
  }
}

/** An answer without words or calls: no provider takes an empty one back. */
export const saidNothing = (m: Extract<AiChatMessage, { role: 'assistant' }>): boolean =>
  m.text.trim() === '' && (m.calls ?? []).length === 0;

/** `raw.items` when it can go back to `provider`. */
export const rawFor = (provider: AiProvider, raw: AiRawTurn | undefined): unknown =>
  raw?.provider === provider ? raw.items : undefined;

export interface AiWebSource {
  title: string;
  url: string;
  site: string;
}

export interface AiWebSearchRequest {
  model: string;
  query: string;
  maxOutputTokens: number;
  signal: AbortSignal;
}

export interface AiWebSearchResult extends AiTextResult {
  sources: AiWebSource[];
}

/** A file handed to a provider for later prompts (Gemini video, QC-023). */
export interface AiFileUpload {
  path: string;
  mimeType: string;
  displayName: string;
  signal: AbortSignal;
}

export interface AiUploadedFile {
  uri: string;
  mimeType: string;
}

/**
 * A cloud (or, later, local) AI provider. Adapters own every HTTP call and
 * translate failures into `ProviderError`; nothing else talks to providers.
 * The API key is passed per call and never kept by the adapter.
 */
export interface AIProvider {
  readonly id: AiProvider;
  generateText(request: AiTextRequest, apiKey: string, baseUrl?: string): Promise<AiTextResult>;
  /** A streamed chat turn with optional tools (QC-208 頁間). */
  streamChat?(
    request: AiChatRequest,
    apiKey: string,
    baseUrl: string | undefined,
    events: AiChatEvents,
  ): Promise<AiChatResult>;
  /** Isolated web search using the provider's native search tool (QC-288). */
  webSearch?(
    request: AiWebSearchRequest,
    apiKey: string,
    baseUrl?: string,
  ): Promise<AiWebSearchResult>;
  /** File upload for multimodal prompts. Only Gemini needs it (QC-023 implements it). */
  uploadFile?(file: AiFileUpload, apiKey: string): Promise<AiUploadedFile>;
  /**
   * Model ids the key can use: a free GET that sends no content (QC-054 New
   * API list, QC-057 connection test). See `fetchModelList`. `baseUrl` is the
   * stored New API Base URL; the other providers ignore it.
   */
  listModels?(apiKey: string, baseUrl?: string, timeoutMs?: number): Promise<string[]>;
}

const RETRYABLE: ReadonlySet<AiFailureCode> = new Set([
  'rate_limited',
  'timeout',
  'provider_unavailable',
]);

/** A classified provider failure. `message` must never contain request content or keys. */
export class ProviderError extends Error {
  readonly retryable: boolean;
  /** What the call used, when the provider said so before it failed (see `billed`). */
  usage?: { input_tokens: number; output_tokens: number };
  /** It never reached the provider. */
  unsent = false;

  constructor(
    readonly code: AiFailureCode,
    message: string,
    readonly status?: number,
    /** Untranslated technical detail (HTTP status, provider text), sanitized; null if none (QC-043). */
    readonly detail: string | null = null,
  ) {
    super(message);
    this.name = 'ProviderError';
    this.retryable = RETRYABLE.has(code);
  }
}

/** The answer cannot be used, but it was paid for. */
export function billed(
  err: ProviderError,
  usage: { input_tokens: number; output_tokens: number },
): ProviderError {
  err.usage = usage;
  return err;
}

const UNREACHED = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENETDOWN',
]);

/** The connection failed; says whether anything can have been sent. */
export function unavailable(cause: unknown): ProviderError {
  const err = providerError('provider_unavailable');
  for (let at = cause; at instanceof Error; at = at.cause)
    if ('code' in at && typeof at.code === 'string' && UNREACHED.has(at.code)) err.unsent = true;
  return err;
}

/** `detail` of the `invalid_output` for a chat turn whose tool input was cut off. */
export const TOOL_CUT_OFF = 'tool input was cut off';
/** `detail` of a refusal because the model behind a relay cannot use tools (QC-285). */
export const TOOLS_REFUSED = 'the model does not take tools';

/** Models that think count it in the output limit: a short answer needs this much more room. */
const THINKING_TOKENS = 8192;
/** A New API model is unknown, and many refuse a limit over 8,192. */
const RELAY_SAFE_LIMIT = 8192;
const ROOMY_MAX = 32_000;
const HARD_MAX = 64_000;

/**
 * The output limit to send for an answer of `answer` tokens (QC-266). Only
 * what is used is paid for; an answer cut off is a call wasted.
 */
export function outputLimit(
  provider: AiProvider,
  answer: number,
  thinking: number = THINKING_TOKENS,
): number {
  const cap = provider === 'new-api' ? RELAY_SAFE_LIMIT : ROOMY_MAX;
  return Math.max(answer, Math.min(answer + thinking, cap));
}

/** The limit for the one retry after an answer was cut off. */
export function retryLimit(limit: number): number {
  return Math.min(limit * 2, HARD_MAX);
}

/** Map an HTTP status from a provider to a failure code. */
export function codeForStatus(status: number): AiFailureCode {
  if (status === 401 || status === 403) return 'invalid_key';
  if (status === 429) return 'rate_limited';
  if (status === 408) return 'timeout';
  if (status >= 500) return 'provider_unavailable';
  if (status >= 400) return 'bad_request';
  return 'unknown';
}

const READABLE: Readonly<Record<AiFailureCode, string>> = {
  rate_limited: '供應商限流（429），稍後會自動重試',
  invalid_key: 'API 金鑰無效、已撤銷或沒有權限',
  missing_key: '尚未設定 API 金鑰',
  consent_required: '尚未確認這個供應商的使用告知',
  timeout: '請求逾時',
  content_blocked: '供應商拒絕或以安全理由攔截了這次內容',
  provider_unavailable: '供應商暫時無法使用',
  bad_request: '供應商拒絕了請求（模型名稱或參數有誤）',
  invalid_output: '供應商回傳的結構化結果無法解析',
  file_processing_failed: '供應商無法處理上傳的視頻檔',
  source_unavailable: '素材檔案不存在或無法讀取',
  nothing_to_add: '這次沒有能接的內容：文章可能已經寫完，或需要你先補充資料',
  credential_changed: '中轉站設定已變更，請手動重試',
  unknown: '未知錯誤',
};

/**
 * Build a ProviderError whose message is a fixed readable phrase plus a
 * short, sanitized provider detail. The detail is cut to 200 characters and
 * scrubbed of anything that looks like a key or bearer token.
 */
export function providerError(
  code: AiFailureCode,
  detail?: string,
  status?: number,
): ProviderError {
  const base = READABLE[code];
  const clean = detail === undefined ? '' : sanitizeDetail(detail);
  const statusPart = status === undefined ? '' : ` (HTTP ${String(status)})`;
  const technical = [status === undefined ? '' : `HTTP ${String(status)}`, clean]
    .filter((p) => p !== '')
    .join(': ');
  return new ProviderError(
    code,
    clean === '' ? `${base}${statusPart}` : `${base}${statusPart}：${clean}`,
    status,
    technical === '' ? null : technical,
  );
}

/**
 * 接著往下寫 wrote something, and the check took all of it out: the article is
 * not finished, there was nothing to write it from.
 */
export const nothingSupported = (): ProviderError =>
  new ProviderError(
    'nothing_to_add',
    'AI 寫的內容在文章裡都找不到依據，沒有寫入；先補一些事實再試',
    undefined,
    AI_NOTHING_SUPPORTED,
  );

/**
 * A memory the request was given was withdrawn before it was sent (QC-278). Not a
 * code of its own: installed phones refuse a whole list over a code they do not know.
 */
export const contextChanged = (): ProviderError =>
  new ProviderError(
    'bad_request',
    '記憶或內容剛剛更新了，請重新送出。',
    undefined,
    'Context changed before dispatch',
  );

export function sanitizeDetail(detail: string): string {
  return detail
    .replace(
      /(sk-[A-Za-z0-9_-]{6,}|AIza[A-Za-z0-9_-]{10,}|Bearer\s+\S+|x-api-key\S*|key=\S+)/gi,
      '[REDACTED]',
    )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

/** True when an error is an abort raised by our own AbortController. */
export function isAbort(err: unknown, signal: AbortSignal): boolean {
  return signal.aborted && err instanceof Error && /abort/i.test(`${err.name} ${err.message}`);
}
