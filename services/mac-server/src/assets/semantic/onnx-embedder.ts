import fs from 'node:fs';
import path from 'node:path';
import { foldForSearch } from '@qiu-creator/domain/search';
import sharp from 'sharp';
import { normalize, type Embedder, type SemanticModelManifest } from './embedder.js';

/**
 * SigLIP 2 on onnxruntime-node (QC-143), CPU only. Images: EXIF-rotated,
 * resized to 256×256, scaled to [-1, 1], CHW. Text: folded (NFKC, lower
 * case, 繁→簡 — the model saw mostly Simplified Chinese), Gemma tokenizer
 * from the model's tokenizer.json, padded to 64 tokens. The pooled output
 * of each encoder is the vector.
 *
 * The runtime is loaded by name at run time, so the service builds and runs
 * without it (semantic search then reports `runtime_available: false`).
 * NOT_VERIFIED against the real files: no model has been downloaded during
 * development; shapes and names follow the onnx-community export's configs.
 */

export const ONNX_RUNTIME = 'onnxruntime-node';
const IMAGE_SIZE = 256;
const TEXT_LENGTH = 64;

interface OrtTensor {
  readonly data: unknown;
  readonly dims: readonly number[];
}
interface OrtSession {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensor | undefined>>;
  release(): Promise<void>;
}
interface OrtModule {
  InferenceSession: {
    create(file: string, options: Record<string, unknown>): Promise<OrtSession>;
  };
  Tensor: new (type: string, data: Float32Array | BigInt64Array, dims: number[]) => unknown;
}

function isOrtModule(m: unknown): m is OrtModule {
  if (typeof m !== 'object' || m === null) return false;
  const session: unknown = Reflect.get(m, 'InferenceSession');
  const tensor: unknown = Reflect.get(m, 'Tensor');
  return (
    typeof tensor === 'function' &&
    // A class (function) in onnxruntime-node; an object would do too.
    (typeof session === 'function' || (typeof session === 'object' && session !== null)) &&
    typeof Reflect.get(session, 'create') === 'function'
  );
}

async function loadRuntime(): Promise<OrtModule> {
  const specifier: string = ONNX_RUNTIME;
  const mod: unknown = await import(specifier);
  const ort: unknown =
    typeof mod === 'object' && mod !== null && 'default' in mod ? mod.default : mod;
  if (isOrtModule(ort)) return ort;
  if (isOrtModule(mod)) return mod;
  throw new Error('onnxruntime-node did not load as expected');
}

/** How long an unused encoder stays in memory. */
export const ENCODER_IDLE_MS = 5 * 60_000;

/**
 * A resource loaded on first use and released after `idleMs` without use
 * (never while in use).
 */
export class Lazy<T> {
  private value: Promise<T> | null = null;
  private inUse = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly load: () => Promise<T>,
    private readonly release: (value: T) => Promise<void>,
    private readonly idleMs: number,
  ) {}

  get loaded(): boolean {
    return this.value !== null;
  }

  async use<R>(fn: (value: T) => Promise<R>): Promise<R> {
    clearTimeout(this.timer);
    this.inUse += 1;
    try {
      this.value ??= this.load().catch((err: unknown) => {
        this.value = null;
        throw err;
      });
      return await fn(await this.value);
    } finally {
      this.inUse -= 1;
      if (this.inUse === 0) {
        this.timer = setTimeout(() => {
          void this.close();
        }, this.idleMs);
        this.timer.unref();
      }
    }
  }

  async close(): Promise<void> {
    clearTimeout(this.timer);
    if (this.inUse > 0 || this.value === null) return;
    const v = this.value;
    this.value = null;
    await this.release(await v);
  }
}

