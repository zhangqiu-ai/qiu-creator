import http from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BudgetReached,
  createLedger,
  FIRST_ROUND_USD,
  LIMIT_USD,
  openLedger,
  type Ledger,
} from '../../../scripts/ai-budget/ledger.mjs';
import { metered, mostUsd, SEARCH_USD, usageOf } from '../../../scripts/ai-budget/meter.js';
import type { AIProvider } from '../src/ai/provider.js';
import { AnthropicProvider } from '../src/ai/providers/anthropic.js';
import { GeminiProvider, resetGeminiExplicitCaches } from '../src/ai/providers/gemini.js';
import { OpenAIProvider } from '../src/ai/providers/openai.js';
import { FakeAiServer, fail, ok, streamed } from './fake-ai.js';

/*
 * The money record shared by the Bot's and the memory's real-model tests
 * (QC-289, QC-282): the author agreed to US$10 for both. Too high is fine,
 * too low is not.
 */
const undo: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const f of undo.splice(0).reverse()) await f();
});

function fresh(limitUsd?: number): { file: string; ledger: Ledger } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-budget-test-'));
  undo.push(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const file = path.join(dir, 'ledger.sqlite');
  createLedger(file, limitUsd);
  const ledger = openLedger(file);
  undo.push(() => {
    ledger.close();
  });
  return { file, ledger };
}
const start = (ledger: Ledger, id: string, more: Partial<Parameters<Ledger['start']>[0]> = {}) => {
  ledger.start({ id, suite: 'bot', model: 'gpt-5-mini', round: 'first', capUsd: 10, ...more });
};

describe('the ledger', () => {
  it('keeps half for runs after fixes, for the Bot and the memory together', () => {
    const { ledger } = fresh();
    expect([LIMIT_USD, FIRST_ROUND_USD]).toEqual([10, 5]);
    start(ledger, 'bot');
    start(ledger, 'memory', { suite: 'memory' });
    start(ledger, 'again', { round: 'rerun' });
    ledger.settle(ledger.hold('bot', 'gpt-5-mini', 3), { usd: 3 });
    ledger.settle(ledger.hold('memory', 'gpt-5-mini', 1.9), { usd: 1.9 });
    expect(ledger.left('first')).toBeCloseTo(0.1, 6);
    expect(() => ledger.hold('memory', 'gpt-5-mini', 0.2)).toThrow(BudgetReached);
    expect(ledger.refused('memory')).toContain('只剩 US$0.1000');
    ledger.hold('again', 'gpt-5-mini', 5);
    expect(() => ledger.hold('again', 'gpt-5-mini', 0.2)).toThrow(BudgetReached);
  });

  it('counts a call whose cost never came back at the most it could cost', () => {
    const { ledger } = fresh();
    start(ledger, 'r');
    ledger.hold('r', 'gpt-5-mini', 0.25);
    expect(ledger.spentUsd()).toBe(0.25);
    const id = ledger.hold('r', 'gpt-5-mini', 0.25);
    ledger.settle(id, { usd: 0.01 });
    // Only once: a late second answer changes nothing.
    ledger.settle(id, { usd: 0 });
    expect(ledger.spentUsd()).toBeCloseTo(0.26, 6);
  });

  it('holds a run to its own cap', () => {
    const { ledger } = fresh();
    start(ledger, 'r', { capUsd: 0.5 });
    ledger.hold('r', 'gpt-5-mini', 0.4);
    expect(() => ledger.hold('r', 'gpt-5-mini', 0.2)).toThrow(BudgetReached);
  });

  it('is not made by accident, replaced, or made larger than agreed', () => {
    const { file } = fresh();
    expect(() => {
      createLedger(file);
    }).toThrow('already there');
    expect(() => {
      createLedger(`${file}.big`, 20);
    }).toThrow('US$10');
    expect(() => openLedger(`${file}.none`)).toThrow('找不到費用帳');
  });

  it('never lets runs side by side spend the same money', async () => {
    const { file, ledger } = fresh(2);
    start(ledger, 'r');
    const url = new URL('../../../scripts/ai-budget/ledger.mjs', import.meta.url).href;
    const code = `
      const { parentPort, workerData } = require('node:worker_threads');
      import(workerData.url).then(({ openLedger }) => {
        const l = openLedger(workerData.file);
        let n = 0;
        for (let i = 0; i < 40; i += 1) try { l.hold('r', 'gpt-5-mini', 0.03); n += 1; } catch {}
        l.close();
        parentPort.postMessage(n);
      });`;
    const held = await Promise.all(
      [1, 2, 3, 4].map(
        () =>
          new Promise<number>((done, bad) => {
            const w = new Worker(code, { eval: true, workerData: { url, file } });
            w.once('message', done);
            w.once('error', bad);
          }),
      ),
    );
    // The first round may use half of 2: 33 times 0.03.
    expect(held.reduce((a, b) => a + b, 0)).toBe(33);
    expect(ledger.spentUsd()).toBeCloseTo(0.99, 6);
  });

  it('knows what a turn costs from runs that ended', () => {
    const { ledger } = fresh();
    start(ledger, 'r');
    ledger.settle(ledger.hold('r', 'gpt-5-mini', 1), { usd: 0.2 });
    expect(ledger.perTurn('bot', 'gpt-5-mini')).toBeNull();
    ledger.finish('r', { turns: 10 });
    expect(ledger.perTurn('bot', 'gpt-5-mini')?.usd).toBeCloseTo(0.02, 6);
    expect(ledger.perTurn('memory', 'gpt-5-mini')).toBeNull();
  });
});

