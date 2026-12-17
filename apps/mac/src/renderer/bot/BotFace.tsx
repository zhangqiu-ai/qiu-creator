import { useEffect, useState } from 'react';
import { t } from '../i18n.js';
import { moves, useMotionMode } from '../motion-mode.js';

/** The Bot's own face (QC-286). Waiting, it breathes, looks around and blinks; nothing spins. */
export function BotFace({ alive = false }: { alive?: boolean }) {
  return (
    <i className="bx-face" data-alive={alive || undefined} aria-hidden="true">
      <span className="bx-eyes">
        <i />
        <i />
      </span>
    </i>
  );
}

const STILL_MS = 8000;
const LONG_MS = 20_000;

function lateness(since: number): 0 | 1 | 2 {
  const past = Date.now() - since;
  return past >= LONG_MS ? 2 : past >= STILL_MS ? 1 : 0;
}

/**
 * Until the first word. Only the face at first; words come once it takes long, counted from when
 * this attempt began, so opening the conversation again does not start over.
 */
export function BotWaiting({ since, many }: { since: string; many: boolean }) {
  const began = Date.parse(since);
  const [late, setLate] = useState(() => lateness(began));
  useEffect(() => {
    setLate(lateness(began));
    const timers = [STILL_MS, LONG_MS]
      .map((ms) => began + ms - Date.now())
      .filter((ms) => ms > 0)
      .map((ms) =>
        setTimeout(() => {
          setLate(lateness(began));
        }, ms),
      );
    return () => {
      timers.forEach(clearTimeout);
    };
  }, [began]);
  const alive = moves(useMotionMode());
  const words =
    late === 2
      ? t('botReply.waitLong')
      : late === 1
        ? t(many ? 'botReply.waitMany' : 'botReply.waitStill')
        : null;
  return (
    <div className="bx-wait" role="status">
      <BotFace alive={alive} />
      <span className={words === null && alive ? 'visually-hidden' : undefined}>
        {words ?? t('botReply.thinking')}
      </span>
    </div>
  );
}
