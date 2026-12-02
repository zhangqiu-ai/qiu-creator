import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';

/*
 * QC-159: automatic layout checks (DESIGN.md「自適應收合」). Run on a page at
 * rest (no popover open); it reports what the rules forbid:
 *
 * - overlap:      two visible interactive elements overlap (more than 2 px each way)
 * - page-hscroll: the page itself scrolls sideways
 * - hscroll:      a box scrolls sideways (wide tables and grids excepted, or
 *                 anything inside [data-layout-scroll-x])
 * - clipped:      an interactive element is cut off by an overflow-hidden box
 * - text-clip:    text cut off with no ellipsis, line clamp or tip
 * - text-spill:   text runs out of its box into its neighbours
 * - lone-wrap:    a wrapped row of controls leaves one button (or a "+") alone on its line
 * - input-short:  a one-line input under 32 px high
 * - textarea-rows: a multi-line input showing fewer than 3 lines (one marked
 *   data-autogrow is a one-line field that grows: checked as an input)
 * - textarea-scroll: a multi-line input whose text needs scrolling inside it
 *
 * Each violation has a `key` that does not depend on the language or the
 * width (rule + a class path), used by the exception list.
 */

export type LayoutRule =
  | 'overlap'
  | 'page-hscroll'
  | 'hscroll'
  | 'clipped'
  | 'text-clip'
  | 'text-spill'
  | 'lone-wrap'
  | 'input-short'
  | 'textarea-rows'
  | 'textarea-scroll';

export interface LayoutViolation {
  rule: LayoutRule;
  /** Rule plus the element's class path: stable across languages and widths. */
  key: string;
  /** What a person reads: role or tag, name, and the measurement. */
  detail: string;
  /** Boxes to outline in the screenshot (viewport coordinates). */
  boxes: { x: number; y: number; w: number; h: number }[];
}

