import { mt } from '../i18n/memory.ts';
import { MemoryReviews, ReviewSettings } from './MemoryReviews';
import { reviewText as r } from '../i18n/review';
import { sourceName, topicName, displayDetail } from '../lib/memoryLabels';
import React, { useState } from 'react';
import type { MemoryAction, MemoryItem, MemoryScope } from '@qiu-creator/contracts';
import { useLocale, formatDateTime } from '../i18n';
import { useSession } from '../state/session';
import { InsetSection, InsetRow } from './InsetGroup';
import {
  Choices,
  confirmAction,
  Field,
  Note,
  ProjectChoice,
  Sheet,
  useMacState,
  WorkChoice,
} from './MemoryFields';

const scopeLabels = () => ({
  personal: mt('personal'),
  project: mt('project'),
  work: mt('work'),
  session: mt('session'),
});
type Apply = (action: MemoryAction) => Promise<boolean>;
function Entry({ item, apply }: { item: MemoryItem; apply: Apply }) {
  const scopes = scopeLabels();
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [content, setContent] = useState(item.content);
  const { id, revision, status } = item;
  const disabled = status === 'disabled';
  const basis = {
    explicit: mt('explicit'),
    inferred: mt('inference'),
    verified_result: mt('verified'),
  }[item.basis];
  const expired = item.valid_until && Date.parse(item.valid_until) <= Date.now();
  const state = expired
    ? mt('expired')
    : { active: mt('active'), needs_review: mt('review'), disabled: mt('disabled') }[status];
  return (
    <InsetSection
      title={
        scopes[item.scope] +
        ' · ' +
        basis +
        ' · ' +
        state +
        ' · ' +
        mt('version', { version: revision })
      }
    >
      <Note strong>{item.content}</Note>
      {item.valid_until && (
        <Note>{mt('validUntil', { date: formatDateTime(new Date(item.valid_until)) })}</Note>
      )}
      <InsetRow
        title={expanded ? mt('collapse') : mt('manageSources')}
        value={String(item.sources.length)}
        onPress={() => {
          setExpanded(!expanded);
        }}
        isLast={!expanded}
      />
      {expanded && (
        <>
          <Note>
            {r('from')} · {formatDateTime(new Date(item.valid_from))}
          </Note>
          <Note>{r('impact')}</Note>
          {item.sources.map((source) => (
            <React.Fragment key={source.id}>
              <Note>
                {sourceName(source.type)} · {formatDateTime(new Date(source.event_at))}
                {'\n'}
                {displayDetail(source.text)}
              </Note>
              <InsetRow
                title={mt('deleteSource')}
                destructive
                onPress={() => {
                  confirmAction(
                    mt('deleteSource'),
                    mt('deleteSourceHint'),
                    () => void apply({ op: 'delete_source', id: source.id }),
                    true,
                  );
                }}
              />
            </React.Fragment>
          ))}
          {editing ? (
            <>
              <Field label={mt('correctContent')} value={content} onChange={setContent} multiline />
              <InsetRow
                title={mt('saveCorrection')}
                disabled={!content.trim() || content.trim() === item.content}
                onPress={() =>
                  void apply({ op: 'correct', id, revision, content: content.trim() }).then(
                    (ok) => {
                      if (ok) setEditing(false);
                    },
                  )
                }
              />
              <InsetRow
                title={mt('cancelCorrection')}
                onPress={() => {
                  setEditing(false);
                }}
              />
            </>
          ) : (
            <InsetRow
              title={mt('correct')}
              onPress={() => {
                setContent(item.content);
                setEditing(true);
              }}
            />
          )}
          <InsetRow
            title={
              disabled ? mt('enable') : status === 'needs_review' ? mt('confirmUse') : mt('disable')
            }
            onPress={() =>
              void apply({
                op: disabled || status === 'needs_review' ? 'enable' : 'disable',
                id,
                revision,
              })
            }
          />
          <InsetRow
            title={mt('forget')}
            destructive
            isLast
            onPress={() => {
              confirmAction(
                mt('forgetTitle'),
                mt('forgetHint'),
                () => void apply({ op: 'forget', id, revision }),
                true,
              );
            }}
          />
        </>
      )}
    </InsetSection>
  );
}

