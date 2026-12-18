import { AI_PRICE_TABLE, costUsd, type AiModelPrice } from '../../packages/contracts/src/index.js';
import type { Ledger } from './ledger.mjs';

/**
 * Puts every request to a model provider on the ledger, from inside the
 * process that sends it: retries, failures and calls the service's own usage
 * page leaves out are all counted. A request that could pass the limit is
 * never sent. Reads the address, the body and the answer's usage; never the
 * headers, where the key is.
 */
export interface MeterOptions {
  ledger: Ledger;
  run: string;
  /** The only models this run may call. */
  model: string;
  /** Origins that cost money; everything else passes through untouched. */
  origins?: readonly string[];
}

export const PROVIDER_ORIGINS = [
  'https://api.openai.com',
  'https://api.anthropic.com',
  'https://generativelanguage.googleapis.com',
] as const;

/**
 * Web search is billed per search on top of tokens, and only known afterwards.
 * Reference price, the dearest of the three providers; not checked against a bill.
 */
export const SEARCH_USD = 0.014;
const SEARCHES_HELD = 5;
/** Gemini explicit context cache storage ceiling per 1M tokens per hour (Flash: $1.00, Pro: $4.50). */
const storagePerMtokHour = (price: AiModelPrice): number => (price.input_per_mtok <= 1 ? 1 : 4.5);

type Json = Record<string, unknown>;
const object = (v: unknown): Json => (typeof v === 'object' && v !== null ? (v as Json) : {});
const number = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Hours of storage a Gemini `/cachedContents` write asks for (defaults to 1h, max 24h). */
function cacheHours(sent: Json): number {
  const ttl = sent['ttl'];
  if (ttl !== undefined) {
    const match = typeof ttl === 'string' ? /^(\d+(?:\.\d+)?)s$/u.exec(ttl) : null;
    const seconds = match === null ? Number.NaN : Number(match[1]);
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 86_400) {
      throw new Error('快取時效不明或超過上限，算不出最高費用');
    }
    return Math.max(1, Math.ceil(seconds / 3600));
  }
  if (sent['expireTime'] !== undefined) {
    const ms =
      typeof sent['expireTime'] === 'string' ? Date.parse(sent['expireTime']) - Date.now() : NaN;
    if (!Number.isFinite(ms) || ms <= 0 || ms > 86_400_000) {
      throw new Error('快取到期時間不明或超過上限，算不出最高費用');
    }
    return Math.max(1, Math.ceil(ms / 3_600_000));
  }
  return 1;
}

export interface Usage {
  input: number;
  output: number;
  searches: number;
  /** Part of `input` the provider had cached; null when it does not say. Paid here as if it had not. */
  cached: number | null;
}

