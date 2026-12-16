import { ApiError, rewriteOf, type CreatorHubClient } from '@qiu-creator/api-client';
import type { Platform, RewriteRequest, WorkDetail } from '@qiu-creator/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { af } from '../i18n/aiFill';
import {
  buildDescriptionRequest,
  buildDocRequest,
  buildDraftRequest,
  buildTitleRequest,
  canUndoWorkWrite,
  writtenChars,
  type DocAction,
  type DocLength,
} from './aiFill';
import { hapticSelection } from './haptics';
import { slotOf, useAiFill } from './useAiFill';
import { useAiFillSetup } from './useAiFillSetup';

const POLL_MS = 1500;
const GIVE_UP_MS = 5 * 60 * 1000;

export interface CreateAiInput {
  client: CreatorHubClient;
  workId: string;
  work: WorkDetail | null;
  online: boolean;
  /** The create stage is showing. */
  active: boolean;
  /** Save what is typed first; the work revision it made, or null when it did not save. */
  flushWork: () => Promise<string | null>;
  reloadWork: () => void;
  /** The work revision the screen shows now. */
  workRevision: string | null;
  /** The selected range of the text (source mode), or null. */
  selection: () => { start: number; end: number } | null;
  setError: (value: string | null) => void;
}

/** What the last write of the text did, so it can be undone while nothing came after. */
export interface DocNote {
  kind: 'draft' | 'continue' | 'rewrite';
  text: string;
  /** The revision before the write. */
  before: string;
  /** The revision the write made. */
  written: string;
}

export type DocPhase =
  | { kind: 'idle' }
  | { kind: 'running'; action: DocAction | 'draft' }
  | { kind: 'failed'; error: string };

/**
 * The create page's AI (QC-274): drafting an empty article, writing on, polishing,
 * shortening, expanding or re-toning the text (or the passage selected), and the title.
 * Everything is written straight in with a snapshot before it and an undo after it
 * that is only direct while nothing came after.
 */
