/**
 * An image–text embedding model (QC-143): pictures and text become vectors
 * in the same space, so a text query and an image can be compared. Vectors
 * are L2-normalized, so their dot product is the cosine similarity.
 */
export interface Embedder {
  /** The model these vectors come from (stored with every vector). */
  readonly modelId: string;
  readonly dim: number;
  /** A still image file (JPEG, PNG, HEIC, WebP, …). */
  embedImage(file: string): Promise<Float32Array>;
  embedText(text: string): Promise<Float32Array>;
  close(): Promise<void>;
}

/** Builds an embedder from a downloaded, verified model folder. */
export type EmbedderFactory = (dir: string, manifest: SemanticModelManifest) => Promise<Embedder>;

/**
 * A model the service can download (QC-143). The defaults are in
 * `model-manifest.ts`; `CREATORHUB_SEMANTIC_MODEL_URL` points the download
 * at a mirror with the same files.
 */
export interface SemanticModelManifest {
  id: string;
  name: string;
  /** Files are fetched from `${baseUrl}/${file.name}`. */
  baseUrl: string;
  license: string;
  licenseUrl: string;
  dim: number;
  /** Which preprocessing and runtime the files need. */
  runtime: string;
  files: { name: string; bytes: number; sha256: string }[];
  /** Text queries below this cosine are not 「語意相近」 (model-specific). */
  textThreshold: number;
  /**
   * Also drop results more than this below the best one for the query
   * (a weak query should not fill the group with noise). Absent: no cut.
   */
  textMargin?: number;
}

/** L2-normalize in place and return the same array. */
export function normalize(v: Float32Array): Float32Array {
  let sum = 0;
  for (const x of v) sum += x * x;
  const n = Math.sqrt(sum);
  if (n > 0) for (let i = 0; i < v.length; i += 1) v[i] = (v[i] ?? 0) / n;
  return v;
}
