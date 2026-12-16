import type { ReferenceChanges } from '@qiu-creator/contracts';

const isStrings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string');

/** The pictures, files and links an AI text lost or made up, from a 422's `details.references`. */
export function referencesFromError(err: unknown): ReferenceChanges | null {
  if (typeof err !== 'object' || err === null) return null;
  const status: unknown = Reflect.get(err, 'status');
  const body: unknown = Reflect.get(err, 'body');
  if (status !== 422 || typeof body !== 'object' || body === null) return null;
  const error: unknown = Reflect.get(body, 'error');
  if (typeof error !== 'object' || error === null) return null;
  if (Reflect.get(error, 'code') !== 'ai_job_not_acceptable') return null;
  const details: unknown = Reflect.get(error, 'details');
  if (typeof details !== 'object' || details === null) return null;
  const refs: unknown = Reflect.get(details, 'references');
  if (typeof refs !== 'object' || refs === null) return null;
  const missing: unknown = Reflect.get(refs, 'missing');
  const added: unknown = Reflect.get(refs, 'added');
  return isStrings(missing) && isStrings(added) ? { missing, added } : null;
}

/** The file name or address, short enough for a line: a path keeps its last part. */
function shortName(ref: string): string {
  const clean = ref.split(/[?#]/u)[0] ?? ref;
  if (/^[a-z][a-z0-9+.-]*:\/\//iu.test(ref)) return ref;
  const last = clean
    .split('/')
    .filter((part) => part !== '')
    .pop();
  return last ?? ref;
}

/** Up to `max` of them, then how many more. Empty when there are none. */
export function referenceList(items: readonly string[], max = 3): string {
  if (items.length === 0) return '';
  const shown = items.slice(0, max).map(shortName).join('、');
  return items.length > max ? `${shown} +${items.length - max}` : shown;
}

/**
 * Whether a finished rewrite is held for the author's word: it carries `references`, and it was
 * not already written (a draft the service wrote itself needs no decision).
 */
export function heldForReferences(
  result: { references?: ReferenceChanges | undefined; draft?: { status: string } | undefined },
  action: string,
): ReferenceChanges | null {
  if (result.references === undefined) return null;
  if (action === 'draft' && result.draft?.status === 'written') return null;
  return result.references;
}

export type ApplyRoute = 'accept' | 'accept_allow' | 'ask_again' | 'patch';

/**
 * What 「套用」 does with a held rewrite. The service checks an accept against the revision the
 * text was written from, so only then is it sent (with `allow_reference_changes` for a text that
 * changed pictures or links). When the work moved on, a text with `references` is not written
 * over what they typed: the card asks again as 「你改過了」, listing the same pictures and links,
 * and only the next press writes it on top (their text kept in the history first).
 */
export function applyRoute(
  pending: { why: 'typed' | 'ready' | 'references' },
  currentRevision: string,
  source: string,
): ApplyRoute {
  if (currentRevision === source) {
    return pending.why === 'references' ? 'accept_allow' : 'accept';
  }
  return pending.why === 'references' ? 'ask_again' : 'patch';
}

/** The lines naming what was lost or added; none when nothing is held for references. */
export function referenceLines(
  refs: ReferenceChanges | undefined,
  words: { missing: (items: string) => string; added: (items: string) => string },
): string[] {
  if (refs === undefined) return [];
  return [
    ...(refs.missing.length > 0 ? [words.missing(referenceList(refs.missing))] : []),
    ...(refs.added.length > 0 ? [words.added(referenceList(refs.added))] : []),
  ];
}
