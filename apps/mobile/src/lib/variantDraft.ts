/**
 * The unsaved text of the adapt form (QC-274): each platform keeps what the
 * user typed until it is saved, and a refresh from the service (an AI write,
 * a reload) only replaces the fields the user has not touched.
 */
export interface VariantText {
  title: string;
  summary: string;
  tags: string;
}

export interface DraftState {
  /** What the form shows. */
  draft: VariantText;
  /** What the service had when the form last took it. */
  base: VariantText;
}

export const FIELDS: readonly (keyof VariantText)[] = ['title', 'summary', 'tags'];

export function dirtyFieldsOf(state: DraftState | undefined): (keyof VariantText)[] {
  if (state === undefined) return [];
  return FIELDS.filter((f) => state.draft[f] !== state.base[f]);
}

/** Is any platform holding text that was typed and not saved? */
export function anyDirty(states: Iterable<DraftState | undefined>): boolean {
  for (const state of states) if (dirtyFieldsOf(state).length > 0) return true;
  return false;
}

/** Take the service's text; a field the user changed since the last take keeps the user's. */
export function syncDraft(state: DraftState | undefined, server: VariantText): DraftState {
  if (state === undefined) return { draft: { ...server }, base: { ...server } };
  const draft = { ...server };
  for (const f of FIELDS) if (state.draft[f] !== state.base[f]) draft[f] = state.draft[f];
  return { draft, base: { ...server } };
}

/**
 * A save went through. The service now holds `saved` (an emptied title comes back
 * as the work's own), so a field still showing exactly what was sent follows it;
 * a field typed again while the request ran keeps the newer text. Without this an
 * emptied field would stay "changed" for good and shadow every later AI write.
 */
export function settleSaved(state: DraftState, sent: VariantText, saved: VariantText): DraftState {
  const draft = { ...state.draft };
  for (const f of FIELDS) if (state.draft[f] === sent[f]) draft[f] = saved[f];
  return { draft, base: { ...saved } };
}

/** The form's live text becomes the draft (what was typed since). */
export function withLive(state: DraftState | undefined, live: VariantText): DraftState | undefined {
  return state === undefined ? undefined : { draft: { ...live }, base: state.base };
}

export interface VariantPatchBody {
  title?: string | null;
  summary?: string | null;
  tags?: string[];
}

/**
 * What a save sends: only the fields the user changed. The service marks every
 * field it receives as the user's own, so a field that was not touched must not
 * be sent (it would stop following the work, and 「AI 補齊」 would skip it).
 * An emptied title or summary goes as null (back to the work's), cleared tags as [].
 */
export function variantPatchOf(
  state: DraftState,
  hasSummary: boolean,
  parseTags: (text: string) => string[],
): VariantPatchBody {
  const out: VariantPatchBody = {};
  for (const field of dirtyFieldsOf(state)) {
    const value = state.draft[field].trim();
    if (field === 'title') out.title = value === '' ? null : value;
    else if (field === 'summary') {
      if (hasSummary) out.summary = value === '' ? null : value;
    } else out.tags = parseTags(state.draft.tags);
  }
  return out;
}

/**
 * The fields whose shown text is not what the author last typed there: it was replaced from
 * outside (an AI write, a refresh, another platform), so only those inputs are rebuilt. A field
 * the author is typing in always equals its typed text and is never in the list.
 */
export function replacedFields(typed: VariantText, shown: VariantText): (keyof VariantText)[] {
  return FIELDS.filter((field) => typed[field] !== shown[field]);
}
