import { SIGNED_MEDIA_PREFIX } from '@qiu-creator/contracts';
import type { MessageKey } from '@qiu-creator/i18n';
import type { CopyImageNote, CopyImageResult, CopyPicture } from '../shared/bridge.js';

/**
 * 複製圖片 in the window (QC-145): which picture a right-click or ⌘C means,
 * what to hand the main process for it, and what to say beside it afterwards.
 * Every picture the App shows is an `<img>`, so one place covers them all.
 */

/** A picture's box on screen when it was copied; the feedback sits on it. */
export interface PictureBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CopyNotice {
  seq: number;
  tone: 'ok' | 'bad';
  lines: MessageKey[];
  at: PictureBox;
}

const NOTE: Record<CopyImageNote, MessageKey> = {
  thumbnail: 'assets.imageCopiedThumbnail',
  still: 'assets.imageCopiedStill',
  scaled: 'assets.imageCopiedScaled',
};

const REASON: Record<Extract<CopyImageResult, { ok: false }>['reason'], MessageKey> = {
  too_large: 'assets.imageCopyTooLarge',
  unreadable: 'assets.imageCopyUnreadable',
  unavailable: 'assets.imageCopyUnavailable',
  clipboard: 'assets.imageCopyClipboard',
};

/** How long the feedback stays: a plain 已複製 is read at a glance, a note is not. */
const BRIEF_MS = 1600;
const READ_MS = 4000;

let notice: CopyNotice | null = null;
let timer: number | undefined;
let seq = 0;
const listeners = new Set<() => void>();

function publish(next: CopyNotice | null): void {
  notice = next;
  for (const listener of listeners) listener();
}

export const copyNotices = {
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  get: (): CopyNotice | null => notice,
};

function announce(result: CopyImageResult, at: PictureBox): void {
  const lines: MessageKey[] = result.ok
    ? ['assets.imageCopied', ...result.notes.map((n) => NOTE[n])]
    : [REASON[result.reason]];
  seq += 1;
  publish({ seq, tone: result.ok ? 'ok' : 'bad', lines, at });
  window.clearTimeout(timer);
  timer = window.setTimeout(
    () => {
      publish(null);
    },
    result.ok && result.notes.length === 0 ? BRIEF_MS : READ_MS,
  );
}

const ASSET_URL = /^qc-asset:\/\/(?:thumbnail|stream)\/([0-9a-f-]{36})$/i;
const SIGNED_ASSET = new RegExp(
  `^${SIGNED_MEDIA_PREFIX}/assets/([0-9a-f-]{36})/(?:thumbnail|stream)$`,
  'i',
);

/** The picture as the main process can read it: the original wherever it is known. */
export function pictureSource(src: string): { assetId: string } | { url: string } | null {
  const asset = ASSET_URL.exec(src)?.[1];
  if (asset !== undefined) return { assetId: asset };
  if (!/^https?:/i.test(src)) return null;
  const signed = SIGNED_ASSET.exec(new URL(src).pathname)?.[1];
  return signed === undefined ? { url: src } : { assetId: signed };
}

/** A picture only the window holds (a drawn formula, a captured frame), as PNG bytes. */
async function drawn(img: HTMLImageElement): Promise<CopyPicture> {
  // A vector picture is drawn at twice its size, so that it stays sharp.
  const scale = img.src.startsWith('data:image/svg') ? 2 : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
  canvas.height = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('no canvas');
  context.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/png');
  });
  if (blob === null) throw new Error('no picture');
  return { data: new Uint8Array(await blob.arrayBuffer()) };
}

const busy = new WeakSet<HTMLImageElement>();

export async function copyImage(img: HTMLImageElement): Promise<void> {
  const bridge = window.creatorhub;
  if (bridge === undefined || busy.has(img)) return;
  busy.add(img);
  const { left, top, width, height } = img.getBoundingClientRect();
  let result: CopyImageResult;
  try {
    result = await bridge.copyImage(pictureSource(img.currentSrc || img.src) ?? (await drawn(img)));
  } catch {
    result = { ok: false, reason: 'unreadable' };
  } finally {
    busy.delete(img);
  }
  announce(result, { left, top, width, height });
}

function shown(img: HTMLImageElement): boolean {
  return (
    img.getAttribute('src') !== null &&
    img.getAttribute('src') !== '' &&
    img.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    img.closest('[inert]') === null
  );
}

