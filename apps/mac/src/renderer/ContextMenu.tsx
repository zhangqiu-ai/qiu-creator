import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  type MenuOpenChangeReason,
} from '@ui-sdk/react/menu';
import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon.js';
import { t } from './i18n.js';
import { copyImage, imageFor } from './image-copy.js';
import { useExitFade } from './motion.js';
import { focusFirstItemSoon, mixedCheckbox } from './ui-sdk-fixes.js';

export type MenuEntry =
  | {
      kind: 'item';
      id: string;
      label: string;
      onSelect: () => void;
      disabled?: boolean;
      danger?: boolean;
      /** Shows a check mark (the current status in 改狀態). */
      checked?: boolean;
      /**
       * A checkbox of a set where several may be on (項目 membership, QC-062);
       * 'mixed' when only some of the chosen works have it.
       */
      checkbox?: boolean | 'mixed';
      /** A colour swatch before the label (項目 colours). */
      swatch?: string;
      /** An icon before the label (the ‹ › history menu, QC-141). */
      icon?: IconName;
      hint?: string;
    }
  /** A line of text that is not an item: a heading or a note (the history menu, QC-141). */
  | { kind: 'note'; id: string; label: string }
  | { kind: 'sub'; id: string; label: string; items: readonly MenuEntry[]; disabled?: boolean }
  | { kind: 'sep'; id: string };

export interface MenuAnchor {
  x: number;
  y: number;
  /** The picture under the pointer or in the focused element: the menu offers to copy it. */
  image?: HTMLImageElement;
}

/** Where a right-click (or the keyboard's menu key, which has no pointer) opens the menu. */
export function anchorOf(e: {
  clientX: number;
  clientY: number;
  currentTarget: Element;
  target?: EventTarget;
}): MenuAnchor {
  const pointer = e.clientX !== 0 || e.clientY !== 0;
  const r = e.currentTarget.getBoundingClientRect();
  const at = pointer
    ? { x: e.clientX, y: e.clientY }
    : { x: r.left + 12, y: r.top + Math.min(r.height, 32) };
  const image = pointer
    ? imageFor(e.target ?? e.currentTarget, at)
    : imageFor(e.currentTarget, null);
  return image === null ? at : { ...at, image };
}

/** The menu with 複製圖片 for its picture (QC-145), kept above any destructive entries. */
function withCopyImage(
  items: readonly MenuEntry[],
  image: HTMLImageElement | undefined,
): readonly MenuEntry[] {
  if (image === undefined) return items;
  const copy: MenuEntry = {
    kind: 'item',
    id: 'copy-image',
    label: t('assets.copyImage'),
    hint: '⌘C',
    onSelect: () => {
      void copyImage(image);
    },
  };
  if (items.length === 0) return [copy];
  const tail = items.findLastIndex((entry) => entry.kind === 'sep');
  const destructive =
    tail >= 0 &&
    items.slice(tail + 1).every((entry) => entry.kind === 'item' && entry.danger === true);
  const at = destructive ? tail : items.length;
  return [...items.slice(0, at), { kind: 'sep', id: 'copy-image-sep' }, copy, ...items.slice(at)];
}

/** What a menu was opened from: the focused control (a button), else what lies under its anchor. */
function openedFrom(anchor: MenuAnchor, focused: Element | null): Element | null {
  if (focused !== null && focused !== document.body) return focused;
  return document.elementFromPoint(anchor.x, anchor.y);
}

function scrollOf(el: Element): { top: number; left: number } {
  return { top: el.scrollTop, left: el.scrollLeft };
}

/** The scroll positions of every scrolling area holding `el`, and of the page. */
function scrollPositions(el: Element | null): Map<Element, { top: number; left: number }> {
  const out = new Map<Element, { top: number; left: number }>();
  for (let n = el?.parentElement ?? null; n !== null; n = n.parentElement) {
    if (n.scrollHeight > n.clientHeight || n.scrollWidth > n.clientWidth) out.set(n, scrollOf(n));
  }
  const page = document.scrollingElement;
  if (page !== null) out.set(page, scrollOf(page));
  return out;
}

/** Hover wait before a submenu opens; UI SDK's safe area keeps it open on the way in (QC-124). */
const SUB_OPEN_MS = 120;

