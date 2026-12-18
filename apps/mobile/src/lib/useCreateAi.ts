import { ApiError, rewriteOf, type CreatorHubClient } from '@qiu-creator/api-client';
import type {
  AiJobRecord,
  ExtractPublishDataRequest,
  MemoryUnmet,
  Platform,
  ReferenceChanges,
  RewriteRequest,
  WorkDetail,
  WritingMemoryMode,
} from '@qiu-creator/contracts';
import { AI_NOTHING_SUPPORTED } from '@qiu-creator/contracts';
import { AppState } from 'react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../i18n';
import { af, runErrorTextOf } from '../i18n/aiFill';
import { mt } from '../i18n/memory';
import { joinFrontMatter } from './markdown';
import { useWorkMemories } from './useWorkMemories';
import { generatedNote, noteText, placeholderTotal } from './createNote';
import { applyRoute, heldForReferences, referencesFromError } from './referenceChanges';
import {
  buildDescriptionRequest,
  buildDocRequest,
  buildDraftRequest,
  buildTitleRequest,
  buildWorkFillRequest,
  canUndoWorkWrite,
  FillGuard,
  requestFingerprint,
  writtenChars,
  type DocAction,
  type DocLength,
} from './aiFill';
import {
  docErrorKey,
  onlyTitleHeading,
  pendingRewrites,
  authorTyped,
  rewriteMayWrite,
  rewriteUnchanged,
  rewriteViewOf,
  type DocText,
} from './docSync';
import { createIdempotencyKey } from './format';
import { hapticSelection } from './haptics';
import { loadDismissedRewrites, saveDismissedRewrite } from './storage';
import { precheckMaterial } from './videoAsk';
import { requestStop, type StopState } from './stopJob';
import { slotOf, useAiFill } from './useAiFill';
import { useAiFillSetup } from './useAiFillSetup';

const POLL_MS = 1500;
const GIVE_UP_MS = 5 * 60 * 1000;
const DOC_SLOT = 'doc';

/** The text as it stood when it was saved for the AI to work from. */
export interface FlushedText {
  revision: string;
  text: DocText;
}

export interface CreateAiInput {
  client: CreatorHubClient;
  workId: string;
  work: WorkDetail | null;
  online: boolean;
  /** The create stage is showing. */
  active: boolean;
  /** Save what is typed first; what was saved, or null when it did not save. */
  flushWork: () => Promise<FlushedText | null>;
  /** What the editor holds right now. */
  localText: () => DocText;
  /** The latest text the service holds, as the editor last took it. */
  baseText: () => DocText;
  reloadWork: () => void;
  /** The title heading was cleared before a draft: the editor and its saved base become blank too. */
  onBodyCleared: (cleared: WorkDetail) => void;
  /** The work revision the screen shows now. */
  workRevision: string | null;
  /** The selected range of the text (source mode), or null. */
  selection: () => { start: number; end: number } | null;
  openHistory: () => void;
  setError: (value: string | null) => void;
}

/** What the last write of the text did, so it can be undone while nothing came after. */
export interface DocNote {
  kind: 'draft' | 'continue' | 'rewrite';
  text: string;
  /** What it says once it cannot be undone any more, when that differs. */
  keptText?: string;
  /** The revision before the write. */
  before: string;
  /** The revision the write made. */
  written: string;
  /** The user typed meanwhile: the history is the only way back. */
  historyOnly?: boolean;
}

export type DocPhase =
  | { kind: 'idle' }
  | { kind: 'running'; action: DocAction | 'draft' | 'custom' }
  | { kind: 'failed'; error: string; retry: (() => void) | null; neutral?: boolean };

/** The yes still needed before a video is uploaded for analysis: what, how big, what it costs. */
export interface VideoAsk {
  fields: readonly ('title' | 'description')[];
  platform: Platform;
  sizeBytes: number;
  seconds: number;
  /** Null: the price is not known. */
  costUsd: number | null;
  provider: string;
}

/** A finished rewrite waiting for the user's word instead of being written. */
export interface PendingApply {
  jobId: string;
  markdown: string;
  /** The revision it was written from. */
  source: string;
  /**
   * `typed`: the user typed while it ran. `ready`: finished while they were away. `references`:
   * the text loses or makes up pictures or links, so it waits for their word (and is not applied).
   */
  why: 'typed' | 'ready' | 'references';
  /** `references`: which ones. */
  references?: ReferenceChanges | undefined;
  /** `references`: ask again; null when there is no run to repeat (found after a return). */
  retry?: (() => void) | null | undefined;
}

