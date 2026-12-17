import type { BotCardOf, BotTask } from '@qiu-creator/contracts';
import { Button } from '@ui-sdk/react/button';
import { useEffect, useState, type ReactNode } from 'react';
import { Icon, type IconName } from '../Icon.js';
import { formatNumber, t } from '../i18n.js';
import { ActButton } from './ActButton.js';
import { useAction, type TurnActions } from './ChangeParts.js';
import { proposed } from './proposed.js';
import { nextRun } from './when.js';
import { WorkList, workTitle, type BotHost } from './WorkRows.js';

type Confirmation = BotCardOf<'confirmation'>;

const ICON: Readonly<Record<Confirmation['action'], IconName>> = {
  reminder: 'history',
  memory: 'spark',
  batch: 'tag',
  trash: 'trash',
  wechat_draft: 'upload',
  generate_image: 'image',
  scheduled_work: 'refresh',
  other: 'info',
};

/** True once `iso` has passed; the card changes by itself then. */
function usePast(iso: string): boolean {
  const deadline = Date.parse(iso);
  const [past, setPast] = useState(() => !(deadline > Date.now()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const left = deadline - Date.now();
      setPast(!(left > 0));
      if (left > 0) timer = setTimeout(tick, Math.min(left, 2_147_483_647));
    };
    tick();
    return () => {
      clearTimeout(timer);
    };
  }, [deadline]);
  return past;
}

function money(usd: number): string {
  return formatNumber(usd, {
    style: 'currency',
    currency: 'USD',
    currencyDisplay: 'narrowSymbol',
    maximumFractionDigits: usd < 0.01 ? 4 : 2,
  });
}

/** An older service's confirmation, which says everything in one sentence. */
export function oldConfirmation(old: NonNullable<BotTask['confirmation']>): Confirmation {
  return {
    kind: 'confirmation',
    id: old.id,
    action: old.kind,
    question: t(`bot.${old.kind}`),
    subject: old.summary,
    works: [],
    works_total: 0,
    when: null,
    next_run_at: null,
    effects: [],
    cost_max_usd: null,
    undoable: false,
    confirm_label: t('bot.approve'),
    expires_at: old.expires_at,
    state: 'pending',
    outcome: null,
    change: null,
  };
}

/** Every place that would change, what goes struck through and what comes marked. */
function Changes({ changes }: { changes: ReturnType<typeof proposed> }) {
  return (
    <ul className="bx-changes">
      {changes.map((runs, i) => (
        <li key={i}>
          {runs.map(({ kind, text }, n) =>
            kind === 'del' ? (
              <del key={n}>{text}</del>
            ) : kind === 'ins' ? (
              <ins key={n}>{text}</ins>
            ) : (
              <span key={n}>{text}</span>
            ),
          )}
        </li>
      ))}
    </ul>
  );
}

