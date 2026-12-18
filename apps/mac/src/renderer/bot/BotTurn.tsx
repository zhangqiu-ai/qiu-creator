import type { BotRetryRequest, BotTask } from '@qiu-creator/contracts';
import { announce } from '@ui-sdk/core';
import { Button } from '@ui-sdk/react/button';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu';
import { useEffect, useState } from 'react';
import { botStepText, isConflict, onlyStepFailed, writingTask } from '../creator-bot.js';
import { WORK_TYPE } from '../format.js';
import { copyText } from '../FullTextResults.js';
import { Icon } from '../Icon.js';
import { formatDateTime, formatNumber, t } from '../i18n.js';
import { Sources } from '../memory/ChatMemory.js';
import { moves, useMotionMode } from '../motion-mode.js';
import { redactSecrets } from '../server-text.js';
import { BotCards, type SourceAsk } from './BotCards.js';
import { BotFace, BotWaiting } from './BotFace.js';
import { useAction, type TurnActions } from './ChangeParts.js';
import { ActButton } from './ActButton.js';
import { ConfirmationCard, oldConfirmation } from './ConfirmationCard.js';
import { ReplyText, useTypedText } from './StreamedReply.js';
import { dayAndTime } from './when.js';
import { workTitle, type BotHost } from './WorkRows.js';

export interface BotTurnProps {
  task: BotTask;
  previous?: BotTask | undefined;
  /** Nothing was said after it: it offers what to ask next. */
  newest: boolean;
  picked?: string | undefined;
  host: BotHost;
  actions: TurnActions;
  onStop: () => Promise<void>;
  onRetry: (options: Omit<BotRetryRequest, 'attempt'>) => Promise<void>;
  /** A turn from a service that cannot answer in place: look at the request, then send it anew. */
  onReview: () => void;
  /** False while a message is being sent. */
  ready: boolean;
  onAsk: (text: string) => void;
  onOpenServices: () => void;
}

const PAUSE_MS = 15 * 60_000;

/** A quiet line between two turns: another day, or a pause. */
export function timeBetween(iso: string, before: string | undefined, now = new Date()): string {
  const at = new Date(iso);
  if (before !== undefined) {
    const last = new Date(before);
    if (last.toDateString() === at.toDateString() && at.getTime() - last.getTime() < PAUSE_MS)
      return '';
  }
  return dayAndTime(iso, now);
}

/** One message and its reply. */
export function BotTurn(props: BotTurnProps) {
  const { task, previous } = props;
  const between = timeBetween(task.created_at, previous?.created_at);
  return (
    <article className="bx-turn" data-status={task.status}>
      {between !== '' && (
        <time
          className="bx-sep"
          dateTime={task.created_at}
          title={formatDateTime(new Date(task.created_at))}
        >
          {between}
        </time>
      )}
      {task.origin !== 'proactive_reminder' && task.text.trim() !== '' && (
        <p className="bx-me">{task.text}</p>
      )}
      {task.joined?.map(({ text, at }, i) => (
        <p key={`${at}-${String(i)}`} className="bx-me bx-me--more">
          {text}
        </p>
      ))}
      <BotReply {...props} />
    </article>
  );
}

