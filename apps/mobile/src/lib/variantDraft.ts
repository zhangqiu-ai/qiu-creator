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

/** Take the service's text; a field the user changed since the last take keeps the user's. */
export function syncDraft(state: DraftState | undefined, server: VariantText): DraftState {
  if (state === undefined) return { draft: { ...server }, base: { ...server } };
  const draft = { ...server };
  for (const f of FIELDS) if (state.draft[f] !== state.base[f]) draft[f] = state.draft[f];
  return { draft, base: { ...server } };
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
