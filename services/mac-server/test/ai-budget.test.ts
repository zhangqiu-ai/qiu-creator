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
import { GeminiProvider } from '../src/ai/providers/gemini.js';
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
});