export function MemorySettings({ onClose }: { onClose: () => void }) {
  useLocale();
  const { status, endpointEpoch } = useSession();
  if (status !== 'online')
    return (
      <Sheet title={mt('memory')} onClose={onClose}>
        <Note>{r('offline')}</Note>
      </Sheet>
    );
  return <OnlineSettings key={endpointEpoch} onClose={onClose} />;
}

function OnlineSettings({ onClose }: { onClose: () => void }) {
  const scopes = scopeLabels();
  const { client } = useSession();
  const { data, apply, sheet } = useMacState(client.memory);
  const [tab, setTab] = useState<'items' | 'views' | 'settings' | 'reviews'>('items');
  const [scope, setScope] = useState<MemoryScope | 'all'>('all');
  const [project, setProject] = useState<string>();
  const [work, setWork] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [content, setContent] = useState('');
  const scopeId = scope === 'project' ? project : scope === 'work' ? work : undefined;
  const matches = (entry: { scope: MemoryScope; scope_id: string | null }) =>
    scope === 'all' || (entry.scope === scope && (!scopeId || entry.scope_id === scopeId));
  const items = data?.items.filter(matches) ?? [];
  const views = data?.views.filter(matches) ?? [];
  const inherit = data?.policies.find((p) => p.project_id === project)?.inherit;
  return (
    <Sheet title={mt('memory')} onClose={onClose} {...sheet}>
      {data?.quarantined ? (
        <Note strong>{mt('quarantined')}</Note>
      ) : (
        data && (
          <>
            <InsetSection
              footer={mt(data.background ? 'pendingOn' : 'pendingOff', { count: data.pending })}
            >
              <Choices
                title={mt('manage')}
                options={{
                  items: mt('saved'),
                  ...(data.capabilities?.reviews && {
                    reviews: r('pending') + ' · ' + String(data.review_count ?? 0),
                  }),
                  views: mt('changes'),
                  settings: mt('settings'),
                }}
                value={tab}
                onChange={setTab}
              />
              {tab !== 'settings' && (
                <>
                  <Choices
                    title={mt('scope')}
                    options={{ all: mt('all'), ...scopes }}
                    value={scope}
                    onChange={(s) => {
                      setScope(s);
                      setAdding(false);
                      setContent('');
                    }}
                  />
                  {scope === 'project' && (
                    <ProjectChoice selected={project} onChange={setProject} />
                  )}
                  {scope === 'work' && <WorkChoice selected={work} onChange={setWork} />}
                </>
              )}
            </InsetSection>
            {tab === 'reviews' && data.capabilities?.reviews && (
              <MemoryReviews
                data={data}
                scope={scope}
                scopeId={scopeId}
                busy={sheet.busy}
                refresh={sheet.refresh}
              />
            )}
            {tab === 'items' && (
              <>
                {scope !== 'session' && (
                  <InsetSection>
                    {!adding ? (
                      <InsetRow
                        title={mt(
                          scope === 'project'
                            ? 'addProject'
                            : scope === 'work'
                              ? 'addWork'
                              : 'addPersonal',
                        )}
                        icon="plus"
                        isLast
                        onPress={() => {
                          setAdding(true);
                        }}
                      />
                    ) : (
                      <>
                        <Field
                          label={mt('content')}
                          placeholder={mt('contentHint')}
                          value={content}
                          onChange={setContent}
                          multiline
                        />
                        <InsetRow
                          title={mt('remember')}
                          disabled={
                            !content.trim() ||
                            ((scope === 'work' || scope === 'project') && !scopeId)
                          }
                          onPress={() =>
                            void apply({
                              op: 'remember',
                              scope: scope === 'all' ? 'personal' : scope,
                              scope_id: scopeId,
                              content: content.trim(),
                            }).then((ok) => {
                              if (ok) {
                                setContent('');
                                setAdding(false);
                              }
                            })
                          }
                        />
                        <InsetRow
                          title={mt('cancel')}
                          isLast
                          onPress={() => {
                            setAdding(false);
                          }}
                        />
                      </>
                    )}
                  </InsetSection>
                )}
                {!items.length && <Note>{mt('emptyMemory')}</Note>}
                {(['active', 'needs_review', 'disabled'] as const).map((status) => {
                  const group = items.filter((item) => item.status === status);
                  return group.length ? (
                    <React.Fragment key={status}>
                      <Note strong>
                        {mt(status === 'needs_review' ? 'review' : status)} · {group.length}
                      </Note>
                      {group.map((item) => (
                        <Entry
                          key={item.id + ':' + String(item.revision)}
                          item={item}
                          apply={apply}
                        />
                      ))}
                    </React.Fragment>
                  ) : null;
                })}
              </>
            )}
            {tab === 'views' && (
              <>
                <InsetSection>
                  <InsetRow
                    title={mt('organize')}
                    icon="arrow.clockwise"
                    isLast
                    onPress={() => void apply({ op: 'consolidate' })}
                  />
                </InsetSection>
                {!views.length && <Note>{mt('noSummary')}</Note>}
                {views.map((v) => (
                  <InsetSection
                    key={v.id}
                    title={
                      scopes[v.scope] +
                      ' · ' +
                      topicName(v.topic) +
                      ' · ' +
                      mt('version', { version: v.revision })
                    }
                  >
                    {v.previous !== null && (
                      <Note>
                        {mt('before')}
                        {'\n'}
                        {v.previous}
                      </Note>
                    )}
                    <Note strong>
                      {mt('current')}
                      {'\n'}
                      {v.content}
                    </Note>
                    {v.previous !== null && (
                      <InsetRow
                        title={mt('restore')}
                        isLast
                        onPress={() => {
                          confirmAction(
                            mt('restore'),
                            mt('restoreHint'),
                            () => void apply({ op: 'rollback', id: v.id, revision: v.revision }),
                          );
                        }}
                      />
                    )}
                  </InsetSection>
                ))}
              </>
            )}
            {tab === 'settings' && (
              <>
                <ReviewSettings data={data} busy={sheet.busy} apply={apply} />
                <InsetSection title={mt('isolation')}>
                  <ProjectChoice selected={project} onChange={setProject} />
                  {project && (
                    <Choices
                      title={mt('inherit')}
                      options={{ yes: mt('allow'), no: mt('deny') }}
                      value={inherit === undefined ? [] : inherit ? 'yes' : 'no'}
                      onChange={(v) =>
                        void apply({ op: 'policy', project_id: project, inherit: v === 'yes' })
                      }
                    />
                  )}
                  {project && inherit === undefined && <Note>{mt('defaultPolicy')}</Note>}
                </InsetSection>
                <InsetSection
                  title={mt('local')}
                  footer={mt('usage', {
                    runs: data.usage.runs,
                    ms: data.usage.elapsed_ms,
                    cost: data.usage.cost,
                  })}
                >
                  <InsetRow
                    title={data.background ? mt('stopBackground') : mt('startBackground')}
                    onPress={() => void apply({ op: 'background', enabled: !data.background })}
                  />
                  <InsetRow
                    title={data.backfill ? mt('stopBackfill') : mt('backfill')}
                    isLast
                    subtitle={
                      data.backfill
                        ? mt('inProgress')
                        : project
                          ? mt('selectedOnly')
                          : mt('allProjects')
                    }
                    onPress={() => {
                      if (data.backfill) void apply({ op: 'backfill', enabled: false });
                      else
                        confirmAction(
                          mt('startBackfill'),
                          mt(project ? 'projectHint' : 'allHint'),
                          () => void apply({ op: 'backfill', enabled: true, project_id: project }),
                        );
                    }}
                  />
                </InsetSection>
              </>
            )}
          </>
        )
      )}
    </Sheet>
  );
}
