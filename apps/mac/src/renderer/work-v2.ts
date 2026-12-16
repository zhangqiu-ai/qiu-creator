import type {
  Platform,
  PublishChecklist,
  PublishField,
  WorkStatus,
  WorkTextField,
} from '@qiu-creator/contracts';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { PrefStorage } from './sidebar-prefs.js';
import type { SaveStatus } from './work-session.js';

/*
 * What the v2 work frame (QC-161 M2-4) knows about each open work, outside
 * its editor: the mode it is in (創作／適配／發布, remembered per work), what
 * its editor reports for the status bar, and what its preview reports about
 * each platform for 發布快覽 and the publish checklist. Framework-free apart
 * from the hooks at the end, so it is unit-tested.
 */

export type WorkMode = 'create' | 'adapt' | 'publish';
export const WORK_MODES: readonly WorkMode[] = ['create', 'adapt', 'publish'];

export const MODES_KEY = 'qc.v2.workModes';
/** Works remembered, newest first; older ones fall back to 創作. */
export const MODES_KEPT = 200;

const isMode = (v: unknown): v is WorkMode => WORK_MODES.some((m) => m === v);

export interface EditorReport {
  /** Article word count; image and video works have none. */
  words?: number;
  revision?: number;
  save: SaveStatus;
  status: WorkStatus;
  readOnly: boolean;
  /** QC-161 M3: the article editor's mode (視覺／源碼), for the status bar's switch. */
  view?: 'visual' | 'source';
  /** Characters selected in the text (shown while there is a selection). */
  selected?: number;
  /** When the work was last saved, as the status bar shows it (「已儲存 15:20」). */
  savedAt?: string;
  /** An AI rewrite could not be written and waits as a candidate (v1's 「未保留」 chip). */
  unkept?: boolean;
  /** QC-161 M6: why the last save failed (標題不可空白, the service is down…), while it has. */
  saveError?: string;
}

/**
 * What 適配 shows and can do, for a panel beside it (QC-268): a video's suggestions are shortened
 * to the platform, shown as used, and taken back through 適配's own AI.
 */
export interface AdaptAi {
  platform: Platform;
  /** AI cannot be asked now. */
  off: boolean;
  /** Something is being written. */
  busy: boolean;
  title: { text: string; ai: boolean };
  summary: { text: string; ai: boolean };
  /** The cover's time in the video, when it is a frame. */
  frame: number | null;
  shorten: (field: 'title' | 'summary', text: string, anchor: HTMLElement, label: string) => void;
  undo: (field: 'title' | 'summary') => void;
}

/** A fill of the platforms under way while 創作 is in front (QC-268): the mode bar says so. */
export interface Filling {
  text: string;
  stop: () => void;
}

/** What the status bar can ask of a work's editor (QC-161 M3); not state, never emitted. */
export interface EditorCommands {
  setView?: (view: 'visual' | 'source') => void;
  retrySave?: () => void;
  openConflict?: () => void;
}

const REPORT_KEYS: readonly (keyof EditorReport)[] = [
  'words',
  'revision',
  'save',
  'status',
  'readOnly',
  'view',
  'selected',
  'savedAt',
  'unkept',
  'saveError',
];

export interface PlatformReport {
  platform: Platform;
  filled: number;
  total: number;
  /** Past a limit of the platform (images, title, body…). */
  over: boolean;
  /** Its version is in conflict with a newer one. */
  conflict: boolean;
  /** QC-161 M4: empty fields, and fields past their (reference) limit, for 適配's status bar. */
  missing?: readonly PublishField[];
  overFields?: readonly PublishField[];
  /** QC-161 M5: 發布檢查's counts, for the platform 發布 shows. */
  check?: { suggestion: number; blocking: number };
}

export class WorkFrameStore {
  private readonly adaptAis = new Map<string, AdaptAi>();
  private modes: Map<string, WorkMode>;
  private reports = new Map<string, EditorReport>();
  private platforms = new Map<string, readonly PlatformReport[]>();
  private current = new Map<string, Platform>();
  private focused = new Map<string, { field: PublishField; seq: number }>();
  private refOpen = new Set<string>();
  private asks = new Map<string, { platform: Platform; seq: number }>();
  private fieldAsks = new Map<string, { platform: Platform; field: PublishField; seq: number }>();
  private checklists = new Map<string, Map<Platform, PublishChecklist>>();
  private commands = new Map<string, EditorCommands>();
  private extracts = new Map<string, number>();
  private fillings = new Map<string, Filling>();
  private readonly ownEdits = new Map<string, (field: WorkTextField) => void>();
  private seq = 0;
  private readonly listeners = new Set<() => void>();
  private version = 0;

