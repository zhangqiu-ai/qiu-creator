import { useEffect, useRef, type RefObject } from 'react';
import type { EventStreamStatus } from '../shared/bridge.js';
import type { ConversationSession } from './conversation-session.js';
import { createDebouncer } from './events.js';

/**
 * 頁間 (QC-209): loads a work's conversation, follows its reply blocks, and reads it again after
 * the event stream reopens. The returned reload (debounced) is for the host's change events.
 */
export function useConversationFeed(
  conversation: ConversationSession | null,
): RefObject<ReturnType<typeof createDebouncer> | null> {
  const reload = useRef<ReturnType<typeof createDebouncer> | null>(null);
  useEffect(() => {
    const bridge = window.creatorhub;
    if (conversation === null) return;
    const debouncer = createDebouncer(() => {
      void conversation.load();
    }, 150);
    reload.current = debouncer;
    void conversation.load();
    void conversation.loadProvider();
    if (bridge === undefined)
      return () => {
        debouncer.cancel();
      };
    let previous: EventStreamStatus | null = null;
    const offStream = bridge.onConversationStream((event) => {
      void conversation.onStream(event);
    });
    const offStatus = bridge.onEventStatus((status) => {
      if (status === 'open' && previous === 'reconnecting') debouncer.trigger();
      previous = status;
    });
    return () => {
      debouncer.cancel();
      if (reload.current === debouncer) reload.current = null;
      offStream();
      offStatus();
    };
  }, [conversation]);
  return reload;
}
