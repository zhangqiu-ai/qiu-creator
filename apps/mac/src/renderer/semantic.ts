import type { SemanticModelStatus } from '@qiu-creator/contracts';
import type { MessageKey } from '@qiu-creator/i18n';
import { formatNumber } from './i18n.js';

/**
 * 語意相近 and 找相似 (QC-143, PT-20261129-005): the pure parts, unit-tested.
 * The model is local; downloading it is the only time anything uses the
 * network, and only after the person agrees in the consent sheet.
 */

/** What the app shows for the model, from its status. */
export type ModelPhase =
  /** This build has no inference runtime. */
  'unsupported' | 'absent' | 'downloading' | 'paused' | 'verifying' | 'ready' | 'failed';

export function modelPhase(s: SemanticModelStatus): ModelPhase {
  if (!s.runtime_available) return 'unsupported';
  switch (s.state) {
    case 'not_downloaded':
      return 'absent';
    default:
      return s.state;
  }
}

/** Phases where 找相似 or the invite should ask for the download first. */
export function needsConsent(phase: ModelPhase): boolean {
  return phase === 'absent' || phase === 'failed';
}

/** Bytes as the consent sheet and progress show them (decimal MB / GB, as Finder does). */
export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${formatNumber(Math.round(bytes / 1e8) / 10)} GB`;
  const mb = bytes / 1e6;
  if (mb >= 10) return `${formatNumber(Math.round(mb))} MB`;
  return `${formatNumber(Math.round(mb * 10) / 10)} MB`;
}

/** 0–100 for a progress bar. */
export function downloadPercent(
  s: Pick<SemanticModelStatus, 'bytes_done' | 'bytes_total'>,
): number {
  if (s.bytes_total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((s.bytes_done / s.bytes_total) * 100)));
}

/** A similarity as the cards show it: a whole percent. It orders results; it is not a grade. */
export function scorePercent(score: number): number {
  return Math.round(Math.max(0, Math.min(1, score)) * 100);
}

const FAILURES: Readonly<Record<string, MessageKey>> = {
  download_failed: 'assets.dlFailed_download_failed',
  checksum_mismatch: 'assets.dlFailed_checksum_mismatch',
  load_failed: 'assets.dlFailed_load_failed',
  source_rejected: 'assets.dlFailed_source_rejected',
};

/** Why the download failed, in words. */
export function failureKey(code: string | undefined): MessageKey {
  return (code === undefined ? undefined : FAILURES[code]) ?? 'assets.dlFailedOther';
}

/** 找相似 compares pictures: images and videos (their key frames). */
export function canFindSimilar(kind: string): boolean {
  return kind === 'image' || kind === 'video';
}

/** The 語意相近 row: one row of small tiles first. */
export const SEMANTIC_FIRST = 8;

// ---- The invite, once closed, stays closed on this Mac (Settings can still download) ----

const INVITE_KEY = 'qc.semanticInvite.dismissed';

export function inviteDismissed(): boolean {
  try {
    return localStorage.getItem(INVITE_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissInvite(): void {
  try {
    localStorage.setItem(INVITE_KEY, '1');
  } catch {
    // a per-viewer convenience only
  }
}

// ---- Where the model comes from and how the service reaches it (QC-150) ----

type Network = SemanticModelStatus['network'];
type Attempt = Network['attempts'][number];

/** How the download connects, in words; a setting it cannot follow says so. */
export function connectionKey(network: Network): MessageKey {
  if (network.proxy.unsupported === 'pac') return 'assets.netUnsupportedPac';
  if (network.proxy.unsupported === 'socks') return 'assets.netUnsupportedSocks';
  switch (network.proxy.mode) {
    case 'system':
      return 'assets.netSystem';
    case 'environment':
      return 'assets.netEnvironment';
    case 'direct':
      return 'assets.netDirect';
  }
}

const ATTEMPT_REASONS: Readonly<Record<Attempt['code'], MessageKey>> = {
  unreachable: 'assets.why_unreachable',
  timeout: 'assets.why_timeout',
  http_status: 'assets.why_http_status',
  bad_content_type: 'assets.why_bad_content_type',
  size_mismatch: 'assets.why_size_mismatch',
  redirect_rejected: 'assets.why_redirect_rejected',
  interrupted: 'assets.why_interrupted',
  checksum_mismatch: 'assets.why_checksum_mismatch',
};

export function attemptReasonKey(code: Attempt['code']): MessageKey {
  return ATTEMPT_REASONS[code];
}

/** The display name of a source by its id (the id itself if the list does not have it). */
export function sourceName(status: SemanticModelStatus, id: Attempt['source']): string {
  return status.model.sources.find((s) => s.id === id)?.name ?? id;
}

/**
 * What each source answered last, in the order they are tried: with
 * `download_failed` this says why each one failed.
 */
export function lastAttempts(status: SemanticModelStatus): { name: string; attempt: Attempt }[] {
  const out: { name: string; attempt: Attempt }[] = [];
  for (const source of status.model.sources) {
    const attempt = status.network.attempts.filter((a) => a.source === source.id).at(-1);
    if (attempt !== undefined) out.push({ name: source.name, attempt });
  }
  return out;
}