/** 確認: what it is about, what it does and what it costs, before anything happens. */
export function ConfirmationCard({
  card,
  host,
  actions,
  old = false,
}: {
  card: Confirmation;
  host: BotHost;
  actions: TurnActions;
  /** From an older service, which does not say what it costs. */
  old?: boolean;
}) {
  const { busy, error, run } = useAction();
  const [listing, setListing] = useState(false);
  const [seeing, setSeeing] = useState(false);
  const late = usePast(card.expires_at);
  const state = card.state === 'pending' && late ? 'expired' : card.state;
  const { change, works } = card;
  if (state === 'cancelled')
    return (
      <p className="bx-said" role="status">
        {card.outcome ?? t('botReply.skipped')}
      </p>
    );
  // One change to a work, or a list of them; else a name or a sentence.
  const changes =
    card.subject !== null &&
    (card.subject.includes('\n') || (card.action === 'other' && works.length > 0))
      ? proposed(card.subject)
      : null;
  const undone = change?.state === 'undone';
  const head = {
    pending: card.question,
    confirmed: undone ? t('botReply.undone') : (card.outcome ?? card.question),
    expired: t('botReply.expired'),
    replaced: t('botReply.replaced'),
    failed: card.outcome ?? t('botReply.notDone'),
  }[state];
  const names = works.slice(0, 2).map(workTitle).join(t('botReply.listSeparator'));
  // Once settled, a list of changes is history: what was done has a card of its own.
  const open = state === 'pending' || (state === 'confirmed' && !undone && changes === null);
  const row = (label: string, value: ReactNode) => (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  return (
    <section
      className="bx-card bx-ask"
      aria-label={card.question}
      aria-busy={busy}
      data-state={state}
    >
      <header>
        <Icon
          name={
            state === 'confirmed' && !undone
              ? 'checkCircle'
              : state === 'expired' || state === 'failed'
                ? 'alertCircle'
                : ICON[card.action]
          }
          size={16}
        />
        <span role={state === 'pending' ? undefined : 'status'}>{head}</span>
      </header>
      {changes === null
        ? card.subject !== null && <b>{card.subject}</b>
        : state !== 'pending' && (
            <Button
              className="bx-link"
              aria-expanded={seeing}
              onClick={() => {
                setSeeing(!seeing);
              }}
            >
              {names !== '' && <span>{names}</span>}
              {t(seeing ? 'botReply.hideChanges' : 'botReply.seeChanges')}
              <Icon name="chevronDown" size={13} />
            </Button>
          )}
      {changes !== null && (state === 'pending' || seeing) && <Changes changes={changes} />}
      {open && (
        <dl>
          {works.length > 0 &&
            row(
              t('botReply.object'),
              works.length === 1 && card.works_total === 1 ? (
                names
              ) : (
                <Button
                  className="bx-link"
                  aria-expanded={listing}
                  onClick={() => {
                    setListing(!listing);
                  }}
                >
                  <span>
                    {names}
                    {card.works_total > 2 &&
                      ` ${t('botReply.moreWorks', { count: card.works_total })}`}
                  </span>
                  <Icon name="chevronDown" size={13} />
                </Button>
              ),
            )}
          {card.when !== null &&
            row(
              t('botReply.when'),
              [card.when, nextRun(card.once, card.next_run_at)].filter(Boolean).join(' · '),
            )}
          {card.effects.length > 0 &&
            row(
              t('botReply.effect'),
              card.effects.map((effect, i) => <div key={i}>{effect}</div>),
            )}
          {state === 'pending' &&
            !old &&
            row(
              t('botReply.cost'),
              card.cost_max_usd === null
                ? t('botReply.free')
                : t('botReply.costMax', { amount: money(card.cost_max_usd) }),
            )}
        </dl>
      )}
      {open && listing && (
        <div className="bx-inline">
          <WorkList works={works} total={card.works_total} show="status" host={host} />
        </div>
      )}
      {error !== null && (
        <small className="bx-error" role="alert">
          {error}
        </small>
      )}
      {state === 'pending' && (
        <div className="bx-foot">
          <ActButton
            className="bx-btn bx-btn--main"
            disabled={busy}
            onClick={() => {
              run(() => actions.resolve(card.id, true), t('bot.stale'));
            }}
          >
            {card.confirm_label}
          </ActButton>
          <ActButton className="bx-btn" disabled={busy} onClick={actions.edit}>
            {t('bot.edit')}
          </ActButton>
          <ActButton
            className="bx-btn"
            disabled={busy}
            onClick={() => {
              run(() => actions.resolve(card.id, false), t('bot.stale'));
            }}
          >
            {t('botReply.notNow')}
          </ActButton>
        </div>
      )}
      {state === 'expired' && (
        <div className="bx-foot">
          <ActButton
            className="bx-btn"
            disabled={busy}
            onClick={() => {
              run(actions.again);
            }}
          >
            {t('botReply.askAgain')}
          </ActButton>
        </div>
      )}
      {state === 'confirmed' && change?.can_undo === true && (
        <div className="bx-foot">
          <ActButton
            className="bx-btn"
            disabled={busy}
            onClick={() => {
              run(() => actions.undo(change.id, undone), t('botReply.changedSince'));
            }}
          >
            {t(undone ? 'botReply.redo' : 'botReply.undo')}
          </ActButton>
        </div>
      )}
    </section>
  );
}
