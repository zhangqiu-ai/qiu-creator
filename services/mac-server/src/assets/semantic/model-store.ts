import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { pipeline } from 'node:stream/promises';
import {
  SemanticModelStatusSchema,
  type SemanticModelAttempt,
  type SemanticModelInfo,
  type SemanticModelNetwork,
  type SemanticModelStatus,
} from '@qiu-creator/contracts';
import type * as Undici from 'undici';
import type { ChangeFeed } from '../../events/change-feed.js';
import type {
  Embedder,
  EmbedderFactory,
  SemanticModelManifest,
  SemanticModelSource,
} from './embedder.js';
import {
  loadUndici,
  scrubProxy,
  systemProxyResolver,
  urlAllowed,
  type ProxyDecision,
  type ProxyResolver,
} from './model-network.js';

/**
 * The semantic model on this Mac (QC-143): downloaded only when the user
 * starts it in the app (owner token), resumable (HTTP Range into `.part`
 * files), each file checked against its sha256 before it is used, and
 * deletable. Lives in `<home>/models/<id>/`; `ready.json` marks a verified
 * set. Downloading is the only time semantic search touches the network.
 *
 * QC-150: the manifest's sources are tried in order (the mirror, then
 * Hugging Face) for each file, a part file carried over from one source to
 * the next (the sha256 decides, as before); every request and redirect stays
 * on the manifest's hosts; the macOS proxy (or `HTTPS_PROXY`) is followed.
 */

export interface ModelStoreOptions {
  manifest: SemanticModelManifest;
  /** Builds the runtime from the files; null when this build cannot run models. */
  factory: EmbedderFactory | null;
  /** Pauses before retrying a dropped download (default 2 s, 10 s, 30 s). */
  retryDelaysMs?: number[];
  /** Which proxy to use per URL (default: `HTTPS_PROXY`, else the macOS setting). */
  proxy?: ProxyResolver;
  /**
   * `responseMs`: wait this long for a source to answer (default 30 s);
   * `idleMs`: give up on a response that sends nothing for this long (default 60 s).
   */
  timeouts?: { responseMs?: number; idleMs?: number };
}

type State = SemanticModelStatus['state'];
type ModelFile = SemanticModelManifest['files'][number];

/**
 * What the download reads from a response: Node's fetch and undici's (used
 * behind a proxy) return different `Response` types for the same thing.
 */
interface ModelResponse {
  status: number;
  headers: { get(name: string): string | null };
  body: { cancel(): Promise<void> } | null;
}

const MAX_REDIRECTS = 5;
const MAX_ATTEMPTS = 10;