/**
 * The create page's AI (QC-274): drafting an empty article, writing on, polishing,
 * shortening, expanding or re-toning the text (or the passage selected), and the title.
 * A text the user typed while it ran is never replaced silently: the result waits for
 * their word, and both versions stay in the history.
 */
export function useCreateAi(input: CreateAiInput) {
  const {
    client,
    workId,
    work,
    online,
    active,
    flushWork,
    onBodyCleared,
    reloadWork,
    workRevision,
    openHistory,
    setError,
  } = input;
  const aiSetup = useAiFillSetup(client, active, workId, online);
  const workMemories = useWorkMemories(client, workId, work?.project_ids, online, active);
  const aiFill = useAiFill({
    client,
    workId,
    online,
    supported: aiSetup.support === 'yes',
    onWritten: reloadWork,
  });
  const [phase, setPhase] = useState<DocPhase>({ kind: 'idle' });
  const [note, setNote] = useState<DocNote | null>(null);
  const [bodyUnmet, setBodyUnmet] = useState<MemoryUnmet | null>(null);
  const [pendingApply, setPendingApply] = useState<PendingApply | null>(null);
  /** The rewrite job being waited for, so 「停止」 knows what to cancel. */
  const [runJob, setRunJob] = useState<string | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);
  const [consentFailed, setConsentFailed] = useState(false);
  const pending = useRef<(() => void) | null>(null);
  const draftRef = useRef<
    (brief: string, length: DocLength, memoryMode?: WritingMemoryMode) => void
  >(() => undefined);
  const rewriteRef = useRef<
    (action: DocAction, tone?: string, memoryMode?: WritingMemoryMode) => void
  >(() => undefined);
  const alive = useRef(true);
  const guard = useMemo(() => new FillGuard(createIdempotencyKey), []);
  const selectionRef = useRef(input.selection);
  selectionRef.current = input.selection;
  const localTextRef = useRef(input.localText);
  localTextRef.current = input.localText;
  const baseTextRef = useRef(input.baseText);
  baseTextRef.current = input.baseText;
  const revisionRef = useRef(workRevision);
  revisionRef.current = workRevision;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const model = aiSetup.choice;
  const ready = online && model !== null && aiSetup.support === 'yes';

  /** Run `go` once the provider may be sent to; the notice is asked the first time only. */
  const withConsent = useCallback(
    (go: () => void) => {
      if (aiSetup.status !== null && aiSetup.status.consent === null) {
        setConsentFailed(false);
        pending.current = go;
        setConsentOpen(true);
        return;
      }
      go();
    },
    [aiSetup.status],
  );
  const agree = useCallback(() => {
    void aiSetup.agree().then((ok) => {
      if (!ok) {
        setConsentFailed(true);
        return;
      }
      const go = pending.current;
      pending.current = null;
      setConsentOpen(false);
      go?.();
    });
  }, [aiSetup]);
  const closeConsent = useCallback(() => {
    pending.current = null;
    setConsentOpen(false);
  }, []);

  /** Follow a rewrite job until it ends; the connection may drop and come back meanwhile. */
  const waitForJob = useCallback(
    async (jobId: string): Promise<AiJobRecord | null> => {
      const giveUpAt = Date.now() + GIVE_UP_MS;
      for (;;) {
        try {
          const job = await client.ai.job(jobId);
          if (job.status === 'succeeded' || job.status === 'failed' || job.status === 'cancelled') {
            return job;
          }
        } catch (err) {
          if (err instanceof ApiError || Date.now() > giveUpAt) throw err;
        }
        await new Promise<void>((resolve) => {
          setTimeout(resolve, POLL_MS);
        });
        if (!alive.current) return null;
      }
    },
    [client],
  );

  const fail = useCallback((error: string, retry: (() => void) | null) => {
    if (alive.current) setPhase({ kind: 'failed', error, retry });
  }, []);

  /** Not a failure: nothing was wrong and nothing was written (the text is as it was). */
  const inform = useCallback((text: string, retry: (() => void) | null) => {
    if (alive.current) setPhase({ kind: 'failed', error: text, retry, neutral: true });
  }, []);

  const failFrom = useCallback(
    (err: unknown, retry: (() => void) | null) => {
      if (err instanceof ApiError && err.status === 409) {
        fail(af('acceptConflict'), retry);
      } else {
        fail(
          runErrorTextOf(
            err instanceof ApiError ? docErrorKey(err.code ?? null, false) : 'offline',
          ),
          retry,
        );
      }
    },
    [fail],
  );

  /** A finished job: write a draft's outcome down, or offer / write a rewrite. */
  const complete = useCallback(
    async (
      done: AiJobRecord,
      action: DocAction | 'draft' | 'custom',
      source: string,
      sent: DocText,
      retry: (() => void) | null,
    ): Promise<void> => {
      if (done.status === 'cancelled') {
        // Stopped by the user: nothing was written, so the text is as it was; not a failure.
        if (alive.current) setPhase({ kind: 'idle' });
        return;
      }
      if (done.status !== 'succeeded') {
        if (done.error_code === 'nothing_to_add') {
          inform(
            done.error_detail === AI_NOTHING_SUPPORTED
              ? t('ai.nothingSupported')
              : t('ai.nothingToAdd'),
            retry,
          );
          return;
        }
        fail(runErrorTextOf(docErrorKey(done.error_code, false)), retry);
        return;
      }
      const result = rewriteOf(done);
      if (result === null) {
        fail(runErrorTextOf('truncated'), retry);
        return;
      }
      const memoryOff = done.task?.type === 'rewrite' && done.task.memory_mode === 'off';
      const firstUnmet =
        !memoryOff && Array.isArray(result.memory_unmet) && result.memory_unmet.length > 0
          ? (result.memory_unmet[0] ?? null)
          : null;
      if (
        action !== 'draft' &&
        action !== 'continue' &&
        rewriteUnchanged(joinFrontMatter(sent.frontMatter, sent.body), result.full_markdown)
      ) {
        // Not a pending rewrite either: it is never offered again, now or on reopening.
        void saveDismissedRewrite(workId, done.id);
        inform(t('create.unchanged'), retry);
        return;
      }
      const held = heldForReferences(result, action);
      if (held !== null) {
        // Pictures or links lost or made up: nothing is written until the author says so.
        setPendingApply({
          jobId: done.id,
          markdown: result.full_markdown,
          source: result.source_revision,
          why: 'references',
          references: held,
          retry,
        });
        setPhase({ kind: 'idle' });
        return;
      }
      const typed = authorTyped(sent, localTextRef.current(), baseTextRef.current());
      if (action === 'draft') {
        const draft = result.draft;
        if (draft?.status === 'written' && draft.revision_id !== null) {
          const line = (short: string): string =>
            generatedNote(
              {
                written: af('noteDraftedChars', { chars: writtenChars(result.text) }),
                short,
                checkFacts: af('noteCheckFacts'),
                gaps: (count) => af('noteGaps', { count }),
              },
              placeholderTotal(result.full_markdown),
            );
          const short = result.short !== undefined;
          setNote({
            kind: 'draft',
            text: typed ? af('mineKept') : line(short ? t('create.draftShortRedo') : ''),
            ...(short && !typed ? { keptText: line(t('create.draftShort')) } : {}),
            before: source,
            written: draft.revision_id,
            ...(typed ? { historyOnly: true } : {}),
          });
          setBodyUnmet(firstUnmet);
          setPhase({ kind: 'idle' });
          reloadWork();
        } else {
          fail(af('draftSkipped'), null);
        }
        return;
      }
      if (typed) {
        // Typed since it was asked for: the AI's version waits for a decision.
        setPendingApply({
          jobId: done.id,
          markdown: result.full_markdown,
          source: result.source_revision,
          why: 'typed',
        });
        setPhase({ kind: 'idle' });
        return;
      }
      let saved: Awaited<ReturnType<typeof client.ai.accept>>;
      try {
        saved = await client.ai.accept(workId, done.id, { markdown: result.full_markdown });
      } catch (err) {
        const refs = referencesFromError(err);
        if (refs === null) throw err;
        setPendingApply({
          jobId: done.id,
          markdown: result.full_markdown,
          source: result.source_revision,
          why: 'references',
          references: refs,
          retry,
        });
        setPhase({ kind: 'idle' });
        return;
      }
      setNote({
        kind: action === 'continue' ? 'continue' : 'rewrite',
        text:
          action === 'continue'
            ? generatedNote(
                {
                  written: af('noteMore', { chars: writtenChars(result.text) }),
                  checkFacts: af('noteCheckFacts'),
                  gaps: (count) => af('noteGaps', { count }),
                },
                placeholderTotal(result.text),
              )
            : af('noteRewrote'),
        before: source,
        written: saved.current_revision_id,
      });
      setBodyUnmet(firstUnmet);
      setPhase({ kind: 'idle' });
      reloadWork();
    },
    [client, workId, fail, inform, reloadWork],
  );

  const runRewrite = useCallback(
    async (
      request: RewriteRequest,
      action: DocAction | 'draft' | 'custom',
      flushed: FlushedText,
      redo: () => void,
    ): Promise<void> => {
      if (!guard.begin(DOC_SLOT)) return;
      setPhase({ kind: 'running', action });
      setNote(null);
      setBodyUnmet(null);
      setPendingApply(null);
      // A retry starts over from what is on the screen now: it is saved again and the request
      // is built from the current text (so its key changes with it). A passage picked by
      // offsets is only still that passage while the text is as it was.
      const usedRange = request.selection !== undefined;
      const retry = (): void => {
        if (usedRange && !rewriteMayWrite(flushed.text, localTextRef.current())) {
          fail(af('selectionStale'), null);
          return;
        }
        redo();
      };
      let lost = false;
      try {
        // One key per exact content: a retry after a lost connection is the same job.
        const key = guard.keyFor(
          DOC_SLOT,
          requestFingerprint({ request, revision: flushed.revision }),
        );
        const { job } = await client.ai.rewrite(workId, request, { idempotencyKey: key });
        if (alive.current) setRunJob(job.id);
        const done = await waitForJob(job.id);
        if (done === null) return;
        await complete(done, action, flushed.revision, flushed.text, retry);
      } catch (err) {
        lost = !(err instanceof ApiError);
        failFrom(err, retry);
      } finally {
        if (alive.current) setRunJob(null);
        if (lost) guard.release(DOC_SLOT);
        else guard.finish(DOC_SLOT);
      }
    },
    [guard, client, workId, waitForJob, complete, failFrom, fail],
  );

  /** 「用 AI 起草」 on an empty article. */
  const draft = useCallback(
    (brief: string, length: DocLength, memoryMode?: WritingMemoryMode) => {
      if (model === null) return;
      hapticSelection();
      withConsent(() => {
        void (async () => {
          let flushed = await flushWork();
          if (flushed === null) {
            setError(af('saveFirstFailed'));
            return;
          }
          if (onlyTitleHeading(flushed.text)) {
            // An older build saved the title as a heading; the service wants a truly blank
            // work, and the previous revision stays in the history.
            try {
              const cleared = await client.works.patch(workId, {
                base_revision: flushed.revision,
                markdown: joinFrontMatter(flushed.text.frontMatter, ''),
              });
              onBodyCleared(cleared);
              flushed = {
                revision: cleared.current_revision_id,
                text: { ...flushed.text, body: '' },
              };
            } catch {
              setError(af('saveFirstFailed'));
              return;
            }
          }
          await runRewrite(
            buildDraftRequest({
              provider: model.provider,
              model: model.model,
              baseRevision: flushed.revision,
              brief,
              length,
              memoryMode,
            }),
            'draft',
            flushed,
            () => {
              draftRef.current(brief, length, memoryMode);
            },
          );
        })();
      });
    },
    [model, withConsent, flushWork, setError, runRewrite, client, workId, onBodyCleared],
  );

  /** Continue, polish, shorten, expand or re-tone the text (or the selected passage). */
  const rewrite = useCallback(
    (action: DocAction, tone?: string, memoryMode?: WritingMemoryMode) => {
      if (model === null) return;
      hapticSelection();
      withConsent(() => {
        void (async () => {
          const flushed = await flushWork();
          if (flushed === null) {
            setError(af('saveFirstFailed'));
            return;
          }
          await runRewrite(
            buildDocRequest({
              provider: model.provider,
              model: model.model,
              action,
              tone,
              selection: selectionRef.current(),
              memoryMode,
            }),
            action,
            flushed,
            () => {
              rewriteRef.current(action, tone, memoryMode);
            },
          );
        })();
      });
    },
    [model, withConsent, flushWork, setError, runRewrite],
  );

  /** 1-click fix for an unmet memory preference on the article body. */
  const fixBodyUnmet = useCallback(
    (unmet: MemoryUnmet) => {
      if (model === null) return;
      hapticSelection();
      const instruction =
        unmet.limit !== undefined
          ? mt('fixBodyLength', { limit: unmet.limit })
          : mt('fixBodyRule', { rule: unmet.content });
      withConsent(() => {
        void (async () => {
          const flushed = await flushWork();
          if (flushed === null) {
            setError(af('saveFirstFailed'));
            return;
          }
          await runRewrite(
            buildDocRequest({
              provider: model.provider,
              model: model.model,
              action: 'custom',
              instruction,
              memoryMode: 'normal',
            }),
            'custom',
            flushed,
            () => {
              fixBodyUnmet(unmet);
            },
          );
        })();
      });
    },
    [model, withConsent, flushWork, setError, runRewrite],
  );
  draftRef.current = draft;
  rewriteRef.current = rewrite;

  /** 「停止」: ask the service to cancel the running rewrite; the wait then ends by itself. */
  const [stopState, setStopState] = useState<StopState>('idle');
  useEffect(() => {
    setStopState('idle');
  }, [runJob]);
  const stop = useCallback(() => {
    const id = runJob;
    if (id === null || stopState === 'stopping') return;
    setStopState('stopping');
    void requestStop(
      (jobId) => client.ai.cancel(jobId),
      id,
      (err) => err instanceof ApiError && (err.status === 404 || err.status === 409),
    ).then((out) => {
      if (out === 'failed') setStopState('failed');
    });
  }, [client, runJob, stopState]);

  const canUndo =
    note !== null && note.historyOnly !== true && canUndoWorkWrite(workRevision, note.written);

  /**
   * Undo the last write while it is still the latest. What was typed and not saved is saved
   * first; then, if the AI's write is no longer the latest, the history is the way.
   */
  const undo = useCallback(() => {
    if (note === null) return;
    void (async () => {
      const flushed = await flushWork();
      if (flushed === null) {
        setError(af('saveFirstFailed'));
        return;
      }
      if (note.historyOnly === true || !canUndoWorkWrite(flushed.revision, note.written)) {
        openHistory();
        return;
      }
      try {
        await client.works.restore(workId, note.before, { base_revision: flushed.revision });
        setNote(null);
        reloadWork();
      } catch {
        setError(af('undoFailed'));
      }
    })();
  }, [note, flushWork, client, workId, reloadWork, openHistory, setError]);

  /** Apply a finished rewrite that waited for the user (typed meanwhile, or finished while away). */
  const applyPending = useCallback(() => {
    const p = pendingApply;
    if (p === null) return;
    void (async () => {
      const flushed = await flushWork();
      if (flushed === null) {
        setError(af('saveFirstFailed'));
        return;
      }
      try {
        const route = applyRoute(p, flushed.revision, p.source);
        if (route === 'ask_again') {
          // The work moved on while the card was up: they decide again, seeing what they typed.
          setPendingApply({ ...p, why: 'typed' });
          return;
        }
        // Their text is saved as a revision first; the AI's version goes on top, so both
        // are in the history.
        const saved =
          route === 'patch'
            ? await client.works.patch(workId, {
                base_revision: flushed.revision,
                markdown: p.markdown,
              })
            : await client.ai.accept(workId, p.jobId, {
                markdown: p.markdown,
                ...(route === 'accept_allow' ? { allow_reference_changes: true } : {}),
              });
        setNote({
          kind: 'rewrite',
          text: af('noteRewrote'),
          before: flushed.revision,
          written: saved.current_revision_id,
        });
        setPendingApply(null);
        reloadWork();
      } catch (err) {
        const refs = referencesFromError(err);
        if (refs !== null) setPendingApply({ ...p, why: 'references', references: refs });
        else failFrom(err, null);
      }
    })();
  }, [pendingApply, flushWork, client, workId, reloadWork, failFrom, setError]);

  /** 再試一次: the held version is dropped and the same ask is run again. */
  const retryPending = useCallback(() => {
    const p = pendingApply;
    if (p === null) return;
    setPendingApply(null);
    void saveDismissedRewrite(workId, p.jobId);
    p.retry?.();
  }, [pendingApply, workId]);

  /** 保留我的／略過: the rewrite is dropped, and not offered again. */
  const skipPending = useCallback(() => {
    const p = pendingApply;
    if (p === null) return;
    setPendingApply(null);
    void saveDismissedRewrite(workId, p.jobId);
  }, [pendingApply, workId]);

  // Back in the work (or back online): pick a rewrite still running up again, and offer one
  // that finished while away, never writing it by itself.
  const aiSupport = aiSetup.support;
  // The work has loaded: only then is there a revision to compare a finished rewrite with.
  const hasRevision = workRevision !== null;
  const resume = useCallback(async () => {
    if (!active || !online || aiSupport !== 'yes' || !hasRevision) return;
    try {
      const dismissed = new Set(await loadDismissedRewrites(workId));
      const [queued, running, succeeded] = await Promise.all([
        client.ai.jobs({ work_id: workId, status: 'queued' }),
        client.ai.jobs({ work_id: workId, status: 'running' }),
        client.ai.jobs({ work_id: workId, status: 'succeeded', limit: 10 }),
      ]);
      const found = pendingRewrites(
        [...queued.items, ...running.items, ...succeeded.items],
        revisionRef.current,
        dismissed,
        (job) => rewriteOf(job)?.source_revision ?? null,
      );
      if (!alive.current || guard.isActive(DOC_SLOT)) return;
      if (found.running !== null) {
        const view = rewriteViewOf(found.running);
        if (view === null || !guard.begin(DOC_SLOT)) return;
        const action: DocAction = view.continues ? 'continue' : (view.mode as DocAction);
        const source = revisionRef.current;
        const sent = localTextRef.current();
        setPhase({ kind: 'running', action });
        setRunJob(found.running.id);
        try {
          const done = await waitForJob(found.running.id);
          if (done !== null && source !== null) await complete(done, action, source, sent, null);
        } catch (err) {
          failFrom(err, null);
        } finally {
          setRunJob(null);
          guard.finish(DOC_SLOT);
        }
      } else if (found.ready !== null) {
        const result = rewriteOf(found.ready.job);
        if (result === null) return;
        const here = localTextRef.current();
        if (rewriteUnchanged(joinFrontMatter(here.frontMatter, here.body), result.full_markdown)) {
          // It came back as the very text: nothing to apply, so it is not offered.
          void saveDismissedRewrite(workId, found.ready.job.id);
          return;
        }
        setPendingApply(
          (prev) =>
            prev ?? {
              jobId: found.ready?.job.id ?? '',
              markdown: result.full_markdown,
              source: found.ready?.source ?? '',
              why: result.references === undefined ? 'ready' : 'references',
              references: result.references,
              retry: null,
            },
        );
      }
    } catch {
      // Still offline: nothing to pick up yet.
    }
  }, [
    active,
    online,
    aiSupport,
    hasRevision,
    workId,
    client,
    guard,
    waitForJob,
    complete,
    failFrom,
  ]);

  useEffect(() => {
    void resume();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void resume();
    });
    return () => {
      sub.remove();
    };
  }, [resume]);

  // ---- the work's own title (any work) and description (picture and video works) ----
  const [undone, setUndone] = useState<Record<string, true>>({});
  const workSlot = (field: 'title' | 'description') => aiFill.slots[slotOf('work', field)];
  const workUndone = (field: 'title' | 'description'): boolean => undone[field] === true;
  const [videoAsk, setVideoAsk] = useState<VideoAsk | null>(null);
  /**
   * Send a run for the work's own fields. A work with nothing to write from is asked about
   * first: a video that was never analysed needs the user's yes to the upload and its cost
   * (every time); otherwise they are told what to add.
   */
  const submitWork = useCallback(
    async (
      request: ExtractPublishDataRequest,
      slots: readonly string[],
      ask: { fields: readonly ('title' | 'description')[]; platform: Platform },
    ): Promise<void> => {
      const pre = await precheckMaterial((r) => client.ai.estimateExtract(workId, r), request);
      if (pre.kind === 'ask') {
        setVideoAsk({ ...ask, ...pre.ask });
        return;
      }
      if (pre.kind === 'none') {
        setError(runErrorTextOf('no_material'));
        return;
      }
      await aiFill.submit([{ request, slots: [...slots] }]);
    },
    [client, workId, aiFill, setError],
  );
  const runWorkField = useCallback(
    (
      field: 'title' | 'description',
      platform: Platform,
      hasText: boolean,
      options?: { memoryMode?: WritingMemoryMode; shorten?: number | null },
    ) => {
      if (model === null) return;
      hapticSelection();
      setUndone((prev) => {
        const kept: Record<string, true> = {};
        for (const [k, v] of Object.entries(prev)) if (k !== field) kept[k] = v;
        return kept;
      });
      withConsent(() => {
        void (async () => {
          const flushed = await flushWork();
          if (flushed === null) {
            setError(af('saveFirstFailed'));
            return;
          }
          const revision = flushed.revision;
          const request =
            field === 'title'
              ? buildTitleRequest({
                  platform,
                  workRevision: revision,
                  hasText,
                  shorten: options?.shorten,
                  provider: model.provider,
                  model: model.model,
                  language: aiSetup.language,
                  memoryMode: options?.memoryMode,
                })
              : buildDescriptionRequest({
                  platform,
                  workRevision: revision,
                  hasText,
                  shorten: options?.shorten,
                  provider: model.provider,
                  model: model.model,
                  language: aiSetup.language,
                  memoryMode: options?.memoryMode,
                });
          await submitWork(request, [slotOf('work', field)], { fields: [field], platform });
        })();
      });
    },
    [model, withConsent, flushWork, setError, submitWork, aiSetup.language],
  );

  /** 「AI 補齊 N 項」: the work's empty title and description in one run. */
  const fillWork = useCallback(
    (
      fields: readonly ('title' | 'description')[],
      platform: Platform,
      analyze = false,
      memoryMode?: WritingMemoryMode,
    ) => {
      if (model === null || fields.length === 0) return;
      hapticSelection();
      setUndone((prev) => {
        const kept: Record<string, true> = {};
        for (const [k, v] of Object.entries(prev)) if (!fields.includes(k as 'title')) kept[k] = v;
        return kept;
      });
      withConsent(() => {
        void (async () => {
          const flushed = await flushWork();
          if (flushed === null) {
            setError(af('saveFirstFailed'));
            return;
          }
          const request = buildWorkFillRequest({
            platform,
            workRevision: flushed.revision,
            fields,
            provider: model.provider,
            model: model.model,
            language: aiSetup.language,
            analyze,
            memoryMode,
          });
          await submitWork(
            request,
            fields.map((f) => slotOf('work', f)),
            { fields, platform },
          );
        })();
      });
    },
    [model, withConsent, flushWork, setError, submitWork, aiSetup.language],
  );

  /** The video is looked at only after a yes to its upload, asked again for every run. */
  const confirmVideo = useCallback(() => {
    const ask = videoAsk;
    setVideoAsk(null);
    if (ask === null) return;
    fillWork(ask.fields, ask.platform, true);
  }, [videoAsk, fillWork]);
  const cancelVideo = useCallback(() => {
    setVideoAsk(null);
  }, []);
  const undoWorkField = useCallback(
    (field: 'title' | 'description') => {
      const slot = aiFill.slots[slotOf('work', field)];
      const before = slot?.beforeWork;
      if (before === undefined) return;
      void (async () => {
        // Typed text goes in first; then an AI write that is no longer the latest goes to the history.
        const flushed = await flushWork();
        if (flushed === null) {
          setError(af('saveFirstFailed'));
          return;
        }
        if (!canUndoWorkWrite(flushed.revision, slot?.result?.revision_id)) {
          openHistory();
          return;
        }
        try {
          await client.works.restore(workId, before, { base_revision: flushed.revision });
          setUndone((prev) => ({ ...prev, [field]: true }));
          reloadWork();
        } catch {
          setError(af('undoFailed'));
        }
      })();
    },
    [aiFill.slots, flushWork, openHistory, client, workId, reloadWork, setError],
  );

  return {
    aiSetup,
    workMemories,
    aiFill,
    ready,
    phase,
    note: note === null ? null : { ...note, text: noteText(note, canUndo) },
    bodyUnmet,
    dismissBodyUnmet: () => {
      setBodyUnmet(null);
    },
    fixBodyUnmet,
    pendingApply,
    applyPending,
    retryPending,
    skipPending,
    canUndo,
    dismiss: () => {
      setPhase({ kind: 'idle' });
    },
    stop,
    stopState,
    canStop: runJob !== null,
    draft,
    rewrite,
    undo,
    runWorkField,
    fillWork,
    videoAsk,
    confirmVideo,
    cancelVideo,
    undoWorkField,
    workSlot,
    workUndone,
    consentOpen,
    consentFailed,
    agree,
    closeConsent,
    withConsent,
    isDraftable: work?.type === 'article',
  };
}