export function useCreateAi(input: CreateAiInput) {
  const { client, workId, work, online, active, flushWork, reloadWork, workRevision, setError } =
    input;
  const aiSetup = useAiFillSetup(client, active, workId, online);
  const aiFill = useAiFill({
    client,
    workId,
    online,
    supported: aiSetup.support === 'yes',
    onWritten: reloadWork,
  });
  const [phase, setPhase] = useState<DocPhase>({ kind: 'idle' });
  const [note, setNote] = useState<DocNote | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);
  const [consentFailed, setConsentFailed] = useState(false);
  const pending = useRef<(() => void) | null>(null);
  const alive = useRef(true);
  const selectionRef = useRef(input.selection);
  selectionRef.current = input.selection;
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
    async (jobId: string) => {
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

  const fail = useCallback((error: string) => {
    if (alive.current) setPhase({ kind: 'failed', error });
  }, []);

  const runRewrite = useCallback(
    async (request: RewriteRequest, action: DocAction | 'draft', source: string): Promise<void> => {
      setPhase({ kind: 'running', action });
      setNote(null);
      try {
        const { job } = await client.ai.rewrite(workId, request);
        const done = await waitForJob(job.id);
        if (done === null) return;
        if (done.status !== 'succeeded') {
          fail(af('errOther'));
          return;
        }
        const result = rewriteOf(done);
        if (result === null) {
          fail(af('errOther'));
          return;
        }
        if (action === 'draft') {
          const draft = result.draft;
          if (draft?.status === 'written' && draft.revision_id !== null) {
            setNote({
              kind: 'draft',
              text: af('noteDrafted'),
              before: source,
              written: draft.revision_id,
            });
            setPhase({ kind: 'idle' });
            reloadWork();
          } else {
            fail(af('draftSkipped'));
          }
          return;
        }
        // Written in straight away against the text it was made from; 409 if that moved.
        const saved = await client.ai.accept(workId, job.id, { markdown: result.full_markdown });
        setNote({
          kind: action === 'continue' ? 'continue' : 'rewrite',
          text:
            action === 'continue'
              ? af('noteMore', { chars: writtenChars(result.text) })
              : af('noteRewrote'),
          before: source,
          written: saved.current_revision_id,
        });
        setPhase({ kind: 'idle' });
        reloadWork();
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          fail(af('acceptConflict'));
        } else if (err instanceof ApiError) {
          fail(af('errOther'));
        } else {
          fail(af('errOffline'));
        }
      }
    },
    [client, workId, waitForJob, fail, reloadWork],
  );

  /** 「用 AI 起草」 on an empty article. */
  const draft = useCallback(
    (brief: string, length: DocLength) => {
      if (model === null) return;
      hapticSelection();
      withConsent(() => {
        void (async () => {
          const revision = await flushWork();
          if (revision === null) {
            setError(af('saveFirstFailed'));
            return;
          }
          await runRewrite(
            buildDraftRequest({
              provider: model.provider,
              model: model.model,
              baseRevision: revision,
              brief,
              length,
            }),
            'draft',
            revision,
          );
        })();
      });
    },
    [model, withConsent, flushWork, setError, runRewrite],
  );

  /** Continue, polish, shorten, expand or re-tone the text (or the selected passage). */
  const rewrite = useCallback(
    (action: DocAction, tone?: string) => {
      if (model === null) return;
      hapticSelection();
      withConsent(() => {
        void (async () => {
          const revision = await flushWork();
          if (revision === null) {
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
            }),
            action,
            revision,
          );
        })();
      });
    },
    [model, withConsent, flushWork, setError, runRewrite],
  );

  const canUndo = note !== null && canUndoWorkWrite(workRevision, note.written);

  /** Undo the last write while it is still the latest; otherwise the history is the way. */
  const undo = useCallback(
    (openHistory: () => void) => {
      if (note === null || workRevision === null) return;
      if (!canUndoWorkWrite(workRevision, note.written)) {
        openHistory();
        return;
      }
      void client.works
        .restore(workId, note.before, { base_revision: workRevision })
        .then(() => {
          setNote(null);
          reloadWork();
        })
        .catch(() => {
          setError(af('undoFailed'));
        });
    },
    [note, workRevision, client, workId, reloadWork, setError],
  );

  // ---- the work's own title (any work) and description (picture and video works) ----
  const [undone, setUndone] = useState<Record<string, true>>({});
  const workSlot = (field: 'title' | 'description') => aiFill.slots[slotOf('work', field)];
  const workUndone = (field: 'title' | 'description'): boolean => undone[field] === true;
  const runWorkField = useCallback(
    (field: 'title' | 'description', platform: Platform, hasText: boolean) => {
      if (model === null) return;
      hapticSelection();
      setUndone((prev) => {
        const kept: Record<string, true> = {};
        for (const [k, v] of Object.entries(prev)) if (k !== field) kept[k] = v;
        return kept;
      });
      withConsent(() => {
        void (async () => {
          const revision = await flushWork();
          if (revision === null) {
            setError(af('saveFirstFailed'));
            return;
          }
          const request =
            field === 'title'
              ? buildTitleRequest({
                  platform,
                  workRevision: revision,
                  provider: model.provider,
                  model: model.model,
                  language: aiSetup.language,
                })
              : buildDescriptionRequest({
                  platform,
                  workRevision: revision,
                  hasText,
                  provider: model.provider,
                  model: model.model,
                  language: aiSetup.language,
                });
          await aiFill.submit([{ request, slots: [slotOf('work', field)] }]);
        })();
      });
    },
    [model, withConsent, flushWork, setError, aiFill, aiSetup.language],
  );
  const undoWorkField = useCallback(
    (field: 'title' | 'description', openHistory: () => void) => {
      const slot = aiFill.slots[slotOf('work', field)];
      const before = slot?.beforeWork;
      if (before === undefined || workRevision === null) return;
      if (!canUndoWorkWrite(workRevision, slot?.result?.revision_id)) {
        openHistory();
        return;
      }
      void client.works
        .restore(workId, before, { base_revision: workRevision })
        .then(() => {
          setUndone((prev) => ({ ...prev, [field]: true }));
          reloadWork();
        })
        .catch(() => {
          setError(af('undoFailed'));
        });
    },
    [aiFill.slots, workRevision, client, workId, reloadWork, setError],
  );

  return {
    aiSetup,
    aiFill,
    ready,
    phase,
    note,
    canUndo,
    dismiss: () => {
      setPhase({ kind: 'idle' });
    },
    draft,
    rewrite,
    undo,
    runWorkField,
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