const picturesIn = (root: ParentNode, selector = 'img'): HTMLImageElement[] =>
  [...root.querySelectorAll<HTMLImageElement>(selector)].filter(shown);

const under = (img: HTMLImageElement, x: number, y: number): boolean => {
  const r = img.getBoundingClientRect();
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
};

/** A layer's edge: a click inside it never means a picture lying behind it. */
const LAYER = '[role="dialog"], [role="menu"], [popover]';
/** How far up from what was clicked a covering element may sit above its picture. */
const REACH = 5;

/**
 * The picture a right-click or the menu key means. With a pointer it must lie
 * under it (directly, or covered by a shade or badge); from the keyboard, the
 * focused element must hold exactly one.
 */
export function imageFor(
  target: EventTarget | null,
  point: { x: number; y: number } | null,
): HTMLImageElement | null {
  if (!(target instanceof Element)) return null;
  if (target instanceof HTMLImageElement) return shown(target) ? target : null;
  if (point === null) {
    const own = picturesIn(target);
    return own.length === 1 ? (own[0] ?? null) : null;
  }
  // An open dialog covers every picture outside it.
  const dialog = picturesDialog(target.ownerDocument);
  let node: Element | null = target;
  for (let level = 0; node !== null && level < REACH; level += 1, node = node.parentElement) {
    // The last in document order is drawn on top.
    const hit = picturesIn(node)
      .filter((img) => under(img, point.x, point.y))
      .at(-1);
    if (hit !== undefined) return dialog === null || dialog.contains(hit) ? hit : null;
    if (node.matches(LAYER)) break;
  }
  return null;
}

/** The picture selected in a Markdown editor (a Markdown image, or `<img>` kept as written). */
const SELECTED = 'img[class*="focusedImage"], .qc-raw__body--selected img';

/** The one picture a text selection holds, when it holds nothing else. */
function onlyPictureSelected(selection: Selection): HTMLImageElement | null {
  if (selection.isCollapsed || selection.rangeCount !== 1) return null;
  const range = selection.getRangeAt(0);
  const root = range.commonAncestorContainer;
  if (!(root instanceof Element)) return null;
  const held = picturesIn(root).filter((img) => range.intersectsNode(img));
  return held.length === 1 ? (held[0] ?? null) : null;
}

const only = <T>(list: readonly T[]): T | null => (list.length === 1 ? (list[0] ?? null) : null);

/**
 * The picture ⌘C means, or null to leave the keys alone: text being edited or
 * selected is always copied as text.
 */
export function imageToCopy(doc: Document = document): HTMLImageElement | null {
  const active = doc.activeElement;
  if (active?.matches('input, textarea, select') === true) return null;
  const selection = doc.getSelection();
  if (selection !== null && !selection.isCollapsed && selection.toString().trim() !== '')
    return null;
  // An open dialog is all the person can reach.
  const dialog = picturesDialog(doc);
  const scope: ParentNode = dialog ?? doc;
  const selected = only(picturesIn(scope, SELECTED));
  const alone = selection === null ? null : onlyPictureSelected(selection);
  const editable = active?.closest('[contenteditable="true"]') ?? null;
  // In an editor only a selected picture counts; a caret means text.
  if (editable !== null) {
    const picked = selected ?? alone;
    return picked !== null && editable.contains(picked) ? picked : null;
  }
  const nothingFocused = active === null || active === doc.body;
  if (selected !== null && nothingFocused) return selected;
  if (alone !== null) return alone;
  if (active !== null && !nothingFocused && (dialog === null || dialog.contains(active))) {
    if (active instanceof HTMLImageElement) return active;
    const own = only(picturesIn(active));
    if (own !== null) return own;
  }
  // The picture a viewer is showing.
  const main = only(picturesIn(scope, 'img[data-copy-main]'));
  if (main === null) return null;
  const near = nothingFocused || main.closest('.aview')?.contains(active) === true;
  return dialog !== null || near ? main : null;
}

/** The topmost open modal dialog. */
function picturesDialog(doc: Document): Element | null {
  return (
    [...doc.querySelectorAll('[aria-modal="true"]')]
      .filter((el) => el.checkVisibility() && el.closest('[inert]') === null)
      .at(-1) ?? null
  );
}
