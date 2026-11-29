import { createRequire } from 'node:module';
import type { EmbedderFactory, SemanticModelManifest } from './embedder.js';
import { createOnnxSiglipEmbedder, ONNX_RUNTIME } from './onnx-embedder.js';

/**
 * The model QC-143 downloads by default: SigLIP 2 B/16 at 256 px
 * (google/siglip2-base-patch16-256, Apache-2.0), int8 ONNX export by
 * onnx-community, pinned to one revision with each file's sha256 (from the
 * Hugging Face API, 2026-11-29). Multilingual (Chinese and English) in one
 * model, with separate image and text encoders. See docs/dependencies.md
 * 「語意搜尋模型（QC-143）」 for the comparison with Chinese-CLIP.
 *
 * `CREATORHUB_SEMANTIC_MODEL_URL` replaces the source with a mirror holding
 * the same files at the same paths (the sha256 still has to match).
 */
const REVISION = 'd1114256522a37ffa257a0a58017348ab0058db2';
const SOURCE = `https://huggingface.co/onnx-community/siglip2-base-patch16-256-ONNX/resolve/${REVISION}`;

export const SIGLIP2_MANIFEST: SemanticModelManifest = {
  id: 'siglip2-base-patch16-256-int8',
  name: 'SigLIP 2 B/16-256 (int8)',
  baseUrl: SOURCE,
  license: 'Apache-2.0',
  licenseUrl: 'https://huggingface.co/google/siglip2-base-patch16-256',
  // Measured 2026-11-29 (docs/evidence/qc143-real-model-eval.md).
  dim: 768,
  runtime: 'onnx-siglip',
  files: [
    {
      name: 'onnx/vision_model_int8.onnx',
      bytes: 94_737_653,
      sha256: '8243a496e524bf8fa19830ff42a40a4bae2e97acc2e288d4ae97601edf954977',
    },
    {
      name: 'onnx/text_model_int8.onnx',
      bytes: 283_438_275,
      sha256: '6f59b39d880c413042314b79302b74d0dd93b273caf8fbfdb1eb2df61a7fefd4',
    },
    {
      name: 'tokenizer.json',
      bytes: 34_363_039,
      sha256: 'cb9140fae3ac5122c972d37adf83e1248471a38147ad76f8215c8872c6fd8322',
    },
  ],
  // From the real-model check (docs/evidence/qc143-real-model-eval.md): correct
  // matches scored 0.09–0.15 (p50 0.126), the best wrong one per query 0.04–0.11
  // (p50 0.073). Keep ≥ 0.08 and within 0.04 of the query's best.
  textThreshold: 0.08,
  textMargin: 0.04,
};

export function defaultSemanticManifest(
  env: NodeJS.ProcessEnv = process.env,
): SemanticModelManifest {
  const mirror = env['CREATORHUB_SEMANTIC_MODEL_URL'];
  return mirror === undefined || mirror === ''
    ? SIGLIP2_MANIFEST
    : { ...SIGLIP2_MANIFEST, baseUrl: mirror.replace(/\/+$/, '') };
}

/**
 * The ONNX runtime when this build has it (it is an optional dependency of
 * the service: see docs/dependencies.md); null otherwise, and the model
 * status says `runtime_available: false`.
 */
export function defaultEmbedderFactory(): EmbedderFactory | null {
  try {
    createRequire(import.meta.url).resolve(ONNX_RUNTIME);
  } catch {
    return null;
  }
  return createOnnxSiglipEmbedder;
}
