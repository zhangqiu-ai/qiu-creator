import {
  DEFAULT_WECHAT_THEME,
  renderWechatArticle,
  type WechatImage,
  type WechatLabels,
  type WechatRendered,
  type WechatThemeId,
  type WechatUpload,
} from '@qiu-creator/platform-preview/wechat';
import { palettes } from '@qiu-creator/design-tokens';
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { WechatPicture } from '../../shared/bridge.js';
import { t } from '../i18n.js';
import { WechatFigures, figurePng, type FigureState } from './wechat-figures.js';

/**
 * The 公眾號 article of one work (QC-136): its theme, the preview (the
 * converter's own output, so what shows is what pastes) and what copying
 * needs: the clipboard version with placeholders, and each picture as
 * something the main process can copy or export.
 */

/** What an image target resolves to, as `WorkMediaResolver.lookup` says. */
export type ImageLookup = (
  src: string,
) => Promise<{ url: string | null; placeholder: string | null; detail: string }>;

export function wechatLabels(): WechatLabels {
  return {
    placeholder: (n, name) => t('wechatLayout.placeholder', { n: String(n), name }),
    placeholderNote: (n) => t('wechatLayout.placeholderNote', { n: String(n) }),
    missing: (name) => t('wechatLayout.missingImage', { name }),
    formula: (n) => t('wechatLayout.formula', { n: String(n) }),
    diagram: (n) => t('wechatLayout.diagram', { n: String(n) }),
    footnotes: t('wechatLayout.footnotes'),
  };
}

const IMAGE_RE = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?[^)]*\)/g;

/** Image targets of the article looked up, filled in as they answer. */
function useImages(markdown: string, lookup: ImageLookup | undefined) {
  const [found, setFound] = useState<ReadonlyMap<string, WechatImage & { detail: string }>>(
    new Map(),
  );
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (lookup === undefined) return;
    for (const m of markdown.matchAll(IMAGE_RE)) {
      const src = m[1] ?? '';
      if (src === '' || asked.current.has(src)) continue;
      asked.current.add(src);
      lookup(src)
        .then((r) => {
          // Gone from the mount (missing) or refused: marked, never resolved or moved.
          const missing =
            r.url === null && (r.placeholder === 'missing' || r.placeholder === 'rejected');
          setFound((prev) => new Map(prev).set(src, { url: r.url, missing, detail: r.detail }));
        })
        .catch(() => {
          asked.current.delete(src);
        });
    }
  }, [markdown, lookup]);
  return found;
}

export interface DrawnFigurePng {
  kind: 'math' | 'math-inline' | 'diagram';
  source: string;
  png: Uint8Array;
  /** CSS pixels (the PNG is twice that). */
  width: number;
  height: number;
}

export interface WechatArticle {
  theme: WechatThemeId;
  setTheme: (theme: WechatThemeId) => void;
  /** The preview, with pictures. */
  preview: WechatRendered;
  /** Image targets whose file is gone, with the path to name. */
  missing: readonly string[];
  /** The clipboard version (placeholders, or pictures inside with 方案 B). */
  clipboard: (embed: boolean) => Promise<WechatRendered>;
  /** One picture for 複製圖 n / 全部匯出; null when its file is gone or it cannot be drawn. */
  picture: (upload: WechatUpload) => Promise<WechatPicture | null>;
  /** A small picture for the list row (preview URL), or null. */
  thumb: (upload: WechatUpload) => string | null;
  /**
   * 傳到草稿箱 (QC-137): every formula and diagram of the article drawn as PNG,
   * for the service to put in (it cannot draw them). Rejects when one cannot be drawn.
   */
  figures: () => Promise<DrawnFigurePng[]>;
}