function BotReply({
  task,
  newest,
  picked,
  host,
  actions,
  onStop,
  onRetry,
  onReview,
  ready,
  onAsk,
  onOpenServices,
}: BotTurnProps) {
  const [source, setSource] = useState<SourceAsk>();
  const [tech, setTech] = useState(false);
  const failed = task.status === 'failed' && !onlyStepFailed(task);
  // Trying the whole reply again takes in the step that failed on the way.
  const whole = failed && (task.attempt === undefined || task.retry?.can_retry !== false);
  const stopped = task.status === 'cancelled';
  // One step tried again by itself leaves the rest of the reply where it is.
  const writing = writingTask(task) && actions.retrying === undefined;
  const { shown, typing } = useTypedText(failed ? '' : task.reply, writing, stopped);
  const waiting = writing && shown === '';
  const animated = moves(useMotionMode());
  const [face, setFace] = useState<'no' | 'waiting' | 'leaving'>(waiting ? 'waiting' : 'no');
  if (waiting && face !== 'waiting') setFace('waiting');
  if (!waiting && face === 'waiting') setFace(animated && shown !== '' ? 'leaving' : 'no');
  const [live, setLive] = useState(writing);
  if (writing && !live) setLive(true);

  const cards = task.cards ?? [];
  const asks = cards.some((card) => card.kind === 'confirmation');
  const old = task.status === 'waiting' && !asks ? task.confirmation : undefined;
  const ended = !writing && !typing;
  return (
    <div className="bx-a" aria-busy={writing || typing}>
      {waiting && (
        <BotWaiting
          since={task.started_at ?? task.created_at}
          many={task.steps.length > 1 || !!task.joined?.length}
        />
      )}
      {face === 'leaving' && (
        <span
          className="bx-gone"
          onAnimationEnd={() => {
            setFace('no');
          }}
        >
          <BotFace />
        </span>
      )}
      {shown !== '' && (
        <ReplyText
          text={shown}
          typing={typing}
          sources={cards.flatMap((card) =>
            card.kind === 'sources' ? card.items.map((item) => item.n) : [],
          )}
          onSource={(n) => {
            setSource({ n, at: (source?.at ?? 0) + 1 });
          }}
        />
      )}
      {failed && (
        <Failed
          task={task}
          host={host}
          ready={ready}
          onRetry={onRetry}
          onReview={onReview}
          onOpenServices={onOpenServices}
        />
      )}
      {ended && (
        <div className="bx-rest" data-live={live || undefined}>
          <BotCards
            cards={cards}
            host={host}
            actions={{ ...actions, whole }}
            picked={picked}
            source={source}
          />
          {old && (
            <ConfirmationCard
              key={old.id}
              card={oldConfirmation(old)}
              host={host}
              actions={actions}
            />
          )}
          {task.status === 'waiting' && !asks && !old && <Watching task={task} onStop={onStop} />}
          {stopped && !asks && (
            <Stopped task={task} ready={ready} onRetry={onRetry} onReview={onReview} />
          )}
          {task.attempt === undefined && !task.cards && <OldWorks task={task} host={host} />}
          <Sources used={task.memory_used} sent={task.memory_sent} omitted={task.memory_omitted} />
          {tech && <Details task={task} />}
          {newest && task.status === 'succeeded' && !!task.next?.length && (
            <div className="bx-next">
              {task.next.map((text) => (
                <Button
                  key={text}
                  disabled={!ready}
                  onClick={() => {
                    onAsk(text);
                  }}
                >
                  {text}
                </Button>
              ))}
            </div>
          )}
          <More
            text={task.reply}
            tech={tech}
            onTech={() => {
              setTech(!tech);
            }}
          />
        </div>
      )}
    </div>
  );
}

type Again = Pick<BotTurnProps, 'task' | 'ready' | 'onRetry' | 'onReview'>;

/**
 * 重試 in place. When the work was changed since the question, its latest text is only used once
 * the author says so; the service has the last word (409).
 */
function useRetry({ task, onRetry, onReview }: Again) {
  const { busy, error, run } = useAction();
  const [asking, setAsking] = useState(false);
  const go = (options: Omit<BotRetryRequest, 'attempt'>) => {
    run(async () => {
      try {
        await onRetry(options);
        setAsking(false);
      } catch (err) {
        if (!isConflict(err)) throw err;
        setAsking(true);
      }
    });
  };
  const start = (mode: 'retry' | 'continue') => {
    if (task.attempt === undefined) onReview();
    else if (task.retry?.target_changed === true) setAsking(true);
    else go({ mode });
  };
  return { busy, error, asking, setAsking, go, start };
}

