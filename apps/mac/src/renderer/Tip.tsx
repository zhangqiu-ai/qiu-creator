import { tooltip } from '@qiu-creator/design-tokens';
import {
  createTooltipController,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@ui-sdk/react/tooltip';
import { cloneElement, type ReactElement } from 'react';

/**
 * The App's one tooltip (QC-128), on UI SDK's Tooltip: it opens when the
 * pointer rests on a control (`tooltip.delayMs`) or at once on keyboard focus,
 * the next control along a toolbar shows its tip at once, and Esc closes it.
 * Every control shares one tip per side through a controller, so `Tip` only
 * wraps the element that already exists: its role, `aria-label` and handlers
 * stay as they were; the tip describes it.
 */
export interface TipPayload {
  text: string;
}

type Side = 'bottom' | 'right' | 'left';

const controllers = {
  bottom: createTooltipController<TipPayload>(),
  right: createTooltipController<TipPayload>(),
  left: createTooltipController<TipPayload>(),
};

export function Tip({
  text,
  side = 'bottom',
  when = true,
  children,
}: {
  text: string;
  /** `right` for the sidebar rail, `left` for the editor's side rail. */
  side?: Side;
  /** False for no tip (the sidebar shows its labels); the element keeps its `data-tip`. */
  when?: boolean;
  children: ReactElement;
}) {
  if (text === '') return children;
  if (!when)
    return cloneElement<{ 'data-tip': string }>(children as ReactElement<{ 'data-tip': string }>, {
      'data-tip': text,
    });
  return (
    <TooltipTrigger
      controller={controllers[side]}
      payload={{ text } satisfies TipPayload}
      // The tip's text on the element too, where the rail and e2e have always read it.
      data-tip={text}
      render={children}
    />
  );
}

/** One side's shared tip, rendered where it is placed (it shows in the top layer). */
export function TipLayer({ side, className }: { side: Side; className?: string }) {
  return (
    <Tooltip
      controller={controllers[side]}
      // A description: each control keeps its own name (its aria-label), as the tip is shared.
      type="description"
      delay={tooltip.delayMs}
      closeDelay={tooltip.closeDelayMs}
    >
      <TooltipContent<TipPayload>
        className={className === undefined ? 'tip' : `tip ${className}`}
        side={side}
        align="center"
        // The rail's tip sits 6px past the rail's edge, as before (its items end 8px inside it).
        sideOffset={side === 'bottom' ? 6 : side === 'right' ? 14 : 8}
      >
        {(state) => state.payload?.text ?? null}
      </TooltipContent>
    </Tooltip>
  );
}

/** The shared tips for the page and the editor's rail, once near the App's root; the sidebar has its own. */
export function TipHost() {
  return (
    <>
      <TipLayer side="bottom" />
      <TipLayer side="left" />
    </>
  );
}
