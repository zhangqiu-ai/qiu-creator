import http from 'node:http';
import type { AddressInfo } from 'node:net';

/** What the fake provider saw: never forwarded anywhere. */
export interface SeenRequest {
  provider: 'anthropic' | 'openai' | 'gemini' | 'new-api';
  method: string;
  path: string;
  headers: http.IncomingHttpHeaders;
  body: Record<string, unknown>;
}

/** A scripted reply. `delayMs` holds the response (for timeouts and cancellation). */
export interface FakeReply {
  status?: number;
  body?: unknown;
  delayMs?: number;
  /** QC-208: a streamed (SSE) reply instead of `body`: one frame per entry. */
  sse?: readonly string[];
  /** Time between frames. */
  gapMs?: number;
  /** Hold the stream after this many frames for `pauseMs` (stop and reconnect tests). */
  pauseAfter?: number;
  pauseMs?: number;
}

/** A reply, or one that depends on what was asked. */
export type Scripted = FakeReply | ((seen: SeenRequest) => FakeReply);

/** A streamed reply: text in pieces, then optionally one tool call. */
export interface StreamScript {
  chunks: readonly string[];
  /** Input of one call to the rewrite tool, after the text. */
  tool?: Record<string, unknown>;
  /** The tool called; `rewrite_target` when omitted. */
  toolName?: string;
  /** Several calls at once (QC-285), instead of `tool`. `args` is sent as it is, JSON or not. */
  calls?: readonly { name: string; input?: unknown; args?: string; id?: string }[];
  /** Thinking before the answer, with what the provider wants back (QC-285). */
  reasoning?: string;
  model?: string;
  /** Ends cut off at the output limit. */
  cut?: boolean;
  gapMs?: number;
  pauseAfter?: number;
  pauseMs?: number;
}

const frame = (data: unknown, event?: string): string =>
  `${event === undefined ? '' : `event: ${event}\n`}data: ${JSON.stringify(data)}\n\n`;

