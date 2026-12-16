import type { CreatorHubClient } from '@qiu-creator/api-client';
import {
  WORKS_BY_IDS_MAX,
  type MemoryAction,
  type MemoryItem,
  type MemoryScope,
  type MemoryState,
} from '@qiu-creator/contracts';
import { Button } from '@ui-sdk/react/button';
import { Input } from '@ui-sdk/react/input';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { Textarea } from '@ui-sdk/react/textarea';
import { useEffect, useState } from 'react';
import { WorkPicker } from '../CreatorBot.js';
import type { BotTarget } from '../creator-bot.js';
import { Icon } from '../Icon.js';
import { formatDateTime, t } from '../i18n.js';
import { Choice, Confirm, Details, useProjects } from './Controls.js';
import { Reviews, ReviewSettings } from './Reviews.js';
import { displayText, m, term, reviewText as r } from './messages.js';
import { Reminders } from './Reminders.js';
import { useRemote, type Apply } from './useRemote.js';

export function MemorySettings({ client }: { client: CreatorHubClient }) {
  return (
    <Tabs className="set-tabset" defaultValue="memory">
      <header className="set-h">
        <h1 id="set-memory" className="set-h__title" tabIndex={-1}>
          {m('title')}
        </h1>
        <TabsList className="set-tabs set-h__r" aria-label={m('title')}>
          <TabsTab value="memory">{m('memory')}</TabsTab>
          <TabsTab value="reminders">{m('reminders')}</TabsTab>
        </TabsList>
      </header>
      <TabsPanel className="set-panel mem-panel" value="memory">
        <Memories client={client} />
      </TabsPanel>
      <TabsPanel className="set-panel mem-panel" value="reminders">
        <Reminders client={client} />
      </TabsPanel>
    </Tabs>
  );
}

type ItemProps = { busy: boolean; apply: Apply<MemoryAction> };

function RecordRow({ item, name, busy, apply }: ItemProps & { item: MemoryItem; name: string }) {
  const [edit, setEdit] = useState<{ content: string; revision: number } | null>(null);
  const { id, revision, valid_until: until } = item;
  const expired = until && Date.parse(until) <= Date.now();
  const stale = edit !== null && edit.revision !== revision;
  return (
    <article className="set-row mem-row" aria-label={item.content}>
      <div className="mem-line mem-meta">
        <b>{name}</b> · {term(item.kind)} · {m(item.basis)} · {m(expired ? 'expired' : item.status)}{' '}
        · {m('revision', { version: revision })}
        {until && <span>{m('expires', { date: formatDateTime(new Date(until)) })}</span>}
      </div>
      <div className="mem-copy">{item.content}</div>
      {edit ? (
        <>
          {stale && <span role="alert">{m('conflict')}</span>}
          <Textarea
            className="input"
            aria-label={m('correction')}
            rows={3}
            maxLength={2000}
            value={edit.content}
            onValueChange={(content) => {
              setEdit({ ...edit, content });
            }}
          />
          <div className="mem-line">
            <Button
              className="btn btn--small"
              disabled={busy}
              onClick={() => {
                setEdit(null);
              }}
            >
              {t('common.cancel')}
            </Button>
            <Button
              className="btn btn--primary btn--small"
              disabled={
                busy || stale || !edit.content.trim() || edit.content.trim() === item.content
              }
              onClick={async () => {
                if (
                  await apply({
                    op: 'correct',
                    id,
                    revision: edit.revision,
                    content: edit.content.trim(),
                  })
                )
                  setEdit(null);
              }}
            >
              {t('common.save')}
            </Button>
          </div>
        </>
      ) : (
        <div className="mem-line">
          <Button
            className="btn btn--small"
            disabled={busy}
            onClick={() => {
              setEdit({ content: item.content, revision });
            }}
          >
            {m('correct')}
          </Button>
          <Button
            className="btn btn--small"
            disabled={busy}
            onClick={() =>
              apply({ op: item.status === 'disabled' ? 'enable' : 'disable', id, revision })
            }
          >
            {m(item.status === 'disabled' ? 'enable' : 'disable')}
          </Button>
          <Confirm
            label={m('forget')}
            text={m('forgetHint')}
            disabled={busy}
            run={() => apply({ op: 'forget', id, revision })}
          />
        </div>
      )}
      <Details label={m('sources', { count: item.sources.length })}>
        <div className="mem-meta">
          {r('from')} · {formatDateTime(new Date(item.valid_from))} · {r('impact')}
        </div>
        {item.sources.map((source) => (
          <div className="mem-source" key={source.id}>
            <small>
              {term(source.type)} · {formatDateTime(new Date(source.event_at))}
            </small>
            <div className="mem-copy">{displayText(source.text)}</div>
            <Confirm
              label={m('deleteSource')}
              text={m('sourceHint')}
              disabled={busy}
              run={() => apply({ op: 'delete_source', id: source.id })}
            />
          </div>
        ))}
      </Details>
    </article>
  );
}

