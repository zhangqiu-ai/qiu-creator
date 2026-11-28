import { Dialog as Root, DialogContent, DialogTitle } from '@ui-sdk/react/dialog';
import { useEffect, useRef, type ReactNode } from 'react';
import { useExitFade } from './motion.js';

/**
 * Modal dialog. Since QC-124 UI SDK's Dialog keeps Tab inside, closes on Esc
 * (not while an input method is composing), names it by its title and puts it
 * in the top layer; the host still opens it by mounting it and closes it by
 * unmounting it, and focus goes in on open and back to the opener on close as
 * before. The scrim is the dialog's own element, so `.scrim > .dialog` keeps
 * its look and its enter animation, and a press on the scrim does nothing.
 */
export function Dialog({
  title,
  onClose,
  children,
  footer,
  width = 480,
  closable = true,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  /** False while a step must be finished first (e.g. a secret shown once). */
  closable?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef(document.activeElement);
  useEffect(() => {
    const back = opener.current;
    return () => {
      if (back instanceof HTMLElement) back.focus();
    };
  }, []);

  return (
    <ModalShell
      dismissible={closable}
      onClose={onClose}
      initialFocus={() =>
        panel.current?.querySelector<HTMLElement>('[data-autofocus]') ?? panel.current
      }
    >
      <div ref={panel} className="dialog dialog--small" tabIndex={-1} style={{ maxWidth: width }}>
        <div className="dialog__head">
          <DialogTitle className="dialog__title">{title}</DialogTitle>
        </div>
        <div className="dialog__body">{children}</div>
        {footer !== undefined && <div className="dialog__foot">{footer}</div>}
      </div>
    </ModalShell>
  );
}

/**
 * The modal layer every App dialog sits in: UI SDK's Dialog (top layer, Tab kept
 * inside, Esc when `dismissible`), with the scrim as its own
 * element and the exit fade. Mounted is open; `onClose` asks the host to
 * unmount it. Put a `DialogTitle` from `@ui-sdk/react/dialog` inside to name it.
 */
export function ModalShell({
  dismissible,
  onClose,
  initialFocus,
  children,
}: {
  dismissible: boolean;
  onClose: () => void;
  initialFocus: () => HTMLElement | null | undefined;
  children: ReactNode;
}) {
  const scrim = useRef<HTMLDivElement>(null);
  // Leaving: the dialog and its scrim fade (fast); focus is already back where it was.
  useExitFade(scrim);
  return (
    <Root
      open
      // Tab stays inside and the scrim covers the page; the page is not made inert
      // (as before QC-124), so a host can put focus back as it closes.
      modal="trap-focus"
      closeOnOutsidePress={false}
      dismissible={dismissible}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        ref={scrim}
        className="scrim"
        // Modal to people and to hasOpenLayer(), though UI SDK only traps focus here.
        aria-modal="true"
        initialFocus={initialFocus}
        finalFocus="none"
      >
        {children}
      </DialogContent>
    </Root>
  );
}
