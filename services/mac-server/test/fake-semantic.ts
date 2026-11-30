import { createHash } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import type { Embedder, SemanticModelManifest } from '../src/assets/semantic/embedder.js';

/**
 * A stand-in for the local semantic model (QC-143) for the app's e2e: a
 * colour "model" (an image's vector is its average colour, a text's the colour
 * it names) and a local download server with Range, so the download, pause,
 * resume, verify and failure paths run with no network.
 */

const COLOURS: Record<string, [number, number, number]> = {
  紅: [1, 0, 0],
  红: [1, 0, 0],
  red: [1, 0, 0],
  綠: [0, 1, 0],
  绿: [0, 1, 0],
  green: [0, 1, 0],
  藍: [0, 0, 1],
  蓝: [0, 0, 1],
  blue: [0, 0, 1],
  咖啡: [0.45, 0.33, 0.24],
  日落: [1, 0.5, 0.1],
};

function normalize(v: Float32Array): Float32Array {
  let n = 0;
  for (const x of v) n += x * x;
  const len = Math.sqrt(n) || 1;
  return v.map((x) => x / len);
}

export class FakeEmbedder implements Embedder {
  readonly dim = 4;
  constructor(readonly modelId: string) {}
  async embedImage(file: string): Promise<Float32Array> {
    const { data } = await sharp(file)
      .resize(1, 1)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return normalize(
      Float32Array.from([(data[0] ?? 0) / 255, (data[1] ?? 0) / 255, (data[2] ?? 0) / 255, 0.05]),
    );
  }
  embedText(text: string): Promise<Float32Array> {
    const hit = Object.entries(COLOURS).find(([k]) => text.includes(k))?.[1] ?? [0.3, 0.3, 0.3];
    return Promise.resolve(normalize(Float32Array.from([...hit, 0.05])));
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}

export interface FakeModelServer {
  manifest: SemanticModelManifest;
  /**
   * `fast`: all at once. `slow`: 64 KiB every 40 ms. `hold`: send up to `holdAt`
   * bytes of the big file, then wait (a download in progress, for screenshots).
   * `corrupt`: wrong bytes for every file, so every checksum fails.
   */
  mode: 'fast' | 'slow' | 'hold' | 'corrupt';
  /** With `hold`: how many bytes of the big file to send before waiting. */
  holdAt: number;
  /**
   * QC-150: a source that fails every request: `http_status` answers 503,
   * `html` sends a web page (as a captive portal would).
   */
  failing: Partial<Record<'mirror' | 'official', 'http_status' | 'html'>>;
  /** Requests seen, with the source they went to and their Range header. */
  requests: { source: 'mirror' | 'official'; file: string; range: string | undefined }[];
  close(): Promise<void>;
}

const BIG = 'onnx/model.bin';

export async function startFakeModelServer(): Promise<FakeModelServer> {
  const files: Record<string, Buffer> = {
    // Big enough that progress shows in MB.
    [BIG]: Buffer.alloc(6 * 1024 * 1024, 7),
    'tokenizer.json': Buffer.from('{"fake":true}'),
  };
  const state: Omit<FakeModelServer, 'manifest' | 'close'> = {
    mode: 'fast',
    holdAt: 2.5 * 1024 * 1024,
    failing: {},
    requests: [],
  };
  // The mirror under /m/, the official source under /o/ (QC-150).
  const server = http.createServer((req, res) => {
    const url = req.url ?? '';
    const source = url.startsWith('/o/') ? 'official' : 'mirror';
    const name = url.replace(/^\/[mo]\//, '');
    const body = files[name];
    state.requests.push({ source, file: name, range: req.headers.range });
    const failing = state.failing[source];
    if (failing === 'http_status') {
      res.writeHead(503).end();
      return;
    }
    if (failing === 'html') {
      res.writeHead(200, { 'content-type': 'text/html' }).end('<html>Sign in</html>');
      return;
    }
    if (body === undefined) {
      res.writeHead(404).end();
      return;
    }
    const served = state.mode === 'corrupt' ? Buffer.alloc(body.length, 1) : body;
    const m = /bytes=(\d+)-/.exec(req.headers.range ?? '');
    const from = m === null ? 0 : Number(m[1]);
    res.writeHead(m === null ? 200 : 206, {
      'content-length': String(served.length - from),
      ...(m === null
        ? {}
        : {
            'content-range': `bytes ${String(from)}-${String(served.length - 1)}/${String(served.length)}`,
          }),
    });
    const rest = served.subarray(from);
    if (state.mode === 'fast' || state.mode === 'corrupt' || name !== BIG) {
      res.end(rest);
      return;
    }
    const step = 64 * 1024;
    let i = 0;
    const timer = setInterval(() => {
      if (res.destroyed) {
        clearInterval(timer);
        return;
      }
      // Held: stop before `holdAt` and keep the connection open.
      if (state.mode === 'hold' && from + i >= state.holdAt) return;
      res.write(rest.subarray(i, i + step));
      i += step;
      if (i >= rest.length) {
        clearInterval(timer);
        res.end();
      }
    }, 40);
    res.on('close', () => {
      clearInterval(timer);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const manifest: SemanticModelManifest = {
    id: 'fake-colour-model',
    name: 'Fake colour model',
    sources: [
      { id: 'mirror', name: 'Fake mirror', baseUrl: `http://127.0.0.1:${String(port)}/m` },
      { id: 'official', name: 'Fake official', baseUrl: `http://127.0.0.1:${String(port)}/o` },
    ],
    allowedHosts: ['127.0.0.1'],
    license: 'MIT',
    licenseUrl: 'https://example.invalid/license',
    dim: 4,
    runtime: 'fake',
    files: Object.entries(files).map(([name, b]) => ({
      name,
      bytes: b.length,
      sha256: createHash('sha256').update(b).digest('hex'),
    })),
    textThreshold: 0.5,
  };
  return Object.assign(state, {
    manifest,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  });
}