/** QC-208: a streamed success in each provider's SSE wire format. */
export function streamed(provider: Provider, script: StreamScript): FakeReply {
  const model = script.model ?? 'served-model';
  const calls = (
    script.calls ??
    (script.tool === undefined
      ? []
      : [{ name: script.toolName ?? 'rewrite_target', input: script.tool }])
  ).map((call: { name: string; input?: unknown; args?: string; id?: string }) => ({
    ...call,
    args: call.args ?? JSON.stringify(call.input),
  }));
  const { reasoning } = script;
  const frames: string[] = [];
  switch (provider) {
    case 'anthropic': {
      frames.push(
        frame(
          {
            type: 'message_start',
            message: {
              id: 'msg_fake',
              type: 'message',
              role: 'assistant',
              model,
              content: [],
              stop_reason: null,
              stop_sequence: null,
              usage: {
                input_tokens: 200,
                output_tokens: 1,
                cache_creation_input_tokens: 0,
                cache_read_input_tokens: 1000,
              },
            },
          },
          'message_start',
        ),
      );
      let index = 0;
      const block = (start: Record<string, unknown>, deltas: Record<string, unknown>[]): void => {
        const at = index++;
        const ev = (type: string, data: Record<string, unknown> = {}): void => {
          frames.push(frame({ type, index: at, ...data }, type));
        };
        ev('content_block_start', { content_block: start });
        for (const delta of deltas) ev('content_block_delta', { delta });
        ev('content_block_stop');
      };
      if (reasoning !== undefined) {
        block({ type: 'thinking', thinking: '', signature: '' }, [
          { type: 'thinking_delta', thinking: reasoning },
          { type: 'signature_delta', signature: `sig:${reasoning}` },
        ]);
      }
      block(
        { type: 'text', text: '' },
        script.chunks.map((text) => ({ type: 'text_delta', text })),
      );
      calls.forEach(({ name, args, id }, i) => {
        const half = Math.floor(args.length / 2);
        block(
          {
            type: 'tool_use',
            id: id ?? (i === 0 ? 'toolu_fake' : `toolu_fake_${String(i)}`),
            name,
            input: {},
          },
          [args.slice(0, half), args.slice(half)].map((partial_json) => ({
            type: 'input_json_delta',
            partial_json,
          })),
        );
      });
      frames.push(
        frame(
          {
            type: 'message_delta',
            delta: {
              stop_reason:
                script.cut === true ? 'max_tokens' : calls.length === 0 ? 'end_turn' : 'tool_use',
              stop_sequence: null,
            },
            usage: { output_tokens: 300 },
          },
          'message_delta',
        ),
      );
      frames.push(frame({ type: 'message_stop' }, 'message_stop'));
      break;
    }
    case 'openai': {
      let seq = 0;
      const text = script.chunks.join('');
      const message = {
        type: 'message',
        id: 'msg_1',
        role: 'assistant',
        status: 'completed',
        content: [{ type: 'output_text', text, annotations: [] }],
      };
      const items = calls.map(({ name, args, id }, i) => ({
        type: 'function_call',
        id: `fc_${String(i + 1)}`,
        call_id: id ?? `call_${String(i + 1)}`,
        name,
        arguments: args,
        status: 'completed',
      }));
      const thought = {
        type: 'reasoning',
        id: 'rs_1',
        summary: [],
        encrypted_content: `sealed:${reasoning ?? ''}`,
      };
      const response = (status: string, output: unknown[]) => ({
        id: 'resp_fake',
        object: 'response',
        created_at: 1,
        status,
        model,
        output,
        incomplete_details: script.cut === true ? { reason: 'max_output_tokens' } : null,
        usage: { input_tokens: 1200, output_tokens: 300, total_tokens: 1500 },
      });
      const ev = (type: string, data: Record<string, unknown>) =>
        frame({ type, sequence_number: seq++, ...data }, type);
      frames.push(ev('response.created', { response: response('in_progress', []) }));
      frames.push(
        ev('response.output_item.added', {
          output_index: 0,
          item: { ...message, status: 'in_progress', content: [] },
        }),
      );
      for (const delta of script.chunks) {
        frames.push(
          ev('response.output_text.delta', {
            item_id: 'msg_1',
            output_index: 0,
            content_index: 0,
            delta,
            logprobs: [],
          }),
        );
      }
      frames.push(ev('response.output_item.done', { output_index: 0, item: message }));
      items.forEach((item, i) => {
        const output_index = i + 1;
        frames.push(
          ev('response.output_item.added', {
            output_index,
            item: { ...item, arguments: '', status: 'in_progress' },
          }),
          ev('response.function_call_arguments.delta', {
            item_id: item.id,
            output_index,
            delta: item.arguments,
          }),
          ev('response.output_item.done', { output_index, item }),
        );
      });
      const output = [...(reasoning === undefined ? [] : [thought]), message, ...items];
      frames.push(
        script.cut === true
          ? ev('response.incomplete', { response: response('incomplete', output) })
          : ev('response.completed', { response: response('completed', output) }),
      );
      break;
    }
    case 'new-api': {
      const chunk = (delta: unknown, finish: string | null) =>
        frame({
          id: 'chatcmpl_fake',
          object: 'chat.completion.chunk',
          created: 1,
          model,
          choices: [{ index: 0, delta, finish_reason: finish }],
        });
      frames.push(chunk({ role: 'assistant', content: '' }, null));
      if (reasoning !== undefined) frames.push(chunk({ reasoning_content: reasoning }, null));
      for (const content of script.chunks) frames.push(chunk({ content }, null));
      calls.forEach(({ name, args, id }, index) => {
        frames.push(
          chunk(
            {
              tool_calls: [
                {
                  index,
                  id: id ?? `call_${String(index + 1)}`,
                  type: 'function',
                  function: { name, arguments: '' },
                  ...(reasoning === undefined || index > 0
                    ? {}
                    : { extra_content: { google: { thought_signature: `sig:${reasoning}` } } }),
                },
              ],
            },
            null,
          ),
          chunk({ tool_calls: [{ index, function: { arguments: args } }] }, null),
        );
      });
      frames.push(
        chunk({}, script.cut === true ? 'length' : calls.length === 0 ? 'stop' : 'tool_calls'),
      );
      frames.push(
        frame({
          id: 'chatcmpl_fake',
          object: 'chat.completion.chunk',
          created: 1,
          model,
          choices: [],
          usage: { prompt_tokens: 1200, completion_tokens: 300, total_tokens: 1500 },
        }),
      );
      frames.push('data: [DONE]\n\n');
      break;
    }
    case 'gemini': {
      for (const text of script.chunks) {
        frames.push(
          frame({
            candidates: [{ content: { role: 'model', parts: [{ text }] }, index: 0 }],
            modelVersion: model,
          }),
        );
      }
      frames.push(
        frame({
          candidates: [
            {
              content: {
                role: 'model',
                parts:
                  calls.length === 0
                    ? [
                        {
                          text: '',
                          ...(reasoning === undefined
                            ? {}
                            : { thoughtSignature: `sig:${reasoning}` }),
                        },
                      ]
                    : calls.map(({ name, args, id }, i) => ({
                        functionCall: {
                          ...(id === undefined ? {} : { id }),
                          name,
                          args: JSON.parse(args) as unknown,
                        },
                        ...(reasoning === undefined || i > 0
                          ? {}
                          : { thoughtSignature: `sig:${reasoning}` }),
                      })),
              },
              finishReason: script.cut === true ? 'MAX_TOKENS' : 'STOP',
              index: 0,
            },
          ],
          usageMetadata: {
            promptTokenCount: 1200,
            candidatesTokenCount: 250,
            thoughtsTokenCount: 50,
            totalTokenCount: 1500,
          },
          modelVersion: model,
        }),
      );
      break;
    }
  }
  return {
    sse: frames,
    ...(script.gapMs === undefined ? {} : { gapMs: script.gapMs }),
    ...(script.pauseAfter === undefined ? {} : { pauseAfter: script.pauseAfter }),
    ...(script.pauseMs === undefined ? {} : { pauseMs: script.pauseMs }),
  };
}

