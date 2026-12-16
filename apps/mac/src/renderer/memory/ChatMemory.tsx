import { readTurnUses } from '../../shared/memory-review.js';
import { Button } from '@ui-sdk/react/button';
import { openCitation, requestSettings } from '../navigation.js';
import type { CreatorHubClient } from '@qiu-creator/api-client';
import { useEffect, useState } from 'react';
import { t } from '../i18n.js';
import { useChangeEvents } from '../events.js';
import type { ChatOptions } from './chat-options.js';
import type { MemoryMode, MemoryUse, MemoryUses } from '@qiu-creator/contracts';
import { Choice, Details, useProjects } from './Controls.js';
import { Evidence } from './Reviews.js';
import { displayText, m, reviewText as r } from './messages.js';

export function ChatMemory({
  value,
  onChange,
  client,
  workId,
  projectIds,
  cancelSkip,
  disabled,
}: {
  value: ChatOptions;
  onChange: (next: ChatOptions) => void;
  projectIds?: readonly string[];
  cancelSkip?: () => void;
  client: CreatorHubClient;
  workId?: string;
  disabled: boolean;
}) {
  const [membership, setMembership] = useState<{ workId: string; ids: readonly string[] }>();
  const [revision, setRevision] = useState(0);
  useChangeEvents((event) => {
    if (
      workId &&
      (event.entity === 'project' ||
        (event.entity_id === workId && event.action === 'work.projects_changed'))
    )
      setRevision((n) => n + 1);
  });
  useEffect(() => {
    if (!workId) return;
    let live = true;
    void client.works
      .list({ ids: [workId] })
      .then((page) => {
        if (live) setMembership({ workId, ids: page.items[0]?.project_ids ?? [] });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client, workId, revision]);
  const ids = membership && membership.workId === workId ? membership.ids : projectIds;
  const projects = useProjects().filter((p) => !p.archived && (!workId || ids?.includes(p.id)));
  return (
    <div className="mem-chat">
      <Choice<MemoryMode>
        label={m('mode')}
        value={value.memory_mode}
        disabled={disabled}
        items={(['normal', 'read_only', 'off'] as const).map((mode) => [mode, m(mode)])}
        onChange={(memory_mode) => {
          onChange({ ...value, memory_mode });
        }}
      />
      {(projects.length > 0 || value.project_id) && (
        <Choice
          label={m('context')}
          value={value.project_id ?? 'none'}
          disabled={disabled}
          items={[
            ['none', m('noProject')],
            ...projects.map((p) => [p.id, p.name] as const),
            ...(value.project_id && !projects.some((p) => p.id === value.project_id)
              ? [[value.project_id, m('unavailable')] as const]
              : []),
          ]}
          onChange={(id) => {
            onChange({
              ...value,
              project_id: id === 'none' ? undefined : id,
              session_id: crypto.randomUUID(),
            });
          }}
        />
      )}
      {cancelSkip && (
        <Button className="btn btn--small" disabled={disabled} onClick={cancelSkip}>
          {r('skipOn')}
        </Button>
      )}
      {value.memory_mode !== 'normal' && <small>{m('history')}</small>}
    </div>
  );
}

type SourceProps = {
  client: CreatorHubClient;
  turnId: string | null;
  used?: MemoryUse[];
  onManage?: () => void;
  skip?: boolean;
  onSkip: () => void;
};
export function Sources(props: SourceProps) {
  const { used } = props;
  if (!used?.length) return null;
  const memories = used.filter((item) => item.kind === 'memory').length;
  const files = used.length - memories;
  const label = [
    memories ? m('used', { count: memories }) : '',
    files ? m('files', { count: files }) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Details label={label}>
      <TurnSources {...props} used={used} />
    </Details>
  );
}

function TurnSources({
  client,
  turnId,
  used,
  onManage,
  skip,
  onSkip,
}: SourceProps & { used: MemoryUse[] }) {
  const [details, setDetails] = useState<MemoryUses | 'legacy' | 'missing'>();
  const [reload, setReload] = useState(0);
  useChangeEvents((e) => {
    if (e.entity === 'system') setReload((n) => n + 1);
  });
  useEffect(() => {
    let live = true;
    setDetails(undefined);
    const read = async () => (turnId ? readTurnUses(client.memory, turnId) : ('missing' as const));
    void read()
      .then((value) => {
        if (live) setDetails(value);
      })
      .catch(() => {
        if (live) setDetails('missing');
      });
    const recheck = () => {
      setReload((n) => n + 1);
    };
    window.addEventListener('focus', recheck);
    return () => {
      live = false;
      window.removeEventListener('focus', recheck);
    };
  }, [client, turnId, reload]);
  if (!details) return <small>{t('common.loading')}</small>;
  if (details === 'missing') return <small>{r('missing')}</small>;
  const groups =
    details === 'legacy'
      ? [{ label: '', items: used.map((item) => ({ ...item, sources: [], sentences: [] })) }]
      : (['supplied', 'applied', 'cited'] as const).map((key) => ({
          label: r(key),
          items: details[key],
        }));
  return (
    <>
      {groups.map((group) => (
        <div key={group.label}>
          {group.label && (
            <b>
              {group.label} · {group.items.length}
            </b>
          )}
          {group.items.map((item) => (
            <div className="mem-source" key={item.kind + item.id + item.revision}>
              <small>
                {m(item.kind)}{' '}
                {/^\d+$/u.test(item.revision) && m('revision', { version: item.revision })}
              </small>
              <div>{displayText(item.title) || m('fallback')}</div>
              {item.sentences.length > 0 && (
                <div className="mem-copy">{displayText(item.sentences.join('\n'))}</div>
              )}
              {item.sources.length > 0 && (
                <>
                  <small>{r('why')}</small>
                  <Evidence items={item.sources} />
                </>
              )}
              {item.kind !== 'memory' && (
                <Button
                  className="btn btn--small"
                  aria-label={m('openCitation', { title: displayText(item.title) || m(item.kind) })}
                  onClick={() => {
                    if (item.kind !== 'memory') openCitation(item.kind, item.id);
                  }}
                >
                  {t('common.open')}
                </Button>
              )}
            </div>
          ))}
        </div>
      ))}
      <div className="mem-line">
        <Button className="btn btn--small" onClick={onSkip}>
          {r(skip ? 'skipOn' : 'skip')}
        </Button>
        <Button
          className="btn btn--small"
          onClick={() => {
            onManage?.();
            requestSettings('memory');
          }}
        >
          {r('manage')}
        </Button>
      </div>
    </>
  );
}
