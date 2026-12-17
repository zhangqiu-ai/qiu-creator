import React, { useEffect, useMemo, useRef, useState } from 'react';
import { nextWordCount, revealed, typewriterStep, typewriterWords } from '../lib/typewriter';
import { useReducedMotion } from '../lib/useReducedMotion';
import { ChatMarkdownText } from './ChatMarkdownText';

/**
 * The reply as it arrives: a word at a time from what has come so far, so a burst does not land
 * at once. Words already shown stay; more text appends. Stopped, or with Reduce Motion, it is
 * all there. When the last word is out the whole text takes its place, unchanged to the eye.
 */
export function TypewriterText(props: {
  text: string;
  color?: string;
  size?: number;
  /** Show everything now (a reply that was already there, a stopped one). */
  settled?: boolean;
  onDone?: () => void;
  /** Called when the text becomes fully shown or stops being (more words arrived). */
  onCompleteChange?: (complete: boolean) => void;
}): React.JSX.Element {
  const reducedMotion = useReducedMotion();
  const words = useMemo(() => typewriterWords(props.text), [props.text]);
  const instant = props.settled === true || reducedMotion;
  const [shown, setShown] = useState(instant ? words.length : Math.min(1, words.length));
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const done = useRef(props.onDone);
  done.current = props.onDone;
  const changed = useRef(props.onCompleteChange);
  changed.current = props.onCompleteChange;
  useEffect(() => {
    if (instant) {
      setShown(words.length);
      return;
    }
    if (shownRef.current >= words.length) return;
    const last = words[shownRef.current - 1] ?? '';
    const step = typewriterStep({ backlog: words.length - shownRef.current, last });
    const timer = setTimeout(() => {
      setShown((n) =>
        nextWordCount({ shown: n, total: words.length, reducedMotion: false, step: step.count }),
      );
    }, step.delay);
    return () => {
      clearTimeout(timer);
    };
  }, [shown, words, instant]);
  const complete = shown >= words.length;
  useEffect(() => {
    if (complete && words.length > 0) done.current?.();
  }, [complete, words.length]);
  useEffect(() => {
    changed.current?.(complete);
  }, [complete]);
  const text = complete ? props.text : revealed(words, shown);
  return (
    <ChatMarkdownText
      text={text}
      {...(props.color === undefined ? {} : { color: props.color })}
      {...(props.size === undefined ? {} : { size: props.size })}
    />
  );
}
