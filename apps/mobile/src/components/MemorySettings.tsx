import { mt } from '../i18n/memory.ts';
import { sourceName, topicName, displayDetail } from '../lib/memoryLabels';
import { findRuleConflicts, formatMemoryRules } from '../lib/memoryUi';
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import type { MemoryAction, MemoryItem, MemoryScope } from '@qiu-creator/contracts';
import { useLocale, formatDateTime } from '../i18n';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { InsetSection, InsetRow } from './InsetGroup';
import { SymbolIcon } from './SymbolIcon';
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

function confirmForget(item: MemoryItem, onConfirm: () => void): void {
  const message = [
    item.content,
    '',
    mt('forgetConsequence1'),
    mt('forgetConsequence2'),
    mt('forgetConsequence3'),
  ].join('\n');
  Alert.alert(mt('forgetQuestion'), message, [
    { text: mt('cancel'), style: 'cancel' },
    { text: mt('forget'), style: 'destructive', onPress: onConfirm },
  ]);
}

function Entry({
  item,
  scopeName,
  conflictNote,
  isLast,
  apply,
}: {
  item: MemoryItem;
  scopeName: string;
  conflictNote?: string | undefined;
  isLast: boolean;
  apply: Apply;
}) {
  const {
    theme: { colors, hairline },
  } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [content, setContent] = useState(item.content);
  const { id, revision, status } = item;
  const disabled = status === 'disabled';
  const expired = item.valid_until && Date.parse(item.valid_until) <= Date.now();
  const ruleSummary = formatMemoryRules(item.rules);
  const statusLine = disabled
    ? mt('offNow')
    : expired
      ? mt('expired')
      : (ruleSummary ?? mt('ruleByAi'));
  const line2 = `${scopeName} · ${statusLine}`;

  return (
    <View
      style={[
        !isLast && {
          borderBottomColor: colors.line,
          borderBottomWidth: hairline,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => {
          setExpanded((v) => !v);
          setEditing(false);
        }}
        style={({ pressed }) => [entryStyles.row, { opacity: pressed ? 0.65 : disabled ? 0.6 : 1 }]}
      >
        <View style={entryStyles.textCol}>
          <Text style={[entryStyles.line1, { color: disabled ? colors.ink2 : colors.ink }]}>
            {item.content}
          </Text>
          <Text style={[entryStyles.line2, { color: colors.ink3 }]}>{line2}</Text>
          {!disabled && conflictNote !== undefined && (
            <Text style={[entryStyles.conflict, { color: colors.warn }]}>{conflictNote}</Text>
          )}
        </View>
        <SymbolIcon name={expanded ? 'chevron.up' : 'chevron.down'} size={14} color={colors.ink3} />
      </Pressable>
      {expanded && (
        <View
          style={[
            entryStyles.drawer,
            {
              backgroundColor: colors.sunken,
              borderTopColor: colors.line,
              borderTopWidth: hairline,
            },
          ]}
        >
          {item.valid_until && (
            <Note>{mt('validUntil', { date: formatDateTime(new Date(item.valid_until)) })}</Note>
          )}
          {item.sources.map((source) => (
            <React.Fragment key={source.id}>
              <Note>
                {mt('sourceToggle')} · {sourceName(source.type)} ·{' '}
                {formatDateTime(new Date(source.event_at))}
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
              <Note>{mt('correctHint')}</Note>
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
                isLast
                onPress={() => {
                  setEditing(false);
                }}
              />
            </>
          ) : (
            <>
              <InsetRow
                title={mt('correct')}
                onPress={() => {
                  setContent(item.content);
                  setEditing(true);
                }}
              />
              <InsetRow
                title={
                  disabled
                    ? mt('enable')
                    : status === 'needs_review'
                      ? mt('confirmUse')
                      : mt('disable')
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
                  confirmForget(item, () => void apply({ op: 'forget', id, revision }));
                }}
              />
            </>
          )}
        </View>
      )}
    </View>
  );
}

const entryStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 10,
  },
  textCol: { flex: 1, gap: 3 },
  line1: { fontSize: 15.5, fontWeight: '500', lineHeight: 21 },
  line2: { fontSize: 12.5, lineHeight: 17, fontVariant: ['tabular-nums'] },
  conflict: { fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'] },
  drawer: { paddingBottom: 4 },
});

export function MemorySettings({ onClose }: { onClose: () => void }) {
  useLocale();
  const scopes = scopeLabels();
  const { client, status: sessionStatus } = useSession();
  const offline = sessionStatus !== 'online';
  const { data, apply, sheet } = useMacState(client.memory);
  const [projects, setProjects] = useState<readonly { id: string; name: string }[]>([]);
  const [tab, setTab] = useState<'items' | 'views' | 'settings'>('items');
  const [scope, setScope] = useState<MemoryScope | 'all'>('all');
  const [project, setProject] = useState<string>();
  const [work, setWork] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [content, setContent] = useState('');

  useEffect(() => {
    if (offline) return;
    let live = true;
    void client.projects
      .list()
      .then((res) => {
        if (live) setProjects(res.items.map((p) => ({ id: p.id, name: p.name })));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client, offline]);

  const scopeName = (s: MemoryScope, id: string | null): string => {
    if (s === 'project' && id) return projects.find((p) => p.id === id)?.name ?? scopes.project;
    return scopes[s];
  };
  const conflicts = useMemo(
    () => (data ? findRuleConflicts(data.items, scopeName) : new Map<string, string>()),
    [data, projects, scopes],
  );
  const scopeId = scope === 'project' ? project : scope === 'work' ? work : undefined;
  const matches = (entry: { scope: MemoryScope; scope_id: string | null }) =>
    scope === 'all' || (entry.scope === scope && (!scopeId || entry.scope_id === scopeId));
  const items = data?.items.filter(matches) ?? [];
  const views = data?.views.filter(matches) ?? [];
  const inherit = data?.policies.find((p) => p.project_id === project)?.inherit;
  return (
    <Sheet title={mt('memory')} onClose={onClose} {...sheet} error={data ? sheet.error : ''}>
      {offline && !data ? (
        <InsetSection>
          <Note>{mt('offlineNotice')}</Note>
        </InsetSection>
      ) : !data && sheet.error ? (
        <InsetSection>
          <Note>{mt('loadFail')}</Note>
          <InsetRow title={mt('retryLoad')} isLast onPress={sheet.refresh} />
        </InsetSection>
      ) : data?.quarantined ? (
        <Note strong>{mt('quarantined')}</Note>
      ) : (
        data && (
          <>
            <InsetSection
              footer={mt(data.background ? 'pendingOn' : 'pendingOff', { count: data.pending })}
            >
              <Choices
                title={mt('manage')}
                options={{ items: mt('saved'), views: mt('changes'), settings: mt('settings') }}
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
                {!items.length ? (
                  <InsetSection>
                    <Note strong>{mt('emptyTitle')}</Note>
                    <Note>{mt('emptyHint')}</Note>
                  </InsetSection>
                ) : (
                  <InsetSection>
                    {items.map((item, idx) => (
                      <Entry
                        key={item.id + ':' + String(item.revision)}
                        item={item}
                        scopeName={scopeName(item.scope, item.scope_id)}
                        conflictNote={conflicts.get(item.id)}
                        isLast={idx === items.length - 1}
                        apply={apply}
                      />
                    ))}
                  </InsetSection>
                )}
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
