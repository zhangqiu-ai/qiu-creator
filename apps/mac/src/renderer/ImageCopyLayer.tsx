import { bindPersistentLayer } from '@ui-sdk/core';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { anchorOf, ContextMenu, type MenuAnchor } from './ContextMenu.js';
import { Icon } from './Icon.js';
import { t } from './i18n.js';
import { copyImage, copyNotices, imageToCopy, type CopyNotice } from './image-copy.js';
import './image-copy.css';

const NO_ITEMS: readonly never[] = [];
/** The gap between the feedback and the window's or the picture's edge. */
const GAP = 8;

/**
 * 複製圖片 for the whole window (QC-145), mounted once. A right-click on a
 * picture that has no menu of its own opens one (pictures inside cards and rows
 * with their own menu get the entry there, see `ContextMenu`), ⌘C copies the
 * picture in hand, and the result shows on the picture itself.
 */
export function ImageCopyLayer() {
  const [menu, setMenu] = useState<MenuAnchor | null>(null);
  const notice = useSyncExternalStore(copyNotices.subscribe, copyNotices.get);

  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      if (e.defaultPrevented || !(e.target instanceof Element)) return;
      const anchor = anchorOf({
        clientX: e.clientX,
        clientY: e.clientY,
        currentTarget: e.target,
      });
      if (anchor.image === undefined) return;
      e.preventDefault();
      setMenu(anchor);
    };
    const take = (e: Event) => {
      const img = imageToCopy();
      if (img === null) return;
      // Before the editor's own handlers, which would copy something else.
      e.preventDefault();
      e.stopPropagation();
      void copyImage(img);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat) return;
      if (e.key.toLowerCase() === 'c' && !e.defaultPrevented) take(e);
    };
    document.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('keydown', onKeyDown, true);
    // 編輯 › 拷貝 in the menu bar arrives as a copy event, with no key.
    window.addEventListener('copy', take, true);
    return () => {
      document.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('copy', take, true);
    };
  }, []);

  return (
    <>
      {menu !== null && (
        <ContextMenu
          anchor={menu}
          label={t('assets.copyImage')}
          items={NO_ITEMS}
          onClose={() => {
            setMenu(null);
          }}
        />
      )}
      <CopyFeedback notice={notice} />
    </>
  );
}

/**
 * 已複製, or why not, on the picture. It lives in the top layer as a persistent
 * UI SDK layer (like the toasts), so dialogs and the large preview neither
 * cover it nor close because of it.
 */
function CopyFeedback({ notice }: { notice: CopyNotice | null }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return;
    if (notice === null) {
      if (el.matches(':popover-open')) el.hidePopover();
      return;
    }
    // Shown anew each time, so that it lies above whatever opened since.
    if (el.matches(':popover-open')) el.hidePopover();
    el.showPopover();
    const { at } = notice;
    const { offsetWidth: width, offsetHeight: height } = el;
    // The part of the picture in view; the feedback sits at its foot, or over a small one.
    const top = Math.max(at.top, 0);
    const bottom = Math.min(at.top + at.height, window.innerHeight);
    const small = bottom - top < height * 3;
    const y = small ? (top + bottom - height) / 2 : bottom - height - GAP * 2;
    const x = at.left + (at.width - width) / 2;
    const within = (v: number, max: number) => Math.max(GAP, Math.min(v, max - GAP));
    el.style.left = `${String(Math.round(within(x, window.innerWidth - width)))}px`;
    el.style.top = `${String(Math.round(within(y, window.innerHeight - height)))}px`;
  }, [notice]);
  useEffect(() => {
    const el = box.current;
    return el === null ? undefined : bindPersistentLayer(el);
  }, []);
  return (
    <div
      ref={box}
      popover="manual"
      className={notice?.tone === 'bad' ? 'imgcopy imgcopy--bad' : 'imgcopy'}
      role="status"
      data-image-copy
    >
      {notice !== null && (
        <>
          <Icon name={notice.tone === 'bad' ? 'alert' : 'check'} size={14} />
          <span className="imgcopy__text">
            {notice.lines.map((line) => (
              <span key={line}>{t(line)}</span>
            ))}
          </span>
        </>
      )}
    </div>
  );
}
