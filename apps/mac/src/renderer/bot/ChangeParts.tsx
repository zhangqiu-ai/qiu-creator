import type { BotCardOf, BotChange, BotResolve, BotWork } from '@qiu-creator/contracts';
import { Button } from '@ui-sdk/react/button';
import { useCallback, useRef, useState } from 'react';
import { CHAR_DIFF_MAX, charDiff, graphemes } from '../char-diff.js';
import { Icon, type IconName } from '../Icon.js';
import { errorText, t } from '../i18n.js';
import { isConflict } from '../creator-bot.js';
import { diffSentences } from '../rewrite-diff.js';
import { ActButton } from './ActButton.js';
import { refined, type Passage } from './proposed.js';
import { LoadLine, useLoaded, WorkPlatforms } from './WorkPlatforms.js';
import { WorkCover, workTitle, type BotHost } from './WorkRows.js';

/** What the buttons of one reply do. A rejection is shown where the button is. */
export interface TurnActions {
  undo: (changeId: string, redo: boolean) => Promise<void>;
  retryStep: (changeId: string, useLatest: boolean) => Promise<void>;
  /** The work was changed since the question: a step is tried again on its latest text. */
  changed: boolean;
  resolve: (
    confirmationId: string,
    approve: boolean,
    scheduleOverride?: BotResolve['schedule_override'],
  ) => Promise<void>;
  /** 更改: the request goes back into the input. */
  edit: () => void;
  /** 重新問 after a confirmation ran out. */
  again: () => Promise<void>;
  pick: (work: BotWork) => Promise<void>;
  /** The whole reply is offered again: its steps are not, one by one. */
  whole?: boolean;
  /** The step being tried again by itself. */
  retrying: string | undefined;
}

/** Runs one action at a time and keeps what went wrong. */
export function useAction(): {
  busy: boolean;
  error: string | null;
  run: (action: () => Promise<unknown>, conflict?: string) => void;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);
  const run = (action: () => Promise<unknown>, conflict?: string) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    action()
      .catch((err: unknown) => {
        setError(conflict !== undefined && isConflict(err) ? conflict : errorText(err));
      })
      .finally(() => {
        running.current = false;
        setBusy(false);
      });
  };
  return { busy, error, run };
}

function Marked({ passages }: { passages: readonly Passage[] }) {
  return passages.map(({ op, text }, i) =>
    op === 'removed' ? (
      <del key={i}>{text}</del>
    ) : op === 'added' ? (
      <ins key={i}>{text}</ins>
    ) : (
      <span key={i}>{text}</span>
    ),
  );
}

export function Diff({ passages, cut = false }: { passages: readonly Passage[]; cut?: boolean }) {
  return (
    <div className="bx-diff">
      <Marked passages={refined(passages)} />
      {cut && <small>{t('botReply.diffCut')}</small>}
    </div>
  );
}

/** Every place that would change. */
export function Changes({ changes }: { changes: readonly Passage[][] }) {
  return (
    <ul className="bx-changes">
      {changes.map((passages, i) => (
        <li key={i}>
          <Marked passages={passages} />
        </li>
      ))}
    </ul>
  );
}

/** Kept text longer than this is cut to its ends. */
const KEPT_MAX = 80;

/** Two versions of a text, short enough to read in a card. */
export function passagesOf(before: string, after: string): Passage[] {
  const short = [before, after].every((text) => graphemes(text).length <= CHAR_DIFF_MAX);
  const all: Passage[] = short
    ? charDiff(before, after).map(({ kind, text }) => ({
        op: kind === 'del' ? 'removed' : kind === 'ins' ? 'added' : 'same',
        text,
      }))
    : diffSentences(before, after).flatMap((part): Passage[] =>
        part.kind === 'same'
          ? [{ op: 'same', text: part.text }]
          : [
              { op: 'removed', text: part.before },
              { op: 'added', text: part.after },
            ],
      );
  return all
    .filter(({ text }) => text !== '')
    .map((part, i) => {
      const chars = graphemes(part.text);
      if (part.op !== 'same' || chars.length <= KEPT_MAX) return part;
      const half = KEPT_MAX / 2;
      const head = i === 0 ? '' : chars.slice(0, half).join('');
      const tail = i === all.length - 1 ? '' : chars.slice(-half).join('');
      return { op: 'same', text: `${head}…${tail}` };
    });
}

function RevisionDiff({
  host,
  workId,
  from,
  to,
}: {
  host: BotHost;
  workId: string;
  from: string;
  to: string;
}) {
  const read = useCallback(async () => {
    const [before, after] = await Promise.all([
      host.client.works.revision(workId, from),
      host.client.works.revision(workId, to),
    ]);
    return passagesOf(before.markdown, after.markdown);
  }, [host.client, workId, from, to]);
  const { value, failed, again } = useLoaded(read);
  return value === undefined ? (
    <LoadLine failed={failed} again={again} />
  ) : (
    <Diff passages={value} />
  );
}

const MARK = {
  done: 'check',
  failed: 'alertCircle',
  undone: 'undo',
  todo: 'circleDashed',
  busy: 'loader',
} as const satisfies Record<BotChange['state'] | 'busy', IconName>;

