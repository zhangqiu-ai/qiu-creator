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
