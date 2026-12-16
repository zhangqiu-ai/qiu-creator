import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { WorkDetail } from '@qiu-creator/contracts';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AiPanel, type AiPanelProps } from './AiPanel.js';
import { FullTextSession } from './ai-fulltext.js';
import { ImageGenSession } from './ai-images.js';
import { AiProviders, onServiceAgreed, RewriteSession } from './ai-session.js';
import { useConversationFeed } from './conversation-feed.js';
import { ConversationSession } from './conversation-session.js';
import { useChangeEvents } from './events.js';
import { countWords } from './format.js';
import type { WorkSession } from './work-session.js';
import { workFrame } from './work-v2.js';

/** A post has no caret target: the conversation takes the whole description, or a platform's field. */
const WHOLE: AiPanelProps['selection'] = { range: null, label: '', words: 0 };

/**
 * The AI tab of 貼圖 and 視頻 (QC-268, PT-20261216-001): the work's conversation, the one articles
 * have; 貼圖 starts from questions about pictures, 視頻 has its analysis above. Its sessions live
 * as long as the tab does.
 */
export function PostAiPanel({
  client,
  work,
  session,
  description,
  active,
  readOnly,
  revisionNumber,
  onLocate,
  onOpenSettings,
  onOpenPrompts,
  onNotice,
  about = 'image',
  lead,
}: {
  about?: 'image' | 'video';
  lead?: ReactNode;
  client: CreatorHubClient;
  work: WorkDetail;
  session: WorkSession;
  description: string;
  active: boolean;
  readOnly: boolean;
  revisionNumber: (id: string) => number | undefined;
  /** Shows a range of the description in 創作. */
  onLocate: (range: { start: number; end: number }) => void;
  onOpenSettings: () => void;
  onOpenPrompts?: () => void;
  onNotice: (text: string) => void;
}) {
  const [ai, setAi] = useState<
    | (Pick<AiPanelProps, 'providers' | 'rewrite' | 'fullText' | 'images'> & {
        conversation: ConversationSession;
      })
    | null
  >(null);
  useEffect(() => {
    const providers = new AiProviders(client);
    const rewrite = new RewriteSession(client, session, providers);
    const fullText = new FullTextSession(client, session, providers);
    const images = new ImageGenSession(client, session, providers);
    const conversation = new ConversationSession(client, session, providers);
    setAi({ providers, rewrite, fullText, images, conversation });
    void rewrite.loadProvider();
    return () => {
      conversation.dispose();
      rewrite.dispose();
      fullText.dispose();
      images.dispose();
    };
  }, [client, session]);
  const reload = useConversationFeed(ai?.conversation ?? null);
  useChangeEvents((event) => {
    if (event.entity === 'job' && event.action.startsWith('ai_job.')) {
      void ai?.rewrite.jobChanged(event.entity_id);
      void ai?.fullText.jobChanged(event.entity_id);
      void ai?.images.jobChanged(event.entity_id);
    } else if (
      event.entity === 'work' &&
      event.entity_id === work.id &&
      event.action.startsWith('conversation.')
    ) {
      reload.current?.trigger();
    }
  });
  // Back in front: the providers may have changed in 設定 meanwhile (as in the article editor).
  const [epoch, setEpoch] = useState(0);
  const was = useRef(active);
  useEffect(() => {
    if (ai === null) return;
    const reread = () => {
      ai.providers.invalidate();
      void ai.rewrite.loadProvider();
      void ai.conversation.loadProvider();
      setEpoch((n) => n + 1);
    };
    if (active && !was.current) reread();
    was.current = active;
    // A service was agreed to in 適配 beside this panel (QC-268).
    return onServiceAgreed(reread);
  }, [active, ai]);
  if (ai === null) return null;
  const { conversation, ...sessions } = ai;
  return (
    <AiPanel
      {...sessions}
      selection={WHOLE}
      selectionText=""
      insertOffset={() => description.length}
      readOnly={readOnly}
      revisionNumber={revisionNumber}
      refreshToken={epoch}
      onNotice={onNotice}
      onOpenSettings={onOpenSettings}
      {...(onOpenPrompts === undefined ? {} : { onOpenPrompts })}
      yejian={{
        conversation,
        client,
        workId: work.id,
        ...(work.project_ids === undefined ? {} : { projectIds: work.project_ids }),
        about,
        ...(lead === undefined ? {} : { lead }),
        selected: false,
        bodyWords: countWords(description),
        bodyMarkdown: description,
        onLocate,
        onLocateField: (platform, field) => {
          const frame = workFrame();
          frame.askField(work.id, platform, field);
          frame.setMode(work.id, 'adapt');
        },
      }}
    />
  );
}
