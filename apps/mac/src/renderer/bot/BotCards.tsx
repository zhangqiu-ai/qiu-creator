import type { BotBriefRuleId, BotCard, BotCardOf, BotWork } from '@qiu-creator/contracts';
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { useState, type ReactNode } from 'react';
import { thumbnailUrl } from '../../shared/bridge.js';
import { ASSET_KIND } from '../format.js';
import { Icon } from '../Icon.js';
import { formatNumber, formatRelative, formatWhen, t } from '../i18n.js';
import { briefRuleTitle } from '../memory/BriefSchedulesSettings.js';
import { openCitation } from '../navigation.js';
import { DoneCard, EditCard, useAction, type TurnActions } from './ChangeParts.js';
import { ConfirmationCard } from './ConfirmationCard.js';
import { PlatformPanel } from './WorkPlatforms.js';
import {
  WorkAbout,
  WorkCover,
  WorkList,
  WorkRow,
  WorksById,
  workTitle,
  type BotHost,
} from './WorkRows.js';
import { nextRun } from './when.js';

/** Which source `[n]` in the text asked for; `at` makes pressing the same one again count. */
export interface SourceAsk {
  n: number;
  at: number;
}

/** A change to a work that has its own card by now, done or not, is not told a second time. */
function told(card: BotCardOf<'confirmation'>, cards: readonly BotCard[]): boolean {
  const { action, state, works } = card;
  if (action !== 'other' || (state !== 'confirmed' && state !== 'failed')) return false;
  return cards.some(
    (other) =>
      (other.kind === 'done' || other.kind === 'edit') &&
      works.some(({ id }) => id === other.work?.id) &&
      (state === 'confirmed' ||
        (other.kind === 'done' && other.steps.some((step) => step.state === 'failed'))),
  );
}

export interface BotCardsProps {
  cards: readonly BotCard[];
  host: BotHost;
  actions: TurnActions;
  /** The work picked on a 選項 card: what the next message was sent with. */
  picked?: string | undefined;
  source?: SourceAsk | undefined;
}

