import { palettes } from '@qiu-creator/design-tokens';
import type { WechatFigure } from '@qiu-creator/platform-preview/wechat';
import type { LiteElement } from 'mathjax-full/js/adaptors/lite/Element.js';

/**
 * Formulas and diagrams for the 公眾號 article (QC-136, QC-086). The editor
 * cannot take either as text, so the preview draws them as pictures and
 * 複製圖 n／全部匯出 hands out PNGs at twice the size:
 *
 * - LaTeX → MathJax (TeX in, SVG out with every glyph as a path, no font to
 *   load and no DOM needed);
 * - Mermaid → its own SVG with plain SVG labels (`htmlLabels: false`), since
 *   an SVG with HTML inside cannot be drawn into a canvas.
 *
 * Both libraries are large, so they load the first time an article has a
 * formula or a diagram. Results are cached by source; listeners hear when a
 * new one is ready so the preview can show it.
 */

/** Pixels per ex at the article's 16 px text. */
const EX_PX = 8;
/** Widest a diagram is drawn (the phone's text column). */
const MAX_DIAGRAM_PX = 340;
/** PNG pixels per CSS pixel (sharp on a Retina screen and in the editor). */
export const PNG_SCALE = 2;

export interface DrawnFigure extends WechatFigure {
  /** The SVG source, for the PNG. */
  svg: string;
}

export type FigureState =
  { status: 'ready'; figure: DrawnFigure } | { status: 'failed'; reason: string };

export type Kind = 'math' | 'math-inline' | 'diagram';

const figureKey = (kind: Kind, source: string) => `${kind}\u0000${source}`;

