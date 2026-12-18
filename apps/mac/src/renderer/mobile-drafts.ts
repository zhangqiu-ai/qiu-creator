import { useEffect, useRef, useState } from 'react';
import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { BrowserDraftJob, BrowserDraftReport, WorkDetail } from '@qiu-creator/contracts';
import type { DraftState } from '../shared/draft-browser.js';
import type { BrowserVersions } from './draft-browser-context.js';
import type { Tab } from './tabs.js';
import type { EditorHandles } from './work-actions.js';

interface Workspace {
  tab: Tab | null;
  open: boolean;
  reveal(work: WorkDetail): void;
  sessions: BrowserVersions;
  handles: EditorHandles;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const stopped: BrowserDraftReport = { phase: 'stopped' };
const unknown: BrowserDraftReport = { phase: 'unverified', error: 'save-unknown' };
const busy: BrowserDraftReport = { phase: 'error', error: 'busy' };
const revision: BrowserDraftReport = { phase: 'error', error: 'revision' };

function terminal(state: DraftState): BrowserDraftReport {
  switch (state.phase) {
    case 'saved':
    case 'unverified':
    case 'stopped':
    case 'error':
      return { phase: state.phase, error: state.error };
    default:
      return unknown;
  }
}

// A claim is never replayed, even if the phone disconnects or the Mac reloads.
// Both entry points drive the very same visible native browser and stop control.
async function execute(
  client: CreatorHubClient,
  job: BrowserDraftJob,
  workspace: () => Workspace,
  signal: AbortSignal,
): Promise<BrowserDraftReport> {
  const bridge = window.creatorhub;
  if (!bridge) return busy;
  const { id, workId, workRevision, platform, variantRevision } = job;
  const state = () => bridge.draftBrowser({ type: 'state' });
  let started = false;
  let lastReport = 0;
  const running = () => !signal.aborted;
  const checkpoint = async (status: BrowserDraftReport, force = false) => {
    if (signal.aborted) return false;
    if (!force && Date.now() - lastReport < 900) return true;
    const result = await client.browserDrafts.report(id, status);
    lastReport = Date.now();
    return running() && !result.cancelRequested && result.phase === status.phase;
  };
  const stop = async () => {
    const result = await bridge.draftBrowser({ type: 'stop', remoteId: id });
    return result.remoteId === id ? terminal(result) : unknown;
  };
  try {
    const current = await state();
    if (
      current.busy ||
      ['stopped', 'unverified'].includes(current.phase) ||
      document.querySelector('[aria-modal=true], [role=alertdialog]')
    )
      return busy;
    const previous = workspace().tab;
    if (previous && (previous.unsaved || previous.conflict || previous.aiBusy)) return busy;
    const work = await client.works.get(workId);
    if (work.current_revision_id !== workRevision || work.deleted_at != null) return revision;
    if (!(await checkpoint({ phase: 'connecting' }, true))) return stopped;
    if (workspace().tab?.id !== previous?.id) return busy;
    workspace().reveal(work);
    const until = Date.now() + 45000;
    let opened = false;
    while (Date.now() < until) {
      await pause(120);
      if (!(await checkpoint({ phase: 'connecting' }))) return stopped;
      const view = workspace();
      if (!view.open || view.tab?.id !== workId) return stopped;
      const tab = view.tab;
      if (tab.unsaved || tab.conflict || tab.aiBusy || tab.missing) return revision;
      const editor = view.handles.get(workId);
      const variant = view.sessions.get(workId)?.get(platform);
      if (!editor || !variant) continue;
      if (
        editor.savedRevision() !== workRevision ||
        variant.hasPending() ||
        variant.snapshot.status !== 'saved' ||
        variant.snapshot.view.revision !== variantRevision
      )
        return revision;
      if (!opened) {
        const before = await state();
        if (before.busy || signal.aborted) return busy;
        await bridge.draftBrowser({ type: 'open', platform });
        opened = true;
        continue;
      }
      const status = await state();
      if (status.platform !== platform || status.busy) return stopped;
      if (status.phase === 'connecting') continue;
      if (status.phase === 'error') return terminal(status);
      if (status.phase !== 'ready') return busy;
      if (!status.visible || !status.direct) continue;
      if (!(await checkpoint({ phase: 'preparing' }, true))) return stopped;
      if (
        !workspace().open ||
        workspace().tab?.id !== workId ||
        editor.savedRevision() !== workRevision ||
        variant.hasPending() ||
        variant.snapshot.view.revision !== variantRevision
      )
        return revision;
      const result = await bridge.draftBrowser({
        type: 'save',
        request: { remoteId: id, workId, platform, workRevision, variantRevision },
      });
      if (result.remoteId !== id) return busy;
      started = true;
      break;
    }
    if (!started) return { phase: 'error', error: 'network' };
    while (!signal.aborted) {
      const current = await state();
      if (current.remoteId !== id) return unknown;
      if (!current.busy) return terminal(current);
      const phase = current.phase;
      if (phase === 'home' || phase === 'ready') return await stop();
      if (!(await checkpoint({ phase }))) return await stop();
      await pause(220);
    }
    return await stop();
  } catch {
    if (started) return stop().catch(() => unknown);
    return { phase: 'error', error: 'offline' };
  }
}

export function useMobileDrafts(client: CreatorHubClient | null, workspace: Workspace) {
  const latest = useRef(workspace);
  latest.current = workspace;
  const [pending, setPending] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!client || !window.creatorhub) return;
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const { job } = await client.browserDrafts.claim();
        if (!job) return;
        if (closed) {
          await client.browserDrafts.report(job.id, stopped);
          return;
        }
        const controller = new AbortController();
        active.current = controller;
        setPending(true);
        const result = await execute(client, job, () => latest.current, controller.signal);
        await client.browserDrafts.report(job.id, result);
      } catch {
        // A lost outcome expires as unverified on the server. Never re-submit it.
      } finally {
        if (!closed) {
          active.current = null;
          setPending(false);
          timer = setTimeout(() => {
            void poll();
          }, 3000);
        }
      }
    };
    void poll();
    return () => {
      closed = true;
      clearTimeout(timer);
      active.current?.abort();
    };
  }, [client]);
  return { pending, stop: () => active.current?.abort() };
}