function Stale({
  retry,
  mode,
}: {
  retry: ReturnType<typeof useRetry>;
  mode: 'retry' | 'continue';
}) {
  return (
    <div className="bx-line" role="alert">
      <span>{t('botReply.stale')}</span>
      <ActButton
        className="bx-text-btn"
        disabled={retry.busy}
        onClick={() => {
          retry.go({ mode, use_latest: true });
        }}
      >
        {t('botReply.useLatest')}
      </ActButton>
      <ActButton
        className="bx-text-btn bx-text-btn--quiet"
        onClick={() => {
          retry.setAsking(false);
        }}
      >
        {t('common.cancel')}
      </ActButton>
      {retry.error !== null && <small className="bx-error">{retry.error}</small>}
    </div>
  );
}

/** One calm sentence and a way on. Why it failed is under 技術細節. */
function Failed({
  onOpenServices,
  host,
  ...again
}: Again & Pick<BotTurnProps, 'onOpenServices' | 'host'>) {
  const { task, ready } = again;
  const retry = useRetry(again);
  const runNow = useAction();
  if (retry.asking) return <Stale retry={retry} mode="retry" />;
  const missedScheduleId =
    task.origin === 'proactive_reminder' && task.schedule_id !== undefined
      ? task.schedule_id
      : undefined;
  return (
    <div className="bx-line" role="alert">
      <span>{task.reply || t('botReply.failed')}</span>
      {task.error?.code === 'setup_needed' && (
        <ActButton className="bx-text-btn" onClick={onOpenServices}>
          {t('botReply.openServices')}
        </ActButton>
      )}
      {missedScheduleId !== undefined ? (
        <ActButton
          className="bx-text-btn"
          disabled={runNow.busy || !ready}
          onClick={() => {
            runNow.run(() => host.client.bot.runSchedule(missedScheduleId));
          }}
        >
          {t('botReply.scheduleRunNow')}
        </ActButton>
      ) : (
        (task.attempt === undefined || task.retry?.can_retry !== false) && (
          <ActButton
            className="bx-text-btn"
            disabled={retry.busy || !ready}
            onClick={() => {
              retry.start('retry');
            }}
          >
            {t('common.retry')}
          </ActButton>
        )
      )}
      {(retry.error ?? runNow.error) !== null && (
        <small className="bx-error">{retry.error ?? runNow.error}</small>
      )}
    </div>
  );
}

function Stopped(again: Again) {
  const { task, ready } = again;
  const retry = useRetry(again);
  const mode = task.reply !== '' && task.cut_at != null ? 'continue' : 'retry';
  if (retry.asking) return <Stale retry={retry} mode={mode} />;
  const can = task.attempt === undefined ? task.reply === '' : task.retry?.can_retry === true;
  return (
    <div className="bx-line bx-line--quiet">
      <span role="status">{t('botReply.stopped')}</span>
      {can && (
        <ActButton
          className="bx-text-btn"
          disabled={retry.busy || !ready}
          onClick={() => {
            retry.start(mode);
          }}
        >
          {t(mode === 'continue' ? 'botReply.resume' : 'botReply.askAgain')}
        </ActButton>
      )}
      {retry.error !== null && (
        <small className="bx-error" role="alert">
          {retry.error}
        </small>
      )}
    </div>
  );
}

