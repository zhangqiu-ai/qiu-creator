import { ApiError, type CreatorHubClient } from '@qiu-creator/api-client';
import type {
  PatchVariantOverridesRequest,
  Platform,
  VariantCover,
  VariantView,
  WechatLayoutTheme,
} from '@qiu-creator/contracts';
import { serviceErrorText } from '../restoring.js';

/**
 * One platform's overrides (QC-084, PT-20261123-001): title, cover, image
 * order and tags, each a value or null to follow the work. The body is never
 * stored here; it is derived from the editor's draft.
 *
 * - Title typing autosaves after a pause (never while an input method is
 *   composing); the other fields save at once.
 * - Every save carries `base_revision`. A 409 never overwrites: the fields
 *   being saved go into `conflict`, shown inside that field, with 保留我的
 *   (write mine on top of the latest) or 使用對方的 (take the latest).
 * - A newer revision from elsewhere is adopted when nothing is pending.
 */

export type OverrideField = 'title' | 'cover' | 'images' | 'tags' | 'summary';

export interface Pending {
  title?: string | null;
  cover?: VariantCover | null;
  images?: readonly string[] | null;
  tags?: readonly string[] | null;
  /** QC-138 摘要／描述: never follows the work; null (or '') clears it. */
  summary?: string | null;
}

export type OverrideStatus = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';

export interface OverrideState {
  platform: Platform;
  view: VariantView;
  /** Local changes not yet saved (shown at once). */
  pending: Pending;
  status: OverrideStatus;
  /** A 409: the fields I was saving and the latest view from the server. */
  conflict: { fields: OverrideField[]; theirs: VariantView } | null;
  errorMessage: string | null;
  /** Bumped when values are replaced from the server, so inputs reload. */
  epoch: number;
}

const FIELDS: readonly OverrideField[] = ['title', 'cover', 'images', 'tags', 'summary'];

/** The override a view holds for a field (null while it follows the work). */
export function overrideOf(view: VariantView, field: OverrideField): Pending[OverrideField] {
  if (field === 'summary') return view.summary;
  if (field === 'title') return view.title_source === 'override' ? view.title : null;
  if (field === 'cover') return view.cover_source === 'override' ? view.cover : null;
  if (field === 'images') return view.images_source === 'override' ? view.images : null;
  return view.tags_source === 'override' ? view.tags : null;
}

/** Is the field overridden, counting what is pending? */
export function isOwn(
  state: Pick<OverrideState, 'view' | 'pending'>,
  field: OverrideField,
): boolean {
  if (field in state.pending) return state.pending[field] !== null;
  return overrideOf(state.view, field) !== null;
}

function patchOf(pending: Pending): PatchVariantOverridesRequest {
  const out: PatchVariantOverridesRequest = {};
  if ('title' in pending) out.title = pending.title ?? null;
  if ('cover' in pending) out.cover = pending.cover ?? null;
  if ('images' in pending)
    out.images = pending.images === null ? null : [...(pending.images ?? [])];
  if ('tags' in pending) out.tags = pending.tags === null ? null : [...(pending.tags ?? [])];
  if ('summary' in pending) {
    const text = pending.summary ?? null;
    out.summary = text === null || text.trim() === '' ? null : text;
  }
  return out;
}

/** Did `theirs` leave the fields in `pending` as they were in `mine`? Then nobody's change is lost. */
function untouched(pending: Pending, mine: VariantView, theirs: VariantView): boolean {
  const at = (v: VariantView, f: OverrideField) => JSON.stringify(overrideOf(v, f) ?? null);
  return FIELDS.every((f) => !(f in pending) || at(mine, f) === at(theirs, f));
}

export class OverrideSession {
  private state: OverrideState;
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private composing = false;
  private saving: Promise<void> | null = null;
  private disposed = false;

  constructor(
    private readonly client: CreatorHubClient,
    private readonly workId: string,
    view: VariantView,
    private readonly autosaveMs = 800,
  ) {
    this.state = {
      platform: view.platform,
      view,
      pending: {},
      status: 'saved',
      conflict: null,
      errorMessage: null,
      epoch: 0,
    };
  }

  get snapshot(): OverrideState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  close(): void {
    // Flush a typed title that has not been sent yet.
    if (this.timer !== null && !this.composing) void this.save();
    this.clearTimer();
    this.disposed = true;
    this.listeners.clear();
  }

