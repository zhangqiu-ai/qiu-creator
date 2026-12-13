import { sourceName, topicName, displayDetail } from '../lib/memoryLabels';
import React, { useState } from 'react';
import type { MemoryAction, MemoryItem, MemoryScope } from '@qiu-creator/contracts';
import { formatDateTime } from '../i18n';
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

const scopes = { personal: '個人', project: '項目', work: '作品', session: '會話' };
type Apply = (action: MemoryAction) => Promise<boolean>;
function Entry({ item, apply }: { item: MemoryItem; apply: Apply }) {
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [content, setContent] = useState(item.content);
  const { id, revision, status } = item;
  const disabled = status === 'disabled';
  const basis = { explicit: '明確記錄', inferred: '推斷', verified_result: '已核實結果' }[
    item.basis
  ];
  const expired = item.valid_until && Date.parse(item.valid_until) <= Date.now();
  const state = expired
    ? '已到期'
    : { active: '使用中', needs_review: '待確認', disabled: '已停用' }[status];
  return (
    <InsetSection
      title={scopes[item.scope] + ' · ' + basis + ' · ' + state + ' · 版本 ' + String(revision)}
    >
      <Note strong>{item.content}</Note>
      {item.valid_until && <Note>有效至 {formatDateTime(new Date(item.valid_until))}</Note>}
      <InsetRow
        title={expanded ? '收起來源' : '查看來源與管理'}
        value={String(item.sources.length)}
        onPress={() => {
          setExpanded(!expanded);
        }}
        isLast={!expanded}
      />
      {expanded && (
        <>
          {item.sources.map((source) => (
            <React.Fragment key={source.id}>
              <Note>
                {sourceName(source.type)} · {formatDateTime(new Date(source.event_at))}
                {'\n'}
                {displayDetail(source.text)}
              </Note>
              <InsetRow
                title="刪除來源"
                destructive
                onPress={() => {
                  confirmAction(
                    '刪除來源',
                    '會刪除來源原文，並撤回以它為依據的記憶。',
                    () => void apply({ op: 'delete_source', id: source.id }),
                    true,
                  );
                }}
              />
            </React.Fragment>
          ))}
          {editing ? (
            <>
              <Field label="更正內容" value={content} onChange={setContent} multiline />
              <InsetRow
                title="儲存更正"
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
                title="取消更正"
                onPress={() => {
                  setEditing(false);
                }}
              />
            </>
          ) : (
            <InsetRow
              title="更正"
              onPress={() => {
                setContent(item.content);
                setEditing(true);
              }}
            />
          )}
          <InsetRow
            title={disabled ? '重新啟用' : status === 'needs_review' ? '確認使用' : '暫時停用'}
            onPress={() =>
              void apply({
                op: disabled || status === 'needs_review' ? 'enable' : 'disable',
                id,
                revision,
              })
            }
          />
          <InsetRow
            title="忘記"
            destructive
            isLast
            onPress={() => {
              confirmAction(
                '忘記這條記憶',
                '保留原始聊天。撤回記憶、衍生內容和關聯的提醒目標，阻止從舊來源重新提取。',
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
  const { client } = useSession();
  const { data, apply, sheet } = useMacState(client.memory);
  const [tab, setTab] = useState<'items' | 'views' | 'settings'>('items');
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
    <Sheet title="記憶" onClose={onClose} {...sheet}>
      {data?.quarantined ? (
        <Note strong>記憶已隔離，請在 Mac 核對撤回記錄。</Note>
      ) : (
        data && (
          <>
            <InsetSection
              footer={
                '待處理 ' +
                String(data.pending) +
                ' 筆 · 背景整理' +
                (data.background ? '已開啟' : '已關閉')
              }
            >
              <Choices
                title="記憶管理"
                options={{ items: '已記住', views: '整理差異', settings: '設定' }}
                value={tab}
                onChange={setTab}
              />
              {tab !== 'settings' && (
                <>
                  <Choices
                    title="範圍"
                    options={{ all: '全部', ...scopes }}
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
                        title={'新增' + (scope === 'all' ? '個人' : scopes[scope]) + '記憶'}
                        icon="plus"
                        isLast
                        onPress={() => {
                          setAdding(true);
                        }}
                      />
                    ) : (
                      <>
                        <Field
                          label="要記住的內容"
                          value={content}
                          onChange={setContent}
                          multiline
                        />
                        <InsetRow
                          title="記住"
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
                          title="取消"
                          isLast
                          onPress={() => {
                            setAdding(false);
                          }}
                        />
                      </>
                    )}
                  </InsetSection>
                )}
                {!items.length && <Note>沒有符合的記憶</Note>}
                {items.map((item) => (
                  <Entry key={item.id + ':' + String(item.revision)} item={item} apply={apply} />
                ))}
              </>
            )}
            {tab === 'views' && (
              <>
                <InsetSection>
                  <InsetRow
                    title="立即整理"
                    icon="arrow.clockwise"
                    isLast
                    onPress={() => void apply({ op: 'consolidate' })}
                  />
                </InsetSection>
                {!views.length && <Note>尚無整理摘要</Note>}
                {views.map((v) => (
                  <InsetSection
                    key={v.id}
                    title={
                      scopes[v.scope] + ' · ' + topicName(v.topic) + ' · 版本 ' + String(v.revision)
                    }
                  >
                    {v.previous !== null && (
                      <Note>
                        整理前{'\n'}
                        {v.previous}
                      </Note>
                    )}
                    <Note strong>
                      目前摘要{'\n'}
                      {v.content}
                    </Note>
                    {v.previous !== null && (
                      <InsetRow
                        title="恢復上一版"
                        isLast
                        onPress={() => {
                          confirmAction(
                            '恢復上一版',
                            'Mac 會重新核對來源及撤回記錄。',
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
                <InsetSection title="項目隔離">
                  <ProjectChoice selected={project} onChange={setProject} />
                  {project && (
                    <Choices
                      title="沿用個人記憶"
                      options={{ yes: '允許', no: '不允許' }}
                      value={inherit === undefined ? [] : inherit ? 'yes' : 'no'}
                      onChange={(v) =>
                        void apply({ op: 'policy', project_id: project, inherit: v === 'yes' })
                      }
                    />
                  )}
                  {project && inherit === undefined && <Note>沿用 Mac 預設</Note>}
                </InsetSection>
                <InsetSection
                  title="Mac 本機整理"
                  footer={
                    '已執行 ' +
                    String(data.usage.runs) +
                    ' 次 · ' +
                    String(data.usage.elapsed_ms) +
                    ' ms · 費用 ' +
                    String(data.usage.cost)
                  }
                >
                  <InsetRow
                    title={data.background ? '關閉背景整理' : '開啟背景整理'}
                    onPress={() => void apply({ op: 'background', enabled: !data.background })}
                  />
                  <InsetRow
                    title={data.backfill ? '停止回填' : '回填歷史對話'}
                    isLast
                    subtitle={data.backfill ? '進行中' : project ? '限所選項目' : '全部項目'}
                    onPress={() => {
                      if (data.backfill) void apply({ op: 'backfill', enabled: false });
                      else
                        confirmAction(
                          '開始回填',
                          (project ? '所選項目' : '全部項目') +
                            '的歷史對話將在 Mac 本機分批整理成記憶，可隨時停止。',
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