/** A check that goes on by itself until its time: when it looks again, and how to end it. */
function Watching({ task, onStop }: { task: BotTask; onStop: () => Promise<void> }) {
  const { busy, error, run } = useAction();
  return (
    <div className="bx-line bx-line--quiet">
      <span role="status">{t('bot.waiting')}</span>
      {task.next_run_at !== null && (
        <time dateTime={task.next_run_at}>
          {t('bot.next', { time: formatDateTime(new Date(task.next_run_at)) })}
        </time>
      )}
      <Button
        className="bx-text-btn"
        disabled={busy}
        onClick={() => {
          run(onStop);
        }}
      >
        {t('ai.stop')}
      </Button>
      {error !== null && (
        <small className="bx-error" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}

/** A reply from before the cards names its works only by title. */
function OldWorks({ task, host }: { task: BotTask; host: BotHost }) {
  const results = task.results ?? [];
  const about = results.some((result) => result.id === task.work_id) ? null : task.work_id;
  return (
    <>
      {results.length > 0 && (
        <ul className="bx-card" aria-label={t('bot.results')}>
          {results.map((work) => (
            <li key={work.id}>
              <Button
                className="bx-row"
                onClick={() => {
                  host.openWork(work.id);
                }}
              >
                <Icon name={WORK_TYPE[work.type].icon} size={16} />
                <span className="bx-what">
                  <b>{workTitle(work)}</b>
                  <small>{WORK_TYPE[work.type].label}</small>
                </span>
                <Icon name="chevronRight" size={14} />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {about !== null && (
        <div className="bx-line bx-line--quiet">
          {!!task.work_title && <span>{task.work_title}</span>}
          <Button
            className="bx-text-btn"
            onClick={() => {
              host.openWork(about);
            }}
          >
            {t('bot.openWork')}
          </Button>
        </div>
      )}
    </>
  );
}

function More({ text, tech, onTech }: { text: string; tech: boolean; onTech: () => void }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => {
      setCopied(null);
    }, 2000);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);
  return (
    <Menu>
      <MenuTrigger
        className="bx-dots"
        data-shown={copied !== null || undefined}
        aria-label={t('botReply.more')}
        title={t('botReply.more')}
      >
        <Icon name={copied === null ? 'more' : copied ? 'check' : 'alert'} size={15} />
      </MenuTrigger>
      <MenuContent
        className="pop bx-menu"
        aria-label={t('botReply.more')}
        side="bottom"
        align="end"
        sideOffset={4}
      >
        {text !== '' && (
          <MenuItem
            onClick={() => {
              void copyText(text).then((ok) => {
                setCopied(ok);
                announce(t(ok ? 'common.copied' : 'ai.fullCopyFailed'));
              });
            }}
          >
            <Icon name="copy" size={14} />
            {t('common.copy')}
          </MenuItem>
        )}
        <MenuItem onClick={onTech}>
          <Icon name="info" size={14} />
          {t(tech ? 'botReply.techHide' : 'botReply.techShow')}
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

const TOOL_STATE = {
  running: 'bot.running',
  succeeded: 'bot.succeeded',
  failed: 'bot.failed',
  skipped: 'botReply.skippedStep',
} as const;

/** For who looks for it: what was run, by which model, how long it took and what went wrong. */
function Details({ task }: { task: BotTask }) {
  const { details } = task;
  const steps = details
    ? details.tools.map((tool) => ({ ...tool, state: t(TOOL_STATE[tool.status]) }))
    : task.steps.map((step) => ({ ...botStepText(step), state: t(`bot.${step.status}`) }));
  const facts = details
    ? [
        [details.model, details.provider].filter(Boolean).join(' · '),
        t('botReply.rounds', { count: details.rounds }),
        details.auto_retries > 0 && t('botReply.autoRetried', { count: details.auto_retries }),
        details.duration_ms !== null &&
          t('botReply.seconds', {
            n: formatNumber(details.duration_ms / 1000, { maximumFractionDigits: 1 }),
          }),
        details.usage &&
          t('botReply.tokens', {
            input: formatNumber(details.usage.input_tokens),
            output: formatNumber(details.usage.output_tokens),
          }),
        details.cost_usd !== null &&
          formatNumber(details.cost_usd, {
            style: 'currency',
            currency: 'USD',
            currencyDisplay: 'narrowSymbol',
            maximumFractionDigits: 4,
          }),
      ]
    : [];
  return (
    <section className="bx-tech" aria-label={t('botReply.tech')}>
      {steps.length > 0 && (
        <ol>
          {steps.map(({ state, label, detail }, i) => (
            <li key={i}>
              {state} · {label}
              {detail !== '' && <p>{redactSecrets(detail)}</p>}
            </li>
          ))}
        </ol>
      )}
      {details?.error != null && <p className="mono">{redactSecrets(details.error)}</p>}
      <p>{[...facts, formatDateTime(new Date(task.created_at))].filter(Boolean).join(' · ')}</p>
    </section>
  );
}
