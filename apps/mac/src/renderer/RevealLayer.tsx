import type { MarkdownEditorHandle } from '@qiu-creator/markdown-editor-web';
import { useEffect, useRef, useSyncExternalStore, type RefObject } from 'react';
import type { RewriteSession, RewriteState } from './ai-session.js';
import { currentMotionMode, type MotionMode } from './motion-mode.js';
import { PHYS } from './reveal-phys.js';
import { planReveal } from './reveal-plan.js';
import { RevealRun, findPenTarget } from './reveal-run.js';
import { useWorkFrameOf } from './work-v2.js';

/*
 * QC-210 頁間: what the text shows around a rewrite from the AI panel. At
 * send, a line beside the target; after 300 ms a drafting nib. Once the
 * rewrite is written, a short change in one line is erased and rewritten by
 * hand (full motion); anything longer gets a block mark and one fade, and
 * the panel shows 原文／改後. Reduced motion and lite keep the static line;
 * test mode shows the result at once. Nothing here changes the text.
 */

export type RevealKind = 'pen' | 'block' | 'static';

export interface RevealState {
  /** What is playing now; null when nothing is. */
  playing: RevealKind | null;
  /** The last written rewrite (by `done.seq`) changed more than one line: show 原文／改後. */
  summarySeq: number | null;
}

/** One per rewrite session: the panel's 「立即顯示」 and summary read it. */
export class RevealStore {
  private state: RevealState = { playing: null, summarySeq: null };
  private readonly listeners = new Set<() => void>();
  private skipper: (() => void) | null = null;