/** Runs in the page; kept as a string so the bundler never touches it. */
const CHECK = String.raw`(() => {
  const vw = innerWidth, vh = innerHeight;
  const out = [];
  const css = (el) => getComputedStyle(el);
  const shown = (el) => {
    if (el.closest('[hidden],[inert],[aria-hidden="true"],.tip-layer,[data-layout-ignore]')) return false;
    for (let a = el; a; a = a.parentElement) {
      const s = css(a);
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 2 && r.height > 2;
  };
  // The part of el actually on screen, after every clipping ancestor.
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    let x1 = r.left, y1 = r.top, x2 = r.right, y2 = r.bottom;
    for (let a = el.parentElement; a; a = a.parentElement) {
      const s = css(a);
      const q = a.getBoundingClientRect();
      if (s.overflowX !== 'visible') { x1 = Math.max(x1, q.left); x2 = Math.min(x2, q.right); }
      if (s.overflowY !== 'visible') { y1 = Math.max(y1, q.top); y2 = Math.min(y2, q.bottom); }
      if (s.position === 'fixed') break;
    }
    x1 = Math.max(x1, 0); y1 = Math.max(y1, 0); x2 = Math.min(x2, vw); y2 = Math.min(y2, vh);
    return x2 - x1 > 2 && y2 - y1 > 2 ? { x1, y1, x2, y2 } : null;
  };
  const cls = (el) => {
    const c = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter((x) => x && !/--(active|on|open|selected|focus|hover|live|done)/.test(x))[0] : '';
    const role = el.getAttribute('role');
    return el.tagName.toLowerCase() + (c ? '.' + c : '') + (role ? '[role=' + role + ']' : '');
  };
  const pathOf = (el) => {
    const parts = [];
    for (let a = el; a && parts.length < 3 && a !== document.body; a = a.parentElement) {
      if (a === el || (typeof a.className === 'string' && a.className.trim())) parts.unshift(cls(a));
    }
    return parts.join(' > ');
  };
  const name = (el) => (el.getAttribute('aria-label') || el.getAttribute('data-tip') || el.getAttribute('placeholder') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
  const add = (rule, el, detail, boxes) => out.push({ rule, key: rule + ' ' + pathOf(el), detail: cls(el) + ' 「' + name(el) + '」 ' + detail, boxes: boxes || [box(el)] });
  const hasTip = (el) => { for (let a = el, i = 0; a && i < 4; a = a.parentElement, i++) if (a.getAttribute('data-tip') || a.getAttribute('title') || a.getAttribute('aria-label')) return true; return false; };
  const wide = (el) => el.closest('[data-layout-scroll-x]') || el.querySelector('table,[role=grid]');
  const INTERACTIVE = 'button,a[href],input:not([type=hidden]),select,textarea,[role=button],[role=tab],[role=menuitem],[role=radio],[role=checkbox],[role=switch],[role=combobox],[role=link],[role=option],[contenteditable=true]';

  // The layer an element paints in: its nearest positioned ancestor with a z-index
  // (a drawer, popover or floating bar). Things in different layers are meant to stack.
  const layer = (el) => {
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const s = css(a);
      if ((s.position === 'fixed' || s.position === 'absolute' || s.position === 'sticky') && s.zIndex !== 'auto') return a;
    }
    return document.body;
  };
  // overlap and clipped
  const ctrls = [...document.querySelectorAll(INTERACTIVE)].filter(shown).map((el) => ({ el, v: visible(el) })).filter((c) => c.v);
  for (let i = 0; i < ctrls.length; i++) {
    const a = ctrls[i];
    for (let j = i + 1; j < ctrls.length; j++) {
      const b = ctrls[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      if (layer(a.el) !== layer(b.el)) continue;
      // A control placed on top of another one (a card's select box, a tab's close
      // button) sits wholly inside it on purpose.
      const inside = (p, q) => q.v.x1 >= p.v.x1 - 1 && q.v.x2 <= p.v.x2 + 1 && q.v.y1 >= p.v.y1 - 1 && q.v.y2 <= p.v.y2 + 1 && css(q.el).position === 'absolute';
      if (inside(a, b) || inside(b, a)) continue;
      const w = Math.min(a.v.x2, b.v.x2) - Math.max(a.v.x1, b.v.x1);
      const h = Math.min(a.v.y2, b.v.y2) - Math.max(a.v.y1, b.v.y1);
      if (w > 2 && h > 2) add('overlap', a.el, '與 ' + cls(b.el) + ' 「' + name(b.el) + '」 重疊 ' + Math.round(w) + '×' + Math.round(h), [box(a.el), box(b.el)]);
    }
    // Cut by an overflow-hidden box (a scrolling box may hide what is scrolled away).
    const r = a.el.getBoundingClientRect();
    for (let p = a.el.parentElement; p; p = p.parentElement) {
      const s = css(p);
      const hidden = (o) => o === 'hidden' || o === 'clip';
      // Content inside a scrolling box is scrolled away, not cut: stop there.
      if (s.overflowX === 'auto' || s.overflowX === 'scroll' || s.overflowY === 'auto' || s.overflowY === 'scroll') break;
      if (!hidden(s.overflowX) && !hidden(s.overflowY)) { if (s.position === 'fixed') break; continue; }
      const q = p.getBoundingClientRect();
      const cutX = hidden(s.overflowX) ? Math.max(q.left - r.left, r.right - q.right) : 0;
      const cutY = hidden(s.overflowY) ? Math.max(q.top - r.top, r.bottom - q.bottom) : 0;
      if ((cutX > 2 && cutX < r.width) || (cutY > 2 && cutY < r.height)) { add('clipped', a.el, '被 ' + cls(p) + ' 裁掉 ' + Math.round(Math.max(cutX, cutY)) + 'px'); break; }
      if (s.position === 'fixed') break;
    }
  }

  // sideways scrolling
  const root = document.scrollingElement || document.documentElement;
  if (root.scrollWidth > root.clientWidth + 1) out.push({ rule: 'page-hscroll', key: 'page-hscroll html', detail: '頁面寬 ' + root.scrollWidth + '，視窗 ' + root.clientWidth, boxes: [] });
  for (const el of document.querySelectorAll('body *')) {
    const s = css(el);
    if ((s.overflowX === 'auto' || s.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && shown(el) && visible(el) && !wide(el)) add('hscroll', el, '內容寬 ' + el.scrollWidth + '，可見 ' + el.clientWidth);
  }

  // text
  for (const el of document.querySelectorAll('body *')) {
    if (el.matches(INTERACTIVE + ',svg,svg *,.qc-md-editor__content,.qc-md-editor__content *,.cm-editor,.cm-editor *')) {
      if (!el.matches('button,a[href],[role=button],[role=tab],[role=menuitem],[role=radio],[role=option],[role=link]')) continue;
    }
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own || !shown(el) || !visible(el)) continue;
    const s = css(el);
    if (s.display === 'inline' || s.display === 'contents') continue;
    const overX = el.scrollWidth > el.clientWidth + 1;
    const overY = el.scrollHeight > el.clientHeight + 1 && s.overflowY !== 'auto' && s.overflowY !== 'scroll';
    if (!overX && !overY) continue;
    const clips = (o) => o !== 'visible';
    const ellipsis = s.textOverflow === 'ellipsis' || (s.webkitLineClamp && s.webkitLineClamp !== 'none');
    if ((overX && clips(s.overflowX)) || (overY && clips(s.overflowY))) {
      if (!ellipsis && !hasTip(el)) add('text-clip', el, '文字被裁切，沒有省略號或提示（' + el.scrollWidth + '/' + el.clientWidth + '）');
    } else if (overX && el.scrollWidth - el.clientWidth > 4) {
      add('text-spill', el, '文字超出框 ' + (el.scrollWidth - el.clientWidth) + 'px');
    }
  }

  // one control left alone on a wrapped line
  for (const el of document.querySelectorAll('body *')) {
    const s = css(el);
    const flexWrap = (s.display === 'flex' || s.display === 'inline-flex') && s.flexWrap !== 'nowrap' && s.flexDirection.startsWith('row');
    const kids = [...el.children].filter((k) => { const ks = css(k); return ks.position !== 'absolute' && ks.position !== 'fixed' && shown(k); });
    if (kids.length < 3) continue;
    const inlineFlow = !flexWrap && s.display === 'block' && kids.every((k) => css(k).display.startsWith('inline'));
    if (!flexWrap && !inlineFlow) continue;
    if (!visible(el)) continue;
    const rows = [];
    for (const k of kids) { const t = Math.round(k.getBoundingClientRect().top); let row = rows.find((r) => Math.abs(r.top - t) < 6); if (!row) rows.push(row = { top: t, items: [] }); row.items.push(k); }
    if (rows.length < 2) continue;
    rows.sort((a, b) => a.top - b.top);
    const last = rows[rows.length - 1];
    if (last.items.length !== 1 || rows[0].items.length < 2) continue;
    const k = last.items[0];
    const lone = k.matches(INTERACTIVE) || /^[+＋·、，,.。:：;；]$/.test((k.textContent || '').trim());
    if (lone) add('lone-wrap', k, '換行後單獨一行（共 ' + rows.length + ' 行）', [box(el), box(k)]);
  }

  // inputs
  for (const el of document.querySelectorAll('input,textarea')) {
    if (!shown(el) || !visible(el)) continue;
    const s = css(el);
    const r = el.getBoundingClientRect();
    if (el.tagName === 'INPUT') {
      const t = (el.getAttribute('type') || 'text').toLowerCase();
      if (!['text', 'search', 'url', 'email', 'number', 'password', 'tel'].includes(t)) continue;
      // A borderless input inside a framed field (label.search, a tag box) is as tall as the frame.
      let frame = el;
      const framed = (x) => { const fs = css(x); return parseFloat(fs.borderTopWidth) > 0 && parseFloat(fs.borderLeftWidth) > 0; };
      if (!framed(el)) for (let a = el.parentElement, i = 0; a && i < 2; a = a.parentElement, i++) if (framed(a) && a.getBoundingClientRect().height < 120) { frame = a; break; }
      const h = frame.getBoundingClientRect().height;
      if (h < 31.5) add('input-short', el, '高 ' + Math.round(h) + 'px（最低 32）');
    } else if (el.hasAttribute('data-autogrow') && !(parseFloat(s.maxHeight) > 0)) {
      // A growing field must stop somewhere: without a max-height the scroll rule would never apply.
      add('textarea-rows', el, 'data-autogrow 沒有 max-height');
    } else if (el.hasAttribute('data-autogrow')) {
      // A one-line field that grows with its text (the v2 title, decision 2026-12-01): a one-line input's rule.
      if (r.height < 31.5) add('input-short', el, '高 ' + Math.round(r.height) + 'px（最低 32）');
      if (el.scrollHeight > el.clientHeight + 2 && el.clientHeight < parseFloat(s.maxHeight || '0') - 2) add('textarea-scroll', el, '內容要捲動才看得到（' + el.scrollHeight + '/' + el.clientHeight + '）');
    } else {
      const lh = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.2;
      const pad = parseFloat(s.paddingTop) + parseFloat(s.paddingBottom);
      const lines = (el.clientHeight - pad) / lh;
      if (lines < 2.9) add('textarea-rows', el, '只顯示 ' + lines.toFixed(1) + ' 行（最少 3）');
      if (el.scrollHeight > el.clientHeight + 2) add('textarea-scroll', el, '內容要捲動才看得到（' + el.scrollHeight + '/' + el.clientHeight + '）');
    }
  }

  // One entry per key, first boxes kept.
  const seen = new Map();
  for (const v of out) if (!seen.has(v.key)) seen.set(v.key, v);
  return [...seen.values()];
})()`;