type Provider = SeenRequest['provider'];

/** Default success bodies in each provider's wire format. */
export function ok(provider: Provider, text: string, model = 'served-model'): FakeReply {
  switch (provider) {
    case 'anthropic':
      return {
        body: {
          id: 'msg_fake',
          type: 'message',
          role: 'assistant',
          model,
          content: [{ type: 'text', text }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 1200, output_tokens: 300 },
        },
      };
    case 'openai':
      return {
        body: {
          id: 'resp_fake',
          object: 'response',
          created_at: 1,
          status: 'completed',
          model,
          output: [
            {
              type: 'message',
              id: 'msg_1',
              role: 'assistant',
              status: 'completed',
              content: [{ type: 'output_text', text, annotations: [] }],
            },
          ],
          incomplete_details: null,
          usage: { input_tokens: 1200, output_tokens: 300, total_tokens: 1500 },
        },
      };
    case 'new-api':
      return {
        body: {
          id: 'chatcmpl_fake',
          object: 'chat.completion',
          created: 1,
          model,
          choices: [
            { index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' },
          ],
          usage: { prompt_tokens: 1200, completion_tokens: 300, total_tokens: 1500 },
        },
      };
    case 'gemini':
      return {
        body: {
          candidates: [
            { content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP', index: 0 },
          ],
          usageMetadata: {
            promptTokenCount: 1200,
            candidatesTokenCount: 250,
            thoughtsTokenCount: 50,
            totalTokenCount: 1500,
          },
          modelVersion: model,
        },
      };
  }
}

/** An answer stopped at the output limit; '' when thinking used all of it. */
export function cutOff(provider: Provider, text = ''): FakeReply {
  const { body } = ok(provider, text);
  const base = body as Record<string, unknown>;
  switch (provider) {
    case 'anthropic':
      return {
        body: {
          ...base,
          content: text === '' ? [] : [{ type: 'text', text }],
          stop_reason: 'max_tokens',
        },
      };
    case 'openai':
      return {
        body: {
          ...base,
          status: 'incomplete',
          ...(text === '' ? { output: [] } : {}),
          incomplete_details: { reason: 'max_output_tokens' },
        },
      };
    case 'new-api':
      return {
        body: {
          ...base,
          choices: [
            { index: 0, message: { role: 'assistant', content: text }, finish_reason: 'length' },
          ],
        },
      };
    case 'gemini':
      return {
        body: {
          ...base,
          candidates: [
            {
              ...(text === '' ? {} : { content: { role: 'model', parts: [{ text }] } }),
              finishReason: 'MAX_TOKENS',
              index: 0,
            },
          ],
        },
      };
  }
}

/** Provider-style error bodies. */
export function fail(provider: Provider, status: number, message = 'nope'): FakeReply {
  switch (provider) {
    case 'anthropic':
      return {
        status,
        body: {
          type: 'error',
          error: {
            type:
              status === 429
                ? 'rate_limit_error'
                : status === 529
                  ? 'overloaded_error'
                  : 'invalid_request_error',
            message,
          },
        },
      };
    case 'openai':
    case 'new-api':
      return { status, body: { error: { message, type: 'invalid_request_error', code: null } } };
    case 'gemini':
      return { status, body: { error: { code: status, message, status: 'INVALID_ARGUMENT' } } };
  }
}

/**
 * One local HTTP server answering like Anthropic (`POST /v1/messages`),
 * OpenAI (`POST /v1/responses`) and Gemini (`POST /v1[beta]/models/<m>:generateContent`; `@google/genai` 3.x uses `/v1`).
 * QC-208: a reply made with `streamed()` answers as SSE (Gemini's
 * `:streamGenerateContent?alt=sse` included).
 * Replies are scripted per provider (FIFO, falling back to a default success).
 */
export class FakeAiServer {
  readonly seen: SeenRequest[] = [];
  /** Requests whose client went away before the reply (aborts). */
  readonly aborted: SeenRequest[] = [];
  private readonly queues: Record<Provider, Scripted[]> = {
    anthropic: [],
    openai: [],
    gemini: [],
    'new-api': [],
  };
  private server: http.Server | undefined;
  private port = 0;
  /**
   * New API's `GET /v1/models` (QC-054 model list): null answers 404, as
   * before the list existed. `modelRequests` counts how often it was asked.
   */
  modelsReply: FakeReply | null = null;
  modelRequests = 0;
  /**
   * New API's `POST /v1/images/generations` (QC-070): scripted replies, FIFO;
   * without one the relay answers 500. `imageRequests` holds the bodies sent.
   */
  readonly imageReplies: FakeReply[] = [];
  readonly imageRequests: Record<string, unknown>[] = [];

  script(provider: Provider, ...replies: Scripted[]): void {
    this.queues[provider].push(...replies);
  }

  for(provider: Provider): SeenRequest[] {
    return this.seen.filter((r) => r.provider === provider);
  }

  baseUrls(): Record<Provider, string> {
    const origin = `http://127.0.0.1:${String(this.port)}`;
    return { anthropic: origin, openai: `${origin}/v1`, gemini: origin, 'new-api': `${origin}/v1` };
  }

  async start(): Promise<void> {
    this.server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const path = req.url ?? '';
        if (req.method === 'GET' && path === '/v1/models') {
          this.modelRequests += 1;
          const reply = this.modelsReply;
          if (reply === null) {
            res.writeHead(404).end();
            return;
          }
          // `delayMs` holds the list as for every other reply (QC-081): 測試連線's
          // running state and 取消 are only observable while the answer is pending.
          const send = (): void => {
            if (res.destroyed) return;
            res.writeHead(reply.status ?? 200, { 'content-type': 'application/json' });
            res.end(JSON.stringify(reply.body));
          };
          if (reply.delayMs === undefined) send();
          else setTimeout(send, reply.delayMs).unref();
          return;
        }
        if (req.method === 'POST' && path === '/v1/images/generations') {
          const raw = Buffer.concat(chunks).toString('utf8');
          this.imageRequests.push(raw === '' ? {} : (JSON.parse(raw) as Record<string, unknown>));
          const reply = this.imageReplies.shift() ?? {
            status: 500,
            body: { error: { message: 'no scripted image' } },
          };
          const send = (): void => {
            if (res.destroyed) return;
            res.writeHead(reply.status ?? 200, { 'content-type': 'application/json' });
            res.end(JSON.stringify(reply.body ?? {}));
          };
          if (reply.delayMs === undefined) send();
          else setTimeout(send, reply.delayMs).unref();
          return;
        }
        const provider: Provider | undefined = path.startsWith('/v1/messages')
          ? 'anthropic'
          : path.startsWith('/v1/responses')
            ? 'openai'
            : path === '/v1/chat/completions'
              ? 'new-api'
              : /^\/v1(beta)?\/models\/[^/]+:(stream)?[gG]enerateContent/.test(path)
                ? 'gemini'
                : undefined;
        if (provider === undefined) {
          res.writeHead(404).end();
          return;
        }
        const raw = Buffer.concat(chunks).toString('utf8');
        const seen: SeenRequest = {
          provider,
          method: req.method ?? '',
          path,
          headers: req.headers,
          body: raw === '' ? {} : (JSON.parse(raw) as Record<string, unknown>),
        };
        this.seen.push(seen);
        const next = this.queues[provider].shift() ?? ok(provider, 'default reply');
        const reply = typeof next === 'function' ? next(seen) : next;
        const send = (): void => {
          // Only the response side tells whether the client is still there: Node
          // marks a fully read request `destroyed` (autoDestroy) right away.
          if (res.destroyed) return;
          if (reply.sse !== undefined) {
            this.stream(res, reply);
            return;
          }
          res.writeHead(reply.status ?? 200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(reply.body ?? {}));
        };
        res.on('close', () => {
          if (!res.writableEnded) this.aborted.push(seen);
        });
        if (reply.delayMs === undefined) send();
        else setTimeout(send, reply.delayMs).unref();
      });
    });
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    this.port = (this.server.address() as AddressInfo).port;
  }

  /** Write SSE frames one by one (with gaps and an optional pause). */
  private stream(res: http.ServerResponse, reply: FakeReply): void {
    const frames = reply.sse ?? [];
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    let i = 0;
    const next = (): void => {
      if (res.destroyed) return;
      if (i >= frames.length) {
        res.end();
        return;
      }
      res.write(frames[i]);
      i += 1;
      const wait = reply.pauseAfter === i ? (reply.pauseMs ?? 0) : (reply.gapMs ?? 0);
      setTimeout(next, wait).unref();
    };
    next();
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    const server = this.server;
    if (server === undefined) return;
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  }
}