function MemoryForm({
  client,
  busy,
  apply,
  close,
}: ItemProps & { client: CreatorHubClient; close: () => void }) {
  const projects = useProjects();
  const [scope, setScope] = useState<MemoryScope>('personal');
  const [project, setProject] = useState('none');
  const [work, setWork] = useState<BotTarget | null>(null);
  const [picking, setPicking] = useState(false);
  const [text, setText] = useState('');
  const [until, setUntil] = useState('');
  const target =
    scope === 'project'
      ? projects.find((p) => p.id === project)?.id
      : scope === 'work'
        ? work?.id
        : undefined;
  return (
    <div className="set-list mem-form">
      <div className="mem-line">
        <Choice<MemoryScope>
          label={m('scope')}
          value={scope}
          onChange={setScope}
          items={(['personal', 'project', 'work'] as const).map((key) => [key, m(key)])}
        />
        {scope === 'project' && (
          <Choice
            label={m('project')}
            value={project}
            items={[['none', m('chooseProject')], ...projects.map((p) => [p.id, p.name] as const)]}
            onChange={setProject}
          />
        )}
        {scope === 'work' && (
          <Button
            className="btn btn--small"
            onClick={() => {
              setPicking(true);
            }}
          >
            {work?.title ?? t('bot.pick')}
          </Button>
        )}
        {picking && (
          <WorkPicker
            client={client}
            onPick={(w) => {
              setWork(w);
              setPicking(false);
            }}
            onClose={() => {
              setPicking(false);
            }}
          />
        )}
      </div>
      <Textarea
        className="input"
        rows={3}
        maxLength={2000}
        aria-label={m('content')}
        placeholder={m('content')}
        value={text}
        onValueChange={setText}
      />
      <label className="mem-line">
        {m('validUntil')}
        <Input className="input" type="datetime-local" value={until} onValueChange={setUntil} />
      </label>
      <div className="mem-line">
        <Button className="btn btn--small" onClick={close} disabled={busy}>
          {t('common.cancel')}
        </Button>
        <Button
          className="btn btn--small btn--primary"
          disabled={
            busy ||
            !text.trim() ||
            (scope !== 'personal' && !target) ||
            (!!until && !(Date.parse(until) > Date.now()))
          }
          onClick={async () => {
            if (
              await apply({
                op: 'remember',
                scope,
                scope_id: target,
                content: text.trim(),
                valid_until: until ? new Date(until).toISOString() : undefined,
              })
            )
              close();
          }}
        >
          {m('remember')}
        </Button>
      </div>
    </div>
  );
}

