import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { uuid } from 'expo';
import type {
  MemoryAction,
  MemoryReview,
  MemoryReviewEvidence,
  MemoryScope,
  MemoryState,
} from '@qiu-creator/contracts';
import { ReviewQueue } from '../../../mac/src/shared/memory-review';
import { formatDateTime } from '../i18n';
import { mt } from '../i18n/memory';
import { reviewText as r } from '../i18n/review';
import { displayDetail } from '../lib/memoryLabels';
import { useSession } from '../state/session';
import { InsetSection, InsetRow } from './InsetGroup';
import { confirmAction, Field, Note, ProjectChoice } from './MemoryFields';

export function Evidence({ items }: { items: MemoryReviewEvidence[] }) {
  return (
    <>
      {items.map((s) => (
        <Note key={s.id}>
          {formatDateTime(new Date(s.event_at))} · {mt('version', { version: s.revision })}
          {'\n'}
          {displayDetail(s.text)}
        </Note>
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
  refresh: () => void;
}) {
  const [draft, setDraft] = useState<string>();
  const decide = (action: 'approve' | 'edit' | 'reject') =>
    void queue.decide(item, action, draft).then(refresh);
  return (
    <>
      {!!item.reason && <Note>{displayDetail(item.reason)}</Note>}
      {item.exceptions.length > 0 && (
        <Note>
          {r('exceptions')} · {displayDetail(item.exceptions.join(' · '))}
        </Note>
      )}
      <Note strong>{r('support')}</Note>
      <Evidence items={item.support} />
      <Note strong>
        {r('counter')} {item.counterevidence.length === 0 && r('none')}
      </Note>
      <Evidence items={item.counterevidence} />
      {draft === undefined ? (
        <>
          <InsetRow
            title={r('approve')}
            disabled={busy}
            onPress={() => {
              decide('approve');
            }}
          />
          <InsetRow
            title={r('edit')}
            disabled={busy}
            onPress={() => {
              setDraft(item.after);
            }}
          />
          <InsetRow
            title={r('reject')}
            disabled={busy}
            isLast
            onPress={() => {
              decide('reject');
            }}
          />
        </>
      ) : (
        <>
          <Field label={r('edit')} value={draft} onChange={setDraft} multiline />
          <InsetRow
            title={r('save')}
            disabled={busy || !draft.trim() || draft.trim() === item.after}
            onPress={() => {
              decide('edit');
            }}
          />
          <InsetRow
            title={mt('cancel')}
            disabled={busy}
            isLast
            onPress={() => {
              setDraft(undefined);
            }}
          />
        </>
      )}
    </>
  );
}

function ScopeName({ item }: { item: MemoryReview }) {
  const { client } = useSession();
  const [title, setTitle] = useState<string>();
  const { scope, scope_id: id } = item;
  useEffect(() => {
    if (!id) return;
    let live = true;
    const load = async () => {
      if (scope === 'project')
        return (await client.projects.list()).items.find((p) => p.id === id)?.name;
      if (scope === 'work') return (await client.works.list({ ids: [id] })).items[0]?.title;
      return undefined;
    };
    void load()
      .then((name) => {
        if (live) setTitle(name);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client, id, scope]);
  return (
    <Note>
      {[
        r('scope'),
        mt(scope),
        title,
        item.platform === 'wechat_mp' ? r('wechat_mp') : item.platform,
      ]
        .filter(Boolean)
        .join(' · ')}
    </Note>
  );
}

export function MemoryReviews({
  data,
  scope,
  scopeId,
  busy,
  refresh,
}: {
  data: MemoryState;
  scope: MemoryScope | 'all';
  scopeId?: string;
  busy: boolean;
  refresh: () => void;
}) {
  const { client } = useSession();
  const queue = useMemo(
    () =>
      new ReviewQueue(
        client.memory,
        { scope: scope === 'all' ? undefined : scope, scope_id: scopeId },
        () => uuid.v4(),
      ),
    [client, scope, scopeId],
  );
  const state = useSyncExternalStore(queue.subscribe, queue.snapshot);
  useEffect(() => {
    void queue.load(false, queue.snapshot().notice);
  }, [queue, data.state_revision, data.review_count]);
  const locked = busy || state.busy;
  return (
    <>
      <InsetSection>
        {state.notice && <Note strong>{r(state.notice)}</Note>}
        {!state.notice && !state.busy && !state.items.length && <Note>{r('empty')}</Note>}
        <InsetRow title={r('reload')} disabled={locked} isLast onPress={() => void queue.load()} />
      </InsetSection>
      {state.items.map((row) => {
        const detail = state.detail?.id === row.id ? state.detail : undefined;
        const item = detail ?? row;
        return (
          <InsetSection
            key={row.id}
            title={r(item.operation) + ' · ' + mt('version', { version: item.revision })}
          >
            <Note>
              {r('before')} · {displayDetail(item.before.join('\n')) || r('none')}
            </Note>
            <Note strong>
              {r('after')} · {displayDetail(item.after)}
            </Note>
            <ScopeName item={item} />
            <Note>
              {r('deadline')} · {formatDateTime(new Date(item.expires_at))}
            </Note>
            {item.valid_until && (
              <Note>{mt('validUntil', { date: formatDateTime(new Date(item.valid_until)) })}</Note>
            )}
            <InsetRow
              title={r(detail ? 'collapse' : 'inspect')}
              disabled={locked}
              isLast={!detail}
              onPress={() => void queue.inspect(item)}
            />
            {detail && <Decision item={detail} queue={queue} busy={locked} refresh={refresh} />}
          </InsetSection>
        );
      })}
      {state.next_cursor && (
        <InsetSection>
          <InsetRow
            title={r('more')}
            disabled={locked}
            isLast
            onPress={() => void queue.load(true)}
          />
        </InsetSection>
      )}
    </>
  );
}

export function ReviewSettings({
  data,
  apply,
  busy,
}: {
  data: MemoryState;
  apply: (a: MemoryAction) => Promise<boolean>;
  busy: boolean;
}) {
  const settings = data.background_state;
  if (!settings || !data.capabilities?.reviews) return null;
  const change = (patch: Partial<typeof settings>) =>
    void apply({ op: 'review_settings', ...settings, ...patch });
  return (
    <InsetSection title={r('range')}>
      <ProjectChoice
        selected={settings.project_id ?? undefined}
        onChange={(id) => {
          if (busy || !id || id === settings.project_id) return;
          if (settings.project_id)
            confirmAction(
              r('switchProject'),
              r('switchScope'),
              () => {
                change({ project_id: id });
              },
              true,
            );
          else change({ project_id: id });
        }}
      />
      {(['semantic', 'summaries'] as const).map((key) =>
        key === 'summaries' && !data.capabilities?.summaries ? null : (
          <InsetRow
            key={key}
            title={r(key)}
            value={r(settings[key] ? 'enabled' : 'disabled')}
            disabled={busy || !settings.project_id}
            onPress={() => {
              change({ [key]: !settings[key] });
            }}
          />
        ),
      )}
      <InsetRow
        title={r(settings.paused ? 'resume' : 'paused')}
        disabled={busy}
        onPress={() => {
          change({ paused: !settings.paused });
        }}
      />
      <InsetRow
        title={mt('organize')}
        subtitle={data.pending === 0 ? r('unchanged') : undefined}
        disabled={busy}
        isLast
        onPress={() => void apply({ op: 'consolidate' })}
      />
    </InsetSection>
  );
}