  constructor(private readonly storage: PrefStorage | null) {
    this.modes = new Map();
    try {
      const raw = storage?.getItem(MODES_KEY) ?? null;
      const list = raw === null ? [] : (JSON.parse(raw) as unknown);
      if (Array.isArray(list))
        for (const entry of list as unknown[]) {
          if (Array.isArray(entry) && typeof entry[0] === 'string' && isMode(entry[1]))
            this.modes.set(entry[0], entry[1]);
        }
    } catch {
      // A convenience only: works open in 創作.
    }
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Changes on every update, for useSyncExternalStore. */
  readonly getVersion = (): number => this.version;

  private emit(): void {
    this.version += 1;
    for (const l of this.listeners) l();
  }

  /** The work being fetched to open in a tab (QC-173): ⌥⌘1–3 before it mounts set its mode. */
  private openingId: string | null = null;

  get opening(): string | null {
    return this.openingId;
  }

  setOpening(workId: string | null): void {
    if (this.openingId === workId) return;
    this.openingId = workId;
    this.emit();
  }

  mode(workId: string): WorkMode {
    return this.modes.get(workId) ?? 'create';
  }

  setMode(workId: string, mode: WorkMode): void {
    if (this.mode(workId) === mode) return;
    if (mode !== 'adapt') this.refOpen.delete(workId);
    this.modes.delete(workId);
    this.modes.set(workId, mode);
    while (this.modes.size > MODES_KEPT) {
      const oldest = this.modes.keys().next().value;
      if (oldest === undefined) break;
      this.modes.delete(oldest);
    }
    try {
      this.storage?.setItem(MODES_KEY, JSON.stringify([...this.modes]));
    } catch {
      // Still in effect for this run.
    }
    this.emit();
  }

  report(workId: string): EditorReport | null {
    return this.reports.get(workId) ?? null;
  }

  setReport(workId: string, report: EditorReport): void {
    const old = this.reports.get(workId);
    if (old !== undefined && REPORT_KEYS.every((k) => old[k] === report[k])) return;
    this.reports.set(workId, report);
    this.emit();
  }

  platformsOf(workId: string): readonly PlatformReport[] {
    return this.platforms.get(workId) ?? [];
  }

  setPlatforms(workId: string, list: readonly PlatformReport[]): void {
    const old = this.platforms.get(workId);
    if (old !== undefined && JSON.stringify(old) === JSON.stringify(list)) return;
    this.platforms.set(workId, list);
    this.emit();
  }

  /** 適配's AI for the panels beside it (QC-268); null while there is none. */
  adaptAi(workId: string): AdaptAi | null {
    return this.adaptAis.get(workId) ?? null;
  }

  setAdaptAi(workId: string, value: AdaptAi | null): void {
    if (value === null) {
      if (!this.adaptAis.delete(workId)) return;
    } else this.adaptAis.set(workId, value);
    this.emit();
  }

  filling(workId: string): Filling | null {
    return this.fillings.get(workId) ?? null;
  }

  setFilling(workId: string, value: Filling | null): void {
    if ((this.fillings.get(workId)?.text ?? null) === (value?.text ?? null)) return;
    if (value === null) this.fillings.delete(workId);
    else this.fillings.set(workId, value);
    this.emit();
  }

  /** The person typed in the work's own title or description in 創作: what AI wrote is theirs now. */
  ownEdited(workId: string, field: WorkTextField): void {
    this.ownEdits.get(workId)?.(field);
  }

  setOwnEdited(workId: string, listener: ((field: WorkTextField) => void) | null): void {
    if (listener === null) this.ownEdits.delete(workId);
    else this.ownEdits.set(workId, listener);
  }

  /** The platform 適配 shows (QC-161 M4: the status bar names it first). */
  currentPlatform(workId: string): Platform | null {
    return this.current.get(workId) ?? null;
  }

  setCurrentPlatform(workId: string, platform: Platform): void {
    if (this.current.get(workId) === platform) return;
    this.current.set(workId, platform);
    this.emit();
  }

  /** The field in focus in 適配 (QC-216): drives 頁間's target and quick actions. */
  focusedField(workId: string): PublishField {
    return this.focused.get(workId)?.field ?? 'title';
  }

  focusedFieldSeq(workId: string): number {
    return this.focused.get(workId)?.seq ?? 0;
  }

  setFocusedField(workId: string, field: PublishField): void {
    this.seq += 1;
    this.focused.set(workId, { field, seq: this.seq });
    this.emit();
  }

  /** 頁間 asks 適配 to show a platform and focus one field (QC-216). */
  askField(workId: string, platform: Platform, field: PublishField): void {
    this.seq += 1;
    this.current.set(workId, platform);
    this.focused.set(workId, { field, seq: this.seq });
    this.fieldAsks.set(workId, { platform, field, seq: this.seq });
    this.emit();
  }

  fieldAsk(workId: string): { platform: Platform; field: PublishField; seq: number } | null {
    return this.fieldAsks.get(workId) ?? null;
  }

  /** Live checklist calculated by PreviewPanel, so 頁間's check card updates as fields change. */
  liveChecklist(workId: string, platform: Platform): PublishChecklist | null {
    return this.checklists.get(workId)?.get(platform) ?? null;
  }

  setLiveChecklist(workId: string, platform: Platform, checklist: PublishChecklist | null): void {
    let byPlat = this.checklists.get(workId);
    const old = byPlat?.get(platform) ?? null;
    if (old !== null && checklist !== null && JSON.stringify(old) === JSON.stringify(checklist))
      return;
    if (old === null && checklist === null) return;
    if (checklist === null) {
      byPlat?.delete(platform);
    } else {
      if (byPlat === undefined) {
        byPlat = new Map();
        this.checklists.set(workId, byPlat);
      }
      byPlat.set(platform, checklist);
    }
    this.emit();
  }

  /** 適配's 原稿參考 (QC-215): the read-only original, opened from 查看原稿 over the fields. */
  referenceOpen(workId: string): boolean {
    return this.refOpen.has(workId);
  }

  setReferenceOpen(workId: string, open: boolean): void {
    if (this.refOpen.has(workId) === open) return;
    if (open) this.refOpen.add(workId);
    else this.refOpen.delete(workId);
    this.emit();
  }

  /** 發布快覽 asks the preview to show a platform; the preview answers each new `seq` once. */
  askPlatform(workId: string, platform: Platform): void {
    this.seq += 1;
    this.asks.set(workId, { platform, seq: this.seq });
    this.emit();
  }

  ask(workId: string): { platform: Platform; seq: number } | null {
    return this.asks.get(workId) ?? null;
  }

  /** The AI inspector's 提取發布資料: 適配's extract button runs once when it is there (QC-161 M3). */
  askExtract(workId: string): void {
    this.seq += 1;
    this.extracts.set(workId, this.seq);
    this.emit();
  }

  /** The pending ask's number, or 0. */
  extractAsk(workId: string): number {
    return this.extracts.get(workId) ?? 0;
  }

  /** Take the ask: true once for each, so a remounted button does not run it again. */
  takeExtract(workId: string): boolean {
    if (!this.extracts.has(workId)) return false;
    this.extracts.delete(workId);
    return true;
  }

  setCommands(workId: string, commands: EditorCommands): void {
    this.commands.set(workId, commands);
  }

  commandsOf(workId: string): EditorCommands {
    return this.commands.get(workId) ?? {};
  }

  forget(workId: string): void {
    this.commands.delete(workId);
    this.adaptAis.delete(workId);
    this.fillings.delete(workId);
    this.ownEdits.delete(workId);
    this.extracts.delete(workId);
    this.reports.delete(workId);
    this.platforms.delete(workId);
    this.current.delete(workId);
    this.refOpen.delete(workId);
    this.asks.delete(workId);
  }
}

function storage(): PrefStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

let shared: WorkFrameStore | null = null;
/** The window's store (one per renderer). */
export function workFrame(): WorkFrameStore {
  shared ??= new WorkFrameStore(storage());
  return shared;
}

/** Re-render on any change to the store. */
export function useWorkFrame(): WorkFrameStore {
  const store = workFrame();
  useSyncExternalStore(store.subscribe, store.getVersion);
  return store;
}

/**
 * Re-render only when what `watch` reads changes (QC-177): the editor reports its word
 * count on every key, and only the status bar shows it. `watch` returns plain data.
 */
export function useWorkFrameOf(watch: (store: WorkFrameStore) => unknown): WorkFrameStore {
  const store = workFrame();
  useSyncExternalStore(store.subscribe, () => JSON.stringify(watch(store)));
  return store;
}

/** Platforms in completion order for 發布快覽: needing work first, then done. */
export function summary(list: readonly PlatformReport[]): {
  done: number;
  todo: number;
  over: number;
} {
  let done = 0;
  let over = 0;
  for (const p of list) {
    if (p.over) over += 1;
    if (p.filled === p.total && !p.over && !p.conflict) done += 1;
  }
  return { done, todo: list.length - done, over };
}

/** How long a work may take to open before its card says so: a quick open shows nothing. */
export const OPENING_SHOWN_AFTER_MS = 150;

/**
 * v2 (QC-161 M6 batch 3): whether the work with `id` is being fetched to open
 * (`busy`, at once, for aria-busy) and whether that has gone on long enough to
 * show (`shown`, after OPENING_SHOWN_AFTER_MS; a timer, so it also shows when
 * motion is reduced and CSS animations are off).
 */
export function useOpening(id: string): { busy: boolean; shown: boolean } {
  const store = workFrame();
  const busy = useSyncExternalStore(store.subscribe, () => store.opening === id);
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!busy) {
      setLate(false);
      return;
    }
    const timer = setTimeout(() => {
      setLate(true);
    }, OPENING_SHOWN_AFTER_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [busy]);
  return { busy, shown: busy && late };
}