  get snapshot(): RevealState {
    return this.state;
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  set(patch: Partial<RevealState>, skip?: (() => void) | null): void {
    this.state = { ...this.state, ...patch };
    if (skip !== undefined) this.skipper = skip;
    for (const l of this.listeners) l();
  }

  /** 立即顯示: end the playback only; the rewrite is already written. */
  skip(): void {
    this.skipper?.();
  }
}

/** What a source of AI writes tells the layer (a panel rewrite, a 頁間 reply). */
export type RevealSignal =
  | { kind: 'send'; range: { start: number; end: number } | null }
  | {
      kind: 'written';
      seq: number;
      /** What `range` held before the write (empty for an insert). */
      original: string;
      /** The whole text after the write. */
      written: string;
      range: { start: number; end: number };
      /** Still the latest write of this source (a later one ends this playback). */
      current: () => boolean;
    }
  | { kind: 'end' };

export interface RevealSource {
  subscribeReveal(listener: (s: RevealSignal) => void): () => void;
}

const stores = new WeakMap<object, RevealStore>();

/** One store per source owner (a RewriteSession, a ConversationSession). */
export function revealFor(owner: object): RevealStore {
  let s = stores.get(owner);
  if (s === undefined) {
    s = new RevealStore();
    stores.set(owner, s);
  }
  return s;
}

export function useReveal(owner: object): RevealState {
  const store = revealFor(owner);
  return useSyncExternalStore(store.subscribe, () => store.snapshot);
}

const rewriteSources = new WeakMap<RewriteSession, RevealSource>();

/** The panel rewrite as a reveal source: send on loading, written on a new `done`. */
export function rewriteSource(rewrite: RewriteSession): RevealSource {
  let src = rewriteSources.get(rewrite);
  if (src !== undefined) return src;
  src = {
    subscribeReveal(listener) {
      let last: RewriteState = rewrite.snapshot;
      let lastSeq = last.done?.seq ?? null;
      return rewrite.subscribe((s) => {
        const prev = last;
        last = s;
        const seq = s.done?.seq ?? null;
        if (s.phase === 'loading' && prev.phase !== 'loading') {
          listener({ kind: 'send', range: rewrite.target });
          return;
        }
        const done = s.done;
        if (done !== null && seq !== lastSeq && s.phase === 'idle') {
          lastSeq = seq;
          listener({
            kind: 'written',
            seq: done.seq,
            original: done.original,
            written: done.written,
            range: done.range,
            current: () => rewrite.snapshot.done?.seq === done.seq,
          });
          return;
        }
        lastSeq = seq;
        // Stopped, failed or discarded before a write: nothing to reveal.
        if (s.phase === 'failed' || (s.phase === 'idle' && s.done === null))
          listener({ kind: 'end' });
      });
    },
  };
  rewriteSources.set(rewrite, src);
  return src;
}

/** Waits for the remounted editor to render the written text (a few frames at most). */
function whenRendered(test: () => boolean, frames = 30): Promise<boolean> {
  return new Promise((resolve) => {
    let n = 0;
    const tick = () => {
      if (test()) resolve(true);
      else if (++n >= frames) resolve(false);
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

export function RevealLayer({
  sources,
  editor,
  scroller,
  workId,
  enabled,
  active,
}: {
  /** Owners and their signals; each owner's store says what is playing for it. */
  sources: readonly { owner: object; source: RevealSource }[];
  editor: RefObject<MarkdownEditorHandle | null>;
  scroller: RefObject<HTMLElement | null>;
  workId: string;
  /** v2, the visual editor, and a rewrite from the panel (the toolbar's has its own card in place). */
  enabled: boolean;
  /** This work is in front. */
  active: boolean;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const run = useRef<RevealRun | null>(null);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The store of the source playing now. */
  const playingStore = useRef<RevealStore | null>(null);
  const stage = useWorkFrameOf((f) => f.mode(workId)).mode(workId);

  const end = () => {
    if (draftTimer.current !== null) clearTimeout(draftTimer.current);
    draftTimer.current = null;
    run.current?.finish();
    run.current = null;
    const store = playingStore.current;
    if (store !== null && store.snapshot.playing !== null) store.set({ playing: null }, null);
  };
  const endRef = useRef(end);
  endRef.current = end;

  // Switching works or stages ends it at once; focus never moves.
  useEffect(() => {
    endRef.current();
  }, [active, stage, enabled]);
  useEffect(
    () => () => {
      endRef.current();
    },
    [],
  );

  useEffect(() => {
    const fresh = (): RevealRun | null => {
      const area = scroller.current;
      const host = layer.current;
      if (area === null || host === null) return null;
      run.current?.finish();
      const r = new RevealRun(area, host);
      run.current = r;
      return r;
    };
    const blocksOf = (range: { start: number; end: number }) =>
      editor.current?.blockElements(range) ?? null;

    const onSend = (
      store: RevealStore,
      target: { start: number; end: number } | null,
      mode: MotionMode,
    ) => {
      const md = editor.current?.getMarkdown() ?? '';
      const range = target ?? { start: 0, end: md.length };
      const blocks = blocksOf(range);
      if (blocks === null || blocks.length === 0) return;
      const r = fresh();
      if (r === null) return;
      playingStore.current = store;
      r.markTarget(blocks);
      if (mode !== 'full') return;
      draftTimer.current = setTimeout(() => {
        draftTimer.current = null;
        if (run.current === r) r.draft(blocks);
      }, PHYS.draftAfterMs);
    };

    const onWritten = async (
      store: RevealStore,
      done: Extract<RevealSignal, { kind: 'written' }>,
      mode: MotionMode,
    ) => {
      if (draftTimer.current !== null) clearTimeout(draftTimer.current);
      draftTimer.current = null;
      const plan = planReveal(done.original, done.written, done.range);
      store.set({ summarySeq: plan.kind === 'block' ? done.seq : null });
      if (mode === 'off') {
        endRef.current();
        return;
      }
      // The write remounted the editor: wait until it shows the written text.
      const got: { blocks: HTMLElement[] | null } = { blocks: null };
      const shown = await whenRendered(() => {
        got.blocks = blocksOf(plan.kind === 'pen' ? plan : done.range);
        return got.blocks !== null && got.blocks.length > 0 && got.blocks[0]?.isConnected === true;
      });
      const found = got.blocks;
      if (!shown || found === null || !done.current()) {
        endRef.current();
        return;
      }
      // Keep the drafting nib (same hand) when there is one.
      const r = run.current ?? fresh();
      if (r === null) return;
      const before = playingStore.current;
      if (before !== store) {
        if (before !== null && before.snapshot.playing !== null)
          before.set({ playing: null }, null);
        playingStore.current = store;
      }
      const area = scroller.current;
      const startTop = area?.scrollTop ?? 0;
      const cancel = () => {
        if (run.current === r) endRef.current();
      };
      const onScroll = () => {
        if (Math.abs((area?.scrollTop ?? 0) - startTop) > 4) cancel();
      };
      area?.addEventListener('scroll', onScroll, { passive: true });
      area?.addEventListener('keydown', cancel, true);
      area?.addEventListener('pointerdown', cancel, true);
      try {
        const el = found[0];
        const target =
          mode === 'full' && plan.kind === 'pen' && found.length === 1 && el !== undefined
            ? findPenTarget(el, plan)
            : null;
        if (target !== null && plan.kind === 'pen') {
          store.set({ playing: 'pen' }, cancel);
          await r.write(target, plan);
        } else {
          store.set({ playing: mode === 'full' ? 'block' : 'static' }, cancel);
          await r.block(found, mode === 'full');
        }
      } finally {
        area?.removeEventListener('scroll', onScroll);
        area?.removeEventListener('keydown', cancel, true);
        area?.removeEventListener('pointerdown', cancel, true);
        if (run.current === r) endRef.current();
      }
    };

    const offs = sources.map(({ owner, source }) => {
      const store = revealFor(owner);
      return source.subscribeReveal((s) => {
        if (!enabled || !active) return;
        const mode = currentMotionMode();
        if (s.kind === 'send') {
          if (mode !== 'off') onSend(store, s.range, mode);
        } else if (s.kind === 'written') void onWritten(store, s, mode);
        else if (playingStore.current === null || playingStore.current === store) endRef.current();
      });
    });
    return () => {
      for (const off of offs) off();
    };
  }, [sources, editor, scroller, enabled, active]);

  return <div ref={layer} className="qc-reveal" aria-hidden="true" />;
}
