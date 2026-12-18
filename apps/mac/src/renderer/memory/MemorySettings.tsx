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
import { displayText, m, term } from './messages.js';
import { BriefSchedulesSettings } from './BriefSchedulesSettings.js';
import { Reminders } from './Reminders.js';
import { findRuleConflicts, formatMemoryRules } from './useWorkMemories.js';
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
          <TabsTab value="brief">{t('botReply.briefTab')}</TabsTab>
        </TabsList>
      </header>
      <TabsPanel className="set-panel mem-panel" value="memory">
        <Memories client={client} />
      </TabsPanel>
      <TabsPanel className="set-panel mem-panel" value="reminders">
        <Reminders client={client} />
      </TabsPanel>
      <TabsPanel className="set-panel mem-panel" value="brief">
        <BriefSchedulesSettings client={client} />
      </TabsPanel>
    </Tabs>
  );
}

type ItemProps = { busy: boolean; apply: Apply<MemoryAction> };

function RecordRow({
  item,
  name,
  conflictNote,
  busy,
  apply,
}: ItemProps & { item: MemoryItem; name: string; conflictNote?: string }) {
  const [edit, setEdit] = useState<{ content: string; revision: number } | null>(null);
  const [showSource, setShowSource] = useState(false);
  const { id, revision, valid_until: until } = item;
  const expired = Boolean(until && Date.parse(until) <= Date.now());
  const disabled = item.status === 'disabled';
  const stale = edit !== null && edit.revision !== revision;
  const ruleLine = formatMemoryRules(item.rules) ?? m('ruleByAi');

  if (edit) {
    return (
      <article className="set-row mx-row" aria-label={item.content}>
        <div className="mx-rowedit">
          {stale && <span role="alert">{m('conflict')}</span>}
          <Textarea
            className="input"
            aria-label={m('correction')}
            rows={2}
            maxLength={2000}
            value={edit.content}
            onValueChange={(content) => {
              setEdit({ ...edit, content });
            }}
          />
          <div className="mem-line">
            <p className="mx-quiet">{m('correctHint')}</p>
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
        </div>
      </article>
    );
  }

  return (
    <article
      className={disabled ? 'set-row mx-row is-off' : 'set-row mx-row'}
      aria-label={item.content}
    >
      <div className="mx-row__t">{item.content}</div>
      <div className="mx-row__m">
        <span>{name}</span>
        <span>·</span>
        <span className="num">
          {disabled ? m('offNow') : expired ? m('expired') : ruleLine}
          {until && !disabled && !expired
            ? ` · ${m('expires', { date: formatDateTime(new Date(until)) })}`
            : ''}
        </span>
        <span>·</span>
        <button
          type="button"
          className="mx-link"
          aria-expanded={showSource}
          onClick={() => {
            setShowSource((v) => !v);
          }}
        >
          {m('sourceToggle')}
        </button>
      </div>
      {!disabled && conflictNote !== undefined && (
        <div className="mx-row__n num">{conflictNote}</div>
      )}
      <div className="mx-row__a">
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
          onClick={() => apply({ op: disabled ? 'enable' : 'disable', id, revision })}
        >
          {m(disabled ? 'enable' : 'disable')}
        </Button>
        <Confirm
          label={m('forget')}
          title={m('forgetTitle')}
          confirmLabel={m('forget')}
          text={
            <div className="mx-forget">
              <p>{item.content}</p>
              <ul>
                <li>{m('forgetConsequence1')}</li>
                <li>{m('forgetConsequence2')}</li>
                <li>{m('forgetConsequence3')}</li>
              </ul>
            </div>
          }
          disabled={busy}
          run={() => apply({ op: 'forget', id, revision })}
        />
      </div>
      {showSource && (
        <div className="mx-src">
          <b>
            {term(item.kind)} · {m(item.basis)} · {m('revision', { version: revision })}
          </b>
          {item.sources.map((source) => (
            <div key={source.id}>
              <small>
                {term(source.type)} · {formatDateTime(new Date(source.event_at))}
              </small>
              <p>{displayText(source.text)}</p>
              <div className="mx-foot">
                <Confirm
                  label={m('deleteSource')}
                  text={m('sourceHint')}
                  triggerClass="mx-link"
                  disabled={busy}
                  run={() => apply({ op: 'delete_source', id: source.id })}
                />
              </div>
            </div>
          ))}
        </div>
      )}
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
  const conflicts = findRuleConflicts(data?.items ?? [], name);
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
      {error && (
        <div className="mx-empty" role="status">
          <span>{m('loadFail')}</span>
          <Button className="btn btn--small" disabled={busy} onClick={refresh}>
            {m('retryLoad')}
          </Button>
        </div>
      )}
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
          <div className="set-list">
            {!items.length && (
              <div className="mx-empty">
                <b>{m('emptyTitle')}</b>
                <span>{m('emptyHint')}</span>
              </div>
            )}
            {items.map((item) => (
              <RecordRow
                key={item.id}
                item={item}
                name={name(item.scope, item.scope_id)}
                {...(conflicts.has(item.id) ? { conflictNote: conflicts.get(item.id) } : {})}
                busy={busy}
                apply={apply}
              />
            ))}
          </div>
          <Processing data={data} busy={busy} apply={apply} name={name} />
        </>
      )}
    </>
  );
}
