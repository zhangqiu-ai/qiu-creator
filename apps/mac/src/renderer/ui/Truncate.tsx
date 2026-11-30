import { tooltip } from '@qiu-creator/design-tokens';
import { Button } from '@ui-sdk/react/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip';
import { useRef, type ReactElement, type ReactNode, type RefObject } from 'react';

/*
 * Text cut off with an ellipsis always offers the whole of it (DESIGN.md
 * 「自適應收合」, QC-161 M2-2): v2 cards and list rows show it in a tip when
 * the pointer rests on them or keyboard focus reaches them, and only while
 * something is actually cut off.
 */

function cutOff(el: HTMLElement | null): boolean {
  if (el === null) return false;
  return el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
}

function FullTextTip({
  parts,
  trigger,
}: {
  /** Each truncatable part with the text it shows. */
  parts: readonly { ref: RefObject<HTMLElement | null>; text: string }[];
  trigger: ReactElement;
}) {
  const full = () =>
    parts
      .filter((p) => cutOff(p.ref.current))
      .map((p) => p.text)
      .join('\n');
  return (
    <Tooltip
      type="description"
      delay={tooltip.delayMs}
      closeDelay={tooltip.closeDelayMs}
      onOpenChange={(open, details) => {
        if (open && full() === '') details.cancel();
      }}
    >
      <TooltipTrigger render={trigger} />
      <TooltipContent className="tip ui-tip-full" side="bottom" align="start" sideOffset={6}>
        {() => full()}
      </TooltipContent>
    </Tooltip>
  );
}

/** A v2 card: a thumbnail, a title of up to two lines and one line of details. */
export function UiCard({
  title,
  meta,
  thumb,
  onOpen,
}: {
  title: string;
  meta: string;
  thumb?: ReactNode;
  onOpen: () => void;
}) {
  const titleRef = useRef<HTMLSpanElement>(null);
  const metaRef = useRef<HTMLSpanElement>(null);
  return (
    <FullTextTip
      parts={[
        { ref: titleRef, text: title },
        { ref: metaRef, text: meta },
      ]}
      trigger={
        <Button className="ui-card" onClick={onOpen}>
          <span className="ui-card__thumb" aria-hidden="true">
            {thumb}
          </span>
          <span ref={titleRef} className="ui-card__title">
            {title}
          </span>
          <span ref={metaRef} className="ui-card__meta">
            {meta}
          </span>
        </Button>
      }
    />
  );
}

/** A v2 list row: one line of title and its details at the end. */
export function UiListRow({
  title,
  meta,
  onOpen,
}: {
  title: string;
  meta: string;
  onOpen: () => void;
}) {
  const titleRef = useRef<HTMLSpanElement>(null);
  const metaRef = useRef<HTMLSpanElement>(null);
  return (
    <FullTextTip
      parts={[
        { ref: titleRef, text: title },
        { ref: metaRef, text: meta },
      ]}
      trigger={
        <Button className="ui-row" onClick={onOpen}>
          <span ref={titleRef} className="ui-row__title">
            {title}
          </span>
          <span ref={metaRef} className="ui-row__meta">
            {meta}
          </span>
        </Button>
      }
    />
  );
}