/** Where every visible control is, rounded to the pixel: equal twice in a row means nothing moves. */
const POSITIONS = `(async () => {
  const frame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));
  const read = () =>
    [...document.querySelectorAll('button, a[href], input, select, textarea, [role="tab"], [role="button"]')]
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0)
      .map((r) => [r.x, r.y, r.width, r.height].map((n) => Math.round(n)).join(','))
      .join(';');
  const a = read();
  await frame();
  await frame();
  return a === read();
})()`;

/**
 * Wait for layout to settle: no running finite animation, then two frames,
 * then the controls hold still for two frames (layout animations in motion
 * mode are driven from script, so document.getAnimations() does not see them).
 * Polled from here: the app's CSP forbids the in-page eval waitForFunction uses.
 */
export async function settle(page: Page): Promise<void> {
  const idle =
    "document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity)";
  await expect.poll(() => page.evaluate<boolean>(idle), { timeout: 5_000 }).toBe(true);
  await page.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
  await expect.poll(() => page.evaluate<boolean>(POSITIONS), { timeout: 5_000 }).toBe(true);
}

export async function checkLayout(page: Page): Promise<LayoutViolation[]> {
  return page.evaluate<LayoutViolation[]>(CHECK);
}

/** Screenshot with each violation outlined and numbered. */
export async function shootViolations(
  page: Page,
  violations: readonly LayoutViolation[],
  file: string,
): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const marks = violations.flatMap((v, i) => v.boxes.map((b) => ({ ...b, n: i + 1 })));
  await page.evaluate(`(() => {
    const layer = document.createElement('div');
    layer.id = 'qc-layout-marks';
    layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
    for (const m of ${JSON.stringify(marks)}) {
      const d = document.createElement('div');
      d.style.cssText = 'position:fixed;left:' + m.x + 'px;top:' + m.y + 'px;width:' + m.w + 'px;height:' + m.h + 'px;outline:2px solid #e11d48;outline-offset:-1px';
      const n = document.createElement('span');
      n.textContent = String(m.n);
      n.style.cssText = 'position:absolute;left:0;top:-14px;font:bold 11px/14px system-ui;color:#fff;background:#e11d48;padding:0 3px';
      d.append(n);
      layer.append(d);
    }
    document.body.append(layer);
  })()`);
  await page.screenshot({ path: file });
  await page.evaluate("document.getElementById('qc-layout-marks')?.remove()");
}