/** The cards under a reply, in order (QC-286). One it cannot read is left out: the text stands alone. */
export function BotCards({ cards, host, actions, picked, source }: BotCardsProps) {
  return cards.map((card, i) => {
    switch (card.kind) {
      case 'works':
        return <WorksCard key={i} card={card} host={host} />;
      case 'groups':
      case 'dates':
        return <GroupsCard key={i} card={card} host={host} />;
      case 'platforms':
        return (
          <div key={i} className="bx-card">
            <div className="bx-row">
              <WorkCover work={card.work} />
              <WorkAbout work={card.work} show="status" />
            </div>
            <PlatformPanel
              platforms={card.platforms}
              onOpenWork={() => {
                host.openWork(card.work.id);
              }}
            />
          </div>
        );
      case 'choices':
        return <ChoicesCard key={i} card={card} picked={picked} actions={actions} />;
      case 'done':
        return <DoneCard key={i} card={card} host={host} actions={actions} />;
      case 'edit':
        return <EditCard key={i} card={card} host={host} actions={actions} />;
      case 'confirmation':
        return told(card, cards) ? null : (
          <ConfirmationCard key={card.id} card={card} host={host} actions={actions} />
        );
      case 'stats':
        return (
          <dl key={i} className="bx-card bx-stats">
            {card.rows.map((row) => (
              <div key={row.name}>
                <dt>{row.name}</dt>
                <dd>{row.text}</dd>
              </div>
            ))}
          </dl>
        );
      case 'assets':
        return <AssetsCard key={i} card={card} />;
      case 'reminders':
        return (
          <ul key={i} className="bx-card">
            {card.items.map((item) => (
              <PlainRow key={item.id} icon="history" title={item.title}>
                {[
                  item.when,
                  item.active ? nextRun(item.once, item.next_at) : t('botReply.reminderOff'),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </PlainRow>
            ))}
          </ul>
        );
      case 'memories':
        return (
          <ul key={i} className="bx-card">
            {card.items.map((item) => (
              <PlainRow key={item.id} icon="spark" title={item.content}>
                {item.scope === 'personal' ? t('memory.personalWhere') : t(`memory.${item.scope}`)}
              </PlainRow>
            ))}
          </ul>
        );
      case 'sources':
        return <SourcesCard key={i} card={card} ask={source} />;
      case 'brief':
        return <BriefCard key={i} card={card} host={host} />;
      case 'unknown':
        return null;
    }
  });
}

function PlainRow({
  icon,
  title,
  children,
}: {
  icon: 'history' | 'spark';
  title: string;
  children: ReactNode;
}) {
  return (
    <li>
      <div className="bx-row">
        <Icon name={icon} size={16} />
        <span className="bx-what">
          <b>{title}</b>
          <small>{children}</small>
        </span>
      </div>
    </li>
  );
}

function WorksCard({ card, host }: { card: BotCardOf<'works'>; host: BotHost }) {
  const [open, setOpen] = useState(false);
  const [only] = card.items;
  if (only === undefined) return null;
  return (
    <div className="bx-card">
      {card.items.length === 1 && card.total === 1 ? (
        <WorkRow
          large
          work={only}
          show={card.show}
          host={host}
          open={open}
          onOpenChange={setOpen}
        />
      ) : (
        <WorkList works={card.items} total={card.total} show={card.show} host={host} />
      )}
    </div>
  );
}

function GroupsCard({ card, host }: { card: BotCardOf<'groups' | 'dates'>; host: BotHost }) {
  const [open, setOpen] = useState<string | null>(null);
  const most = card.kind === 'groups' ? Math.max(1, ...card.rows.map((row) => row.count)) : 1;
  return (
    <ul className="bx-card">
      {card.rows.map((row) => {
        const key = row.id ?? row.name;
        const total = 'count' in row ? row.count : row.work_ids.length;
        return (
          <li key={key}>
            <Collapsible
              open={open === key}
              onOpenChange={(next) => {
                setOpen(next ? key : null);
              }}
            >
              <CollapsibleTrigger
                className="bx-row"
                aria-label={
                  'count' in row
                    ? t('botReply.groupCount', { name: row.name, count: row.count })
                    : undefined
                }
              >
                {'count' in row ? (
                  <>
                    <span className="bx-name">{row.name}</span>
                    <span className="bx-bar">
                      <i style={{ width: `${String((row.count / most) * 100)}%` }} />
                    </span>
                    <span className="bx-count">{formatNumber(row.count)}</span>
                  </>
                ) : (
                  <>
                    <span className="bx-name bx-name--wide">{row.name}</span>
                    <small className="bx-ago">
                      {row.last_at === null ? t('botReply.never') : ago(row.last_at)}
                    </small>
                  </>
                )}
                <Icon name="chevronDown" size={14} />
              </CollapsibleTrigger>
              <CollapsiblePanel className="bx-inline">
                <WorksById ids={row.work_ids} total={total} host={host} />
              </CollapsiblePanel>
            </Collapsible>
          </li>
        );
      })}
    </ul>
  );
}

function ago(iso: string): string {
  const seconds = (Date.parse(iso) - Date.now()) / 1000;
  return `${formatRelative(seconds)} · ${formatWhen(iso)}`;
}

/** 選項: one press answers; what was picked stays marked. */
function ChoicesCard({
  card,
  picked,
  actions,
}: {
  card: BotCardOf<'choices'>;
  picked: string | undefined;
  actions: TurnActions;
}) {
  const { busy, error, run } = useAction();
  return (
    <div className="bx-card">
      <ul aria-label={t('botReply.works')}>
        {card.items.map((work) => (
          <li key={work.id}>
            <Button
              className="bx-row"
              disabled={busy || picked !== undefined}
              onClick={() => {
                run(() => actions.pick(work));
              }}
            >
              <WorkCover work={work} />
              <WorkAbout work={work} show="status" />
              {picked === work.id && (
                <span className="bx-picked">
                  <Icon name="check" size={16} />
                  <span className="visually-hidden">{t('botReply.picked')}</span>
                </span>
              )}
            </Button>
          </li>
        ))}
      </ul>
      {error !== null && (
        <p className="bx-note" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function AssetsCard({ card }: { card: BotCardOf<'assets'> }) {
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  return (
    <div className="bx-card">
      <ul className="bx-tiles">
        {card.items.map((asset) => (
          <li key={asset.id}>
            <Button
              title={asset.name}
              onClick={() => {
                openCitation('asset', asset.id);
              }}
            >
              <span>
                {asset.has_thumbnail && !broken.has(asset.id) ? (
                  <img
                    src={thumbnailUrl(asset.id)}
                    alt=""
                    draggable={false}
                    onError={() => {
                      setBroken(new Set(broken).add(asset.id));
                    }}
                  />
                ) : (
                  <Icon name={ASSET_KIND[asset.kind].icon} size={20} />
                )}
              </span>
              <small>{asset.name}</small>
            </Button>
          </li>
        ))}
      </ul>
      {card.total > card.items.length && (
        <p className="bx-hold">
          {t('botReply.shownOf', { shown: card.items.length, total: card.total })}
        </p>
      )}
    </div>
  );
}

/** 來源: closed until asked for, by itself or by a `[n]` in the text. */
function SourcesCard({ card, ask }: { card: BotCardOf<'sources'>; ask: SourceAsk | undefined }) {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(ask?.at);
  if (ask !== undefined && ask.at !== seen) {
    setSeen(ask.at);
    setOpen(true);
  }
  return (
    <Collapsible className="bx-card" open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="bx-row bx-srcs">
        <Icon name="link" size={15} />
        <b>
          {t('botReply.sources')} {card.items.length}
        </b>
        <small>{card.items.map((item) => item.site).join(t('botReply.listSeparator'))}</small>
        <Icon name="chevronDown" size={14} />
      </CollapsibleTrigger>
      <CollapsiblePanel className="bx-inline">
        <ul>
          {card.items.map((item) => (
            <li key={item.n}>
              <a
                className="bx-row"
                href={item.url}
                title={item.url}
                target="_blank"
                rel="noreferrer"
                data-on={ask?.n === item.n || undefined}
              >
                <span className="bx-num">{item.n}</span>
                <span className="bx-what">
                  <b>{item.title}</b>
                  <small>
                    {item.site} · {t('botReply.readAt', { when: formatWhen(item.read_at) })}
                  </small>
                </span>
                <Icon name="link" size={13} />
              </a>
            </li>
          ))}
        </ul>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** 簡報: its works can be settled where they are, and the rule can be muted in place. */
function BriefCard({ card, host }: { card: BotCardOf<'brief'>; host: BotHost }) {
  const { busy, error, run } = useAction();
  const [muted, setMuted] = useState(false);
  const validRule: BotBriefRuleId | null =
    card.rule === 'ready_to_publish' ||
    card.rule === 'missing_details' ||
    card.rule === 'quiet_projects'
      ? card.rule
      : null;
  const setRuleEnabled = (enabled: boolean) => {
    if (validRule === null) return;
    run(async () => {
      await host.client.bot.patchBrief({ rule: validRule, rule_enabled: enabled, from: 'chat' });
      setMuted(!enabled);
    });
  };
  return (
    <div className="bx-card">
      <WorkList
        works={card.works}
        show="status"
        host={host}
        after={(work) =>
          card.action === 'mark_published' && <MarkPublished work={work} host={host} />
        }
      />
      {card.can_mute && validRule !== null && (
        <div className="bx-foot">
          {!muted ? (
            <Button
              className="bx-text-btn bx-text-btn--quiet"
              disabled={busy}
              onClick={() => {
                setRuleEnabled(false);
              }}
            >
              {t('botReply.briefMute')}
            </Button>
          ) : (
            <>
              <span role="status">
                {t('botReply.briefMuted', { rule: briefRuleTitle(validRule) })}
              </span>
              <Button
                className="bx-text-btn"
                disabled={busy}
                onClick={() => {
                  setRuleEnabled(true);
                }}
              >
                {t('botReply.undo')}
              </Button>
              {host.openBriefSettings !== undefined && (
                <Button className="bx-text-btn bx-text-btn--quiet" onClick={host.openBriefSettings}>
                  {t('botReply.briefSettings')}
                </Button>
              )}
            </>
          )}
          {error !== null && (
            <small className="bx-error" role="alert">
              {error}
            </small>
          )}
        </div>
      )}
    </div>
  );
}

function MarkPublished({ work, host }: { work: BotWork; host: BotHost }) {
  const { busy, error, run } = useAction();
  // What it was before, for 撤銷; null while nothing was changed here.
  const [before, setBefore] = useState<BotWork['status'] | null>(null);
  const set =
    (status: BotWork['status'], was: (old: BotWork['status']) => typeof before) => async () => {
      const now = await host.client.works.get(work.id);
      if (now.status !== status)
        await host.client.works.patch(work.id, { base_revision: now.current_revision_id, status });
      setBefore(was(now.status));
    };
  return (
    <div className="bx-act">
      {before === null ? (
        <Button
          className="bx-text-btn"
          aria-label={`${t('botReply.markPublished')} · ${workTitle(work)}`}
          disabled={busy || work.status === 'published'}
          onClick={() => {
            run(set('published', (old) => old));
          }}
        >
          {t('botReply.markPublished')}
        </Button>
      ) : (
        <>
          <span role="status">
            <Icon name="check" size={14} />
            {t('format.statusPublished')}
          </span>
          <Button
            className="bx-text-btn bx-text-btn--quiet"
            disabled={busy}
            onClick={() => {
              run(set(before, () => null));
            }}
          >
            {t('botReply.undo')}
          </Button>
        </>
      )}
      {error !== null && <small role="alert">{error}</small>}
    </div>
  );
}
