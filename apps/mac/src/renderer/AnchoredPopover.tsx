import type { PopoverOpenChangeReason } from '@ui-sdk/react/popover';
import { Popover, PopoverContent } from '@ui-sdk/react/popover';
import { useRef, type HTMLAttributes, type ReactNode } from 'react';
import { useExitFade } from './motion.js';

type Side = 'top' | 'bottom' | 'left' | 'right';

/**
 * A small popover the host opens beside something it already has (a chip, a
 * badge): mounted is open, `onClose` asks the host to unmount it, and its exit
 * fades like the App's other popovers. Placement, Esc, a press outside and the
 * focus moving in come from UI SDK's Popover (QC-124). Focus or the window
 * leaving does not close it, as before.
 */
export function AnchoredPopover({
  anchor,
  side,
  align = 'start',
  sideOffset = 0,
  alignOffset = 0,
  label,
  className,
  onClose,
  initialFocus = 'button',
  children,
  ...rest
}: {
  anchor: HTMLElement;
  side: Side;
  align?: 'start' | 'center' | 'end';
  sideOffset?: number;
  alignOffset?: number;
  label: string;
  className: string;
  onClose: () => void;
  /** The first element it focuses, as a selector. */
  initialFocus?: string;
  children: ReactNode;
} & Omit<HTMLAttributes<HTMLDivElement>, 'className' | 'children' | 'aria-label'>) {
  const box = useRef<HTMLDivElement>(null);
  useExitFade(box);
  return (
    <Popover
      open
      modal={false}
      container={document.body}
      onOpenChange={(open, details) => {
        if (open) return;
        if (KEEPS_OPEN.has(details.reason)) {
          details.cancel();
          return;
        }
        onClose();
      }}
    >
      <PopoverContent
        {...rest}
        ref={box}
        anchor={anchor}
        side={side}
        align={align}
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        collisionPadding={8}
        initialFocus={initialFocus}
        finalFocus="none"
        className={className}
        aria-label={label}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

const KEEPS_OPEN: ReadonlySet<PopoverOpenChangeReason> = new Set<PopoverOpenChangeReason>([
  'focus-out',
  'window-blur',
]);
