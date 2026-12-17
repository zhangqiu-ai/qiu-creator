import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiProvider } from '@qiu-creator/contracts';
import { AnthropicProvider } from '../src/ai/providers/anthropic.js';
import { GeminiProvider } from '../src/ai/providers/gemini.js';
import { NewApiProvider, OpenAIProvider } from '../src/ai/providers/openai.js';
import {
  TOOLS_REFUSED,
  type AiChatMessage,
  type AiChatRequest,
  type AiChatResult,
} from '../src/ai/provider.js';
import { fail, FakeAiServer, streamed } from './fake-ai.js';

/** QC-285: a whole tool loop in each provider's format. */
const PROVIDERS = ['anthropic', 'openai', 'gemini', 'new-api'] as const;
const tool = (name: string) => ({
  name,
  description: name,
  schema: { properties: { q: { type: 'string' } }, additionalProperties: false },
});

let fake: FakeAiServer;
beforeEach(async () => {
  fake = new FakeAiServer();
  await fake.start();
});
afterEach(() => fake.stop());

function ask(
  provider: AiProvider,
  messages: readonly AiChatMessage[],
  extra: Partial<AiChatRequest> = {},
  started: string[] = [],
): Promise<AiChatResult> {
  const baseUrl = fake.baseUrls()[provider];
  const adapter = {
    anthropic: () => new AnthropicProvider({ baseUrl, timeoutMs: 5000 }),
    openai: () => new OpenAIProvider({ baseUrl, timeoutMs: 5000 }),
    gemini: () => new GeminiProvider({ baseUrl, timeoutMs: 5000 }),
    'new-api': () => new NewApiProvider({ baseUrl, timeoutMs: 5000 }),
  }[provider]();
  return adapter.streamChat(
    {
      model: 'a-model',
      system: 'S',
      context: 'C',
      messages,
      tools: [tool('works_find'), tool('time_now')],
      loop: true,
      maxOutputTokens: 1000,
      signal: new AbortController().signal,
      ...extra,
    },
    'key',
    baseUrl,
    {
      text: () => undefined,
      toolStarted: (name) => {
        started.push(name);
      },
    },
  );
}

const asked: AiChatMessage = { role: 'user', text: 'How many today?' };
const twoCalls = {
  chunks: ['Let me look.'],
  reasoning: 'think',
  calls: [
    { name: 'works_find', input: { q: 'a' }, id: 'id_a' },
    { name: 'time_now', input: {}, id: 'id_b' },
  ],
};

describe.each(PROVIDERS)('%s tool loop', (provider) => {
  it('reads every call and sends the answer back as it came, then the results', async () => {
    const started: string[] = [];
    fake.script(
      provider,
      streamed(provider, twoCalls),
      streamed(provider, { chunks: ['Three.'], reasoning: 'done' }),
    );
    const first = await ask(provider, [asked], {}, started);
    expect(first.calls).toEqual([
      { id: 'id_a', name: 'works_find', input: { q: 'a' } },
      { id: 'id_b', name: 'time_now', input: {} },
    ]);
    expect(started).toEqual(['works_find', 'time_now']);
    expect(first.text).toBe('Let me look.');
    // What is kept between steps is JSON: a restart must not lose the signatures.
    const raw = JSON.parse(JSON.stringify(first.raw)) as typeof first.raw;
    const second = await ask(provider, [
      asked,
      { role: 'assistant', text: first.text, calls: first.calls, raw },
      {
        role: 'tool',
        results: [
          { id: 'id_a', name: 'works_find', content: '{"total":3}', failed: false },
          { id: 'id_b', name: 'time_now', content: 'no clock', failed: true },
        ],
      },
    ]);
    expect(second).toMatchObject({ text: 'Three.', calls: [], toolInput: null });
    expect(JSON.stringify(fake.for(provider)[1]?.body)).toContain(
      provider === 'openai' ? 'sealed:think' : 'sig:think',
    );
    expect(replay(provider, fake.for(provider)[1]?.body ?? {})).toMatchSnapshot();
  });

  it('gives an answer of another provider back as text and calls', async () => {
    fake.script(provider, streamed(provider, { chunks: ['ok'] }));
    await ask(provider, [
      asked,
      {
        role: 'assistant',
        text: 'Let me look.',
        calls: [{ id: 'x1', name: 'works_find', input: { q: 'a' } }],
        raw: { provider: provider === 'openai' ? 'gemini' : 'openai', items: ['foreign'] },
      },
      {
        role: 'tool',
        results: [{ id: 'x1', name: 'works_find', content: '{}', failed: false }],
      },
    ]);
    const body = JSON.stringify(fake.for(provider)[0]?.body);
    expect(body).not.toContain('foreign');
    expect(replay(provider, fake.for(provider)[0]?.body ?? {})).toMatchSnapshot();
  });
});

/** The messages of a request, without what is not about them. */
function replay(provider: AiProvider, body: Record<string, unknown>): unknown {
  const all = (body.messages ?? body.input ?? body.contents) as unknown[];
  return provider === 'new-api' ? all.slice(1) : all;
}

describe('what a model gets wrong', () => {
  it.each(['openai', 'new-api'] as const)(
    '%s: arguments that are not JSON are handed on in a loop, and an error without one',
    async (provider) => {
      const broken = { chunks: [], calls: [{ name: 'works_find', args: '{"q":' }] };
      fake.script(provider, streamed(provider, broken), streamed(provider, broken));
      const result = await ask(provider, [asked]);
      expect(result.calls).toMatchObject([{ name: 'works_find', input: '{"q":', invalid: true }]);
      await expect(ask(provider, [asked], { loop: false })).rejects.toMatchObject({
        code: 'invalid_output',
      });
    },
  );

  it('gives Gemini calls without an id one of ours, and does not send it', async () => {
    const call = { name: 'time_now', input: {} };
    fake.script(
      'gemini',
      streamed('gemini', { chunks: [], calls: [call, call] }),
      streamed('gemini', { chunks: ['ok'] }),
    );
    const { calls, raw } = await ask('gemini', [asked]);
    expect(new Set(calls.map((c) => c.id)).size).toBe(2);
    await ask('gemini', [
      asked,
      { role: 'assistant', text: '', calls, raw },
      {
        role: 'tool',
        results: calls.map(({ id, name }) => ({ id, name, content: '1', failed: false })),
      },
    ]);
    expect(JSON.stringify(fake.for('gemini')[1]?.body)).not.toContain('own_');
  });

  it('says so when the model behind a relay does not take tools', async () => {
    fake.script('new-api', fail('new-api', 400, 'this model does not support tools'));
    await expect(ask('new-api', [asked])).rejects.toMatchObject({
      detail: expect.stringContaining(TOOLS_REFUSED) as string,
    });
  });

  it('keeps strict tools outside a loop', async () => {
    for (const provider of ['anthropic', 'openai', 'new-api'] as const) {
      fake.script(
        provider,
        streamed(provider, { chunks: ['a'] }),
        streamed(provider, { chunks: ['a'] }),
      );
      await ask(provider, [asked], { loop: false });
      await ask(provider, [asked]);
      const [single, loop] = fake.for(provider).map((r) => JSON.stringify(r.body.tools));
      expect(single).toContain('"strict":true');
      expect(loop).not.toContain('"strict":true');
    }
  });
});
