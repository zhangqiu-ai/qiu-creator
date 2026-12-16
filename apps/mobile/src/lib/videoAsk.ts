import type { ExtractEstimateResponse, ExtractPublishDataRequest } from '@qiu-creator/contracts';

/** What the user is asked before a video leaves the Mac for analysis. */
export interface VideoAskInfo {
  sizeBytes: number;
  seconds: number;
  /** Null: the price is not known. */
  costUsd: number | null;
  provider: string;
}

export type Precheck = { kind: 'go' } | { kind: 'ask'; ask: VideoAskInfo } | { kind: 'none' };

/**
 * Before a fill is sent: does the work have anything to write from? A video with no text has
 * only its picture and sound, so the user is asked (every time) to let it be analysed. The
 * estimate is only a pre-check; when it fails the run answers with its own error.
 */
export async function precheckMaterial(
  estimate: (request: ExtractPublishDataRequest) => Promise<ExtractEstimateResponse>,
  request: ExtractPublishDataRequest,
): Promise<Precheck> {
  if (request.analyze_video !== undefined) return { kind: 'go' };
  try {
    const est = await estimate(request);
    const none = est.no_material;
    if (none === null) return { kind: 'go' };
    if (none.next === 'analyze_video' && est.analysis !== null) {
      return {
        kind: 'ask',
        ask: {
          sizeBytes: est.analysis.size_bytes,
          seconds: Math.round(est.analysis.duration_seconds),
          costUsd: est.analysis.estimate.max_cost_usd ?? null,
          provider: est.analysis.estimate.provider,
        },
      };
    }
    return { kind: 'none' };
  } catch {
    return { kind: 'go' };
  }
}

/** The same batches with the user's yes to the upload on them: asked per run, never kept. */
export function withVideoConfirmed<T extends { request: ExtractPublishDataRequest }>(
  batches: readonly T[],
): T[] {
  return batches.map((b) => ({
    ...b,
    request: { ...b.request, analyze_video: { upload_confirmed: true as const } },
  }));
}