  private set(patch: Partial<OverrideState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  /** A method, so checks after an await are not narrowed away. */
  private isDisposed(): boolean {
    return this.disposed;
  }

  hasPending(): boolean {
    return Object.keys(this.state.pending).length > 0;
  }

  /** Set a field (a value, or null to follow the work again). */
  edit(change: Pending, immediate = true): void {
    if (this.disposed) return;
    this.set({ pending: { ...this.state.pending, ...change } });
    if (this.state.status === 'conflict') return;
    this.set({ status: 'dirty' });
    this.schedule(immediate ? 0 : this.autosaveMs);
  }

  setComposing(composing: boolean): void {
    this.composing = composing;
    if (composing) this.clearTimer();
    else this.schedule(this.autosaveMs);
  }

  private schedule(delay: number): void {
    this.clearTimer();
    if (this.disposed || this.composing || this.state.status === 'conflict') return;
    if (!this.hasPending()) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.save();
    }, delay);
  }

  async save(): Promise<void> {
    this.clearTimer();
    while (this.saving !== null) await this.saving;
    if (this.composing || this.state.status === 'conflict' || !this.hasPending()) return;
    const sent = this.state.pending;
    const base = this.state.view.revision;
    this.set({ status: 'saving', errorMessage: null });
    const run = async () => {
      try {
        const view = await this.client.variants.patch(this.workId, this.state.platform, {
          base_revision: base,
          ...patchOf(sent),
        });
        if (this.disposed) return;
        // Keep what was typed while the request was out.
        const left: Pending = {};
        for (const f of FIELDS) {
          if (f in this.state.pending && this.state.pending[f] !== sent[f]) {
            Object.assign(left, { [f]: this.state.pending[f] });
          }
        }
        const more = Object.keys(left).length > 0;
        this.set({ view, pending: left, status: more ? 'dirty' : 'saved' });
        if (more) this.schedule(this.autosaveMs);
      } catch (err) {
        if (this.disposed) return;
        if (err instanceof ApiError && err.status === 409) {
          await this.enterConflict(sent);
          return;
        }
        this.set({ status: 'error', errorMessage: serviceErrorText(err) });
      }
    };
    this.saving = run();
    try {
      await this.saving;
    } finally {
      this.saving = null;
    }
  }

  /** Until nothing typed is left, the keys pressed meanwhile too; a conflict or an error ends it. */
  async saveAll(): Promise<void> {
    for (let i = 0; i < 4; i += 1) {
      await this.save();
      if (!this.hasPending() || this.state.status !== 'dirty') return;
    }
  }

  private async enterConflict(sent: Pending): Promise<void> {
    const fields = Object.keys(sent) as OverrideField[];
    try {
      const theirs = await this.client.variants.get(this.workId, this.state.platform);
      if (this.disposed) return;
      // Another field was written meanwhile (AI filling beside the one being typed): mine goes on top.
      if (untouched(this.state.pending, this.state.view, theirs)) {
        this.set({ view: theirs, status: 'dirty' });
        this.schedule(0);
        return;
      }
      this.set({ status: 'conflict', conflict: { fields, theirs } });
    } catch (err) {
      if (!this.disposed) this.set({ status: 'error', errorMessage: serviceErrorText(err) });
    }
  }

  /** 保留我的: write my pending values on top of the latest revision. */
  async keepMine(): Promise<void> {
    const c = this.state.conflict;
    if (c === null) return;
    this.set({ view: c.theirs, conflict: null, status: 'dirty' });
    await this.save();
  }

  /** 使用對方的: drop my pending values and show the latest. */
  useTheirs(): void {
    const c = this.state.conflict;
    if (c === null) return;
    this.set({
      view: c.theirs,
      pending: {},
      conflict: null,
      status: 'saved',
      epoch: this.state.epoch + 1,
    });
  }

  /**
   * Another window or device changed the overrides (`work.variant_changed`),
   * or the work changed (`work.updated`: images or the followed values).
   * Adopted unless it changed a field that is pending here: that save meets the 409.
   * Never rejects.
   */
  async refresh(revision?: number): Promise<void> {
    if (this.disposed) return;
    if (revision !== undefined && revision <= this.state.view.revision) return;
    if (this.saving !== null) await this.saving;
    try {
      const view = await this.client.variants.get(this.workId, this.state.platform);
      if (this.isDisposed()) return;
      if (this.hasPending() || this.state.status === 'conflict') {
        // Mine wins on the screen until saved. A newer revision of the same field is a 409 then.
        if (
          view.revision === this.state.view.revision ||
          (this.state.status !== 'conflict' && untouched(this.state.pending, this.state.view, view))
        )
          this.set({ view });
        return;
      }
      const replaced = view.revision !== this.state.view.revision;
      this.set({ view, ...(replaced ? { epoch: this.state.epoch + 1 } : {}) });
    } catch {
      // Keep what we have; the next event or save tries again.
    }
  }

  /**
   * 公眾號排版主題 (QC-136): written on its own, right away, with the revision it
   * was picked on. Nothing else goes with it, so a 409 means only that the
   * overrides moved on elsewhere: the pick is sent again on the new revision
   * (it changes nothing but the theme). Resolves with the theme in effect.
   */
  async setLayoutTheme(theme: WechatLayoutTheme | null): Promise<WechatLayoutTheme | null> {
    if (this.disposed) return null;
    while (this.saving !== null) await this.saving;
    const send = (base: number) =>
      this.client.variants.patch(this.workId, this.state.platform, {
        base_revision: base,
        layout_theme: theme,
      });
    let view: VariantView;
    let movedOn = false;
    try {
      view = await send(this.state.view.revision);
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 409) throw err;
      movedOn = true;
      const latest = await this.client.variants.get(this.workId, this.state.platform);
      view = await send(latest.revision);
    }
    if (this.isDisposed()) return view.layout_theme_effective;
    if (movedOn && this.hasPending()) {
      // Someone else changed other fields: take only the theme, so my pending
      // edits still meet that newer revision as a 409 and are never saved over it.
      this.set({
        view: {
          ...this.state.view,
          layout_theme: view.layout_theme,
          layout_theme_effective: view.layout_theme_effective,
          layout_theme_source: view.layout_theme_source,
        },
      });
    } else {
      this.set({ view });
    }
    return view.layout_theme_effective;
  }

  /** Retry after an error. */
  retry(): void {
    if (this.state.status !== 'error') return;
    this.set({ status: 'dirty' });
    void this.save();
  }
}
