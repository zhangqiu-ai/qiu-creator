import { PHYS } from './reveal-phys.js';
import { graphemes, isPunct, type PenPlan } from './reveal-plan.js';

/*
 * QC-210 頁間 reveal, drawn over the text after a rewrite was written. The
 * text underneath is already the written one (copy, selection and screen
 * readers read it); this layer is aria-hidden and takes no pointer or keys.
 * Ported from the approved prototype (PT-20261205-001): requestAnimationFrame
 * and damped springs, no physics engine, every knob in PHYS. The new words
 * are hidden in place with a CSS highlight while the pen redraws them in the
 * same boxes, so the paragraph never reflows.
 */

const HIDE = 'qc-reveal-hide';
/** A rubbed spot still shows a trace of ink until it is this far erased. */
const SEEN_W = 0.9;

type Rgb = readonly [number, number, number];

function rgbOf(color: string): Rgb {
  const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(color);
  return m === null ? [36, 36, 41] : [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** Fresh ink is a little deeper than the text: darker on light paper, brighter on dark. */
function inkFor(text: Rgb): Rgb {
  const light = text[0] * 0.299 + text[1] * 0.587 + text[2] * 0.114 > 128;
  return light ? [255, 253, 250] : PHYS.ink.rgb;
}

const PEN_SVG =
  '<svg width="9" height="42" viewBox="0 0 9 42" aria-hidden="true"><rect x="1" y="1" width="7" height="28" rx="2" fill="#6C58A8"/><rect x="1" y="1" width="7" height="6" rx="1.6" fill="#B9ACE0"/><rect x="1" y="24.5" width="7" height="2" fill="#4F3F86"/><rect x="2.2" y="8" width="1.4" height="15" rx=".7" fill="#fff" fill-opacity=".28"/><path d="M1 29h7l-3.5 9.4z" fill="#EADFCB" stroke="#6C58A8" stroke-width=".7"/><path d="M3.6 36.5h1.8L4.5 40z" fill="#242429"/></svg>';
const ERASER_SVG =
  '<svg width="26" height="22" viewBox="0 0 26 22" aria-hidden="true"><rect x=".6" y=".6" width="24.8" height="11" rx="2.4" fill="#ECEAF4" stroke="#8C8C97" stroke-width="1"/><path d="M4 4.5h18" stroke="#B9ACE0" stroke-width="1.4"/><rect x=".6" y="10" width="24.8" height="11.4" rx="2.6" fill="#E9C6D3" stroke="#8C8C97" stroke-width="1"/><path d="M3.5 13.2h19" stroke="#fff" stroke-opacity=".55"/></svg>';
const SCRIBBLE_SVG =
  '<svg width="60" height="20" viewBox="0 0 60 20" aria-hidden="true"><path d="M2 12c6-6 10 4 16-2" pathLength="1"/><path d="M20 12c5-5 9 3 14-2" pathLength="1"/><path d="M36 11c4-4 8 2 12-1" pathLength="1"/></svg>';

/** Where the nib travels for a grapheme (unit box), so the hand seems to write it. */
const GLYPH_STROKES: readonly (readonly (readonly [number, number])[])[] = [
  [
    [0.15, 0.3],
    [0.85, 0.25],
    [0.5, 0.05],
    [0.45, 0.95],
    [0.15, 0.7],
    [0.9, 0.85],
  ],
  [
    [0.2, 0.15],
    [0.2, 0.9],
    [0.8, 0.2],
    [0.8, 0.9],
    [0.35, 0.55],
    [0.95, 0.6],
  ],
  [
    [0.1, 0.45],
    [0.9, 0.4],
    [0.3, 0.1],
    [0.6, 0.95],
    [0.95, 0.7],
  ],
];
const DOT_STROKE: readonly (readonly [number, number])[] = [
  [0.2, 0.65],
  [0.38, 0.88],
];

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (u: number) => u * u * (3 - 2 * u);

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

function along(pts: readonly (readonly [number, number])[], s: number): [number, number] {
  const n = pts.length - 1;
  const f = clamp01(s) * n;
  const i = Math.min(n - 1, Math.floor(f));
  const u = f - i;
  const a = pts[i] ?? [0, 0];
  const b = pts[i + 1] ?? a;
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
}

interface Spring {
  p: number;
  v: number;
  t: number;
}
const spring = (p: number): Spring => ({ p, v: 0, t: p });

/** Semi-implicit Euler, two substeps. */
function step(s: Spring, k: number, c: number, dt: number): void {
  for (let i = 0; i < 2; i++) {
    const h = dt / 2;
    s.v += (k * (s.t - s.p) - c * s.v) * h;
    s.p += s.v * h;
  }
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  b: number;
}

interface Pen {
  el: HTMLElement;
  sh: HTMLElement;
  x: Spring;
  y: Spring;
  z: Spring;
  mx: number;
  my: number;
  op: number;
  top: number;
  tipX: number;
  tipY: number;
}

/** The pen reveal's target in the rendered text, or null when it cannot be matched to one line. */
export interface PenTarget {
  el: HTMLElement;
  range: Range;
  /** Each new grapheme's box, in reading order. */
  glyphs: DOMRect[];
  /** Graphemes of the same line outside the new words. */
  others: number;
  /** The rest of the line after the new words: redrawn so it follows the pen instead of leaving a gap. */
  trail: TrailGlyph[];
  trailRange: Range | null;
}

export interface TrailGlyph {
  text: string;
  rect: DOMRect;
  /** The element whose font and colour it is drawn in. */
  host: Element;
}

function textNodes(el: HTMLElement): Text[] {
  const out: Text[] = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n !== null; n = walk.nextNode()) if (n instanceof Text) out.push(n);
  return out;
}

function rangeAt(nodes: Text[], start: number, end: number): Range | null {
  const r = document.createRange();
  let at = 0;
  let started = false;
  for (const n of nodes) {
    const len = n.data.length;
    if (!started && start <= at + len) {
      r.setStart(n, start - at);
      started = true;
    }
    if (started && end <= at + len) {
      r.setEnd(n, end - at);
      return r;
    }
    at += len;
  }
  return null;
}

function uniqueIndex(text: string, needle: string): number {
  if (needle === '') return -1;
  const i = text.indexOf(needle);
  return i !== -1 && text.lastIndexOf(needle) === i ? i : -1;
}

/** Finds the plan's new words in `el` on a single line, or null (the reveal falls back). */
export function findPenTarget(el: HTMLElement, plan: PenPlan): PenTarget | null {
  const nodes = textNodes(el);
  const text = nodes.map((n) => n.data).join('');
  let start = -1;
  for (const [b, a] of [
    [plan.before, plan.after],
    ['', plan.after],
    [plan.before, ''],
    ['', ''],
  ] as const) {
    const i = uniqueIndex(text, b + plan.to + a);
    if (i !== -1) {
      start = i + b.length;
      break;
    }
  }
  if (start === -1) return null;
  const range = rangeAt(nodes, start, start + plan.to.length);
  if (range === null) return null;
  const lines = Array.from(range.getClientRects()).filter((r) => r.width > 0);
  const top = lines[0]?.top;
  if (top === undefined || lines.some((r) => Math.abs(r.top - top) > 3)) return null;
  const glyphs: DOMRect[] = [];
  let at = start;
  for (const g of graphemes(plan.to)) {
    const gr = rangeAt(nodes, at, at + g.length);
    if (gr === null) return null;
    glyphs.push(gr.getBoundingClientRect());
    at += g.length;
  }
  const end = start + plan.to.length;
  let others = 0;
  let pos = 0;
  const trail: TrailGlyph[] = [];
  let trailEnd = end;
  let trailing = true;
  for (const g of graphemes(text)) {
    const inside = pos >= start && pos < end;
    if (!inside) {
      const gr = rangeAt(nodes, pos, pos + g.length);
      const r = gr?.getBoundingClientRect();
      const sameLine = r !== undefined && r.width > 0 && Math.abs(r.top - top) <= 3;
      if (sameLine && g.trim() !== '') others++;
      if (pos >= end && trailing) {
        const host = gr?.startContainer.parentElement;
        if (sameLine && host != null) {
          trail.push({ text: g, rect: r, host });
          trailEnd = pos + g.length;
        } else trailing = false;
      }
    }
    pos += g.length;
  }
  const trailRange = trail.length > 0 ? rangeAt(nodes, end, trailEnd) : null;
  return { el, range, glyphs, others, trail, trailRange };
}

/** Runs the drawings of one rewrite over the text; `finish()` ends any of them at once. */
export class RevealRun {
  private pen: Pen | null = null;
  private scribble: HTMLElement | null = null;
  private line: HTMLElement | null = null;
  private raf = 0;
  private stopped = false;
  private drafting = false;
  private settle: (() => void) | null = null;
  private readonly owned = new Set<HTMLElement>();

  constructor(
    private readonly scroller: HTMLElement,
    private readonly layer: HTMLElement,
  ) {}

  /** A viewport rect in the layer's coordinates (the scroller's content box). */
  box(r: DOMRect): Box {
    const o = this.scroller.getBoundingClientRect();
    const x = r.left - o.left + this.scroller.scrollLeft;
    const y = r.top - o.top + this.scroller.scrollTop;
    return { x, y, w: r.width, h: r.height, r: x + r.width, b: y + r.height };
  }

  private add(html: string, className: string): HTMLElement {
    const el = document.createElement('div');
    el.className = className;
    el.innerHTML = html;
    this.layer.appendChild(el);
    this.owned.add(el);
    return el;
  }

  private remove(el: HTMLElement | null): void {
    if (el === null) return;
    el.remove();
    this.owned.delete(el);
  }

  private union(blocks: HTMLElement[]): Box | null {
    const rs = blocks.map((b) => this.box(b.getBoundingClientRect()));
    const first = rs[0];
    if (first === undefined) return null;
    const x = Math.min(...rs.map((r) => r.x));
    const y = Math.min(...rs.map((r) => r.y));
    const r = Math.max(...rs.map((q) => q.r));
    const b = Math.max(...rs.map((q) => q.b));
    return { x, y, w: r - x, h: b - y, r, b };
  }

  /** The side line beside the blocks a rewrite will change (at send, and the static mark). */
  markTarget(blocks: HTMLElement[]): void {
    const u = this.union(blocks);
    if (u === null) return;
    this.remove(this.line);
    const el = this.add('', 'qc-reveal__line');
    el.style.left = `${String(u.x - 10)}px`;
    el.style.top = `${String(u.y + 3)}px`;
    el.style.height = `${String(Math.max(0, u.h - 6))}px`;
    this.line = el;
  }

  private makePen(x: number, y: number): Pen {
    const sh = this.add('', 'qc-reveal__pen-shadow');
    const el = this.add(PEN_SVG, 'qc-reveal__pen');
    const L = PHYS.pen.lift;
    return {
      el,
      sh,
      x: spring(x),
      y: spring(y),
      z: { p: L * 2.4, v: 0, t: L },
      mx: 0,
      my: 0,
      op: 0,
      top: 1,
      tipX: x,
      tipY: y,
    };
  }

  private stepPen(p: Pen, dt: number): void {
    const P = PHYS.pen;
    step(p.x, P.k, P.c, dt);
    step(p.y, P.k, P.c, dt);
    step(p.z, P.zk, P.zc, dt);
    p.op += (p.top - p.op) * Math.min(1, dt * 16);
    const lean = Math.max(-P.leanMax, Math.min(P.leanMax, p.x.v * P.lean));
    const z = p.z.p;
    p.tipX = p.x.p + p.mx;
    p.tipY = p.y.p + p.my;
    // Leans into the direction of travel; pressing shortens it a hair.
    p.el.style.transform = `translate(${String(p.tipX)}px,${String(p.tipY - Math.max(0, z))}px) rotate(${String(P.tilt + lean - p.y.v * 0.012)}deg) scale(${String(1 + Math.min(0, z) * 0.012)})`;
    p.el.style.opacity = p.op.toFixed(3);
    p.sh.style.transform = `translate(${String(p.tipX + 1.5 + z * 1.4)}px,${String(p.tipY + 1 + z * 0.6)}px) rotate(${String(-60 + lean * 0.5)}deg)`;
    p.sh.style.opacity = (p.op * Math.max(0.06, 0.34 - Math.max(0, z) * 0.035)).toFixed(3);
  }

  /** Runs `fn(dt, t)` each frame until it returns true or the run is finished. */
  private loop(fn: (dt: number, t: number) => boolean): Promise<void> {
    return new Promise((resolve) => {
      let t0: number | null = null;
      let last = 0;
      this.settle = resolve;
      const tick = (now: number) => {
        if (this.stopped) return;
        if (t0 === null) {
          t0 = now;
          last = now;
        }
        const dt = Math.min(0.034, (now - last) / 1000);
        last = now;
        if (fn(dt, now - t0)) {
          this.settle = null;
          resolve();
        } else this.raf = requestAnimationFrame(tick);
      };
      this.raf = requestAnimationFrame(tick);
    });
  }

  /** The drafting nib: three short strokes beside the target's end, then a breath now and then. */
  draft(blocks: HTMLElement[]): void {
    const u = this.union(blocks);
    if (u === null || this.stopped) return;
    const last = blocks[blocks.length - 1];
    let endRight = u.r;
    let endBottom = u.b;
    if (last !== undefined) {
      const r = document.createRange();
      r.selectNodeContents(last);
      const lines = Array.from(r.getClientRects()).filter((q) => q.width > 0);
      const tail = lines[lines.length - 1];
      if (tail !== undefined) {
        const b = this.box(tail);
        endRight = b.r;
        endBottom = b.b;
      }
    }
    const px = Math.min(endRight + 14, this.scroller.clientWidth - 70);
    const py = endBottom - 10;
    const sc = this.add(SCRIBBLE_SVG, 'qc-reveal__scribble');
    sc.style.left = `${String(px)}px`;
    sc.style.top = `${String(py - 4)}px`;
    this.scribble = sc;
    const paths = Array.from(sc.querySelectorAll('path'));
    for (const p of paths) {
      p.style.strokeDasharray = '1';
      p.style.strokeDashoffset = '1';
      p.style.visibility = 'hidden';
    }
    const pen = this.makePen(px + 34, py - 18);
    this.pen = pen;
    this.drafting = true;
    const D = PHYS.draft;
    const L = PHYS.pen.lift;
    const seg = D.strokeMs + D.gapMs;
    const at = (path: SVGPathElement, s: number): [number, number] => {
      const q = path.getPointAtLength(s * path.getTotalLength());
      return [px + q.x, py - 4 + q.y];
    };
    let restX = px + 56;
    let restY = py - 6;
    void this.loop((dt, t) => {
      if (!this.drafting) return true;
      const i = Math.floor(t / seg);
      const u2 = (t - i * seg) / D.strokeMs;
      const path = paths[i];
      if (path !== undefined) {
        if (u2 <= 1) {
          const s = smooth(u2);
          const [x, y] = at(path, s);
          pen.x.t = x;
          pen.y.t = y;
          pen.z.t = u2 < 0.1 ? -PHYS.pen.press : 0;
          path.style.strokeDashoffset = String(1 - clamp01(s - 0.06));
          path.style.visibility = s > 0.08 ? '' : 'hidden';
        } else {
          path.style.strokeDashoffset = '0';
          const next = paths[i + 1];
          const [nx, ny] = next !== undefined ? at(next, 0) : [px + 56, py - 6];
          pen.x.t = nx;
          pen.y.t = ny;
          pen.z.t = L * 0.7;
          restX = px + 56;
          restY = py - 6;
        }
      } else {
        const w = (t - paths.length * seg) % D.breatheEveryMs;
        const b = w < D.breatheMs ? Math.sin((w / D.breatheMs) * Math.PI) : 0;
        pen.x.t = restX + 3 * b;
        pen.y.t = restY - 1.5 * b;
        pen.z.t = L * 0.8 - 2.2 * b;
      }
      this.stepPen(pen, dt);
      return false;
    });
  }

  /**
   * The eraser rubs the old words out in front, the pen writes the new ones
   * right behind it. Every frame the line has words to read; a short change
   * plays within PHYS.budgetMs.
   */
  async write(target: PenTarget, plan: PenPlan): Promise<void> {
    if (this.stopped) return;
    this.drafting = false;
    const E = PHYS.eraser;
    const P = PHYS.pen;
    const L = P.lift;
    const el = target.el;
    const cs = getComputedStyle(el);
    const fs = parseFloat(cs.fontSize) || 17;
    const textRgb = rgbOf(cs.color);
    const ink = inkFor(textRgb);
    const ng = graphemes(plan.to);
    const og = graphemes(plan.from);
    const nR = target.glyphs.map((g) => this.box(g));
    const first = nR[0];
    if (first === undefined) return;
    const lineY = first.y + first.h / 2;
    const hidden = target.trailRange === null ? [target.range] : [target.range, target.trailRange];
    CSS.highlights.set(HIDE, new Highlight(...hidden));

    // The new words, redrawn in their own boxes, uncovered as the pen passes.
    const ns = ng.map((g, i) => {
      const r = nR[i] ?? first;
      const n = this.add('', 'qc-reveal__glyph');
      n.textContent = g;
      n.style.left = `${String(r.x)}px`;
      n.style.top = `${String(r.y)}px`;
      n.style.height = `${String(r.h)}px`;
      n.style.font = cs.font;
      n.style.lineHeight = `${String(r.h)}px`;
      n.style.letterSpacing = cs.letterSpacing;
      n.style.clipPath = 'inset(-8px 100% -8px -3px)';
      return n;
    });
    // The old words sit on top at the same start, as their own line, so erasing never reflows.
    const ov = this.add('', 'qc-reveal__old');
    ov.style.left = `${String(first.x)}px`;
    ov.style.top = `${String(first.y)}px`;
    ov.style.font = cs.font;
    ov.style.lineHeight = `${String(first.h)}px`;
    ov.style.letterSpacing = cs.letterSpacing;
    ov.style.color = cs.color;
    const os = og.map((g) => {
      const s = document.createElement('span');
      s.textContent = g;
      ov.appendChild(s);
      return s;
    });
    const oR = os.map((o) => this.box(o.getBoundingClientRect()));
    const samp = oR.map((g) =>
      [0, 1, 2, 3].map((k) => ({ x: g.x + (g.w * (k + 0.5)) / 4, w: 0, at: 0 })),
    );
    const oldL = oR[0]?.x ?? first.x;
    const oldR = oR[oR.length - 1]?.r ?? first.x;
    const newR = nR[nR.length - 1]?.r ?? first.x;
    // The rest of the line starts right after the old words and is pushed (or pulled) by the pen.
    const tR = target.trail.map((g) => this.box(g.rect));
    const ts = target.trail.map((g, i) => {
      const r = tR[i] ?? first;
      const hs = getComputedStyle(g.host);
      const n = this.add('', 'qc-reveal__trail');
      n.textContent = g.text;
      n.style.left = `${String(r.x)}px`;
      n.style.top = `${String(r.y)}px`;
      n.style.height = `${String(r.h)}px`;
      n.style.font = hs.font;
      n.style.lineHeight = `${String(r.h)}px`;
      n.style.letterSpacing = hs.letterSpacing;
      n.style.color = hs.color;
      return n;
    });
    const shift0 = (oR.length > 0 ? oldR : first.x) - newR;
    let shift = shift0;
    const T = Math.max(E.minMs, Math.min(E.maxMs, (oldR - oldL) * E.msPerPx));
    const rnd = lcg(0x5eed + og.length * 31 + ng.length);

    const eEl = this.add(ERASER_SVG, 'qc-reveal__eraser');
    const er = {
      x: { p: oldL - E.amp / 2, v: 0, t: oldL },
      y: spring(lineY + fs * 0.42),
      z: { p: 4, v: 0, t: 0 },
      op: 0,
      top: 1,
      dir: 1,
    };
    const crumbs: {
      el: HTMLElement;
      x: number;
      y: number;
      vx: number;
      vy: number;
      born: number;
    }[] = [];
    let crumbN = 0;

    const pen = this.pen ?? this.makePen(first.x + first.w + 26, first.y - 4);
    this.pen = pen;
    pen.top = 1;
    const scribble = this.scribble;
    const reveal = ns.map(() => 0);
    const inkAt: (number | null)[] = ns.map(() => null);
    let gi = 0;
    let gStart: number | null = null;
    let penDoneAt: number | null = null;
    const inkRight = () => {
      let x = first.x;
      nR.forEach((r, i) => {
        const f = reveal[i] ?? 0;
        if (f > 0) x = Math.max(x, r.x + r.w * f);
      });
      return x;
    };
    const ready = (i: number) =>
      samp.every((ss) => ss.every((s) => s.x > (nR[i]?.r ?? 0) + 1 || s.w >= 0.85));
    // How far along the old words the eraser has got. While the pen still has
    // words to write, it stays about one character ahead of the ink, so the
    // paper it clears is never a hole wider than that.
    let swept = oldL;
    let rubbing = true;
    const scrubX = (t: number, dt: number, ink: number) => {
      const cap = gi < ns.length ? ink + fs : oldR;
      swept = Math.min(
        oldR,
        Math.max(swept, Math.min(cap, swept + ((oldR - oldL) * dt * 1000) / T)),
      );
      // It lifts off only once the pen has caught up, so what it leaves is never a hole.
      if (swept >= oldR && t >= T && (gi >= ns.length || ink >= oldR - fs / 2)) rubbing = false;
      const base = swept;
      const ph = (t / E.periodMs) % 1;
      const h = E.hold;
      let tri: number;
      if (ph < h / 2) tri = -1;
      else if (ph < 0.5 - h / 2) tri = -1 + 2 * smooth((ph - h / 2) / (0.5 - h));
      else if (ph < 0.5 + h / 2) tri = 1;
      else if (ph < 1 - h / 2) tri = 1 - 2 * smooth((ph - 0.5 - h / 2) / (0.5 - h));
      else tri = -1;
      return base + (tri * E.amp) / 2;
    };
    const inkRGB = (age: number) => {
      const u = clamp01(age / PHYS.ink.ms);
      return `rgb(${ink.map((v, i) => Math.round(v + ((textRgb[i] ?? v) - v) * u)).join(',')})`;
    };

    await this.loop((dt, t) => {
      const force = t > PHYS.budgetMs - PHYS.liftMs;
      if (scribble !== null) scribble.style.opacity = String(clamp01(1 - t / 140));
      // ---- eraser
      if (rubbing && !force) {
        const prev = er.x.t;
        er.x.t = scrubX(t, dt, inkRight());
        const d = Math.sign(er.x.t - prev);
        if (d !== 0 && d !== er.dir) {
          // Reversal: friction catches, a crumb or two falls off.
          er.dir = d;
          er.y.t = lineY + fs * 0.42 + (rnd() - 0.5) * 1.6;
          const n = rnd() < 0.55 ? 1 : 2;
          for (let i = 0; i < n && crumbN < E.crumbs && swept < oldR - 8; i++, crumbN++) {
            const s = 1.6 + rnd() * 1.6;
            const c = this.add('', 'qc-reveal__crumb');
            c.style.width = `${String(s)}px`;
            c.style.height = `${String(s * 0.8)}px`;
            crumbs.push({
              el: c,
              x: er.x.p - d * (E.w / 2 - 2),
              y: er.y.p + 1,
              vx: -d * (0.015 + rnd() * 0.035),
              vy: -(0.02 + rnd() * 0.03),
              born: t,
            });
          }
        }
        er.z.t = 0;
        er.top = 1;
      } else {
        er.z.t = 8;
        er.top = 0;
      }
      const ex0 = er.x.p;
      step(er.x, E.k, E.c, dt);
      step(er.y, E.k, E.c, dt);
      step(er.z, 1400, 60, dt);
      er.op += (er.top - er.op) * Math.min(1, dt * 30);
      const dx = Math.abs(er.x.p - ex0);
      for (const ss of samp)
        for (const s of ss) {
          if (s.w >= 1) continue;
          if (er.z.p < 2 && Math.abs(s.x - er.x.p) < E.w / 2) s.w += dx / (E.w * E.strokesToClear);
          else if (s.x < er.x.p - E.w / 2 - E.amp / 2 || !rubbing || force)
            s.w += (dt * 1000) / E.tailMs;
          if (s.w >= 1) {
            s.w = 1;
            s.at = t;
          }
        }
      eEl.style.transform = `translate(${String(er.x.p - 13)}px,${String(er.y.p - 20 - er.z.p)}px) rotate(${String(-5 + Math.max(-6, Math.min(6, er.x.v * 0.008)))}deg)`;
      eEl.style.opacity = er.op.toFixed(3);
      // Old words fade, smear and blur where rubbed; a faint trace stays a moment.
      let oldReadable = 0;
      os.forEach((o, i) => {
        const ss = samp[i] ?? [];
        const al = ss.map((s) =>
          s.w < 1
            ? 1 - s.w * (1 - E.residual)
            : E.residual * clamp01(1 - (t - s.at) / E.residualMs),
        );
        const avgW = ss.reduce((a, s) => a + s.w, 0) / 4;
        const avgA = al.reduce((a, b) => a + b, 0) / 4;
        const mask = `linear-gradient(90deg,${al.map((a, k) => `rgba(0,0,0,${a.toFixed(3)}) ${String(k * 33.3)}%`).join(',')})`;
        o.style.maskImage = mask;
        o.style.filter = avgW > 0.02 ? `blur(${(avgW * E.blurMax).toFixed(2)}px)` : '';
        o.style.color =
          avgW > 0.02
            ? `rgb(${textRgb.map((v) => Math.round(v + (150 - v) * avgW * 0.6)).join(',')})`
            : '';
        if (avgA >= 0.5 && (og[i] ?? '').trim() !== '') oldReadable++;
      });
      // ---- pen: writes right behind the cleared zone
      if (force)
        while (gi < ns.length) {
          reveal[gi] = 1;
          inkAt[gi] = inkAt[gi] ?? t;
          gi++;
        }
      const g = nR[gi];
      if (g !== undefined) {
        const cy = g.y + g.h / 2;
        if (gStart === null) {
          pen.x.t = g.x + g.w * 0.15;
          pen.y.t = cy;
          pen.z.t = L * 0.55;
          pen.mx += (0 - pen.mx) * Math.min(1, dt * 30);
          pen.my += (0 - pen.my) * Math.min(1, dt * 30);
          // Only the first landing waits for the hand; then it flows on once the paper is clear.
          if (
            ready(gi) &&
            (gi > 0 || (Math.abs(pen.x.p - pen.x.t) < 7 && Math.abs(pen.y.p - pen.y.t) < 7))
          )
            gStart = t;
        } else {
          const ch = ng[gi] ?? '';
          const punct = isPunct(ch);
          const dur = punct ? PHYS.punctMs : PHYS.glyphMs;
          const u = clamp01((t - gStart) / dur);
          const pts = punct
            ? DOT_STROKE
            : (GLYPH_STROKES[(ch.codePointAt(0) ?? 0) % GLYPH_STROKES.length] ?? DOT_STROKE);
          const [sx, sy] = along(pts, u);
          // Aim ahead by the spring's lag (v·c/k) so the nib stays on the ink.
          const v = (0.7 * g.w) / (dur / 1000);
          pen.x.t = g.x + g.w * (0.18 + 0.7 * u) + (v * P.c) / P.k;
          pen.y.t = cy;
          const mxT = (sx - (0.18 + 0.7 * u)) * g.w * P.micro * 1.6;
          const myT = (sy - 0.5) * fs * 0.9;
          pen.mx += (mxT - pen.mx) * Math.min(1, dt * 55);
          pen.my += (myT - pen.my) * Math.min(1, dt * 55);
          pen.z.t = u < 0.12 ? -P.press : 0;
          const tipF = clamp01((pen.tipX - g.x) / g.w + 0.2);
          reveal[gi] = Math.max(reveal[gi] ?? 0, Math.min(u * 1.1, Math.max(tipF, u * 0.7)));
          if (inkAt[gi] == null) inkAt[gi] = t;
          if (u >= 1) {
            reveal[gi] = 1;
            gi++;
            gStart = gi < ns.length && ready(gi) ? gStart + dur : null;
          }
        }
      } else {
        if (penDoneAt === null) {
          penDoneAt = t;
          pen.y.t = pen.y.p - 6;
          pen.x.t = pen.x.p + 6;
        }
        pen.z.t = L * 1.8;
        pen.top = 0;
        pen.mx *= 0.8;
        pen.my *= 0.8;
      }
      this.stepPen(pen, dt);
      let newReadable = 0;
      ns.forEach((n, i) => {
        const f = reveal[i] ?? 0;
        n.style.clipPath = f >= 1 ? '' : `inset(-8px ${((1 - f) * 100).toFixed(1)}% -8px -3px)`;
        const at = inkAt[i];
        if (at != null) {
          const age = t - at;
          n.style.color = age < PHYS.ink.ms ? inkRGB(age) : '';
          n.style.textShadow =
            age < PHYS.ink.ms
              ? `0 0 .6px rgba(14,12,20,${(PHYS.ink.wet * (1 - age / PHYS.ink.ms)).toFixed(2)})`
              : '';
        }
        if (f >= 0.5 && (ng[i] ?? '').trim() !== '') newReadable++;
      });
      // ---- the rest of the line follows what is on the paper: old words still there, or the pen's ink
      let front = first.x;
      oR.forEach((g, i) => {
        for (const q of samp[i] ?? []) if (q.w < SEEN_W) front = Math.max(front, q.x + g.w / 8);
      });
      nR.forEach((r, i) => {
        const f = reveal[i] ?? 0;
        if (f > 0) front = Math.max(front, r.x + r.w * f);
      });
      const want = front - newR;
      // It only ever moves toward where it ends: pushed right at once by the
      // pen (longer words), or drawn left smoothly as the old words go (shorter).
      if (shift0 < 0) shift = Math.min(0, Math.max(shift, want));
      else if (want < shift) shift = Math.max(0, shift + (want - shift) * Math.min(1, dt * 60));
      const tx = `translateX(${shift.toFixed(2)}px)`;
      for (const n of ts) n.style.transform = tx;
      this.layer.dataset['gap'] = String(
        Math.round(
          this.gapOf(
            first.x,
            oR,
            samp,
            nR,
            reveal,
            tR,
            shift,
            er.op > 0.5 ? [er.x.p - E.w / 2, er.x.p + E.w / 2] : null,
          ),
        ),
      );
      // ---- crumbs fall a little and fade
      for (const c of crumbs) {
        const age = t - c.born;
        const ms = dt * 1000;
        c.vy += 0.0012 * ms;
        c.x += c.vx * ms;
        c.y += c.vy * ms;
        c.el.style.transform = `translate(${String(c.x)}px,${String(c.y)}px)`;
        c.el.style.opacity = clamp01(1 - age / 520).toFixed(2);
      }
      // Read by the e2e frame log: the line is never empty (QC-210 acceptance).
      this.layer.dataset['readable'] = String(target.others + oldReadable + newReadable);
      const crumbsGone = crumbs.every((c) => t - c.born > 520);
      const erased = samp.every((ss) => ss.every((s) => s.w >= 1 && t - s.at >= E.residualMs));
      return (
        (penDoneAt !== null && t - penDoneAt >= PHYS.liftMs && erased && crumbsGone) ||
        t >= PHYS.budgetMs
      );
    });
    this.finish();
  }

  /**
   * The widest blank on the changed stretch of the line, from where the new
   * words start to where the rest of the line is drawn now: rubbed-out old
   * words, unwritten new ones and the pushed tail all count; paper under
   * the eraser is covered, not blank. Read by the e2e frame log.
   */
  private gapOf(
    x0: number,
    oR: Box[],
    samp: { x: number; w: number }[][],
    nR: Box[],
    reveal: number[],
    tR: Box[],
    shift: number,
    eraser: [number, number] | null,
  ): number {
    const spans: [number, number][] = eraser === null ? [] : [eraser];
    oR.forEach((g, i) => {
      for (const q of samp[i] ?? []) if (q.w < SEEN_W) spans.push([q.x - g.w / 8, q.x + g.w / 8]);
    });
    nR.forEach((r, i) => {
      const f = reveal[i] ?? 0;
      if (f > 0.05) spans.push([r.x, r.x + r.w * f]);
    });
    const t0 = tR[0];
    const stop = t0 !== undefined ? t0.x + shift : Math.max(x0, ...spans.map((q) => q[1]));
    spans.sort((a, b) => a[0] - b[0]);
    let at = x0;
    let gap = 0;
    for (const [l, r] of spans) {
      if (l >= stop) break;
      gap = Math.max(gap, l - at);
      at = Math.max(at, r);
    }
    return Math.max(gap, stop - at);
  }

  /** The fallback: a mark beside the changed blocks and one fade of their text. */
  async block(blocks: HTMLElement[], fade: boolean): Promise<void> {
    const u = this.union(blocks);
    if (u === null || this.stopped) return;
    this.markTarget(blocks);
    if (fade) {
      const veil = this.add('', 'qc-reveal__veil');
      veil.style.left = `${String(u.x - 4)}px`;
      veil.style.top = `${String(u.y)}px`;
      veil.style.width = `${String(u.w + 8)}px`;
      veil.style.height = `${String(u.h)}px`;
      await this.loop((_dt, t) => {
        veil.style.opacity = (1 - smooth(clamp01(t / PHYS.blockFadeMs))).toFixed(3);
        return t >= PHYS.blockFadeMs;
      });
      this.remove(veil);
    }
    await this.loop((_dt, t) => t >= PHYS.blockMarkMs);
    this.finish();
  }

  /** Ends whatever is drawn now, at once: the text underneath is already final. */
  finish(): void {
    this.stopped = true;
    cancelAnimationFrame(this.raf);
    this.settle?.();
    this.settle = null;
    CSS.highlights.delete(HIDE);
    for (const el of this.owned) el.remove();
    this.owned.clear();
    this.pen = null;
    this.scribble = null;
    this.line = null;
    delete this.layer.dataset['readable'];
    delete this.layer.dataset['gap'];
  }
}