function Processing({
  data,
  busy,
  apply,
  name,
}: ItemProps & { data: MemoryState; name: (scope: MemoryScope, id: string | null) => string }) {
  const projects = useProjects();
  const [project, setProject] = useState('none');
  const inherit = data.policies.find((p) => p.project_id === project)?.inherit;
  return (
    <div className="set-list">
      <div className="set-row mem-wrap">
        <div className="mem-grow">
          <b>
            {m('background')} · {m(data.background ? 'enabled' : 'disabled')}
          </b>
          <p className="set-fn">{m('local')}</p>
          <p className="set-fn">
            {m('usage', {
              pending: data.pending,
              runs: data.usage.runs,
              ms: data.usage.elapsed_ms,
              cost: data.usage.cost,
            })}
          </p>
        </div>
        <Button
          className="btn btn--small"
          disabled={busy}
          onClick={() => apply({ op: 'background', enabled: !data.background })}
        >
          {m(data.background ? 'pause' : 'enable')}
        </Button>
        <Button
          className="btn btn--small"
          disabled={busy}
          onClick={() => apply({ op: 'consolidate' })}
        >
          {m('consolidate')}
        </Button>
      </div>
      <ReviewSettings key={data.background_state?.revision} data={data} apply={apply} busy={busy} />
      <div className="set-row mem-row">
        <Details label={m('changes', { count: data.views.length })}>
          {data.views.length === 0 && <p className="set-fn">{m('noChanges')}</p>}
          {data.views.map((view) => (
            <div className="mem-source" key={view.id}>
              <b>
                {name(view.scope, view.scope_id)} · {term(view.topic)} ·{' '}
                {m('revision', { version: view.revision })}
              </b>
              {view.previous !== null && (
                <>
                  <small>{m('previous')}</small>
                  <div className="mem-copy">{view.previous}</div>
                </>
              )}
              <small>{m('current')}</small>
              <div className="mem-copy">{view.content}</div>
              {view.previous !== null && (
                <Confirm
                  label={m('rollback')}
                  text={m('rollbackHint')}
                  disabled={busy}
                  run={() => apply({ op: 'rollback', id: view.id, revision: view.revision })}
                />
              )}
            </div>
          ))}
        </Details>
        <Details label={m('advanced')}>
          <div className="mem-form">
            <Choice
              label={m('project')}
              value={project}
              items={[['none', m('allProjects')], ...projects.map((p) => [p.id, p.name] as const)]}
              onChange={setProject}
            />
            {project !== 'none' && (
              <div className="mem-line">
                <span>
                  {m('inherit')} ·{' '}
                  {inherit === undefined ? m('default') : m(inherit ? 'enabled' : 'disabled')}
                </span>
                {inherit !== true && (
                  <Button
                    className="btn btn--small"
                    disabled={busy}
                    onClick={() => apply({ op: 'policy', project_id: project, inherit: true })}
                  >
                    {m('allow')}
                  </Button>
                )}
                {inherit !== false && (
                  <Button
                    className="btn btn--small"
                    disabled={busy}
                    onClick={() => apply({ op: 'policy', project_id: project, inherit: false })}
                  >
                    {m('isolate')}
                  </Button>
                )}
              </div>
            )}
            <div className="mem-line">
              <span>
                {m('backfill')} ·{' '}
                {m(data.backfill ? (data.background ? 'running' : 'backfillPaused') : 'stopped')}
              </span>
              {data.backfill ? (
                <Button
                  className="btn btn--small"
                  disabled={busy}
                  onClick={() => apply({ op: 'backfill', enabled: false })}
                >
                  {m('stop')}
                </Button>
              ) : (
                <Confirm
                  label={m('start')}
                  text={m('backfillHint', {
                    scope: projects.find((p) => p.id === project)?.name ?? m('allProjects'),
                  })}
                  disabled={busy}
                  run={() =>
                    apply({
                      op: 'backfill',
                      enabled: true,
                      project_id: project === 'none' ? undefined : project,
                    })
                  }
                />
              )}
            </div>
          </div>
        </Details>
      </div>
    </div>
  );
}

