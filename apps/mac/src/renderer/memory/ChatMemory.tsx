import { Button } from '@ui-sdk/react/button';
import { openCitation, requestSettings } from '../navigation.js';
import type { CreatorHubClient } from '@qiu-creator/api-client';
import { useEffect, useState } from 'react';
import { Icon } from '../Icon.js';
import { t } from '../i18n.js';
import { useChangeEvents } from '../events.js';
import type { ChatOptions } from './chat-options.js';
import type { MemoryMode, MemoryUse } from '@qiu-creator/contracts';
import { Choice, Details, useProjects } from './Controls.js';
import { displayText, m } from './messages.js';

export function ChatMemory({
  value,
  onChange,
  client,
  workId,
  projectIds,
  disabled,
}: {
  value: ChatOptions;
  onChange: (next: ChatOptions) => void;
  projectIds?: readonly string[];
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
      {value.memory_mode !== 'normal' && <small>{m('history')}</small>}
    </div>
  );
}

export function Sources({
  used,
  sent,
  omitted = 0,
  failed = false,
}: {
  used?: readonly MemoryUse[];
  sent?: number | readonly MemoryUse[];
  omitted?: number;
  failed?: boolean;
}) {
  const [showAllSent, setShowAllSent] = useState(false);
  if (failed) return <p className="mx-quiet">{m('sourcesNoRead')}</p>;
  const usedList = used ?? [];
  const usedMemories = usedList.filter((item) => item.kind === 'memory');
  const usedFiles = usedList.filter((item) => item.kind !== 'memory');
  const sentList = Array.isArray(sent) ? sent : [];
  const sentCount = typeof sent === 'number' ? sent : sentList.length;
  if (usedMemories.length === 0 && usedFiles.length === 0 && sentCount === 0 && omitted === 0)
    return null;

  const label = [
    usedMemories.length > 0 ? m('sourcesUsed', { count: usedMemories.length }) : '',
    sentCount > 0
      ? m(usedMemories.length > 0 ? 'sourcesAlso' : 'sourcesOnly', { count: sentCount })
      : '',
    usedFiles.length > 0 ? m('files', { count: usedFiles.length }) : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const renderMemRows = (list: readonly MemoryUse[]) =>
    list.map((item) => (
      <p key={`${item.kind}-${item.id}-${item.revision}`}>
        {displayText(item.title) || m('fallback')}
      </p>
    ));

  return (
    <Details label={label}>
      <div className="mx-src">
        {usedMemories.length > 0 && (
          <>
            <b>{m('sourcesUsedHeading')}</b>
            {renderMemRows(usedMemories)}
          </>
        )}
        {sentList.length > 5 ? (
          <>
            <button
              type="button"
              className="mx-link mx-all num"
              aria-expanded={showAllSent}
              onClick={() => {
                setShowAllSent((v) => !v);
              }}
            >
              {m('sourcesAlsoHeading')} · {m('itemCount', { count: sentList.length })}
              <Icon name={showAllSent ? 'chevronUp' : 'chevronDown'} size={12} />
            </button>
            {showAllSent && (
              <div
                className="mx-long"
                role="region"
                tabIndex={0}
                aria-label={m('sourcesAlsoHeading')}
              >
                {renderMemRows(sentList)}
              </div>
            )}
          </>
        ) : (
          sentList.length > 0 && (
            <>
              <b>{m('sourcesAlsoHeading')}</b>
              {renderMemRows(sentList)}
            </>
          )
        )}
        {usedFiles.map((item) => (
          <div className="mem-source" key={item.kind + item.id + item.revision}>
            <small>
              {m(item.kind)}{' '}
              {/^\d+$/u.test(item.revision) && m('revision', { version: item.revision })}
            </small>
            <div>{displayText(item.title) || m('fallback')}</div>
            <Button
              className="btn btn--small"
              aria-label={m('openCitation', { title: displayText(item.title) || m(item.kind) })}
              onClick={() => {
                if (item.kind !== 'memory') openCitation(item.kind, item.id);
              }}
            >
              {t('common.open')}
            </Button>
          </div>
        ))}
        <div className="mx-foot">
          {omitted > 0 && <span className="num">{m('sourcesOmitted', { count: omitted })}</span>}
          <button
            type="button"
            className="mx-link"
            onClick={() => {
              requestSettings('memory');
            }}
          >
            {m('manageMemory')}
          </button>
        </div>
      </div>
    </Details>
  );
}
