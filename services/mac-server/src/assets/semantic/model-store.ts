import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { pipeline } from 'node:stream/promises';
import {
  SemanticModelStatusSchema,
  type SemanticModelInfo,
  type SemanticModelStatus,
} from '@qiu-creator/contracts';
import type { ChangeFeed } from '../../events/change-feed.js';
import type { Embedder, EmbedderFactory, SemanticModelManifest } from './embedder.js';

/**
 * The semantic model on this Mac (QC-143): downloaded only when the user
 * starts it in the app (owner token), resumable (HTTP Range into `.part`
 * files), each file checked against its sha256 before it is used, and
 * deletable. Lives in `<home>/models/<id>/`; `ready.json` marks a verified
 * set. Downloading is the only time semantic search touches the network.
 */

export interface ModelStoreOptions {
  manifest: SemanticModelManifest;
  /** Builds the runtime from the files; null when this build cannot run models. */
  factory: EmbedderFactory | null;
  /** Injected in tests; the global fetch otherwise. */
  fetch?: typeof fetch;
  /** Pauses before retrying a dropped download (default 2 s, 10 s, 30 s). */
  retryDelaysMs?: number[];
}

type State = SemanticModelStatus['state'];

/** Only https, except loopback (tests and a local mirror). */
export function allowedSource(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  } catch {
    return false;
  }
}

export class SemanticModelStore {
  private readonly manifest: SemanticModelManifest;
  private readonly factory: EmbedderFactory | null;
  private readonly fetchImpl: typeof fetch;
  private readonly retryDelaysMs: number[];
  private readonly dir: string;
  private state: State = 'not_downloaded';
  private error: SemanticModelStatus['error'] = null;
  private abort: AbortController | undefined;
  private running: Promise<void> | undefined;
  private embedder: Embedder | null = null;
  private loading: Promise<Embedder | null> | undefined;
  private lastEvent = 0;
  private readonly listeners = new Set<(e: Embedder | null) => void>();

  constructor(
    home: string,
    options: ModelStoreOptions,
    private readonly feed?: ChangeFeed,
  ) {
    this.manifest = options.manifest;
    this.factory = options.factory;
    this.fetchImpl = options.fetch ?? fetch;
    this.retryDelaysMs = options.retryDelaysMs ?? [2000, 10_000, 30_000];
    this.dir = path.join(home, 'models', this.manifest.id);
    this.state = this.isVerified() ? 'ready' : this.bytesDone() > 0 ? 'paused' : 'not_downloaded';
  }

  get modelId(): string {
    return this.manifest.id;
  }