function Memories({ client }: { client: CreatorHubClient }) {
  const { data, apply, busy, error, refresh } = useRemote(client.memory);
  const projects = useProjects();
  const [scope, setScope] = useState<MemoryScope | 'all'>('all');
  const [target, setTarget] = useState('all');
  const [adding, setAdding] = useState(false);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const ids = [
    ...new Set(
      data?.items.filter((i) => i.scope === scope && i.scope_id).map((i) => i.scope_id) ?? [],
    ),
  ].filter((id): id is string => !!id);
  const workIds = [
    ...new Set(
      [...(data?.items ?? []), ...(data?.views ?? [])].flatMap((i) =>
        i.scope === 'work' && i.scope_id ? [i.scope_id] : [],
      ),
    ),
  ]
    .sort()
    .join(',');
  useEffect(() => {
    let live = true;
    const load = async () => {
      const titles: Record<string, string> = {};
      const ids = workIds.split(',');
      for (let i = 0; live && i < ids.length; i += WORKS_BY_IDS_MAX) {
        const page = await client.works.list({ ids: ids.slice(i, i + WORKS_BY_IDS_MAX) });
        for (const work of page.items) titles[work.id] = work.title;
      }
      if (live) setTitles(titles);
    };
    if (workIds)
      void load().catch(() => {
        if (live) setTitles({});
      });
    return () => {
      live = false;
    };
  }, [client, workIds]);
  const name = (key: MemoryScope, id: string | null) => {
    const label =
      id &&
      (key === 'project'
        ? projects.find((p) => p.id === id)?.name
        : key === 'work'
          ? titles[id]
          : m('sessionName', { count: ids.indexOf(id) + 1 }));
    return id ? m(key) + ' · ' + (label || m('fallback')) : m(key);
  };
  const selected = ids.includes(target) ? target : 'all';
  const items =
    data?.items.filter(
      (i) =>
        scope === 'all' || (i.scope === scope && (selected === 'all' || i.scope_id === selected)),
    ) ?? [];
  return (
    <>
      <div className="mem-line">
        <Choice<MemoryScope | 'all'>
          label={m('filter')}
          value={scope}
          onChange={(key) => {
            setScope(key);
            setTarget('all');
          }}
          items={(['all', 'personal', 'project', 'work', 'session'] as const).map((key) => [
            key,
            m(key),
          ])}
        />
        {ids.length > 0 && (
          <Choice
            label={m('filterTarget')}
            value={selected}
            items={[
              ['all', m('all')],
              ...ids.map((id) => [id, name(scope === 'all' ? 'personal' : scope, id)] as const),
            ]}
            onChange={setTarget}
          />
        )}
        <Button className="btn btn--small mem-end" disabled={busy} onClick={refresh}>
          <Icon name="refresh" size={14} />
          {m('refresh')}
        </Button>
        <Button
          className="btn btn--primary btn--small"
          disabled={busy || !data || data.quarantined || adding}
          onClick={() => {
            setAdding(true);
          }}
        >
          {m('add')}
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <span role="status">{t('common.loading')}</span>}
      {data && 'degraded' in data && data.degraded === true && <p role="status">{m('degraded')}</p>}
      {data?.quarantined && <p role="alert">{m('quarantine')}</p>}
      {data && !data.quarantined && (
        <>
          {adding && (
            <MemoryForm
              client={client}
              busy={busy}
              apply={apply}
              close={() => {
                setAdding(false);
              }}
            />
          )}
          {data.capabilities?.reviews && (
            <Reviews
              client={client}
              scope={scope}
              target={selected}
              name={name}
              revision={data.state_revision}
              count={data.review_count}
              refresh={refresh}
              busy={busy}
            />
          )}
          <div className="set-list">
            {!items.length && <div className="set-row mem-meta">{m('empty')}</div>}
            {(['active', 'needs_review', 'disabled'] as const).map((status) => {
              const group = items.filter((item) => item.status === status);
              return group.length ? (
                <section key={status}>
                  <div className="set-row mem-meta">
                    {m(status)} · {group.length}
                  </div>
                  {group.map((item) => (
                    <RecordRow
                      key={item.id}
                      item={item}
                      name={name(item.scope, item.scope_id)}
                      busy={busy}
                      apply={apply}
                    />
                  ))}
                </section>
              ) : null;
            })}
          </div>
          <Processing data={data} busy={busy} apply={apply} name={name} />
        </>
      )}
    </>
  );
}
