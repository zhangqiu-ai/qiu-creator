import type { CreatorHubClient } from '@qiu-creator/api-client';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover';
import { useEffect, useState } from 'react';
import { messageOf } from './ai-session.js';
import { formatWhen, t } from './i18n.js';
import { Icon } from './Icon.js';
import { Animated } from './motion.js';
import { promptHistory, type PromptHistoryEntry, type PromptSnapshot } from './prompt-ai.js';

type Loaded = { entries: PromptHistoryEntry[] } | { error: string } | null;

/**
 * 歷史 beside 內容 (QC-144): what each AI rewrite of this prompt replaced,
 * newest first, each one click from coming back.
 */
export function PromptHistory({
  client,
  promptId,
  disabled,
  onRestore,
}: {
  client: CreatorHubClient;
  promptId: string;
  /** While AI writes, or typing waits to be saved. */
  disabled: boolean;
  onRestore: (before: PromptSnapshot) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} modal={false} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<button type="button" className="btn btn--ghost btn--small pl__history-btn" />}
        disabled={disabled}
      >
        <Icon name="history" size={13} />
        {t('prompts.history')}
      </PopoverTrigger>
      {open && (
        <PopoverContent
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          finalFocus="trigger"
          render={
            <Animated
              preset={{ kind: 'popover', origin: 'top left' }}
              className="qpop pl__history"
            />
          }
        >
          <PopoverTitle className="pl__history-title">{t('prompts.historyTitle')}</PopoverTitle>
          <HistoryList
            client={client}
            promptId={promptId}
            onRestore={(before) => {
              setOpen(false);
              onRestore(before);
            }}
          />
        </PopoverContent>
      )}
    </Popover>
  );
}

function HistoryList({
  client,
  promptId,
  onRestore,
}: {
  client: CreatorHubClient;
  promptId: string;
  onRestore: (before: PromptSnapshot) => void;
}) {
  const [loaded, setLoaded] = useState<Loaded>(null);
  useEffect(() => {
    let live = true;
    promptHistory(client, promptId).then(
      (entries) => {
        if (live) setLoaded({ entries });
      },
      (err: unknown) => {
        if (live) setLoaded({ error: messageOf(err) });
      },
    );
    return () => {
      live = false;
    };
  }, [client, promptId]);

  if (loaded === null) return <p className="pl__history-none">{t('common.loading')}</p>;
  if ('error' in loaded) return <p className="pl__history-none">{loaded.error}</p>;
  return (
    <>
      <p className="pl__history-note">{t('prompts.historyNote')}</p>
      {loaded.entries.length === 0 ? (
        <p className="pl__history-none">{t('prompts.historyEmpty')}</p>
      ) : (
        <ul className="pl__history-list">
          {loaded.entries.map((entry) => (
            <li key={entry.jobId}>
              <span className="pl__history-meta">
                {formatWhen(entry.at)} · {entry.model}
              </span>
              <span className="pl__history-text">{entry.before.content}</span>
              <button
                type="button"
                className="btn btn--small"
                onClick={() => {
                  onRestore(entry.before);
                }}
              >
                {t('prompts.restoreBefore')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
