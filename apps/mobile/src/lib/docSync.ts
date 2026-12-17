import type { AiJobRecord } from '@qiu-creator/contracts';
import { runErrorKey } from './aiFill.ts';
import { displayBody, renameBodyHeading } from './markdown.ts';

/**
 * Keeping what the user types safe from what the service writes (QC-274).
 *
 * The screen keeps three texts: what the editor shows (local), what was last
 * saved or loaded (base), and what the service has now (server). These pure
 * rules decide which one wins, field by field, so a rewrite or a draft that
 * lands while the user is typing never makes their text vanish.
 */

export interface DocText {
  title: string;
  frontMatter: string;
  body: string;
}

/**
 * A work an older build created: the only text is its own title as a heading.
 * It shows as blank (the heading is the title), but the service sees text, so
 * 「用 AI 起草」 would be refused until the heading is cleared.
 */
export function onlyTitleHeading(text: DocText): boolean {
  return text.body.trim() !== '' && displayBody(text.body, text.title).trim() === '';
}

export interface ReloadPlan {
  /** `keep`: the editor's title stays as typed. */
  title: 'server' | 'keep';
  /**
   * `server`: the editor takes the service's text. `keep`: as typed.
   * `keep-renamed`: as typed, with the first heading following a title the
   * service changed.
   */
  text: 'server' | 'keep' | 'keep-renamed';
  /**
   * The work's revision may move to the service's: nothing the user typed
   * stands against a change the service made, so the next save cannot lose
   * the service's change. `false`: keep the old revision so the save comes
   * back as a conflict and the user chooses (both versions stay in the history).
   */
  adopt: boolean;
}

const sameTitle = (a: string, b: string): boolean => a.trim() === b.trim();

/** Whether the editor holds something not saved yet. */
export function touchedOf(local: DocText, base: DocText): { title: boolean; text: boolean } {
  return {
    title: !sameTitle(local.title, base.title) && local.title.trim() !== '',
    text: local.frontMatter !== base.frontMatter || local.body !== base.body,
  };
}

export function reloadPlan(local: DocText, base: DocText, server: DocText): ReloadPlan {
  const touched = touchedOf(local, base);
  const titleMoved = !sameTitle(server.title, base.title);
  const textMoved = server.frontMatter !== base.frontMatter || server.body !== base.body;
  if (!touched.title && !touched.text) return { title: 'server', text: 'server', adopt: true };

  // A heading that follows the title is the service's doing too: not a change of the text.
  const followsTitle =
    titleMoved &&
    server.frontMatter === base.frontMatter &&
    server.body === renameBodyHeading(base.body, base.title, server.title);

  const titleStands = touched.title && titleMoved;
  const textStands = touched.text && textMoved && !followsTitle;
  return {
    title: touched.title ? 'keep' : 'server',
    text: !touched.text ? 'server' : followsTitle ? 'keep-renamed' : 'keep',
    adopt: !titleStands && !textStands,
  };
}

/** What the editor holds after a reload, from the plan. */
export function applyPlan(plan: ReloadPlan, local: DocText, server: DocText): DocText {
  return {
    title: plan.title === 'keep' ? local.title : server.title,
    frontMatter: plan.text === 'server' ? server.frontMatter : local.frontMatter,
    body:
      plan.text === 'server'
        ? server.body
        : plan.text === 'keep-renamed'
          ? renameBodyHeading(local.body, local.title, server.title)
          : local.body,
  };
}

/** After a save: whether what was sent is still all there is (nothing typed since). */
export function stillClean(local: DocText, sent: DocText): boolean {
  return (
    local.title.trim() === sent.title.trim() &&
    local.frontMatter === sent.frontMatter &&
    local.body === sent.body
  );
}

/**
 * A rewrite's result waits for a decision instead of being written when the
 * user typed since it was asked for: it was made from an older text.
 */
export function rewriteMayWrite(sent: DocText, local: DocText): boolean {
  return stillClean(local, sent);
}

/**
 * Did the author type while a rewrite or draft ran? Only an unsaved edit counts: the text on
 * screen differs from what was sent AND from the latest saved text. The service's own write can
 * reach the page (a change event reloads it) before the job's result is handled, and then the
 * screen holds that write, which is not the author's typing.
 */
export function authorTyped(sent: DocText, local: DocText, base: DocText): boolean {
  return !stillClean(local, sent) && !stillClean(local, base);
}

/** The service's rewrite jobs of one work, newest first, that the phone may still offer. */
export interface PendingRewrite {
  job: AiJobRecord;
  /** The revision the text was written from. */
  source: string;
}

type RewriteView = {
  mode: string;
  continues: boolean;
};

export function rewriteViewOf(job: AiJobRecord): RewriteView | null {
  const task = job.task;
  if (task?.type !== 'rewrite') return null;
  return { mode: task.mode, continues: task.continues === true };
}

/**
 * Rewrite jobs worth picking up again: still running, or finished but never
 * accepted and made from the revision the work is at now. Drafts are written by
 * the service itself, so they never wait for a decision. Anything the user
 * skipped (`dismissed`) never shows again.
 */
export function pendingRewrites(
  jobs: readonly AiJobRecord[],
  currentRevision: string | null,
  dismissed: ReadonlySet<string>,
  sourceOf: (job: AiJobRecord) => string | null,
): { running: AiJobRecord | null; ready: PendingRewrite | null } {
  let running: AiJobRecord | null = null;
  let ready: PendingRewrite | null = null;
  const sorted = [...jobs].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  for (const job of sorted) {
    const view = rewriteViewOf(job);
    if (view === null || view.mode === 'draft' || dismissed.has(job.id)) continue;
    if (job.status === 'queued' || job.status === 'running') {
      running ??= job;
    } else if (
      job.status === 'succeeded' &&
      (job.accepted_revision_id === null || job.accepted_revision_id === undefined)
    ) {
      const source = sourceOf(job);
      if (source !== null && source === currentRevision) ready ??= { job, source };
    }
  }
  return { running, ready };
}

/** The error text key of a failed rewrite or draft. */
export function docErrorKey(
  code: string | null,
  offline: boolean,
): ReturnType<typeof runErrorKey> | 'truncated' {
  if (offline) return 'offline';
  if (code === 'output_truncated' || code === 'invalid_output') return 'truncated';
  return runErrorKey(code, false);
}

/** Wait before asking for the cost again, while the user is still typing. */
export const ESTIMATE_DEBOUNCE_MS = 400;

/** The rewrite came back as the very text that was sent: nothing to write or undo. */
export function rewriteUnchanged(sentMarkdown: string, fullMarkdown: string): boolean {
  return sentMarkdown === fullMarkdown;
}