function base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;base64,${base64(svg)}`;
}

/** Sets an SVG's width and height in pixels (MathJax gives ex, Mermaid 100%). */
export function sizedSvg(svg: string, width: number, height: number, color: string): string {
  return svg
    .replace(/<svg\b([^>]*)>/, (_m, attrs: string) => {
      const rest = attrs.replace(/\s(width|height)="[^"]*"/g, '').replace(/\sstyle="[^"]*"/, '');
      return `<svg${rest} width="${String(width)}" height="${String(height)}">`;
    })
    .replace(/currentColor/g, color);
}

/** The size of an SVG: its width/height in ex (MathJax) or its viewBox (Mermaid). */
export function svgSize(svg: string): { width: number; height: number } | null {
  const tag = /<svg\b[^>]*>/.exec(svg)?.[0] ?? '';
  const ex = (name: string) => {
    const m = new RegExp(`\\s${name}="([\\d.]+)ex"`).exec(tag);
    return m?.[1] === undefined ? null : Number(m[1]) * EX_PX;
  };
  const w = ex('width');
  const h = ex('height');
  if (w !== null && h !== null) return { width: w, height: h };
  const vb = /viewBox="([\d.\s-]+)"/.exec(tag)?.[1]?.trim().split(/\s+/).map(Number);
  if (vb?.length === 4 && (vb[2] ?? 0) > 0 && (vb[3] ?? 0) > 0)
    return { width: vb[2] ?? 0, height: vb[3] ?? 0 };
  return null;
}

let mathjax: Promise<(tex: string, display: boolean) => string> | null = null;

function loadMathJax(): Promise<(tex: string, display: boolean) => string> {
  mathjax ??= (async () => {
    const [
      { mathjax: mj },
      { TeX },
      { SVG },
      { liteAdaptor },
      { RegisterHTMLHandler },
      { AllPackages },
    ] = await Promise.all([
      import('mathjax-full/js/mathjax.js'),
      import('mathjax-full/js/input/tex.js'),
      import('mathjax-full/js/output/svg.js'),
      import('mathjax-full/js/adaptors/liteAdaptor.js'),
      import('mathjax-full/js/handlers/html.js'),
      import('mathjax-full/js/input/tex/AllPackages.js'),
    ]);
    const adaptor = liteAdaptor();
    RegisterHTMLHandler(adaptor);
    const doc = mj.document('', {
      InputJax: new TeX({ packages: AllPackages.filter((p) => p !== 'bussproofs') }),
      // Every glyph a path of its own: the SVG needs no font when drawn as a picture.
      OutputJax: new SVG({ fontCache: 'none' }),
    });
    return (tex: string, display: boolean) => {
      const node: unknown = doc.convert(tex, { display });
      const inner = adaptor.innerHTML(node as LiteElement);
      if (inner.includes('data-mjx-error') || inner.includes('merror')) {
        const message = /title="([^"]*)"/.exec(inner)?.[1] ?? 'TeX';
        throw new Error(message);
      }
      return inner;
    };
  })();
  return mathjax;
}

let mermaid: Promise<(id: string, code: string) => Promise<string>> | null = null;

function loadMermaid(): Promise<(id: string, code: string) => Promise<string>> {
  mermaid ??= (async () => {
    const { default: m } = await import('mermaid');
    m.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: 'neutral',
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      fontFamily: '-apple-system, "PingFang SC", sans-serif',
    });
    return async (id: string, code: string) => (await m.render(id, code)).svg;
  })();
  return mermaid;
}

/** The figures of one article, drawn once per source and theme colour. */
export class WechatFigures {
  private readonly pending = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private serial = 0;
  /** Every figure drawn so far, replaced (not changed) when one is ready: for useSyncExternalStore. */
  snapshot: ReadonlyMap<string, FigureState> = new Map();

  constructor(private readonly color: string) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private settle(key: string, state: FigureState): void {
    this.snapshot = new Map(this.snapshot).set(key, state);
    this.pending.delete(key);
    for (const l of this.listeners) l();
  }

  /** The figure in `snapshot`, if it is drawn; otherwise starts drawing it. */
  get(kind: Kind, source: string, snapshot = this.snapshot): FigureState | null {
    const key = figureKey(kind, source);
    const known = snapshot.get(key) ?? this.snapshot.get(key);
    if (known !== undefined) return known;
    if (!this.pending.has(key)) {
      this.pending.add(key);
      this.draw(kind, source).then(
        (figure) => {
          this.settle(key, { status: 'ready', figure });
        },
        (err: unknown) => {
          this.settle(key, {
            status: 'failed',
            reason: err instanceof Error ? err.message : String(err),
          });
        },
      );
    }
    return null;
  }

  /** Waits until a figure is drawn (for copying a PNG). */
  async ready(kind: Kind, source: string): Promise<FigureState> {
    for (;;) {
      const state = this.get(kind, source);
      if (state !== null) return state;
      await new Promise<void>((resolve) => {
        const off = this.subscribe(() => {
          off();
          resolve();
        });
      });
    }
  }

  private async draw(kind: Kind, source: string): Promise<DrawnFigure> {
    if (kind === 'diagram') {
      const render = await loadMermaid();
      this.serial += 1;
      const raw = await render(`qc-wx-diagram-${String(this.serial)}`, source);
      const size = svgSize(raw) ?? { width: MAX_DIAGRAM_PX, height: 200 };
      const k = Math.min(1, MAX_DIAGRAM_PX / size.width);
      const width = Math.round(size.width * k);
      const height = Math.round(size.height * k);
      const svg = sizedSvg(raw, width, height, this.color);
      return { svg, src: svgDataUrl(svg), width, height };
    }
    const convert = await loadMathJax();
    const raw = convert(source, kind === 'math');
    const size = svgSize(raw) ?? { width: 80, height: 20 };
    const width = Math.ceil(size.width);
    const height = Math.ceil(size.height);
    const svg = sizedSvg(raw, width, height, this.color);
    return { svg, src: svgDataUrl(svg), width, height };
  }
}

/** A drawn figure as PNG bytes at `PNG_SCALE`× on white (the editor's page). */
export async function figurePng(figure: DrawnFigure): Promise<Uint8Array> {
  const img = new Image();
  img.src = figure.src;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(figure.width * PNG_SCALE));
  canvas.height = Math.max(1, Math.round(figure.height * PNG_SCALE));
  const ctx = canvas.getContext('2d');
  if (ctx === null) throw new Error('no canvas');
  ctx.fillStyle = palettes.light.surface;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/png');
  });
  if (blob === null) throw new Error('no png');
  return new Uint8Array(await blob.arrayBuffer());
}
