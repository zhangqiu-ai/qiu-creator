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
    typeof session === 'object' &&
    session !== null &&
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

export async function createOnnxSiglipEmbedder(
  dir: string,
  manifest: SemanticModelManifest,
): Promise<Embedder> {
  const ort = await loadRuntime();
  const file = (suffix: string) => {
    const name = manifest.files.find((f) => f.name.endsWith(suffix))?.name;
    if (name === undefined) throw new Error(`the model has no ${suffix}`);
    return path.join(dir, name);
  };
  const options = { executionProviders: ['cpu'], graphOptimizationLevel: 'all' };
  const vision = await ort.InferenceSession.create(file('vision_model_int8.onnx'), options);
  const text = await ort.InferenceSession.create(file('text_model_int8.onnx'), options);
  const tokenizerJson: unknown = JSON.parse(fs.readFileSync(file('tokenizer.json'), 'utf8'));
  if (typeof tokenizerJson !== 'object' || tokenizerJson === null) {
    throw new Error('tokenizer.json is not an object');
  }
  const tokenizer = await loadTokenizer(tokenizerJson);
  const padId = padTokenId(tokenizerJson);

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
      return pooled(
        await vision.run({ [vision.inputNames[0] ?? 'pixel_values']: input }),
        vision.outputNames,
      );
    },
    async embedText(query: string): Promise<Float32Array> {
      const ids = tokenizer(foldForSearch(query)).slice(0, TEXT_LENGTH);
      const padded = new BigInt64Array(TEXT_LENGTH).fill(BigInt(padId));
      ids.forEach((id, i) => {
        padded[i] = BigInt(id);
      });
      const input = new ort.Tensor('int64', padded, [1, TEXT_LENGTH]);
      return pooled(
        await text.run({ [text.inputNames[0] ?? 'input_ids']: input }),
        text.outputNames,
      );
    },
    async close(): Promise<void> {
      await vision.release();
      await text.release();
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
  return (text) => tokenIds(Reflect.apply(encode, instance, [text]));
}

/** The token ids of an encoding. */
function tokenIds(encoding: unknown): number[] {
  const ids: unknown =
    typeof encoding === 'object' && encoding !== null ? Reflect.get(encoding, 'ids') : undefined;
  if (!Array.isArray(ids)) throw new Error('the tokenizer returned no ids');
  return (ids as unknown[]).filter((id): id is number => typeof id === 'number');
}

/** The `<pad>` id in a tokenizer.json (Gemma: 0). */
function padTokenId(json: object): number {
  const added: unknown = Reflect.get(json, 'added_tokens');
  if (Array.isArray(added)) {
    for (const t of added as unknown[]) {
      if (typeof t === 'object' && t !== null && Reflect.get(t, 'content') === '<pad>') {
        const id: unknown = Reflect.get(t, 'id');
        if (typeof id === 'number') return id;
      }
    }
  }
  return 0;
}
