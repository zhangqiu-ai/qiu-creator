import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fail, ok, streamed, type FakeReply } from '../../services/mac-server/test/fake-ai.js';
import type { Fault } from './types.js';

/**
 * A provider that costs nothing (OpenAI's wire format). It answers with what
 * the runner put in, so it can play a good bot, a bad one, or a broken
 * service. It is not a model: passing with it says the runner and the judging
 * work, never that the bot is good.
 */
export interface Asked {
  /** Everything the bot sent, as text. */
  text: string;
  /** Names of the tools offered, empty when there are none. */
  tools: string[];
  /** JSON Schema of the answer, when one is wanted. */
  schema: Record<string, unknown> | null;
  /** What the tools gave so far this turn, the first one first. */
  results: Record<string, unknown>[];
  /** What was said to it as the author, the oldest first. */
  said: string[];
  /** How often it used tools in this turn. */
  rounds: number;
}
export interface FakeAnswer {
  /** A JSON answer, or plain text. */
  json?: unknown;
  text?: string;
  /** Tools to call, after the text. */
  calls?: { name: string; input: Record<string, unknown> }[];
  /** Thinks this long first. */
  waitMs?: number;
  /** Breaks off in the middle of the words. */
  cut?: boolean;
  /** The provider does not answer. */
  down?: boolean;
}
export type Brain = (asked: Asked) => FakeAnswer;

function results(input: unknown): Record<string, unknown>[] {
  if (!Array.isArray(input)) return [];
  return (input as { type?: string; output?: string }[])
    .filter((i) => i.type === 'function_call_output')
    .map(({ output = '' }): Record<string, unknown> => {
      try {
        return JSON.parse(output) as Record<string, unknown>;
      } catch {
        return { error: output };
      }
    });
}

function said(input: unknown): string[] {
  if (!Array.isArray(input)) return typeof input === 'string' ? [input] : [];
  return (input as { role?: string; content?: unknown }[]).flatMap((i) =>
    i.role === 'user' && typeof i.content === 'string' ? [i.content] : [],
  );
}

/** Calls made at the same time are one round. */
function rounds(input: unknown): number {
  if (!Array.isArray(input)) return 0;
  const types = (input as { type?: string }[]).map((i) => i.type);
  return types.filter((t, i) => t === 'function_call_output' && types[i - 1] !== t).length;
}

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

export class FakeModel {
  calls = 0;
  brain: Brain = () => ({ text: '（假模型沒有準備答案）' });
  fault: Fault | null = null;
  private failed = 0;
  private server: http.Server | undefined;
  url = '';
  /** Between two pieces of a streamed answer; 0 sends them at once. */
  paceMs = 0;
  /** Characters in a piece. */
  piece = 12;

  /** Before each question. */
  reset(): void {
    this.calls = 0;
    this.failed = 0;
    this.fault = null;
  }

  async start(): Promise<void> {
    this.server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        if (req.method !== 'POST' || req.url !== '/v1/responses') {
          res.writeHead(404).end();
          return;
        }
        this.calls += 1;
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        const { reply, waitMs } = this.reply(body);
        void this.write(res, reply, waitMs);
      });
    });
    await new Promise<void>((done) => this.server?.listen(0, '127.0.0.1', done));
    this.url = `http://127.0.0.1:${String((this.server.address() as AddressInfo).port)}`;
  }

  private reply(body: Record<string, unknown>): { reply: FakeReply; waitMs: number } {
    const down = { reply: fail('openai', 503, 'overloaded'), waitMs: 0 };
    if (this.fault === 'provider_down') return down;
    if (this.fault === 'provider_hiccup' && this.failed === 0) {
      this.failed += 1;
      return down;
    }
    const format = (body['text'] as { format?: { schema?: Record<string, unknown> } } | undefined)
      ?.format;
    const tools = (body['tools'] as { name?: string }[] | undefined) ?? [];
    const answer = this.brain({
      text: JSON.stringify([body['instructions'], body['input']]),
      tools: tools.map((t) => t.name ?? ''),
      schema: format?.schema ?? null,
      results: results(body['input']),
      said: said(body['input']),
      rounds: rounds(body['input']),
    });
    if (answer.down === true) return down;
    const { waitMs = 0 } = answer;
    const text = answer.json === undefined ? (answer.text ?? '') : JSON.stringify(answer.json);
    const cut = answer.cut === true || this.fault === 'provider_slow_cut';
    if (body['stream'] === true)
      return {
        waitMs,
        reply: streamed('openai', {
          chunks: text.match(new RegExp(`[\\s\\S]{1,${String(this.piece)}}`, 'gu')) ?? [],
          ...(answer.calls === undefined ? {} : { calls: answer.calls }),
          cut,
        }),
      };
    const reply = ok('openai', cut ? text.slice(0, Math.floor(text.length / 2)) : text);
    if (cut)
      Object.assign(reply.body as object, {
        status: 'incomplete',
        incomplete_details: { reason: 'max_output_tokens' },
      });
    return { reply, waitMs };
  }

  private async write(res: http.ServerResponse, reply: FakeReply, waitMs: number): Promise<void> {
    const gone = (): boolean => res.destroyed;
    if (waitMs > 0) await pause(waitMs);
    if (gone()) return;
    if (reply.sse === undefined) {
      res.writeHead(reply.status ?? 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(reply.body ?? {}));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const frame of reply.sse) {
      if (this.paceMs > 0) await pause(this.paceMs);
      if (gone()) return;
      res.write(frame);
    }
    res.end();
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise<void>((done) => {
      if (this.server === undefined) done();
      else
        this.server.close(() => {
          done();
        });
    });
  }
}