describe('the meter, through the real provider adapters', () => {
  const MODELS = {
    openai: 'gpt-5-mini',
    anthropic: 'claude-haiku-5-5',
    gemini: 'gemini-3.5-flash-lite',
  } as const;
  type Name = keyof typeof MODELS;
  async function setUp(name: Name) {
    const { ledger } = fresh();
    const fake = new FakeAiServer();
    await fake.start();
    undo.push(() => fake.stop());
    const url = fake.baseUrls()[name];
    start(ledger, 'r', { model: MODELS[name] });
    const plain = globalThis.fetch;
    undo.push(() => {
      globalThis.fetch = plain;
    });
    globalThis.fetch = metered(plain, {
      ledger,
      run: 'r',
      model: MODELS[name],
      origins: [new URL(url).origin],
    });
    const make: Record<Name, () => AIProvider> = {
      openai: () => new OpenAIProvider({ baseUrl: url, timeoutMs: 5_000 }),
      anthropic: () => new AnthropicProvider({ baseUrl: url, timeoutMs: 5_000 }),
      gemini: () => new GeminiProvider({ baseUrl: url, timeoutMs: 5_000 }),
    };
    return { ledger, fake, provider: make[name]() };
  }
  const request = (model: string) => ({
    model,
    system: '你是助手',
    prompt: '你好',
    maxOutputTokens: 1000,
    signal: new AbortController().signal,
  });
  const settled = (l: Ledger) => expect.poll(() => l.count('r', 'held')).toBe(0);

  it.each([
    ['openai', (1200 * 0.25 + 300 * 2) / 1e6],
    ['anthropic', (1200 * 0.1 + 300 * 0.5) / 1e6],
    ['gemini', (1200 * 0.3 + 300 * 2.5) / 1e6],
  ] as const)('%s: an answer costs what it says it used', async (name, usd) => {
    const { ledger, fake, provider } = await setUp(name);
    fake.script(name, ok(name, '好'), streamed(name, { chunks: ['好', '的'] }));
    await provider.generateText(request(MODELS[name]), 'fake-key');
    await settled(ledger);
    expect(ledger.spentUsd()).toBeCloseTo(usd, 5);
    await provider.streamChat?.(
      {
        model: MODELS[name],
        system: '你是助手',
        context: '',
        maxOutputTokens: 1000,
        signal: new AbortController().signal,
        messages: [{ role: 'user', text: '你好' }],
      },
      'fake-key',
      undefined,
      { text: () => undefined, toolStarted: () => undefined },
    );
    await settled(ledger);
    expect(ledger.count('r', 'paid')).toBe(2);
    expect(ledger.spentUsd()).toBeCloseTo(usd * 2, 4);
  });

  it('counts every failed try, and sends nothing once the money is gone', async () => {
    const { ledger, fake, provider } = await setUp('openai');
    fake.script('openai', fail('openai', 503), fail('openai', 429));
    const go = () => provider.generateText(request('gpt-5-mini'), 'fake-key');
    await expect(go()).rejects.toThrow();
    await expect(go()).rejects.toThrow();
    expect(ledger.count('r', 'failed')).toBe(2);
    expect(ledger.spentUsd()).toBeGreaterThan(0);
    ledger.hold('r', 'gpt-5-mini', ledger.left('first'));
    const before = fake.seen.length;
    await expect(go()).rejects.toThrow();
    expect(fake.seen.length).toBe(before);
    expect(ledger.refused('r')).not.toBeNull();
  });

  it('times each call', async () => {
    const { ledger, provider } = await setUp('openai');
    await provider.generateText(request('gpt-5-mini'), 'fake-key');
    await settled(ledger);
    const [call] = ledger.calls('r');
    expect(call).toMatchObject({ state: 'paid', input: 1200, output: 300, cached: null });
    expect(call?.ms).toBeGreaterThanOrEqual(call?.firstMs ?? Infinity);
  });

  it('keeps a ledger from before calls were timed', () => {
    const { file, ledger } = fresh();
    start(ledger, 'r');
    ledger.settle(ledger.hold('r', 'gpt-5-mini', 0.1), { usd: 0.05 });
    const old = new DatabaseSync(file);
    for (const c of ['ms', 'first_ms', 'cached_tokens'])
      old.exec(`ALTER TABLE calls DROP COLUMN ${c}`);
    old.close();
    const again = openLedger(file);
    undo.push(() => {
      again.close();
    });
    expect(again.spentUsd()).toBe(0.05);
    expect(again.calls('r')).toEqual([
      {
        state: 'paid',
        usd: 0.05,
        input: null,
        output: null,
        cached: null,
        ms: null,
        firstMs: null,
        note: null,
      },
    ]);
  });

  it('keeps an answer without usage held in full, and says what came instead', async () => {
    const { ledger, fake, provider } = await setUp('gemini');
    fake.script('gemini', {
      sse: ['data: {"error":{"code":500,"message":"Internal error","status":"INTERNAL"}}\n\n'],
    });
    await expect(
      provider.generateText(request('gemini-3.5-flash-lite'), 'fake-key'),
    ).rejects.toThrow();
    await expect.poll(() => ledger.calls('r')[0]?.note ?? '').toContain('Internal error');
    expect(ledger.calls('r')[0]?.state).toBe('held');
    expect(ledger.spentUsd()).toBeGreaterThan(0);
  });

  it('says why a call got no answer at all, and keeps it held', async () => {
    const { ledger, fake, provider } = await setUp('gemini');
    await fake.stop();
    await expect(
      provider.generateText(request('gemini-3.5-flash-lite'), 'fake-key'),
    ).rejects.toThrow();
    const [call] = ledger.calls('r');
    expect(call?.state).toBe('held');
    expect(call?.note).toMatch(/沒有收到回應：.*fetch failed.*ECONNREFUSED/u);
  });

  it('lets no other model, endpoint or unbounded request through', () => {
    const url = (p: string) => new URL(`https://api.openai.com/v1/${p}`);
    const body = (b: object) =>
      JSON.stringify({ model: 'gpt-5-mini', max_output_tokens: 100, ...b });
    expect(() => mostUsd(url('responses'), body({ model: 'gpt-5.5' }), 'gpt-5-mini')).toThrow(
      '只准',
    );
    expect(() => mostUsd(url('images/generations'), body({}), 'gpt-5-mini')).toThrow('端點');
    expect(() =>
      mostUsd(url('responses'), body({ max_output_tokens: undefined }), 'gpt-5-mini'),
    ).toThrow('上限');
    expect(() => mostUsd(url('responses'), body({ model: 'new' }), 'new')).toThrow('價格');
  });

  it('counts web searches on top of tokens', () => {
    const url = new URL('https://api.openai.com/v1/responses');
    const plain = { model: 'gpt-5-mini', max_output_tokens: 100 };
    const most = (tools: object[]) =>
      mostUsd(url, JSON.stringify({ ...plain, tools }), 'gpt-5-mini');
    expect(most([{ type: 'web_search' }]) - most([])).toBeGreaterThan(4.9 * SEARCH_USD);
    expect(
      usageOf(
        JSON.stringify({
          output: [{ type: 'web_search_call' }, { type: 'web_search_call' }, { type: 'message' }],
          usage: { input_tokens: 5, output_tokens: 6 },
        }),
      ),
    ).toEqual({ input: 5, output: 6, searches: 2, cached: null });
    expect(
      usageOf(
        JSON.stringify({
          candidates: [{ groundingMetadata: { webSearchQueries: ['小红书 标题'] } }],
          usageMetadata: {
            promptTokenCount: 5,
            candidatesTokenCount: 6,
            thoughtsTokenCount: 1,
            cachedContentTokenCount: 4,
          },
        }),
      ),
    ).toEqual({ input: 5, output: 7, searches: 1, cached: 4 });
    expect(usageOf('<html>')).toBeNull();
  });

  it('meters Gemini explicit context cache creation and passes free cache listing through', async () => {
    const cacheUrl = new URL('https://generativelanguage.googleapis.com/v1beta/cachedContents');
    const createBody = JSON.stringify({
      model: 'models/gemini-3.8-flash',
      displayName: 'qc-bot-test',
      systemInstruction: { parts: [{ text: '你是助手' }] },
      ttl: '3600s',
    });
    expect(mostUsd(cacheUrl, createBody, 'gemini-3.8-flash')).toBeGreaterThan(0);
    expect(() => mostUsd(cacheUrl, createBody, 'gemini-3.5-flash-lite')).toThrow('只准');
    expect(() =>
      mostUsd(
        cacheUrl,
        JSON.stringify({ model: 'models/gemini-3.8-flash', ttl: '999999s' }),
        'gemini-3.8-flash',
      ),
    ).toThrow('快取時效');
    expect(
      usageOf(
        JSON.stringify({
          name: 'cachedContents/cache-1',
          model: 'models/gemini-3.8-flash',
          usageMetadata: { totalTokenCount: 5000 },
        }),
      ),
    ).toEqual({ input: 5000, output: 0, searches: 0, cached: null });

    const { ledger } = fresh();
    let listCalls = 0;
    let createCalls = 0;
    let streamCalls = 0;
    let createStatus = 200;
    let streamStatusOnce: number | null = null;
    const seenStreamBodies: Record<string, unknown>[] = [];
    const storedCaches: {
      name: string;
      model: string;
      displayName: string;
      expireTime: string;
    }[] = [];

    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
        const raw = Buffer.concat(chunks).toString('utf8');
        const json = raw === '' ? {} : (JSON.parse(raw) as Record<string, unknown>);
        if (req.method === 'GET' && reqUrl.pathname.endsWith('/cachedContents')) {
          listCalls += 1;
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ cachedContents: storedCaches }));
          return;
        }
        if (req.method === 'POST' && reqUrl.pathname.endsWith('/cachedContents')) {
          createCalls += 1;
          if (createStatus !== 200) {
            res.writeHead(createStatus, { 'content-type': 'application/json' });
            res.end(
              JSON.stringify({
                error: {
                  code: createStatus,
                  message:
                    'CachedContent total_token_count is less than min_total_token_count 4096',
                  status: 'INVALID_ARGUMENT',
                },
              }),
            );
            return;
          }
          const expireTime = new Date(Date.now() + 3600_000).toISOString();
          const entry = {
            name: `cachedContents/c-${String(createCalls)}`,
            model: typeof json['model'] === 'string' ? json['model'] : '',
            displayName: typeof json['displayName'] === 'string' ? json['displayName'] : '',
            expireTime,
          };
          storedCaches.push(entry);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              ...entry,
              usageMetadata: { totalTokenCount: 5000 },
            }),
          );
          return;
        }
        if (req.method === 'POST' && /:streamGenerateContent$/u.test(reqUrl.pathname)) {
          streamCalls += 1;
          seenStreamBodies.push(json);
          if (streamStatusOnce !== null) {
            const code = streamStatusOnce;
            streamStatusOnce = null;
            res.writeHead(code, { 'content-type': 'application/json' });
            res.end(
              JSON.stringify({
                error: { code, message: 'CachedContent not found', status: 'NOT_FOUND' },
              }),
            );
            return;
          }
          const sse = streamed('gemini', { chunks: ['好'] }).sse ?? [];
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          for (const frame of sse) res.write(frame);
          res.end();
          return;
        }
        res.writeHead(404).end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    undo.push(
      () =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => {
            resolve();
          });
        }),
    );
    resetGeminiExplicitCaches();
    undo.push(() => {
      resetGeminiExplicitCaches();
    });

    const baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    start(ledger, 'cache-run', { model: 'gemini-3.8-flash' });
    const plain = globalThis.fetch;
    undo.push(() => {
      globalThis.fetch = plain;
    });
    globalThis.fetch = metered(plain, {
      ledger,
      run: 'cache-run',
      model: 'gemini-3.8-flash',
      origins: [new URL(baseUrl).origin],
    });

    const provider = new GeminiProvider({ baseUrl, timeoutMs: 5_000 });
    const tools = [{ name: 'works_find', description: '查作品', schema: { type: 'object' } }];
    const callLoop = (model: string, system = '固定系統指示') =>
      provider.streamChat(
        {
          model,
          loop: true,
          system,
          context: '動態現況',
          tools,
          maxOutputTokens: 1000,
          signal: new AbortController().signal,
          messages: [{ role: 'user', text: '今天發了幾件' }],
        },
        'fake-gemini-key',
        undefined,
        { text: () => undefined, toolStarted: () => undefined },
      );

    // 1) First turn creates explicit cache and omits systemInstruction/tools/toolConfig from stream body.
    await callLoop('gemini-3.8-flash');
    expect([listCalls, createCalls, streamCalls]).toEqual([1, 1, 1]);
    expect(seenStreamBodies[0]).toHaveProperty('cachedContent', 'cachedContents/c-1');
    expect(seenStreamBodies[0]).not.toHaveProperty('systemInstruction');
    expect(seenStreamBodies[0]).not.toHaveProperty('tools');
    expect(seenStreamBodies[0]).not.toHaveProperty('toolConfig');

    // 2) Second turn in-process hits Map directly (0 list, 0 create).
    await callLoop('gemini-3.8-flash');
    expect([listCalls, createCalls, streamCalls]).toEqual([1, 1, 2]);

    // 3) Cross-process simulation: clearing in-process Map reuses remote cache via caches.list().
    resetGeminiExplicitCaches();
    await callLoop('gemini-3.8-flash');
    expect([listCalls, createCalls, streamCalls]).toEqual([2, 1, 3]);
    expect(seenStreamBodies[2]).toHaveProperty('cachedContent', 'cachedContents/c-1');

    // 4) Expired/404 cache during generateContentStream evicts and seamlessly retries inline.
    streamStatusOnce = 404;
    await callLoop('gemini-3.8-flash');
    expect(streamCalls).toBe(5);
    expect(seenStreamBodies[4]).not.toHaveProperty('cachedContent');
    expect(seenStreamBodies[4]).toHaveProperty('systemInstruction');
    expect(seenStreamBodies[4]).toHaveProperty('tools');

    // 5) 400 on caches.create (e.g. < 4,096 tokens) seamlessly falls back inline and remembers.
    createStatus = 400;
    await callLoop('gemini-3.8-flash', '太短的首頁指示');
    await callLoop('gemini-3.8-flash', '太短的首頁指示');
    expect(seenStreamBodies.at(-1)).toHaveProperty('systemInstruction');
    expect(seenStreamBodies.at(-1)).toHaveProperty('tools');

    await expect.poll(() => ledger.count('cache-run', 'held')).toBe(0);
    const cacheCall = ledger.calls('cache-run').find((c) => c.note === '建立快取');
    // 5,000 tokens on gemini-3.8-flash ($0.75 input + $1.00/h storage) = $0.00875.
    expect(cacheCall).toMatchObject({ state: 'paid', input: 5000, output: 0 });
    expect(cacheCall?.usd).toBeCloseTo((5000 * (0.75 + 1)) / 1e6, 6);

    // 6) Gemini 4 uses implicit caching only: never hits /cachedContents.
    globalThis.fetch = plain;
    const beforeLists = listCalls;
    const beforeCreates = createCalls;
    await callLoop('gemini-4-hydrogen');
    expect([listCalls, createCalls]).toEqual([beforeLists, beforeCreates]);
  });
});
