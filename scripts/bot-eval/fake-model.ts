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
}
export interface FakeAnswer {
  /** A JSON answer, or plain text. */
  json?: unknown;
  text?: string;
  /** Tools to call, after the text. */
  calls?: { name: string; input: Record<string, unknown> }[];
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

export class FakeModel {
  calls = 0;
  brain: Brain = () => ({ text: '（假模型沒有準備答案）' });
  fault: Fault | null = null;
  private failed = 0;
  private server: http.Server | undefined;
  url = '';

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
        this.write(res, this.reply(body));
      });
    });
    await new Promise<void>((done) => this.server?.listen(0, '127.0.0.1', done));
    this.url = `http://127.0.0.1:${String((this.server.address() as AddressInfo).port)}`;
  }

  private reply(body: Record<string, unknown>): FakeReply {
    if (this.fault === 'provider_down') return fail('openai', 503, 'overloaded');
    if (this.fault === 'provider_hiccup' && this.failed === 0) {
      this.failed += 1;
      return fail('openai', 503, 'overloaded');
    }
    const format = (body['text'] as { format?: { schema?: Record<string, unknown> } } | undefined)
      ?.format;
    const tools = (body['tools'] as { name?: string }[] | undefined) ?? [];
    const answer = this.brain({
      text: JSON.stringify([body['instructions'], body['input']]),
      tools: tools.map((t) => t.name ?? ''),
      schema: format?.schema ?? null,
      results: results(body['input']),
    });
    const text = answer.json === undefined ? (answer.text ?? '') : JSON.stringify(answer.json);
    const cut = this.fault === 'provider_slow_cut';
    if (body['stream'] === true)
      return streamed('openai', {
        chunks: text.match(/[\s\S]{1,12}/gu) ?? [],
        ...(answer.calls === undefined ? {} : { calls: answer.calls }),
        cut,
      });
    const reply = ok('openai', cut ? text.slice(0, Math.floor(text.length / 2)) : text);
    if (cut)
      Object.assign(reply.body as object, {
        status: 'incomplete',
        incomplete_details: { reason: 'max_output_tokens' },
      });
    return reply;
  }

  private write(res: http.ServerResponse, reply: FakeReply): void {
    if (reply.sse === undefined) {
      res.writeHead(reply.status ?? 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(reply.body ?? {}));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const frame of reply.sse) res.write(frame);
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
