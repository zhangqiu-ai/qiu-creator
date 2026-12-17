import { mt } from '../i18n/memory.ts';
import { sourceName, citationLabel, displayDetail } from '../lib/memoryLabels';
import { uuid } from 'expo';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import type { MemoryItem, MemoryUse } from '@qiu-creator/contracts';
import type { ChatMemory } from '../lib/homeChat';
import { useLocale, formatDateTime } from '../i18n';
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
  useLocale();
  const { value, change } = memory;
  return (
    <View style={{ gap: 8 }}>
      <Choices
        title={mt('chatMemory')}
        options={{ normal: mt('normal'), read_only: mt('readOnly'), off: mt('off') }}
        value={value.memory_mode}
        onChange={(memory_mode) => {
          change({ ...value, memory_mode });
        }}
      />
      <Note>
        {value.memory_mode === 'normal'
          ? mt('normalHint')
          : value.memory_mode === 'read_only'
            ? mt('readHint')
            : mt('offHint')}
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

const sourcesRowStyle = { alignSelf: 'stretch', minWidth: 240 } as const;

export function Sources({ uses }: { uses?: MemoryUse[] }) {
  useLocale();
  const [open, setOpen] = useState(false);
  const {
    theme: { colors },
  } = useTheme();
  if (!uses?.length) return null;
  const title = uses.every((u) => u.kind === 'memory')
    ? uses.length === 1
      ? mt('oneMemory')
      : mt('manyMemories', { count: uses.length })
    : uses.length === 1
      ? mt('oneSource')
      : mt('manySources', { count: uses.length });
  return (
    <>
      {/* The reply column aligns children to the start; without this the row shrinks to nothing. */}
      <View style={sourcesRowStyle}>
        <InsetRow
          title={title}
          isLast
          chevron
          onPress={() => {
            setOpen(true);
          }}
        />
      </View>
      {open && (
        <Sheet
          title={mt('answerSources')}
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
  const [detail, setDetail] = useState<string | MemoryItem['sources'] | null>();
  const [failed, setFailed] = useState(false);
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
    return item?.sources ?? null;
  };
  if (failed) return <Note>{mt('sourceError')}</Note>;
  if (detail !== undefined) {
    const text = Array.isArray(detail)
      ? detail
          .map(
            (s) =>
              sourceName(s.type) + ' · ' + formatDateTime(new Date(s.event_at)) + '\n' + s.text,
          )
          .join('\n\n')
      : detail;
    return <Note>{text ? displayDetail(text) : mt('sourceMissing')}</Note>;
  }
  return (
    <InsetRow
      title={mt('viewSource')}
      isLast
      onPress={() => {
        void load()
          .then(setDetail)
          .catch(() => {
            setFailed(true);
          });
      }}
    />
  );
}
