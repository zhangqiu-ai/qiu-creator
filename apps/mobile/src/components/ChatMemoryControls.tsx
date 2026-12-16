import { readTurnUses } from '../../../mac/src/shared/memory-review';
import { reviewText as r } from '../i18n/review';
import { Evidence } from './MemoryReviews';
import { MemorySettings } from './MemorySettings';
import { mt } from '../i18n/memory.ts';
import { sourceName, citationLabel, displayDetail } from '../lib/memoryLabels';
import { uuid } from 'expo';
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { MemoryItem, MemoryUse, MemoryUses } from '@qiu-creator/contracts';
import type { ChatMemory } from '../lib/homeChat';
import { useLocale, formatDateTime } from '../i18n';
import { readingStates } from '../lib/assistant';
import { useSession } from '../state/session';
import { Choices, ProjectChoice, Sheet, Note } from './MemoryFields';
import { InsetRow, InsetSection } from './InsetGroup';

export function useChatMemory(channel: string) {
  const { client } = useSession();
  const [skipChannel, setSkipChannel] = useState<string>();
  const skip = skipChannel === channel;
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
    skip,
    toggleSkip: () => {
      setSkipChannel(skip ? undefined : channel);
    },
    take: (): ChatMemory => {
      if (!skip) return value;
      setSkipChannel(undefined);
      return { ...value, memory_mode: 'off' };
    },
    change,
    startWork,
    reset: () => {
      setSkipChannel(undefined);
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
      {memory.skip && <InsetRow title={r('skipOn')} onPress={memory.toggleSkip} />}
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

type SourceProps = {
  uses?: MemoryUse[];
  turnId?: string | null;
  memory?: Pick<ReturnType<typeof useChatMemory>, 'skip' | 'toggleSkip'>;
};

export function Sources({ uses, turnId, memory }: SourceProps) {
  useLocale();
  const [open, setOpen] = useState(false);
  const [manage, setManage] = useState(false);
  const { status, endpointEpoch, changeEpoch } = useSession();
  if (!uses?.length || status !== 'online') return null;
  const title = uses.every((u) => u.kind === 'memory')
    ? uses.length === 1
      ? mt('oneMemory')
      : mt('manyMemories', { count: uses.length })
    : uses.length === 1
      ? mt('oneSource')
      : mt('manySources', { count: uses.length });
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
          title={mt('answerSources')}
          onClose={() => {
            setOpen(false);
          }}
        >
          <CurrentSources
            key={JSON.stringify([endpointEpoch, changeEpoch, turnId])}
            uses={uses}
            turnId={turnId}
          />
          {memory && (
            <InsetSection>
              <InsetRow
                title={r(memory.skip ? 'skipOn' : 'skip')}
                onPress={memory.toggleSkip}
                isLast
              />
            </InsetSection>
          )}
          <InsetSection>
            <InsetRow
              title={r('manage')}
              isLast
              onPress={() => {
                setOpen(false);
                setManage(true);
              }}
            />
          </InsetSection>
        </Sheet>
      )}
      {manage && (
        <MemorySettings
          onClose={() => {
            setManage(false);
          }}
        />
      )}
    </>
  );
}

function CurrentSources({ uses, turnId }: { uses: MemoryUse[]; turnId?: string | null }) {
  const { client } = useSession();
  const [details, setDetails] = useState<MemoryUses | 'legacy' | 'missing'>();
  useEffect(() => {
    if (!turnId) {
      setDetails('legacy');
      return;
    }
    let live = true;
    void readTurnUses(client.memory, turnId)
      .then((next) => {
        if (live) setDetails(next);
      })
      .catch(() => {
        if (live) setDetails('missing');
      });
    return () => {
      live = false;
    };
  }, [client, turnId]);
  if (!details) return null;
  if (details === 'missing') return <Note>{r('missing')}</Note>;
  const groups =
    details === 'legacy'
      ? [{ label: '', items: uses.map((item) => ({ ...item, sources: [], sentences: [] })) }]
      : (['supplied', 'applied', 'cited'] as const).map((key) => ({
          label: r(key),
          items: details[key],
        }));
  return (
    <>
      {groups.map((group) => (
        <React.Fragment key={group.label}>
          {!!group.label && (
            <Note strong>
              {group.label} · {group.items.length}
            </Note>
          )}
          {group.items.map((use) => (
            <InsetSection
              key={use.kind + use.id + use.revision}
              title={citationLabel(use.kind, use.revision)}
            >
              <Note strong>{displayDetail(use.title)}</Note>
              {use.sentences.length > 0 && <Note>{displayDetail(use.sentences.join('\n'))}</Note>}
              {use.sources.length > 0 && (
                <>
                  <Note strong>{r('why')}</Note>
                  <Evidence items={use.sources} />
                </>
              )}
              {(details === 'legacy' || use.kind !== 'memory') && <SourceEvidence use={use} />}
            </InsetSection>
          ))}
        </React.Fragment>
      ))}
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
