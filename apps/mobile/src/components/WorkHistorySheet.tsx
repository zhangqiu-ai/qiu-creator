import React, { useEffect, useState } from 'react';
import { useSession } from '../state/session';
import { RevisionHistorySheet } from './RevisionHistorySheet';

/** The work's own history, opened from a card whose undo no longer applies. */
export function WorkHistorySheet(props: {
  workId: string;
  onClose: () => void;
}): React.JSX.Element | null {
  const { client } = useSession();
  const { workId, onClose } = props;
  const [current, setCurrent] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void client.works
      .get(workId)
      .then((work) => {
        if (live) setCurrent(work.current_revision_id);
      })
      .catch(() => {
        if (live) onClose();
      });
    return () => {
      live = false;
    };
  }, [client, workId, onClose]);
  if (current === null) return null;
  return (
    <RevisionHistorySheet
      visible
      workId={props.workId}
      currentRevisionId={current}
      onClose={props.onClose}
      onRestored={props.onClose}
    />
  );
}
