import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { t } from '../i18n.js';
import { currentMotionMode } from '../motion-mode.js';
import { ReplyMarkdown } from '../ReplyMarkdown.js';
import { citations, closeMarks, nextCut, wordEnds } from './pace.js';

/** The last words finish appearing before anything comes under them. */
const SETTLE_MS = 280;

export interface TypedText {
  /** What can be read so far. */
  shown: string;
  /** Words are still coming out (or the last ones are appearing). */
  typing: boolean;
}

/**
 * Lets a reply out word by word while it is written. Only a reply that was being written in front
 * of the reader is: one that was there already is simply there, and words once shown never move.
 */
export function useTypedText(text: string, writing: boolean, stopped: boolean): TypedText {
  const [shown, setShown] = useState(text);
  const [live, setLive] = useState(writing);
  const [settled, setSettled] = useState(!writing);
  const due = useRef(0);
  if (writing && !live) setLive(true);
  if (writing && settled) setSettled(false);
  const still = !live || stopped || currentMotionMode() === 'off';
  // Another text altogether (a retry, or words dropped before a tool ran) starts over.
  const from = still ? text : text.startsWith(shown) ? shown : '';
  if (from !== shown) setShown(from);
  const done = !writing && from === text;
  useEffect(() => {
    if (from === text) return;
    const ends = wordEnds(text);
    // The last word may still be growing, unless a mark closed it.
    if (writing && /[\p{L}\p{N}*`[]$/u.test(text)) ends.pop();
    if (!ends.some((end) => end > from.length) && writing) return;
    const { cut, wait } = nextCut(ends, from.length, text);
    const timer = setTimeout(
      () => {
        due.current = Date.now() + wait;
        setShown(text.slice(0, cut));
      },
      Math.max(0, due.current - Date.now()),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [from, text, writing]);
  useEffect(() => {
    if (!done || settled) return;
    const timer = setTimeout(
      () => {
        setSettled(true);
      },
      still ? 0 : SETTLE_MS,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [done, settled, still]);
  return { shown: from, typing: !done || (!settled && !still) };
}

/** `calm`: what it holds when it comes was read already (a reply that goes on). */
function Words({ text, calm }: { text: string; calm: boolean }) {
  const [read] = useState(calm ? text.length : 0);
  const ends = wordEnds(text);
  return ends.map((end, i) => (
    <span key={i} className={end > read ? 'bx-word' : undefined}>
      {text.slice(ends[i - 1] ?? 0, end)}
    </span>
  ));
}

/** The text of a reply, with `[n]` as buttons that show source n. */
export function ReplyText({
  text,
  typing,
  sources = [],
  onSource,
}: {
  text: string;
  typing: boolean;
  sources?: readonly number[];
  onSource?: (n: number) => void;
}) {
  const [calm, setCalm] = useState(!typing);
  useEffect(() => {
    setCalm(!typing);
  }, [typing]);
  const shown = useMemo(() => (typing ? closeMarks(text) : text), [text, typing]);
  const renderText = (value: string): ReactNode =>
    citations(value).map((part, i) =>
      typeof part === 'string' ? (
        typing ? (
          <Words key={i} text={part} calm={calm} />
        ) : (
          <span key={i}>{part}</span>
        )
      ) : sources.includes(part) && onSource ? (
        <button
          key={i}
          type="button"
          className="bx-cite"
          aria-label={t('botReply.sourceN', { n: part })}
          onClick={() => {
            onSource(part);
          }}
        >
          {part}
        </button>
      ) : typing ? (
        <span key={i} className="bx-cite">
          {part}
        </span>
      ) : (
        <span key={i}>[{part}]</span>
      ),
    );
  return (
    <div className="bx-in">
      <ReplyMarkdown text={shown} renderText={renderText} />
    </div>
  );
}