/** What a request may cost at most; throws when that cannot be told. */
export function mostUsd(url: URL, body: string, model: string): number {
  const gemini = /\/models\/([^/:]+):(?:generateContent|streamGenerateContent)$/u.exec(
    url.pathname,
  );
  const cacheCreate = /\/cachedContents$/u.test(url.pathname);
  if (gemini === null && !cacheCreate && !/\/(?:responses|messages)$/u.test(url.pathname))
    throw new Error(`不計費的端點不放行：${url.pathname}`);
  const sent = object(JSON.parse(body));
  const rawNamed = gemini?.[1] ?? sent['model'];
  const named = typeof rawNamed === 'string' ? rawNamed.replace(/^models\//u, '') : rawNamed;
  if (named !== model) throw new Error(`只准呼叫 ${model}，要求的是 ${String(named)}`);
  const price = Object.hasOwn(AI_PRICE_TABLE, model) ? AI_PRICE_TABLE[model] : undefined;
  if (price === undefined) throw new Error(`沒有 ${model} 的價格`);
  // Half a token per byte is above what Chinese, English or JSON take.
  const input = Math.ceil(Buffer.byteLength(body) / 2) + 500;
  if (cacheCreate) {
    const hours = cacheHours(sent);
    return costUsd(price, input, 0) + (input * storagePerMtokHour(price) * hours) / 1_000_000;
  }
  const output =
    number(sent['max_output_tokens']) ||
    number(sent['max_tokens']) ||
    number(object(sent['generationConfig'])['maxOutputTokens']);
  if (output === 0) throw new Error('請求沒有寫輸出上限，算不出最高費用');
  const searches = /"(?:google_?search|web_search\w*)"/iu.test(JSON.stringify(sent['tools'] ?? ''))
    ? SEARCHES_HELD
    : 0;
  // A cache write costs up to twice the input price.
  return costUsd(price, input * 2, output) + searches * SEARCH_USD;
}

/** Token counts in an answer, whole or streamed; null when it has none. */
export function usageOf(text: string): Usage | null {
  const parts = /^\s*(?:event|data|id|:)/u.test(text)
    ? text
        .split(/\r?\n/u)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
    : [text];
  let found = false;
  const u: Usage = { input: 0, output: 0, searches: 0, cached: null };
  for (const part of parts) {
    let json: Json;
    try {
      json = object(JSON.parse(part));
    } catch {
      continue;
    }
    for (const at of [json, object(json['response']), object(json['message'])]) {
      const usage = object(at['usage']);
      const meta = object(at['usageMetadata']);
      if (Object.keys(usage).length + Object.keys(meta).length > 0) found = true;
      // Streams repeat running totals: the largest is the last.
      // `CachedContent` responses report only `usageMetadata.totalTokenCount` (no `promptTokenCount`).
      const cacheOnlyTokens =
        meta['promptTokenCount'] === undefined && meta['candidatesTokenCount'] === undefined
          ? number(meta['totalTokenCount'])
          : 0;
      u.input = Math.max(
        u.input,
        number(usage['input_tokens']) +
          2 * number(usage['cache_creation_input_tokens']) +
          number(usage['cache_read_input_tokens']),
        number(meta['promptTokenCount']) + number(meta['toolUsePromptTokenCount']),
        cacheOnlyTokens,
      );
      u.output = Math.max(
        u.output,
        number(usage['output_tokens']),
        number(meta['candidatesTokenCount']) + number(meta['thoughtsTokenCount']),
      );
      for (const part of [
        usage['cache_read_input_tokens'],
        object(usage['input_tokens_details'])['cached_tokens'],
        meta['cachedContentTokenCount'],
      ])
        if (typeof part === 'number') u.cached = Math.max(u.cached ?? 0, part);
      const outputs = Array.isArray(at['output']) ? at['output'] : [];
      const candidates = Array.isArray(at['candidates']) ? at['candidates'] : [];
      const queries = candidates.flatMap((c) => {
        const list = object(object(c)['groundingMetadata'])['webSearchQueries'];
        return Array.isArray(list) ? (list as unknown[]) : [];
      });
      u.searches = Math.max(
        u.searches,
        number(object(usage['server_tool_use'])['web_search_requests']),
        outputs.filter((o) => object(o)['type'] === 'web_search_call').length,
        queries.length,
      );
    }
  }
  return found && u.input > 0 ? u : null;
}

/** The error and what is under it (`fetch failed` says little; its cause says more). */
function failure(err: unknown): string {
  const parts: string[] = [];
  for (let e: unknown = err, n = 0; e !== undefined && e !== null && n < 4; n += 1) {
    const { name, message, code, cause } = e as {
      name?: unknown;
      message?: unknown;
      code?: unknown;
      cause?: unknown;
    };
    parts.push([name, code, message].filter((p) => typeof p === 'string').join(' '));
    e = cause;
  }
  return parts.join(' ← ').slice(0, 400);
}

async function readAll(
  response: Response,
  since: () => number,
): Promise<{ text: string; firstMs: number | null }> {
  const decoder = new TextDecoder();
  let text = '';
  let firstMs: number | null = null;
  if (response.body !== null)
    for await (const piece of response.body as unknown as AsyncIterable<Uint8Array>) {
      firstMs ??= since();
      text += decoder.decode(piece, { stream: true });
    }
  return { text: text + decoder.decode(), firstMs };
}

export function metered(send: typeof fetch, options: MeterOptions): typeof fetch {
  const { ledger, run, model } = options;
  const origins = new Set<string>(options.origins ?? PROVIDER_ORIGINS);
  return async (input, init) => {
    const request = input instanceof Request ? input : null;
    const url = new URL(input instanceof Request ? input.url : input);
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
    // Listing models or cached contents is free.
    if (!origins.has(url.origin) || method === 'GET') return send(input, init);
    const cacheCreate = /\/cachedContents$/u.test(url.pathname);
    const body =
      typeof init?.body === 'string'
        ? init.body
        : request !== null && init?.body == null
          ? await request.clone().text()
          : null;
    if (body === null) throw new Error('看不到請求內容，算不出最高費用');
    const most = mostUsd(url, body, model);
    const id = ledger.hold(run, model, most);
    // A rejected promise leaves the whole amount held: it may have been billed.
    const started = performance.now();
    const since = (): number => Math.round(performance.now() - started);
    let response: Response;
    try {
      response = await send(input, init);
    } catch (err) {
      // No answer at all, not even its status: it may still have been billed.
      ledger.note(id, `沒有收到回應：${failure(err)}`, since(), null);
      throw err;
    }
    if (!response.ok) {
      // Turned away: not billed as far as providers say, counted for what was sent.
      const price = AI_PRICE_TABLE[model];
      const input_tokens = Math.ceil(Buffer.byteLength(body) / 2);
      ledger.settle(id, {
        usd: price === undefined ? most : Math.min(most, costUsd(price, input_tokens, 0)),
        state: 'failed',
        input: input_tokens,
        output: 0,
        note: `HTTP ${String(response.status)}`,
        ms: since(),
      });
      return response;
    }
    void readAll(response.clone(), since)
      .then(({ text, firstMs }) => {
        const used = usageOf(text);
        const price = AI_PRICE_TABLE[model];
        if (used === null || price === undefined) {
          // Still held in full; say what came instead (an error in the stream, a cut).
          ledger.note(id, `沒有用量，回應開頭：${text.slice(0, 400)}`, since(), firstMs);
          return;
        }
        const storageUsd = cacheCreate
          ? (used.input * storagePerMtokHour(price) * cacheHours(object(JSON.parse(body)))) /
            1_000_000
          : 0;
        ledger.settle(id, {
          usd: costUsd(price, used.input, used.output) + storageUsd + used.searches * SEARCH_USD,
          input: used.input,
          output: used.output,
          cached: used.cached,
          ms: since(),
          firstMs,
          note: cacheCreate
            ? '建立快取'
            : used.searches > 0
              ? `${String(used.searches)} 次搜尋`
              : null,
        });
      })
      // Cut off on the way: the amount stays held.
      .catch((err: unknown) => {
        ledger.note(id, `回應讀到一半中斷：${String(err).slice(0, 300)}`, since(), null);
      });
    return response;
  };
}