export function useWechatArticle(opts: {
  workId: string;
  title: string;
  markdown: string;
  lookup: ImageLookup | undefined;
  /** The theme in effect, as the service resolved it (own, else last picked, else 素箋); null while loading. */
  serverTheme: WechatThemeId | null;
  /** Save a pick as this work's theme; resolves with the theme the service then uses. */
  saveTheme: (theme: WechatThemeId) => Promise<WechatThemeId | null>;
}): WechatArticle {
  const { workId, lookup, serverTheme, saveTheme } = opts;
  const markdown = useDeferredValue(opts.markdown);
  const title = useDeferredValue(opts.title);
  // A pick shows at once; the service's answer replaces it when it arrives.
  const [picked, setPicked] = useState<{ workId: string; theme: WechatThemeId } | null>(null);
  const theme = picked?.workId === workId ? picked.theme : (serverTheme ?? DEFAULT_WECHAT_THEME);
  const setTheme = useCallback(
    (next: WechatThemeId) => {
      setPicked({ workId, theme: next });
      saveTheme(next)
        .then((effective) => {
          setPicked((p) => (p?.workId === workId && p.theme === next ? null : p));
          if (effective !== null && effective !== next) setPicked({ workId, theme: effective });
        })
        .catch(() => {
          // Not saved: the service's theme shows again.
          setPicked((p) => (p?.workId === workId && p.theme === next ? null : p));
        });
    },
    [workId, saveTheme],
  );

  const images = useImages(markdown, lookup);
  const [figures] = useState(() => new WechatFigures(palettes.light.ink));
  const drawn = useSyncExternalStore(
    useCallback((cb: () => void) => figures.subscribe(cb), [figures]),
    () => figures.snapshot,
  );

  const labels = useMemo(() => wechatLabels(), []);
  const ready = (state: FigureState | null) => (state?.status === 'ready' ? state.figure : null);

  const preview = useMemo(
    () =>
      renderWechatArticle(markdown, {
        theme,
        mode: 'preview',
        labels,
        title,
        image: (src) => images.get(src) ?? null,
        math: (tex, display) => ready(figures.get(display ? 'math' : 'math-inline', tex, drawn)),
        diagram: (code) => ready(figures.get('diagram', code, drawn)),
      }),
    [markdown, theme, labels, title, images, figures, drawn],
  );

  const missing = useMemo(
    () => [...images.entries()].filter(([, v]) => v.missing).map(([, v]) => v.detail),
    [images],
  );

  const picture = useCallback(
    async (upload: WechatUpload): Promise<WechatPicture | null> => {
      if (upload.kind === 'image') {
        if (upload.missing) return null;
        const url = images.get(upload.source)?.url ?? (await lookup?.(upload.source))?.url ?? null;
        return url === null || url.startsWith('data:') ? null : { url };
      }
      const kind = upload.kind === 'diagram' ? 'diagram' : upload.inline ? 'math-inline' : 'math';
      const state = await figures.ready(kind, upload.source);
      return state.status === 'ready' ? { data: await figurePng(state.figure) } : null;
    },
    [images, lookup, figures],
  );

  const clipboard = useCallback(
    async (embed: boolean): Promise<WechatRendered> => {
      const plain = () =>
        renderWechatArticle(markdown, {
          theme,
          mode: 'clipboard',
          labels,
          title,
          image: (src) => images.get(src) ?? null,
        });
      const first = plain();
      if (!embed || first.uploads.length === 0) return first;
      // 方案 B: each picture as a data URL, then the same render with them inside.
      const bridge = window.creatorhub;
      const urls = new Map<number, string>();
      for (const u of first.uploads) {
        const p = await picture(u);
        if (p === null || bridge === undefined) continue;
        urls.set(u.n, await bridge.wechatPictureDataUrl(p));
      }
      return renderWechatArticle(markdown, {
        theme,
        mode: 'clipboard',
        labels,
        title,
        image: (src) => images.get(src) ?? null,
        embed: (u) => urls.get(u.n) ?? null,
      });
    },
    [markdown, theme, labels, title, images, picture],
  );

  const thumb = useCallback(
    (upload: WechatUpload): string | null => {
      if (upload.kind === 'image') return images.get(upload.source)?.url ?? null;
      const kind = upload.kind === 'diagram' ? 'diagram' : upload.inline ? 'math-inline' : 'math';
      return ready(figures.get(kind, upload.source, drawn))?.src ?? null;
    },
    [images, figures, drawn],
  );

  const allFigures = useCallback(async (): Promise<DrawnFigurePng[]> => {
    const out: DrawnFigurePng[] = [];
    const seen = new Set<string>();
    for (const u of preview.uploads) {
      if (u.kind === 'image') continue;
      const kind = u.kind === 'diagram' ? 'diagram' : u.inline ? 'math-inline' : 'math';
      const key = `${kind}\u0000${u.source}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const state = await figures.ready(kind, u.source);
      if (state.status !== 'ready') throw new Error(state.reason);
      out.push({
        kind,
        source: u.source,
        png: await figurePng(state.figure),
        width: state.figure.width,
        height: state.figure.height,
      });
    }
    return out;
  }, [preview, figures]);

  return { theme, setTheme, preview, missing, clipboard, picture, thumb, figures: allFigures };
}