export class SemanticModelStore {
  private readonly manifest: SemanticModelManifest;
  private readonly factory: EmbedderFactory | null;
  private readonly retryDelaysMs: number[];
  private readonly resolveProxy: ProxyResolver;
  private readonly responseMs: number;
  private readonly idleMs: number;
  private readonly agents = new Map<string, Undici.ProxyAgent>();
  private proxyStatus: SemanticModelNetwork['proxy'] = { mode: 'direct', unsupported: null };
  private source: SemanticModelNetwork['source'] = null;
  private attempts: SemanticModelAttempt[] = [];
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
    this.retryDelaysMs = options.retryDelaysMs ?? [2000, 10_000, 30_000];
    this.resolveProxy = options.proxy ?? systemProxyResolver();
    this.responseMs = options.timeouts?.responseMs ?? 30_000;
    this.idleMs = options.timeouts?.idleMs ?? 60_000;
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
      source_url: this.manifest.sources[0]?.baseUrl ?? '',
      sources: this.manifest.sources.map((src) => ({
        id: src.id,
        name: src.name,
        url: src.baseUrl,
      })),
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
      network: {
        proxy: this.proxyStatus,
        source: this.source,
        attempts: this.attempts,
      },
    });
  }

  /** Reads the proxy setting again (for the status the consent sheet shows). */
  async refreshNetwork(): Promise<void> {
    const first = this.manifest.sources[0];
    if (first === undefined) return;
    try {
      await this.proxyFor(new URL(first.baseUrl));
    } catch {
      // A bad setting is reported when the download uses it.
    }
  }

  /** Start or resume the download (no-op while it runs or when ready). */
  download(): SemanticModelStatus {
    if (this.state === 'ready' || this.running !== undefined) return this.status();
    const sources = this.manifest.sources;
    if (
      sources.length === 0 ||
      !sources.every((src) => urlAllowed(src.baseUrl, this.manifest.allowedHosts))
    ) {
      this.fail('source_rejected', 'every model source must be an https URL on an allowed host');
      return this.status();
    }
    this.error = null;
    this.attempts = [];
    this.setState('downloading');
    this.abort = new AbortController();
    const signal = this.abort.signal;
    this.running = this.fetchWithRetries(signal)
      .catch((err: unknown) => {
        if (signal.aborted) return;
        if (err instanceof ChecksumError) this.fail('checksum_mismatch', err.message);
        else if (err instanceof AllSourcesFailed) this.fail('download_failed', err.message);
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
    const agents = [...this.agents.values()];
    this.agents.clear();
    await Promise.all(agents.map((a) => a.close()));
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
    const sources = this.manifest.sources;
    // The source in use: each round starts with the first (the mirror) and moves on
    // when one fails, keeping what is on disk for the next one to resume.
    const cursor = { at: 0 };
    // Which source finished each file, to move past it when its sha256 is wrong.
    const finishedBy = new Map<string, number>();
    let todo = this.manifest.files.filter((file) => {
      // A verified file is kept only while it still has its full size; otherwise fetch it again.
      if (!fs.existsSync(this.final(file.name))) return true;
      if (fileSize(this.final(file.name)) === file.bytes) return false;
      fs.rmSync(this.final(file.name), { force: true });
      return true;
    });
    for (;;) {
      for (const file of todo) {
        await this.fetchFromSources(file, cursor, signal);
        finishedBy.set(file.name, cursor.at);
      }
      this.setState('verifying');
      // Check every file before reporting, and remove each one that does not match, so the
      // next download fetches them all again instead of trusting a complete but wrong part.
      const bad: ModelFile[] = [];
      for (const file of this.manifest.files) {
        const part = this.part(file.name);
        if (!fs.existsSync(part)) continue;
        if ((await sha256Of(part)) !== file.sha256) {
          fs.rmSync(part, { force: true });
          bad.push(file);
          continue;
        }
        fs.renameSync(part, this.final(file.name));
      }
      if (bad.length === 0) break;
      // A source that serves wrong files is not asked again in this download: the
      // bad files are fetched from the start from the next source, if there is one.
      const last = Math.max(...bad.map((f) => finishedBy.get(f.name) ?? 0));
      for (const file of bad) {
        const by = sources[finishedBy.get(file.name) ?? 0];
        if (by !== undefined) {
          this.record(by, file, new SourceError('checksum_mismatch', 'sha256 does not match'));
        }
      }
      if (last + 1 >= sources.length) {
        throw new ChecksumError(
          `sha256 does not match: ${bad.map((f) => f.name).join(', ')}; removed, download again`,
        );
      }
      cursor.at = last + 1;
      todo = bad;
      this.setState('downloading');
    }
    fs.writeFileSync(
      path.join(this.dir, 'ready.json'),
      `${JSON.stringify({ id: this.manifest.id, files: this.manifest.files }, null, 2)}\n`,
    );
    this.setState('ready');
    void this.load();
  }

  /** One file from the source at `cursor.at`, moving to the next source when one fails. */
  private async fetchFromSources(
    file: ModelFile,
    cursor: { at: number },
    signal: AbortSignal,
  ): Promise<void> {
    for (;;) {
      const source = this.manifest.sources[cursor.at];
      if (source === undefined) throw new AllSourcesFailed(this.summary());
      this.source = source.id;
      try {
        await this.fetchFile(source, file, signal);
        return;
      } catch (err) {
        if (signal.aborted) throw err;
        this.record(source, file, err);
        cursor.at += 1;
        if (cursor.at >= this.manifest.sources.length) {
          throw new AllSourcesFailed(this.summary());
        }
      }
    }
  }

  private async fetchFile(
    source: SemanticModelSource,
    file: ModelFile,
    signal: AbortSignal,
  ): Promise<void> {
    const part = this.part(file.name);
    // Names may have folders (`onnx/vision_model.onnx`).
    fs.mkdirSync(path.dirname(part), { recursive: true });
    const have = fileSize(part);
    if (have === file.bytes) return;
    if (have > file.bytes) fs.rmSync(part, { force: true });
    const from = have > file.bytes ? 0 : have;
    // Aborted by the user (the outer signal) or by a timeout below.
    const ctl = new AbortController();
    const onAbort = () => {
      ctl.abort(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    const timing = {
      timedOut: false,
      received: false,
      timer: undefined as NodeJS.Timeout | undefined,
    };
    const arm = (ms: number) => {
      clearTimeout(timing.timer);
      timing.timer = setTimeout(() => {
        timing.timedOut = true;
        ctl.abort(new Error('timed out'));
      }, ms);
    };
    let proxyUrl: string | null = null;
    try {
      arm(this.responseMs);
      const opened = await this.open(`${source.baseUrl}/${file.name}`, from, ctl.signal);
      proxyUrl = opened.proxy;
      const res = opened.res;
      if (res.status !== 200 && res.status !== 206) {
        await res.body?.cancel();
        throw new SourceError('http_status', `HTTP ${String(res.status)}`);
      }
      const type = (res.headers.get('content-type') ?? '').toLowerCase();
      if (type.includes('text/html') || type.includes('application/xhtml')) {
        // An error or login page served as 200 (a captive portal, a mirror's notice).
        await res.body?.cancel();
        throw new SourceError(
          'bad_content_type',
          `a web page (${type.split(';')[0] ?? type}) instead of the file`,
        );
      }
      // A server that ignores Range sends the whole file again: start over.
      const append = res.status === 206 && from > 0;
      const sizeError = expectedSizeError(res, file.bytes, append ? from : 0);
      if (sizeError !== null) {
        await res.body?.cancel();
        throw new SourceError('size_mismatch', sizeError);
      }
      if (res.body === null) throw new SourceError('interrupted', 'empty response');
      arm(this.idleMs);
      let written = append ? from : 0;
      const counter = new Transform({
        transform: (chunk: Buffer, _enc, done) => {
          written += chunk.length;
          timing.received = true;
          if (written > file.bytes) {
            done(
              new SourceError(
                'size_mismatch',
                `larger than the expected ${String(file.bytes)} bytes`,
              ),
            );
            return;
          }
          arm(this.idleMs);
          this.progress();
          done(null, chunk);
        },
      });
      await pipeline(
        Readable.fromWeb(res.body as unknown as WebReadableStream<Uint8Array>),
        counter,
        fs.createWriteStream(part, { flags: append ? 'a' : 'w' }),
        { signal: ctl.signal },
      );
      if (written < file.bytes) {
        throw new SourceError(
          'interrupted',
          `ended after ${String(written)} of ${String(file.bytes)} bytes`,
        );
      }
    } catch (err) {
      if (signal.aborted) throw err;
      if (err instanceof SourceError) {
        // Not the file this source should have: do not resume from it.
        if (err.code === 'size_mismatch') fs.rmSync(part, { force: true });
        throw new SourceError(err.code, scrubProxy(err.message, proxyUrl));
      }
      const code = timing.timedOut ? 'timeout' : timing.received ? 'interrupted' : 'unreachable';
      throw new SourceError(code, scrubProxy(describe(err), proxyUrl));
    } finally {
      clearTimeout(timing.timer);
      signal.removeEventListener('abort', onAbort);
    }
  }

  /**
   * One request, following redirects by hand so that every hop is checked
   * against the allowed hosts (and goes through the proxy chosen for that host).
   */
  private async open(
    url: string,
    from: number,
    signal: AbortSignal,
  ): Promise<{ res: ModelResponse; proxy: string | null }> {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const target = new URL(current);
      if (!urlAllowed(current, this.manifest.allowedHosts)) {
        throw new SourceError(
          'redirect_rejected',
          `redirected to ${target.protocol}//${target.host}, which is not an allowed host`,
        );
      }
      const proxy = await this.proxyFor(target);
      const headers: Record<string, string> = from > 0 ? { range: `bytes=${String(from)}-` } : {};
      let res: ModelResponse;
      if (proxy.url === null) {
        res = await fetch(current, { headers, redirect: 'manual', signal });
      } else {
        // undici (for its ProxyAgent) is loaded only when a proxy is used: see loadUndici.
        const undici = await loadUndici();
        res = await undici.fetch(current, {
          headers,
          redirect: 'manual',
          signal,
          dispatcher: this.agent(undici, proxy.url),
        });
      }
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location !== null) {
        await res.body?.cancel();
        current = new URL(location, current).href;
        continue;
      }
      return { res, proxy: proxy.url };
    }
    throw new SourceError('redirect_rejected', `more than ${String(MAX_REDIRECTS)} redirects`);
  }

  private async proxyFor(target: URL): Promise<ProxyDecision> {
    const decision = await this.resolveProxy(target);
    this.proxyStatus = { mode: decision.mode, unsupported: decision.unsupported };
    return decision;
  }

  private agent(undici: typeof Undici, url: string): Undici.ProxyAgent {
    let agent = this.agents.get(url);
    if (agent === undefined) {
      agent = new undici.ProxyAgent(url);
      this.agents.set(url, agent);
    }
    return agent;
  }

  private record(source: SemanticModelSource, file: ModelFile, err: unknown): void {
    const e = err instanceof SourceError ? err : new SourceError('unreachable', describe(err));
    this.attempts = [
      ...this.attempts,
      { source: source.id, file: file.name, code: e.code, message: e.message },
    ].slice(-MAX_ATTEMPTS);
  }

  /** What each source answered last, for the error message. */
  private summary(): string {
    const parts = this.manifest.sources.flatMap((src) => {
      const last = this.attempts.filter((a) => a.source === src.id).at(-1);
      return last === undefined
        ? []
        : [`${src.name}: ${last.code} (${last.file}: ${last.message})`];
    });
    return `every source failed: ${parts.join('; ')}`;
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

/** Every source failed in this round. */
class AllSourcesFailed extends Error {}

/** One source could not deliver one file; the next source is tried. */
class SourceError extends Error {
  constructor(
    readonly code: SemanticModelAttempt['code'],
    message: string,
  ) {
    super(message);
  }
}

/** `fetch failed (ECONNREFUSED)`: the message with the system error code under it. */
function describe(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause: unknown = err.cause;
  const code =
    typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string'
      ? cause.code
      : null;
  return code === null ? err.message : `${err.message} (${code})`;
}

/**
 * Checks the announced size before reading the body: the whole file on a 200,
 * the rest of it from `from` on a 206. Null when it fits (or is not announced).
 */
function expectedSizeError(res: ModelResponse, bytes: number, from: number): string | null {
  if (res.status === 206) {
    const m = /^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(res.headers.get('content-range') ?? '');
    if (m === null) return 'a partial response without a usable Content-Range';
    if (Number(m[1]) !== from || (m[3] !== '*' && Number(m[3]) !== bytes)) {
      return `Content-Range ${m[0]} does not match the expected ${String(bytes)} bytes from ${String(from)}`;
    }
    return null;
  }
  const length = res.headers.get('content-length');
  if (length !== null && Number(length) !== bytes) {
    return `Content-Length ${length} does not match the expected ${String(bytes)} bytes`;
  }
  return null;
}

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
