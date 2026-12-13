import { sourceName, citationLabel, displayDetail } from '../lib/memoryLabels';
import { uuid } from 'expo';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import type { MemoryUse } from '@qiu-creator/contracts';
import type { ChatMemory } from '../lib/homeChat';
import { formatDateTime } from '../i18n';
import { readingStates } from '../lib/assistant';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { Choices, ProjectChoice, Sheet, Note } from './MemoryFields';
import { InsetRow, InsetSection } from './InsetGroup';

export function useChatMemory(channel: string) {
  const { client } = useSession();
  const store = readingStates(client).memory;
  const [, refresh] = useState(0);
  const value = store.get(channel) ?? { session_id: uuid.v4(), memory_mode: 'normal' as const };
  if (!store.has(channel)) store.set(channel, value);
  const change = (next: ChatMemory) => {
    store.set(channel, next);
    refresh((n) => n + 1);
  };
  const startWork = (id: string) => {
    const next = { session_id: uuid.v4(), memory_mode: value.memory_mode };
    store.set(id, next);
    return next;
  };
  return {
    value,
    change,
    startWork,
    reset: () => {
      change({ ...value, session_id: uuid.v4() });
    },
  };
}

export function ChatMemoryControls({
  memory,
  workId,
  drafting,
}: {
  drafting?: boolean;
  memory: ReturnType<typeof useChatMemory>;
  workId?: string;
}) {
  const { value, change } = memory;
  return (
    <View style={{ gap: 8 }}>
      <Choices
        title="對話記憶"
        options={{ normal: '正常讀寫', read_only: '只讀', off: '不讀不寫' }}
        value={value.memory_mode}
        onChange={(memory_mode) => {
          change({ ...value, memory_mode });
        }}
      />
      <Note>
        {value.memory_mode === 'normal'
          ? '可參考既有記憶，也能記住新內容。'
          : value.memory_mode === 'read_only'
            ? '只參考既有記憶。聊天記錄仍會保留。'
            : '不讀取或寫入記憶。聊天記錄仍會保留。'}
      </Note>
      {!drafting && (
        <InsetSection>
          <ProjectChoice
            workId={workId}
            selected={value.project_id}
            onChange={(project_id) => {
              if (project_id !== value.project_id)
                change({ ...value, project_id, session_id: uuid.v4() });
            }}
          />
        </InsetSection>
      )}
    </View>
  );
}

export function Sources({ uses }: { uses?: MemoryUse[] }) {
  const [open, setOpen] = useState(false);
  const {
    theme: { colors },
  } = useTheme();
  if (!uses?.length) return null;
  const title = uses.every((u) => u.kind === 'memory')
    ? '參考了 ' + String(uses.length) + ' 條記憶'
    : '參考了 ' + String(uses.length) + ' 筆來源';
  return (
    <>
      <InsetRow
        title={title}
        isLast
        chevron
        onPress={() => {
          setOpen(true);
        }}
      />
      {open && (
        <Sheet
          title="回答來源"
          onClose={() => {
            setOpen(false);
          }}
        >
          {uses.map((use) => (
            <InsetSection
              key={use.kind + use.id + use.revision}
              title={citationLabel(use.kind, use.revision)}
            >
              <Text selectable style={{ color: colors.ink, fontSize: 16, padding: 16 }}>
                {displayDetail(use.title)}
              </Text>
              <SourceEvidence use={use} />
            </InsetSection>
          ))}
        </Sheet>
      )}
    </>
  );
}

function SourceEvidence({ use }: { use: MemoryUse }) {
  const { client } = useSession();
  const [detail, setDetail] = useState<string>();
  const load = async () => {
    if (use.kind === 'work') {
      const work = await client.works.revision(use.id, use.revision);
      return work.title + '\n' + work.markdown;
    }
    if (use.kind === 'asset') {
      const asset = await client.assets.get(use.id);
      return !asset.deleted_at && String(asset.revision) === use.revision
        ? [asset.display_name ?? asset.original_name, asset.alt_text, asset.note]
            .filter(Boolean)
            .join('\n')
        : null;
    }
    const { items } = await client.memory.list();
    const item = items.find((m) => m.id === use.id && String(m.revision) === use.revision);
    return item?.sources
      .map((s) => sourceName(s.type) + ' · ' + formatDateTime(new Date(s.event_at)) + '\n' + s.text)
      .join('\n\n');
  };
  return detail ? (
    <Note>{detail}</Note>
  ) : (
    <InsetRow
      title="查看原始來源"
      isLast
      onPress={() => {
        void load()
          .then((text) => {
            setDetail(displayDetail(text ?? '') || '此版本的來源已無法查看。');
          })
          .catch(() => {
            setDetail('無法讀取來源，請重新開啟。');
          });
      }}
    />
  );
}
