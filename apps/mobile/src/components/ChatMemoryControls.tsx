import { mt } from '../i18n/memory.ts';
import { sourceName, citationLabel, displayDetail } from '../lib/memoryLabels';
import { formatSourcesSummary, itemCountLabel } from '../lib/memoryUi';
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
import { MemorySettings } from './MemorySettings';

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

export function Sources({
  uses,
  sent,
  omitted,
}: {
  uses?: readonly MemoryUse[] | undefined;
  sent?: number | readonly MemoryUse[] | undefined;
  omitted?: number | undefined;
}) {
  useLocale();
  const [open, setOpen] = useState(false);
  const [sentExpanded, setSentExpanded] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const {
    theme: { colors },
  } = useTheme();
  const summary = formatSourcesSummary({ uses, sent });
  if (summary === null) return null;
  const collapseSent = summary.sentItems.length > 5;
  const omittedFooter =
    omitted !== undefined && omitted > 0 ? mt('sourcesOmitted', { count: omitted }) : undefined;
  return (
    <>
      {/* The reply column aligns children to the start; without this the row shrinks to nothing. */}
      <View style={sourcesRowStyle}>
        <InsetRow
          title={summary.label}
          isLast
          chevron
          onPress={() => {
            setSentExpanded(false);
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
          {summary.usedMemories.length > 0 && (
            <InsetSection title={mt('sourcesUsedHeading')}>
              {summary.usedMemories.map((use, idx) => (
                <React.Fragment key={use.kind + use.id + use.revision}>
                  <Text
                    selectable
                    style={{
                      color: colors.ink,
                      fontSize: 15,
                      paddingHorizontal: 16,
                      paddingTop: 12,
                      paddingBottom: 4,
                    }}
                  >
                    {displayDetail(use.title)}
                  </Text>
                  <SourceEvidence use={use} isLast={idx === summary.usedMemories.length - 1} />
                </React.Fragment>
              ))}
            </InsetSection>
          )}
          {summary.sentItems.length > 0 ? (
            <InsetSection
              title={collapseSent ? undefined : mt('sourcesAlsoHeading')}
              footer={omittedFooter}
            >
              {collapseSent && (
                <InsetRow
                  title={mt('sourcesAlsoHeading')}
                  value={itemCountLabel(summary.sentItems.length)}
                  chevron
                  isLast={!sentExpanded}
                  onPress={() => {
                    setSentExpanded((v) => !v);
                  }}
                />
              )}
              {(!collapseSent || sentExpanded) &&
                summary.sentItems.map((use, idx) => (
                  <React.Fragment key={'sent:' + use.id + ':' + use.revision}>
                    <Text
                      selectable
                      style={{
                        color: colors.ink,
                        fontSize: 15,
                        paddingHorizontal: 16,
                        paddingVertical: 11,
                        borderTopWidth: collapseSent || idx > 0 ? 0.5 : 0,
                        borderTopColor: colors.line,
                      }}
                    >
                      {displayDetail(use.title)}
                    </Text>
                  </React.Fragment>
                ))}
            </InsetSection>
          ) : omittedFooter !== undefined ? (
            <Note>{omittedFooter}</Note>
          ) : null}
          {summary.usedFiles.map((use) => (
            <InsetSection
              key={use.kind + use.id + use.revision}
              title={citationLabel(use.kind, use.revision)}
            >
              <Text selectable style={{ color: colors.ink, fontSize: 16, padding: 16 }}>
                {displayDetail(use.title)}
              </Text>
              <SourceEvidence use={use} isLast />
            </InsetSection>
          ))}
          <InsetSection>
            <InsetRow
              title={mt('manageMemory')}
              chevron
              isLast
              onPress={() => {
                setOpen(false);
                setManageOpen(true);
              }}
            />
          </InsetSection>
        </Sheet>
      )}
      {manageOpen && (
        <MemorySettings
          onClose={() => {
            setManageOpen(false);
          }}
        />
      )}
    </>
  );
}

function SourceEvidence({ use, isLast = true }: { use: MemoryUse; isLast?: boolean }) {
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
      isLast={isLast}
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
