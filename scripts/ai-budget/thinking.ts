/**
 * Sends every request with one level of thinking, whatever the service asked
 * for, so levels can be compared without changing the product (QC-289). Goes
 * under the meter: the meter sees the request as the service made it, and the
 * answer's own usage, thinking included, is what is paid for.
 */
export const THINKING = ['low', 'medium', 'high'] as const;
export type Thinking = (typeof THINKING)[number];
export const isThinking = (v: unknown): v is Thinking => THINKING.some((t) => t === v);

type Json = Record<string, unknown>;
const object = (v: unknown): Json => (typeof v === 'object' && v !== null ? (v as Json) : {});

/** The body with the level in the provider's own words; null when it has none here. */
export function withThinking(url: URL, body: string, level: Thinking): string | null {
  const sent = object(JSON.parse(body));
  if (/:(?:stream)?generateContent$/iu.test(url.pathname)) {
    const config = object(sent['generationConfig']);
    // A budget in tokens and a level cannot both be sent.
    const kept = Object.entries(object(config['thinkingConfig'])).filter(
      ([k]) => k !== 'thinkingBudget',
    );
    const thinkingConfig = { ...Object.fromEntries(kept), thinkingLevel: level.toUpperCase() };
    return JSON.stringify({ ...sent, generationConfig: { ...config, thinkingConfig } });
  }
  if (url.pathname.endsWith('/responses'))
    return JSON.stringify({ ...sent, reasoning: { ...object(sent['reasoning']), effort: level } });
  return null;
}

export function thinkingAs(send: typeof fetch, level: Thinking): typeof fetch {
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (typeof init?.body !== 'string') return send(input, init);
    const body = withThinking(url, init.body, level);
    if (body === null) throw new Error(`這個供應商還不能指定思考程度：${url.hostname}`);
    const headers = new Headers(init.headers);
    headers.delete('content-length');
    return send(input, { ...init, headers, body });
  };
}