/** Closings that put focus back where the menu was opened from; a press or blur elsewhere does not. */
const RESTORES_FOCUS: ReadonlySet<MenuOpenChangeReason> = new Set<MenuOpenChangeReason>([
  'item-press',
  'escape-key',
  'focus-out',
  'close-press',
  'imperative',
]);

/**
 * Right-click menu (QC-052), drawn by the app rather than a native Electron
 * menu so its wording follows the interface language live, it matches the
 * other popovers (`.pop`), and e2e can drive it. Since QC-124 the keys, focus,
 * typeahead, submenus and dismissal come from UI SDK's Menu: ↑↓ move, → opens
 * a submenu and ← closes it, ↩ picks, esc or a click outside closes and gives
 * focus back to where it was. The host mounts it to open it and unmounts it
 * (in `onClose`) to close it, so the exit fade stays `useExitFade`'s.
 */
export function ContextMenu({
  anchor,
  label,
  items,
  onClose,
}: {
  anchor: MenuAnchor;
  label: string;
  items: readonly MenuEntry[];
  onClose: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  // Right-click menus appear at once (instant) and fade when they close (fast).
  useExitFade(root);
  const returnTo = useRef<Element | null>(null);

  /**
   * The host's `onClose`, read when closing (QC-073). Hosts pass a new function on
   * every render; depending on it re-ran the effect below on each render of the page
   * (a list refreshed by a live update), and its cleanup cancelled a submenu that was
   * about to open.
   */
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  const closed = useRef(false);
  const close = useCallback((restoreFocus: boolean) => {
    if (closed.current) return;
    closed.current = true;
    onCloseRef.current();
    const back = returnTo.current;
    if (restoreFocus && back instanceof HTMLElement && back.isConnected) back.focus();
  }, []);

  /** Where the scrolling areas around what the menu was opened from stood when it opened. */
  const scrolls = useRef(new Map<Element, { top: number; left: number }>());
  useLayoutEffect(() => {
    returnTo.current = document.activeElement;
    scrolls.current = scrollPositions(openedFrom(anchor, document.activeElement));
  }, [anchor]);
  // A menu rendered open takes no focus in UI SDK; ours starts on its first item, as before.
  useEffect(() => focusFirstItemSoon(root), []);
  useEffect(() => {
    const onAway = () => {
      close(false);
    };
    // A scroll closes the menu only when it moved what the menu was opened from (QC-073):
    // a scroll that ended just before it opened (its event comes a frame later), or one in
    // an unrelated area, leaves it open.
    const onScroll = () => {
      for (const [el, at] of scrolls.current) {
        const now = scrollOf(el);
        if (Math.abs(now.top - at.top) > 0.5 || Math.abs(now.left - at.left) > 0.5) {
          close(false);
          return;
        }
      }
    };
    window.addEventListener('resize', onAway);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', onAway);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [close]);

  /** Runs an entry: the menu closes and focus goes back first, so what it opens keeps focus. */
  const pick = (entry: MenuEntry) => {
    if (entry.kind !== 'item' || entry.disabled === true) return;
    close(true);
    entry.onSelect();
  };

  return (
    <Menu
      open
      modal={false}
      delay={SUB_OPEN_MS}
      // Inside the dialog the picture is in, so that a modal one neither blocks nor closes it.
      container={anchor.image?.closest<HTMLElement>('[aria-modal="true"]') ?? document.body}
      onOpenChange={(open, details) => {
        if (!open) close(RESTORES_FOCUS.has(details.reason));
      }}
    >
      <MenuContent
        ref={root}
        anchor={anchor}
        side="bottom"
        align="start"
        sideOffset={0}
        collisionPadding={8}
        finalFocus="none"
        className="pop ctx-menu"
        aria-label={label}
        onContextMenu={(e) => {
          e.preventDefault();
        }}
      >
        <Entries items={withCopyImage(items, anchor.image)} onPick={pick} />
      </MenuContent>
    </Menu>
  );
}

/** A run of entries, with neighbouring radio items (`checked`) gathered into one group. */
function Entries({
  items,
  onPick,
}: {
  items: readonly MenuEntry[];
  onPick: (entry: MenuEntry) => void;
}) {
  const out: ReactNode[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const entry = items[i];
    if (entry === undefined) continue;
    if (isRadio(entry)) {
      const run: Extract<MenuEntry, { kind: 'item' }>[] = [];
      for (let next = items[i]; next !== undefined && isRadio(next); next = items[i]) {
        run.push(next);
        i += 1;
      }
      i -= 1;
      out.push(
        <MenuRadioGroup
          key={`radio-${run[0]?.id ?? String(i)}`}
          value={run.find((r) => r.checked === true)?.id ?? ''}
          onValueChange={(value, details) => {
            details.cancel();
            const chosen = run.find((r) => r.id === value);
            if (chosen !== undefined) onPick(chosen);
          }}
        >
          {run.map((r) => (
            <MenuRadioItem
              key={r.id}
              value={r.id}
              label={r.label}
              disabled={r.disabled === true}
              className={itemClass(r)}
            >
              <Row entry={r} />
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>,
      );
      continue;
    }
    out.push(<Entry key={entry.id} entry={entry} onPick={onPick} />);
  }
  return out;
}

function isRadio(entry: MenuEntry): entry is Extract<MenuEntry, { kind: 'item' }> {
  return entry.kind === 'item' && entry.checkbox === undefined && entry.checked !== undefined;
}

function itemClass(entry: MenuEntry): string {
  return [
    'pop__item',
    'ctx-menu__item',
    entry.kind === 'item' && entry.danger === true ? 'ctx-menu__item--danger' : '',
  ]
    .filter(Boolean)
    .join(' ');
}

function Entry({ entry, onPick }: { entry: MenuEntry; onPick: (entry: MenuEntry) => void }) {
  if (entry.kind === 'sep') return <MenuSeparator className="pop__sep" />;
  if (entry.kind === 'note') {
    return (
      <div className="ctx-menu__note" aria-hidden="true">
        {entry.label}
      </div>
    );
  }
  if (entry.kind === 'sub') {
    return (
      <MenuSub>
        <MenuSubTrigger className={itemClass(entry)} disabled={entry.disabled === true}>
          <Row entry={entry} />
        </MenuSubTrigger>
        <MenuSubContent
          className="pop ctx-menu ctx-menu--sub"
          aria-label={entry.label}
          onContextMenu={(e) => {
            e.preventDefault();
          }}
        >
          <Entries items={entry.items} onPick={onPick} />
        </MenuSubContent>
      </MenuSub>
    );
  }
  if (entry.checkbox !== undefined) {
    const box = entry.checkbox;
    return (
      <MenuCheckboxItem
        value={entry.id}
        label={entry.label}
        disabled={entry.disabled === true}
        checked={box === true}
        className={itemClass(entry)}
        // Some of the chosen works have it and some don't (QC-062).
        ref={box === 'mixed' ? mixedCheckbox : undefined}
        onCheckedChange={(_checked, details) => {
          details.cancel();
          onPick(entry);
        }}
      >
        <Row entry={entry} />
      </MenuCheckboxItem>
    );
  }
  return (
    <MenuItem
      value={entry.id}
      label={entry.label}
      disabled={entry.disabled === true}
      destructive={entry.danger === true}
      className={itemClass(entry)}
      onSelect={(e) => {
        e.preventDefault();
        onPick(entry);
      }}
    >
      <Row entry={entry} />
    </MenuItem>
  );
}

/** What an entry shows: its check, colour, label, hint and submenu arrow. */
function Row({ entry }: { entry: MenuEntry }) {
  if (entry.kind === 'sep' || entry.kind === 'note') return null;
  return (
    <>
      <span className="ctx-menu__check" aria-hidden="true">
        {entry.kind === 'item' && entry.checkbox !== undefined ? (
          <span className={`ctx-menu__box ctx-menu__box--${String(entry.checkbox)}`} />
        ) : (
          entry.kind === 'item' && entry.checked === true && <Icon name="check" size={14} />
        )}
      </span>
      {entry.kind === 'item' && entry.swatch !== undefined && (
        <span
          className="ctx-menu__swatch"
          style={{ background: entry.swatch }}
          aria-hidden="true"
        />
      )}
      {entry.kind === 'item' && entry.icon !== undefined && (
        <span className="ctx-menu__icon" aria-hidden="true">
          <Icon name={entry.icon} size={14} />
        </span>
      )}
      <span className="ctx-menu__label">{entry.label}</span>
      {entry.kind === 'item' && entry.hint !== undefined && (
        <span className="pop__item-hint">{entry.hint}</span>
      )}
      {entry.kind === 'sub' && <Icon name="chevronRight" size={14} />}
    </>
  );
}