function Step({
  change,
  work,
  host,
  actions,
}: {
  change: BotChange;
  work: BotWork | null;
  host: BotHost;
  actions: TurnActions;
}) {
  const { busy, error, run } = useAction();
  const [open, setOpen] = useState(false);
  const [moved, setMoved] = useState(false);
  const latest = moved || actions.changed;
  const { id, state, can_undo, can_retry, from_revision: from, to_revision: to } = change;
  const doing = actions.retrying === id;
  const shown = doing ? 'busy' : state;
  const note = {
    done: change.note,
    failed: change.note,
    undone: t('botReply.undone'),
    todo: t('botReply.todo'),
    busy: t('botReply.doing'),
  }[shown];
  const view =
    shown !== 'done' || work === null
      ? null
      : from !== null && to !== null
        ? 'changes'
        : change.platform !== null
          ? 'details'
          : null;
  const undo = (redo: boolean) => {
    run(() => actions.undo(id, redo), t('botReply.changedSince'));
  };
  return (
    <li>
      <div className="bx-did" data-state={shown}>
        <Icon name={MARK[shown]} size={16} />
        <span>
          <b>{change.label}</b>
          {note !== null && <small>{note}</small>}
          {error !== null && <small role="alert">{error}</small>}
        </span>
        <span className="bx-acts">
          {view !== null && (
            <Button
              className="bx-text-btn"
              aria-expanded={open}
              onClick={() => {
                setOpen(!open);
              }}
            >
              {view === 'changes'
                ? t(open ? 'botReply.hideChanges' : 'botReply.seeChanges')
                : t(open ? 'botReply.hideDetails' : 'botReply.seeDetails')}
            </Button>
          )}
          {(shown === 'done' || shown === 'undone') && can_undo && (
            <ActButton
              className={shown === 'done' ? 'bx-text-btn bx-text-btn--quiet' : 'bx-text-btn'}
              disabled={busy}
              onClick={() => {
                undo(shown === 'undone');
              }}
            >
              {t(shown === 'undone' ? 'botReply.redo' : 'botReply.undo')}
            </ActButton>
          )}
          {shown === 'done' && !can_undo && from !== null && work !== null && (
            <Button
              className="bx-text-btn bx-text-btn--quiet"
              onClick={() => {
                host.openHistory(work.id);
              }}
            >
              {t('botReply.openHistory')}
            </Button>
          )}
          {shown === 'failed' && can_retry && actions.whole !== true && (
            <ActButton
              className="bx-text-btn"
              disabled={busy}
              onClick={() => {
                run(async () => {
                  try {
                    await actions.retryStep(id, latest);
                  } catch (err) {
                    if (isConflict(err)) setMoved(true);
                    throw err;
                  }
                }, t('botReply.stale'));
              }}
            >
              {t(moved ? 'botReply.useLatest' : 'common.retry')}
            </ActButton>
          )}
        </span>
      </div>
      {open && view !== null && work !== null && (
        <div className="bx-inline">
          {view === 'changes' && from !== null && to !== null ? (
            <RevisionDiff host={host} workId={work.id} from={from} to={to} />
          ) : (
            <WorkPlatforms
              client={host.client}
              workId={work.id}
              only={change.platform ?? undefined}
            />
          )}
        </div>
      )}
    </li>
  );
}

/** 做了什麼: one line each, each undone or tried again by itself. */
export function DoneCard({
  card,
  host,
  actions,
}: {
  card: BotCardOf<'done'>;
  host: BotHost;
  actions: TurnActions;
}) {
  const { work } = card;
  return (
    <div className="bx-card">
      {work !== null && (
        <Button
          className="bx-row"
          onClick={() => {
            host.openWork(work.id);
          }}
        >
          <WorkCover work={work} />
          <span className="bx-what">
            <b>{workTitle(work)}</b>
          </span>
          <Icon name="chevronRight" size={14} />
        </Button>
      )}
      <ul className="bx-dids">
        {card.steps.map((change) => (
          <Step key={change.id} change={change} work={work} host={host} actions={actions} />
        ))}
      </ul>
    </div>
  );
}

/** 改稿: what changed in the text, and the way back. */
export function EditCard({
  card,
  host,
  actions,
}: {
  card: BotCardOf<'edit'>;
  host: BotHost;
  actions: TurnActions;
}) {
  const { busy, error, run } = useAction();
  const { work, change } = card;
  const undone = change.state === 'undone';
  const later = change.state === 'done' && !change.can_undo;
  return (
    <div className="bx-card">
      <div className="bx-row">
        <WorkCover work={work} />
        <span className="bx-what">
          <b>{workTitle(work)}</b>
          <small>
            {undone
              ? t('botReply.undone')
              : t('botReply.chars', { before: card.chars_before, after: card.chars_after })}
          </small>
        </span>
      </div>
      {!undone && <Diff passages={card.diff} cut={card.truncated} />}
      {later && <p className="bx-note">{t('botReply.later')}</p>}
      {error !== null && (
        <p className="bx-note" role="alert">
          {error}
        </p>
      )}
      <div className="bx-foot">
        {later ? (
          <Button
            className="bx-btn"
            onClick={() => {
              host.openHistory(work.id);
            }}
          >
            {t('botReply.openHistory')}
          </Button>
        ) : (
          change.can_undo && (
            <ActButton
              className="bx-btn"
              disabled={busy}
              onClick={() => {
                run(() => actions.undo(change.id, undone), t('botReply.changedSince'));
              }}
            >
              {t(undone ? 'botReply.redo' : 'botReply.undo')}
            </ActButton>
          )
        )}
        <Button
          className="bx-btn"
          onClick={() => {
            host.openWork(work.id);
          }}
        >
          {t('botReply.openWork')}
        </Button>
      </div>
    </div>
  );
}
