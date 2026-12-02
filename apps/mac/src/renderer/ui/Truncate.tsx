import { tooltip } from '@qiu-creator/design-tokens';
import { Button } from '@ui-sdk/react/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip';
import { useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';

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

export function FullTextTip({
  parts,
  trigger,
}: {
  /** Each truncatable part with the text it shows. */
  parts: readonly { ref: RefObject<HTMLElement | null>; text: string }[];
  trigger: ReactElement;
}) {
  // Measured when the tip opens, never while rendering: the content renders while closed
  // too, and a layout read per card on every render slowed long lists down (QC-177).
  const [shown, setShown] = useState('');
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
        if (!open) return;
        const text = full();
        if (text === '') details.cancel();
        else setShown(text);
      }}
    >
      <TooltipTrigger render={trigger} />
      <TooltipContent className="tip ui-tip-full" side="bottom" align="start" sideOffset={6}>
        {shown}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The same tip for an existing row or tile, rendered in a list: `parts` name
 * the cut-off-able text inside it by selector, so no ref per row is needed.
 */
export function CutTip({
  parts,
  children,
}: {
  parts: readonly { selector: string; text: string }[];
  children: ReactElement;
}) {
  // Every row and tile it wraps is a button.
  const trigger = useRef<HTMLButtonElement>(null);
  const [shown, setShown] = useState('');
  const full = () =>
    parts
      .filter((p) => cutOff(trigger.current?.querySelector<HTMLElement>(p.selector) ?? null))
      .map((p) => p.text)
      .join('\n');
  return (
    <Tooltip
      type="description"
      delay={tooltip.delayMs}
      closeDelay={tooltip.closeDelayMs}
      onOpenChange={(open, details) => {
        if (!open) return;
        const text = full();
        if (text === '') details.cancel();
        else setShown(text);
      }}
    >
      <TooltipTrigger ref={trigger} render={children} />
      <TooltipContent className="tip ui-tip-full" side="bottom" align="start" sideOffset={6}>
        {shown}
      </TooltipContent>
    </Tooltip>
  );
}

/** `CutTip` in shell v2 only; v1 keeps its own `title` tips. */
export function cutTipIf(
  on: boolean,
  parts: readonly { selector: string; text: string }[],
  element: ReactElement,
): ReactElement {
  return on ? <CutTip parts={parts}>{element}</CutTip> : element;
}

/**
 * A work's details: its project, which is cut off first when room runs out,
 * then 「· 字數 · 時間」, which always shows whole (QC-161 M2-3).
 */
function Meta({
  className,
  project,
  detail,
  projectRef,
  detailRef,
}: {
  className: string;
  project?: string | undefined;
  detail: string;
  projectRef: RefObject<HTMLSpanElement | null>;
  detailRef: RefObject<HTMLSpanElement | null>;
}) {
  return (
    <span className={`${className} ui-meta`}>
      {project !== undefined && project !== '' && (
        <>
          <span ref={projectRef} className="ui-meta__project">
            {project}
          </span>
          <span className="ui-meta__sep" aria-hidden="true">
            ·
          </span>
        </>
      )}
      <span ref={detailRef} className="ui-meta__detail">
        {detail}
      </span>
    </span>
  );
}

interface ItemProps {
  title: string;
  /** The project the work is in, if any. */
  project?: string | undefined;
  /** 「1,286 字 · 昨天 15:20」 */
  detail: string;
  onOpen: () => void;
}

/** A v2 card: a thumbnail, a title of up to two lines and one line of details. */
export function UiCard({
  title,
  project,
  detail,
  thumb,
  onOpen,
}: ItemProps & { thumb?: ReactNode }) {
  const titleRef = useRef<HTMLSpanElement>(null);
  const projectRef = useRef<HTMLSpanElement>(null);
  const detailRef = useRef<HTMLSpanElement>(null);
  return (
    <FullTextTip
      parts={[
        { ref: titleRef, text: title },
        { ref: projectRef, text: project ?? '' },
        { ref: detailRef, text: detail },
      ]}
      trigger={
        <Button className="ui-card" onClick={onOpen}>
          <span className="ui-card__thumb" aria-hidden="true">
            {thumb}
          </span>
          <span ref={titleRef} className="ui-card__title">
            {title}
          </span>
          <Meta
            className="ui-card__meta"
            project={project}
            detail={detail}
            projectRef={projectRef}
            detailRef={detailRef}
          />
        </Button>
      }
    />
  );
}

/** A v2 list row: one line of title, then its project and details at the end. */
export function UiListRow({ title, project, detail, onOpen }: ItemProps) {
  const titleRef = useRef<HTMLSpanElement>(null);
  const projectRef = useRef<HTMLSpanElement>(null);
  const detailRef = useRef<HTMLSpanElement>(null);
  return (
    <FullTextTip
      parts={[
        { ref: titleRef, text: title },
        { ref: projectRef, text: project ?? '' },
        { ref: detailRef, text: detail },
      ]}
      trigger={
        <Button className="ui-row" onClick={onOpen}>
          <span ref={titleRef} className="ui-row__title">
            {title}
          </span>
          <Meta
            className="ui-row__meta"
            project={project}
            detail={detail}
            projectRef={projectRef}
            detailRef={detailRef}
          />
        </Button>
      }
    />
  );
}
