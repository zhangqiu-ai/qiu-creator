import type { CreatorHubClient } from '@qiu-creator/api-client';
import type {
  MemoryAction,
  MemoryReview,
  MemoryReviewEvidence,
  MemoryScope,
  MemoryState,
} from '@qiu-creator/contracts';
import { Button } from '@ui-sdk/react/button';
import { Textarea } from '@ui-sdk/react/textarea';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { ReviewQueue } from '../../shared/memory-review.js';
import { formatDateTime, t } from '../i18n.js';
import { Choice, Confirm, useProjects } from './Controls.js';
import { displayText, m, reviewText as r } from './messages.js';
import type { Apply } from './useRemote.js';

export function Evidence({ items }: { items: MemoryReviewEvidence[] }) {
  return (
    <>
      {items.map((s) => (
        <div key={s.id} className="mem-source">
          <small>
            {formatDateTime(new Date(s.event_at))} · {m('revision', { version: s.revision })}
          </small>
          <div className="mem-copy">{displayText(s.text)}</div>
        </div>
      ))}
    </>
  );
}

function Decision({
  item,
  queue,
  busy,
  refresh,
}: {
  item: MemoryReview;
  queue: ReviewQueue;
  busy: boolean;
  refresh: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<string>();
  const decide = async (action: 'approve' | 'edit' | 'reject') => {
    await queue.decide(item, action, draft);
    await refresh();
  };
  return (
    <>
      {item.reason && <div className="mem-copy">{displayText(item.reason)}</div>}
      {item.exceptions.length > 0 && (
        <div>
          {r('exceptions')} · {displayText(item.exceptions.join(' · '))}
        </div>
      )}
      <b>{r('support')}</b>
      <Evidence items={item.support} />
      <b>
        {r('counter')} {item.counterevidence.length === 0 && r('none')}
      </b>
      <Evidence items={item.counterevidence} />
      {draft !== undefined && (
        <Textarea
          className="input"
          aria-label={r('edit')}
          rows={3}
          maxLength={2000}
          value={draft}
          onValueChange={setDraft}
        />
      )}
      <div className="mem-line">
        {draft === undefined ? (
          <>
            <Button
              className="btn btn--small btn--primary"
              disabled={busy}
              onClick={() => decide('approve')}
            >
              {r('approve')}
            </Button>
            <Button
              className="btn btn--small"
              disabled={busy}
              onClick={() => {
                setDraft(item.after);
              }}
            >
              {r('edit')}
            </Button>
            <Button className="btn btn--small" disabled={busy} onClick={() => decide('reject')}>
              {r('reject')}
            </Button>
          </>
        ) : (
          <>
            <Button
              className="btn btn--small btn--primary"
              disabled={busy || !draft.trim() || draft.trim() === item.after}
              onClick={() => decide('edit')}
            >
              {r('save')}
            </Button>
            <Button
              className="btn btn--small"
              disabled={busy}
              onClick={() => {
                setDraft(undefined);
              }}
            >
              {t('common.cancel')}
            </Button>
          </>
        )}
      </div>
    </>
  );
}

export function Reviews({
  client,
  scope,
  target,
  name,
  refresh,
  revision,
  count,
  busy,
}: {
  client: CreatorHubClient;
  scope: MemoryScope | 'all';
  target: string;
  name: (scope: MemoryScope, id: string | null) => string;
  refresh: () => Promise<void>;
  revision?: number;
  count?: number;
  busy: boolean;
}) {
  const queue = useMemo(
    () =>
      new ReviewQueue(
        client.memory,
        {
          scope: scope === 'all' ? undefined : scope,
          scope_id: target === 'all' ? undefined : target,
        },
        () => crypto.randomUUID(),
      ),
    [client, scope, target],
  );
  const state = useSyncExternalStore(queue.subscribe, queue.snapshot);
  useEffect(() => {
    void queue.load(false, queue.snapshot().notice);
  }, [queue, revision, count]);
  const locked = busy || state.busy;
  return (
    <div className="set-list">
      <div className="set-row mem-wrap">
        <b className="mem-grow">
          {r('pending')}
          {scope === 'all' && count !== undefined && ' · ' + String(count)}
        </b>
        {state.notice && <span role="status">{r(state.notice)}</span>}
        <Button className="btn btn--small" disabled={locked} onClick={() => queue.load()}>
          {r('reload')}
        </Button>
      </div>
      {!state.busy && !state.notice && !state.items.length && (
        <div className="set-row mem-meta">{r('empty')}</div>
      )}
      {state.items.map((row) => {
        const detail = state.detail?.id === row.id ? state.detail : undefined;
        const item = detail ?? row;
        return (
          <article className="set-row mem-row" key={row.id} aria-label={item.after}>
            <div className="mem-meta">
              {r(item.operation)} · {m('revision', { version: item.revision })} · {r('deadline')}{' '}
              {formatDateTime(new Date(item.expires_at))}
            </div>
            <div className="mem-copy">
              {r('before')} · {displayText(item.before.join('\n')) || r('none')}
            </div>
            <b className="mem-copy">
              {r('after')} · {displayText(item.after)}
            </b>
            <div className="mem-meta">
              {r('scope')} · {name(item.scope, item.scope_id)}{' '}
              {item.platform === 'wechat_mp' ? r('wechat_mp') : item.platform}{' '}
              {item.valid_until &&
                m('expires', { date: formatDateTime(new Date(item.valid_until)) })}
            </div>
            <div className="mem-line">
              <Button
                className="btn btn--small"
                disabled={locked}
                onClick={() => queue.inspect(item)}
              >
                {r(detail ? 'collapse' : 'inspect')}
              </Button>
            </div>
            {detail && <Decision item={detail} queue={queue} busy={locked} refresh={refresh} />}
          </article>
        );
      })}
      {state.next_cursor && (
        <Button className="btn btn--small" disabled={locked} onClick={() => queue.load(true)}>
          {r('more')}
        </Button>
      )}
    </div>
  );
}

export function ReviewSettings({
  data,
  apply,
  busy,
}: {
  data: MemoryState;
  apply: Apply<MemoryAction>;
  busy: boolean;
}) {
  const projects = useProjects();
  const [selected, setSelected] = useState<string>();
  const settings = data.background_state;
  if (!settings || !data.capabilities?.reviews) return null;
  const change = (patch: Partial<typeof settings>) =>
    apply({ op: 'review_settings', ...settings, ...patch });
  return (
    <div className="set-row mem-row">
      <div className="mem-line">
        <b>{r('range')}</b>
        <Choice
          label={r('range')}
          disabled={busy}
          value={selected ?? settings.project_id ?? 'all'}
          items={[
            ...(!settings.project_id ? [['all', m('chooseProject')] as const] : []),
            ...projects.map((p) => [p.id, p.name] as const),
            ...(settings.project_id && !projects.some((p) => p.id === settings.project_id)
              ? [[settings.project_id, m('unavailable')] as const]
              : []),
          ]}
          onChange={(id) => {
            setSelected(id);
            if (!settings.project_id && id !== 'all')
              void change({ project_id: id }).finally(() => {
                setSelected(undefined);
              });
          }}
        />
        {settings.project_id && selected && selected !== settings.project_id && (
          <>
            <Confirm
              label={r('switchProject')}
              text={r('switchScope')}
              disabled={busy}
              run={() =>
                change({ project_id: selected }).finally(() => {
                  setSelected(undefined);
                })
              }
            />
            <Button
              className="btn btn--small"
              disabled={busy}
              onClick={() => {
                setSelected(undefined);
              }}
            >
              {t('common.cancel')}
            </Button>
          </>
        )}
      </div>
      {(['semantic', 'summaries'] as const).map((key) =>
        key === 'summaries' && !data.capabilities?.summaries ? null : (
          <div className="mem-line" key={key}>
            <span className="mem-grow">
              {r(key)} · {m(settings[key] ? 'enabled' : 'disabled')}
            </span>
            <Button
              className="btn btn--small"
              disabled={
                busy || !settings.project_id || (!!selected && selected !== settings.project_id)
              }
              onClick={() => change({ [key]: !settings[key] })}
            >
              {m(settings[key] ? 'disable' : 'enable')}
              {r(key)}
            </Button>
          </div>
        ),
      )}
      <div className="mem-line">
        <Button
          className="btn btn--small"
          disabled={busy}
          onClick={() => change({ paused: !settings.paused })}
        >
          {r(settings.paused ? 'resume' : 'paused')}
        </Button>
        {data.pending === 0 && <small>{r('unchanged')}</small>}
      </div>
    </div>
  );
}
