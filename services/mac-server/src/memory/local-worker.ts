import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import type { SemanticModel } from './semantic.js';

const response = z.object({
  id: z.string(),
  text: z.string().max(128000).optional(),
  vectors: z
    .array(z.array(z.number().min(-1e6).max(1e6)).min(1).max(8192))
    .max(64)
    .optional(),
});
type Reply = z.infer<typeof response>;
type Pending = { resolve: (r: Reply) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };
export class LocalMemoryWorker implements SemanticModel {
  private child?: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<string, Pending>();
  private stopped = false;
  constructor(
    private readonly python: string,
    private readonly script: string,
    readonly version: string,
  ) {}
  private connect() {
    if (this.stopped) throw new Error('Memory worker closed');
    if (this.child) return this.child;
    const child = spawn(this.python, ['-I', '-B', '-u', this.script], {
      shell: false,
      stdio: 'pipe',
      env: {
        HOME: process.env.HOME,
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
        TMPDIR: process.env.TMPDIR,
        LANG: 'en_US.UTF-8',
        HF_HUB_OFFLINE: '1',
        TRANSFORMERS_OFFLINE: '1',
        TOKENIZERS_PARALLELISM: 'false',
        CREATORHUB_MEMORY_MODELS: process.env.CREATORHUB_MEMORY_MODELS,
      },
    });
    this.child = child;
    const fail = () => {
      this.stop(child);
    };
    child.once('error', fail);
    child.once('exit', fail);
    child.stdin.on('error', fail);
    child.stderr.resume();
    const lines = createInterface({ input: child.stdout });
    lines.on('line', (line) => {
      if (this.child !== child) return;
      try {
        const value = response.parse(JSON.parse(line));
        const task = this.pending.get(value.id);
        if (!task) return;
        clearTimeout(task.timer);
        this.pending.delete(value.id);
        task.resolve(value);
      } catch {
        fail();
      }
    });
    return child;
  }
  private stop(child: ChildProcessWithoutNullStreams) {
    if (child !== this.child) return;
    this.child = undefined;
    child.kill();
    for (const task of this.pending.values()) {
      clearTimeout(task.timer);
      task.reject(new Error('Local semantic worker unavailable'));
    }
    this.pending.clear();
  }
  private request(data: Record<string, unknown>) {
    if (this.pending.size >= 16) throw new Error('Local semantic queue full');
    const child = this.connect();
    const id = randomUUID();
    const bytes = JSON.stringify({ ...data, id });
    if (Buffer.byteLength(bytes) > 512 * 1024) throw new Error('Oversized semantic input');
    return new Promise<Reply>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.stop(child);
      }, 60000);
      this.pending.set(id, { resolve, reject, timer });
      child.stdin.write(bytes + '\n');
    });
  }
  async generate(system: string, prompt: string, maxTokens: number) {
    const { text } = await this.request({ op: 'generate', system, prompt, max_tokens: maxTokens });
    if (!text) throw new Error('No local completion');
    return text;
  }
  async embed(texts: string[]) {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += 32) {
      const chunk = texts.slice(i, i + 32);
      const { vectors } = await this.request({ op: 'embed', texts: chunk });
      if (!vectors || vectors.length !== chunk.length) throw new Error('Missing local embeddings');
      out.push(...vectors);
    }
    return out;
  }
  close() {
    this.stopped = true;
    if (this.child) this.stop(this.child);
  }
}

export function configuredModel(): SemanticModel | undefined {
  const {
    CREATORHUB_MEMORY_PYTHON: python,
    CREATORHUB_MEMORY_WORKER: script,
    CREATORHUB_MEMORY_VERSION: version,
  } = process.env;
  if (!python || !script || !isAbsolute(python) || !isAbsolute(script)) return;
  return new LocalMemoryWorker(python, script, version || 'local-v2');
}