  /** Called with the loaded embedder when it becomes ready, and with null when it is deleted. */
  onChange(listener: (e: Embedder | null) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  info(): SemanticModelInfo {
    return {
      id: this.manifest.id,
      name: this.manifest.name,
      source_url: this.manifest.baseUrl,
      license: this.manifest.license,
      license_url: this.manifest.licenseUrl,
      bytes: this.totalBytes(),
      files: this.manifest.files.map((f) => ({ name: f.name, bytes: f.bytes, sha256: f.sha256 })),
      directory: this.dir,
      dim: this.manifest.dim,
    };
  }

  status(): SemanticModelStatus {
    return SemanticModelStatusSchema.parse({
      state: this.state,
      model: this.info(),
      bytes_done: this.state === 'ready' ? this.totalBytes() : this.bytesDone(),
      bytes_total: this.totalBytes(),
      error: this.error,
      runtime_available: this.factory !== null,
    });
  }

  /** Start or resume the download (no-op while it runs or when ready). */
  download(): SemanticModelStatus {
    if (this.state === 'ready' || this.running !== undefined) return this.status();
    if (!allowedSource(this.manifest.baseUrl)) {
      this.fail('source_rejected', 'the model source must be an https URL');
      return this.status();
    }
    this.error = null;
    this.setState('downloading');
    this.abort = new AbortController();
    const signal = this.abort.signal;
    this.running = this.fetchWithRetries(signal)
      .catch((err: unknown) => {
        if (signal.aborted) return;
        if (err instanceof ChecksumError) this.fail('checksum_mismatch', err.message);
        else this.fail('download_failed', err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        this.running = undefined;
        this.abort = undefined;
      });
    return this.status();
  }

  /** Stop the download; what is on disk is kept for resuming. */
  async pause(): Promise<SemanticModelStatus> {
    if (this.running === undefined) return this.status();
    this.abort?.abort();
    await this.running;
    if (this.state === 'downloading' || this.state === 'verifying') this.setState('paused');
    return this.status();
  }

  /** Remove the model files (and stop a download). Vectors are dropped by the index. */
  async remove(): Promise<SemanticModelStatus> {
    this.abort?.abort();
    await this.running;
    const e = this.embedder;
    this.embedder = null;
    this.loading = undefined;
    await e?.close();
    fs.rmSync(this.dir, { recursive: true, force: true });
    this.error = null;
    this.setState('not_downloaded');
    for (const l of this.listeners) l(null);
    return this.status();
  }

  async stop(): Promise<void> {
    this.abort?.abort();
    await this.running;
    await this.embedder?.close();
    this.embedder = null;
  }

  /** The loaded model, loading it on first use; null when not ready or not runnable. */
  async load(): Promise<Embedder | null> {
    if (this.embedder !== null) return this.embedder;
    if (this.state !== 'ready' || this.factory === null) return null;
    const factory = this.factory;
    this.loading ??= factory(this.dir, this.manifest).then(
      (e) => {
        this.embedder = e;
        for (const l of this.listeners) l(e);
        return e;
      },
      (err: unknown) => {
        this.loading = undefined;
        this.fail('load_failed', err instanceof Error ? err.message : String(err));
        return null;
      },
    );
    return this.loading;
  }

  /** The model if it is already loaded (never starts loading). */
  loaded(): Embedder | null {
    return this.embedder;
  }

  // ---- Download -------------------------------------------------------------------

  /**
   * A dropped connection is common on a 400 MB download (seen on the real
   * model, 2026-11-29): try again from what is on disk, a few times with a
   * growing pause, before reporting `download_failed`. A wrong checksum or
   * the user's pause is not retried.
   */
  private async fetchWithRetries(signal: AbortSignal): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await this.fetchAll(signal);
        return;
      } catch (err) {
        if (
          signal.aborted ||
          err instanceof ChecksumError ||
          attempt >= this.retryDelaysMs.length
        ) {
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, this.retryDelaysMs[attempt]));
        // Paused while waiting: stop here (the check reads the signal again after the await).
        if (isAborted(signal)) throw err;
      }
    }
  }

  private async fetchAll(signal: AbortSignal): Promise<void> {
    fs.mkdirSync(this.dir, { recursive: true });
    for (const file of this.manifest.files) {
      // A verified file is kept only while it still has its full size; otherwise fetch it again.
      if (fs.existsSync(this.final(file.name))) {
        if (fileSize(this.final(file.name)) === file.bytes) continue;
        fs.rmSync(this.final(file.name), { force: true });
      }
      await this.fetchFile(file, signal);
    }
    this.setState('verifying');
    // Check every file before reporting, and remove each one that does not match, so the
    // next download fetches them all again instead of trusting a complete but wrong part.
    const bad: string[] = [];
    for (const file of this.manifest.files) {
      const part = this.part(file.name);
      if (!fs.existsSync(part)) continue;
      if ((await sha256Of(part)) !== file.sha256) {
        fs.rmSync(part, { force: true });
        bad.push(file.name);
        continue;
      }
      fs.renameSync(part, this.final(file.name));
    }
    if (bad.length > 0) {
      throw new ChecksumError(`sha256 does not match: ${bad.join(', ')}; removed, download again`);
    }
    fs.writeFileSync(
      path.join(this.dir, 'ready.json'),
      `${JSON.stringify({ id: this.manifest.id, files: this.manifest.files }, null, 2)}\n`,
    );
    this.setState('ready');
    void this.load();
  }

  private async fetchFile(
    file: SemanticModelManifest['files'][number],
    signal: AbortSignal,
  ): Promise<void> {
    const part = this.part(file.name);
    // Names may have folders (`onnx/vision_model.onnx`).
    fs.mkdirSync(path.dirname(part), { recursive: true });
    const have = fileSize(part);
    if (have === file.bytes) return;
    if (have > file.bytes) fs.rmSync(part, { force: true });
    const from = have > file.bytes ? 0 : have;
    const res = await this.fetchImpl(`${this.manifest.baseUrl}/${file.name}`, {
      headers: from > 0 ? { range: `bytes=${String(from)}-` } : {},
      redirect: 'follow',
      signal,
    });
    if (!allowedSource(res.url || this.manifest.baseUrl)) {
      throw new Error('the model download was redirected to a non-https address');
    }
    if (res.status !== 200 && res.status !== 206) {
      throw new Error(`${file.name}: HTTP ${String(res.status)}`);
    }
    if (res.body === null) throw new Error(`${file.name}: empty response`);
    // A server that ignores Range sends the whole file again: start over.
    const append = res.status === 206 && from > 0;
    let written = append ? from : 0;
    const counter = new Transform({
      transform: (chunk: Buffer, _enc, done) => {
        written += chunk.length;
        if (written > file.bytes) {
          done(new Error(`${file.name}: larger than the expected ${String(file.bytes)} bytes`));
          return;
        }
        this.progress();
        done(null, chunk);
      },
    });
    await pipeline(
      Readable.fromWeb(res.body as WebReadableStream<Uint8Array>),
      counter,
      fs.createWriteStream(part, { flags: append ? 'a' : 'w' }),
      { signal },
    );
  }

  // ---- State ----------------------------------------------------------------------

  private setState(state: State): void {
    this.state = state;
    this.lastEvent = Date.now();
    this.feed?.record('system', 'semantic-model', 'semantic_model.changed', {
      state,
      bytes_done: this.state === 'ready' ? this.totalBytes() : this.bytesDone(),
    });
  }

  private fail(code: string, message: string): void {
    this.error = { code, message };
    this.setState('failed');
  }

  /** At most one progress event a second while downloading. */
  private progress(): void {
    const now = Date.now();
    if (now - this.lastEvent < 1000) return;
    this.lastEvent = now;
    this.feed?.record('system', 'semantic-model', 'semantic_model.progress', {
      bytes_done: this.bytesDone(),
      bytes_total: this.totalBytes(),
    });
  }

  private isVerified(): boolean {
    if (!fs.existsSync(path.join(this.dir, 'ready.json'))) return false;
    return this.manifest.files.every((f) => fileSize(this.final(f.name)) === f.bytes);
  }

  private totalBytes(): number {
    return this.manifest.files.reduce((n, f) => n + f.bytes, 0);
  }

  private bytesDone(): number {
    return this.manifest.files.reduce(
      (n, f) => n + Math.min(f.bytes, fileSize(this.final(f.name)) || fileSize(this.part(f.name))),
      0,
    );
  }

  private part(name: string): string {
    return path.join(this.dir, `${name}.part`);
  }

  private final(name: string): string {
    return path.join(this.dir, name);
  }
}

class ChecksumError extends Error {}

function fileSize(file: string): number {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

async function sha256Of(file: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

/** Read at call time (a direct check right after an await is narrowed away by the linter). */
function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}