export async function createOnnxSiglipEmbedder(
  dir: string,
  manifest: SemanticModelManifest,
  idleMs = ENCODER_IDLE_MS,
): Promise<Embedder> {
  const ort = await loadRuntime();
  const file = (suffix: string) => {
    const name = manifest.files.find((f) => f.name.endsWith(suffix))?.name;
    if (name === undefined) throw new Error(`the model has no ${suffix}`);
    return path.join(dir, name);
  };
  const options = { executionProviders: ['cpu'], graphOptimizationLevel: 'all' };
  // Each encoder is loaded on first use and released after a while unused
  // (measured 2026-11-29: the text encoder alone takes ~600 MB, the image
  // encoder ~150 MB). Indexing keeps only the image one; a search brings the
  // text one (and the tokenizer) back in about half a second.
  const vision = new Lazy(
    () => ort.InferenceSession.create(file('vision_model_int8.onnx'), options),
    (session) => session.release(),
    idleMs,
  );
  const text = new Lazy(
    async () => {
      const tokenizerJson: unknown = JSON.parse(fs.readFileSync(file('tokenizer.json'), 'utf8'));
      if (typeof tokenizerJson !== 'object' || tokenizerJson === null) {
        throw new Error('tokenizer.json is not an object');
      }
      return {
        session: await ort.InferenceSession.create(file('text_model_int8.onnx'), options),
        tokenizer: await loadTokenizer(tokenizerJson),
        padId: specialTokenId(tokenizerJson, '<pad>') ?? 0,
        eosId: specialTokenId(tokenizerJson, '<eos>') ?? 1,
      };
    },
    (t) => t.session.release(),
    idleMs,
  );
  // Fail early (and say why) when the files cannot be loaded at all.
  await vision.use(() => Promise.resolve());

  const pooled = (out: Record<string, OrtTensor | undefined>, names: readonly string[]) => {
    const t = out['pooler_output'] ?? out[names[0] ?? ''];
    if (t === undefined || !(t.data instanceof Float32Array)) {
      throw new Error('the model returned no float vector');
    }
    return normalize(Float32Array.from(t.data));
  };

  return {
    modelId: manifest.id,
    dim: manifest.dim,
    async embedImage(image: string): Promise<Float32Array> {
      const { data } = await sharp(image, { failOn: 'none' })
        .rotate()
        .resize(IMAGE_SIZE, IMAGE_SIZE, { fit: 'fill' })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const plane = IMAGE_SIZE * IMAGE_SIZE;
      const chw = new Float32Array(3 * plane);
      for (let i = 0; i < plane; i += 1) {
        for (let c = 0; c < 3; c += 1) chw[c * plane + i] = (data[i * 3 + c] ?? 0) / 127.5 - 1;
      }
      const input = new ort.Tensor('float32', chw, [1, 3, IMAGE_SIZE, IMAGE_SIZE]);
      return vision.use(async (session) =>
        pooled(
          await session.run({ [session.inputNames[0] ?? 'pixel_values']: input }),
          session.outputNames,
        ),
      );
    },
    async embedText(query: string): Promise<Float32Array> {
      return text.use(async ({ session, tokenizer, padId, eosId }) => {
        // SigLIP 2's tokenizer config: no <bos>, <eos> appended, lower case (folding does it).
        const ids = [...tokenizer(foldForSearch(query)).slice(0, TEXT_LENGTH - 1), eosId];
        const padded = new BigInt64Array(TEXT_LENGTH).fill(BigInt(padId));
        ids.forEach((id, i) => {
          padded[i] = BigInt(id);
        });
        const input = new ort.Tensor('int64', padded, [1, TEXT_LENGTH]);
        return pooled(
          await session.run({ [session.inputNames[0] ?? 'input_ids']: input }),
          session.outputNames,
        );
      });
    },
    async close(): Promise<void> {
      await vision.close();
      await text.close();
    },
  };
}

/**
 * `@huggingface/tokenizers` for this tokenizer.json, as a text → ids
 * function. Loaded and checked at run time: its bundled types do not resolve
 * under this repo's module settings.
 */
async function loadTokenizer(json: object): Promise<(text: string) => number[]> {
  const specifier: string = '@huggingface/tokenizers';
  const mod: unknown = await import(specifier);
  const ctor: unknown =
    typeof mod === 'object' && mod !== null ? Reflect.get(mod, 'Tokenizer') : null;
  if (typeof ctor !== 'function') throw new Error('@huggingface/tokenizers has no Tokenizer');
  const instance: unknown = Reflect.construct(ctor, [json, {}]);
  const encode: unknown =
    typeof instance === 'object' && instance !== null ? Reflect.get(instance, 'encode') : null;
  if (typeof encode !== 'function') throw new Error('the tokenizer cannot encode');
  return (text) => tokenIds(Reflect.apply(encode, instance, [text, { add_special_tokens: false }]));
}

/** The token ids of an encoding. */
function tokenIds(encoding: unknown): number[] {
  const ids: unknown =
    typeof encoding === 'object' && encoding !== null ? Reflect.get(encoding, 'ids') : undefined;
  if (!Array.isArray(ids)) throw new Error('the tokenizer returned no ids');
  return (ids as unknown[]).filter((id): id is number => typeof id === 'number');
}

/** A special token's id in a tokenizer.json (Gemma: `<pad>` 0, `<eos>` 1). */
function specialTokenId(json: object, content: string): number | null {
  const added: unknown = Reflect.get(json, 'added_tokens');
  if (Array.isArray(added)) {
    for (const t of added as unknown[]) {
      if (typeof t === 'object' && t !== null && Reflect.get(t, 'content') === content) {
        const id: unknown = Reflect.get(t, 'id');
        if (typeof id === 'number') return id;
      }
    }
  }
  return null;
}
