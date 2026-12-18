import { useBrowserVersions } from './draft-browser-context.js';
import type { CreatorHubClient } from '@qiu-creator/api-client';
import {
  charCount,
  PLATFORM_LIMITS,
  type AiModelChoice,
  type Platform,
  type PublishField,
  type PublishChecklist,
  type VariantCover,
  publishChecklist,
  type WorkDetail,
  imagesLimit,
  type WorkTextField,
} from '@qiu-creator/contracts';
import { formatShortDate } from '@qiu-creator/i18n';
import { PlatformIcon } from '@qiu-creator/platform-icons';
import { getTemplate, PLATFORM_SHORT_KEY, PLATFORMS } from '@qiu-creator/platform-preview';
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { thumbnailUrl } from '../shared/bridge.js';
import { fillProgress, isFilling, NotSaved, useFill, type Fill } from './publish/Fill.js';
import { ownRows } from './publish/fill-model.js';
import { OwnFields, ownSlotId } from './create/OwnFields.js';
import { AiProviders } from './ai-session.js';
import { currentModel, useAiLibrary } from './ai-library.js';
import { useChangeEvents, useEventStatus } from './events.js';
import { t, useLocale } from './i18n.js';
import { Tabs, TabsIndicator, TabsList, TabsTab } from '@ui-sdk/react/tabs';
import { Icon } from './Icon.js';
import { CoverGenSession } from './preview-cover.js';
import { ExtractSession } from './publish/extract-session.js';
import { completionOf, gapsOf, overOf, type PublishValues } from './publish/publish-model.js';
import { ExtractTools, gapsDetail, gapsLabel, PublishData } from './publish/PublishData.js';
import { AdaptiveToolbar } from './ui/AdaptiveToolbar.js';
import { SyncDialog, SyncNotice, type SyncResult } from './publish/SyncDialog.js';
import { checkRows } from './publish/check-model.js';
import { CheckChip, PublishCheck } from './publish/PublishCheck.js';
import { followGap } from './v2-motion.js';
import { SuggestSession } from './publish/suggest-session.js';
import { cutSourceOffset, liveBody, type LiveBody } from './preview/derive.js';
import {
  isOwn,
  OverrideSession,
  type OverrideField,
  type OverrideState,
} from './preview/override-session.js';
import type { PhoneActions, PhoneModel, Screen } from './preview/phone-model.js';
import {
  blockAt,
  loadPreviewPrefs,
  savePreviewPrefs,
  type PreviewPrefs,
} from './preview/preview-prefs.js';
import { PreviewStage } from './preview/PreviewStage.js';
import type { WechatThemeId } from '@qiu-creator/platform-preview/wechat';
import { useWechatArticle, type ImageLookup } from './preview/wechat-article.js';
import { WechatLayout } from './preview/WechatLayout.js';
import type { DraftOptions } from './draft/useDraftSend.js';
import type { PrefStorage } from './sidebar-prefs.js';
import { isV2 } from './shell.js';
import { useSideStore } from './EditorSide.js';
import { useWorkFrameOf } from './work-v2.js';
import { createPortal } from 'react-dom';
import { useSlot } from './slots.js';
import './preview.css';

function shortName(platform: Platform): string {
  return t(PLATFORM_SHORT_KEY[platform]);
}

/** What the platforms derive from: the live, unsaved editor draft. */
export interface PreviewSource {
  title: string;
  /** Article Markdown, or the description of image and video works. */
  text: string;
  format: 'markdown' | 'text';
  tags: readonly string[];
}

export interface PreviewPanelProps {
  client: CreatorHubClient;
  work: WorkDetail;
  /** The live draft the bodies follow (QC-084). */
  source: PreviewSource;
  /** Which platforms this work previews; the four by default. */
  platforms?: readonly Platform[];
  /** Bring one platform forward (a count chip in the editor was clicked); `n` makes each ask new. */
  open?: { platform: Platform; n: number };
  /** The work's own cover, shown while a platform follows it (and for video-frame covers). */
  workCoverAssetId?: string | null;
  /** A 貼圖's own description, which 適配 edits as 小紅書's 描述 (QC-268). */
  onDescription?: (text: string) => void;
  /** 創作 (QC-268): the work's own fields, which the same AI fills there. */
  own?: {
    title: string;
    untitled: boolean;
    /** They can be written: not read-only, and there is something to write from. */
    writable: boolean;
    description?: string;
    cover?: { set: boolean; pickable: boolean };
  };
  onOwn?: (field: WorkTextField, text: string) => void;
  /** A video's 封面 in 創作: the next frame its analysis suggests. */
  onPickCover?: () => Promise<void>;
  /** 還差 N 項 in 創作: to that field. */
  onOwnGap?: (field: PublishField) => void;
  /** Saves what is typed in the work and gives its revision: AI reads the saved work (QC-268). */
  saveWork?: () => Promise<string | null>;
  /** 適配's 告訴 AI 怎麼改…, where the AI tab has a conversation (QC-268). */
  onTellAi?: (field: PublishField) => void;
  /** Video works: title suggestions from the understanding result (QC-076). */
  extraTitles?: readonly string[];
  /** The editor caret as a source offset, for 跟隨; null when unknown. */
  caret?: number | null;
  /** 「在原稿編輯」／「在原稿標出第 N 字」: select `start`–`end` of the source in the editor. */
  onEditSource?: (start: number, end: number) => void;
  /** 「用 AI 縮寫」: a shortened source as a candidate with diff in the editor; absent hides it. */
  onShorten?: (limit: number) => void;
  /** Resolves a Markdown image target for the article simulation. */
  resolveImage?: (src: string) => Promise<string>;
  /** What an image target is (a URL, or why there is none): the 公眾號 copy marks missing files (QC-136). */
  lookupImage?: ImageLookup;
  /** The work's current revision number, for 傳到草稿箱 (QC-137: 「已修改，未重傳」). */
  revisionNumber?: number;
  /** Opens the 歷史 tab (a send's record, QC-137). */
  onShowHistory?: () => void;
  /** r14 for a revision id (QC-137). */
  revisionNumberOf?: (revisionId: string) => number | null;
  /** Saves the draft and gives the saved revision id a send is based on (QC-137). */
  beforeSend?: () => Promise<string>;
  /** Some platform goes over a limit (the orange dot on the sidebar's 預覽, QC-085). */
  onOverLimit?: (over: boolean) => void;
  /** Video works: the video, for picking a cover frame on 發布資料 (QC-138). */
  videoAssetId?: string | null;
  /** 前往 設定 › AI 服務 (QC-138: AI not set up). */
  onOpenSettings?: () => void;
  onNotice: (text: string) => void;
}

function storage(): PrefStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function useSession(session: OverrideSession | undefined): OverrideState | null {
  return useSyncExternalStore(
    useCallback((cb: () => void) => session?.subscribe(cb) ?? (() => undefined), [session]),
    () => session?.snapshot ?? null,
  );
}

/** How long typing pauses before a hidden preview catches up with the text. */
const HIDDEN_SETTLE_MS = 600;

/** `source` as it is while `live`; otherwise as it was when typing last paused. */
function useSettledSource(source: PreviewSource, live: boolean): PreviewSource {
  const [settled, setSettled] = useState(source);
  const { title, text, format, tags } = source;
  useEffect(() => {
    if (live) return;
    const id = setTimeout(() => {
      setSettled({ title, text, format, tags });
    }, HIDDEN_SETTLE_MS);
    return () => {
      clearTimeout(id);
    };
  }, [live, title, text, format, tags]);
  return live ? source : settled;
}

/** Image targets of the article resolved to URLs, filled in as they resolve. */
function useResolved(
  text: string,
  format: PreviewSource['format'],
  resolve: PreviewPanelProps['resolveImage'],
): (src: string) => string | null {
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(new Map());
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (resolve === undefined || format !== 'markdown') return;
    for (const m of text.matchAll(/!\[[^\]]*\]\(\s*<?([^)\s>]+)>?[^)]*\)/g)) {
      const src = m[1] ?? '';
      if (src === '' || asked.current.has(src)) continue;
      asked.current.add(src);
      resolve(src)
        .then((url) => {
          setUrls((prev) => new Map(prev).set(src, url));
        })
        .catch(() => undefined);
    }
  }, [text, format, resolve]);
  return useCallback((src: string) => urls.get(src) ?? null, [urls]);
}

function coverUrl(cover: VariantCover | null, workCover: string | null): string | null {
  if (cover === null) return workCover === null ? null : thumbnailUrl(workCover);
  if ('asset_id' in cover) return thumbnailUrl(cover.asset_id);
  return workCover === null ? null : thumbnailUrl(workCover);
}

/** The live body of every platform, deriving once per body format. */
function useBodies(
  source: PreviewSource,
  platforms: readonly Platform[],
  resolveImage: (src: string) => string | null,
): ReadonlyMap<Platform, LiveBody> {
  const text = useDeferredValue(source.text);
  const title = useDeferredValue(source.title);
  return useMemo(() => {
    const out = new Map<Platform, LiveBody>();
    const byFormat = new Map<string, LiveBody>();
    const options = source.format === 'text' ? { sourceFormat: 'text' as const } : { title };
    for (const p of platforms) {
      const fmt = PLATFORM_LIMITS[p].bodyFormat;
      const done = byFormat.get(fmt);
      if (done !== undefined) {
        const limit = PLATFORM_LIMITS[p].bodyMaxChars;
        const length = done.phone.length;
        out.set(p, {
          derived: done.derived,
          phone: {
            ...done.phone,
            limit,
            cutAt: limit !== null && length > limit ? limit : null,
          },
        });
        continue;
      }
      const body = liveBody(text, p, options, resolveImage);
      byFormat.set(fmt, body);
      out.set(p, body);
    }
    return out;
  }, [text, title, source.format, platforms, resolveImage]);
}

/** Does the platform go over a limit with these values? (orange dot on the tab) */
function overLimit(model: PhoneModel, imagesMax: number | null = model.images.limit): boolean {
  const over = (n: number, l: number | null) => l !== null && n > l;
  return (
    over(model.title.length, model.title.limit) ||
    over(model.body.length, model.body.limit) ||
    over(model.images.value.length, imagesMax) ||
    over(model.tags.value.length, model.tags.limit)
  );
}

/**
 * 抖音 and 視頻號 publish one text: their own 描述 when they have one, else the work's. 公眾號's
 * 摘要 is apart from its article, and 小紅書 has none.
 */
function ownDescription(platform: Platform, state: OverrideState): string | null {
  if (platform !== 'douyin' && platform !== 'wechat_channels') return null;
  if (!isOwn(state, 'summary')) return null;
  const text = state.pending.summary ?? state.view.summary ?? '';
  return text.trim() === '' ? null : text;
}

/** A description as the phone shows it; its length is checked on its own field, not cut here. */
function plainBody(text: string, platform: Platform): LiveBody {
  const body = liveBody(text, platform, { sourceFormat: 'text' });
  return { ...body, phone: { ...body.phone, limit: null, cutAt: null } };
}

/**
 * The phone model for one platform: its overrides (pending first) on top of
 * what the live draft gives. Following fields show the draft's values at once,
 * before the work is saved.
 */
function phoneModel(
  platform: Platform,
  state: OverrideState,
  source: PreviewSource,
  body: LiveBody,
  work: WorkDetail,
  workCover: string | null,
  locale: ReturnType<typeof useLocale>,
  caret: number | null,
): PhoneModel {
  const { view, pending } = state;
  const limits = PLATFORM_LIMITS[platform];
  const template = getTemplate(platform);
  const own = (f: OverrideField) => isOwn(state, f);
  const title = own('title') ? (pending.title ?? view.title) : source.title;
  const tags = own('tags') ? (pending.tags ?? view.tags) : source.tags;
  const imageIds =
    'images' in pending && pending.images !== null && pending.images !== undefined
      ? pending.images
      : view.images;
  const cover = 'cover' in pending ? (pending.cover ?? null) : view.cover;
  const legacy = view.body_source === 'legacy_override';
  const description = ownDescription(platform, state);
  const shownBody =
    description !== null
      ? plainBody(description, platform)
      : legacy
        ? liveBody(view.body, platform, { sourceFormat: 'text' })
        : body;
  const current =
    caret === null || legacy || description !== null
      ? null
      : (() => {
          const i = blockAt(
            shownBody.phone.blocks.filter((b) => b.kind !== 'image'),
            caret,
          );
          if (i === null) return null;
          const target = shownBody.phone.blocks.filter((b) => b.kind !== 'image')[i];
          return target === undefined ? null : shownBody.phone.blocks.indexOf(target);
        })();
  return {
    platform,
    author: t('library.previewAuthor'),
    dateLabel: formatShortDate(locale, new Date(view.updated_at ?? work.updated_at)),
    title: {
      value: title,
      own: own('title'),
      length: charCount(title),
      limit: limits.titleMaxChars,
    },
    cover: {
      value: coverUrl(own('cover') ? cover : view.cover, workCover),
      own: own('cover'),
    },
    coverRatio: template.coverAspectRatio,
    coverRatioLabel: template.coverRatioLabel,
    images: {
      value: imageIds.map((id) => ({ id, url: thumbnailUrl(id) })),
      own: own('images'),
      limit: limits.imagesMax,
    },
    tags: { value: tags, own: own('tags'), limit: limits.tagsMax },
    body: shownBody.phone,
    ownText: description !== null,
    current,
  };
}

/**
 * 平台預覽 (QC-084, PT-20261123-001 v2): a right split in the work editor.
 * Each platform has three screens — 發布資料 (QC-138, PT-20261129-003: the
 * title, 摘要／描述, tags and cover as cards, filled from the text by AI),
 * 刷到時 and 正文 (read-only, in the phone). The body always follows the
 * editor's live draft; each platform keeps only overrides, which follow the
 * source until changed (「自訂」) and can go back (「跟隨原稿」). Nothing here
 * writes the original.
 */
export function PreviewPanel({
  client,
  work,
  source: typed,
  platforms = PLATFORMS,
  open,
  workCoverAssetId = null,
  onDescription,
  own,
  onOwn,
  onPickCover,
  onOwnGap,
  saveWork,
  onTellAi,
  extraTitles = [],
  caret = null,
  onEditSource,
  onShorten,
  resolveImage,
  lookupImage,
  revisionNumber,
  onShowHistory,
  revisionNumberOf,
  beforeSend,
  onOverLimit,
  videoAssetId = null,
  onOpenSettings,
  onNotice,
}: PreviewPanelProps) {
  const locale = useLocale();
  const list = useMemo(() => [...platforms], [platforms]);
  const [platform, setPlatform] = useState<Platform>(list[0] ?? 'xiaohongshu');
  const [prefs, setPrefsState] = useState<PreviewPrefs>(() => loadPreviewPrefs(storage()));
  // v2 (QC-161 M2-4): the preview is the stage of 適配 (發布資料) and 發布 (刷到時, 正文).
  const v2 = isV2();
  const side = useSideStore();
  const frame = useWorkFrameOf((f) => [
    f.mode(work.id),
    f.ask(work.id),
    f.fieldAsk(work.id),
    f.extractAsk(work.id),
    f.referenceOpen(work.id),
  ]);
  const mode = v2 ? frame.mode(work.id) : null;
  // In 創作 the stage is hidden: derive the platforms once typing pauses, not per key (QC-177).
  const source = useSettledSource(typed, mode !== 'create');
  const screens: readonly Screen[] | undefined =
    mode === 'adapt' ? ['publish'] : mode === 'publish' ? ['body', 'feed'] : undefined;
  const screen: Screen =
    screens === undefined || screens.includes(prefs.screen) ? prefs.screen : (screens[0] ?? 'feed');
  const setPrefs = useCallback((change: Partial<PreviewPrefs>) => {
    setPrefsState((prev) => {
      const next = { ...prev, ...change };
      savePreviewPrefs(storage(), next);
      return next;
    });
  }, []);
  const [failed, setFailed] = useState(false);
  const [sessions, setSessions] = useState<ReadonlyMap<Platform, OverrideSession> | null>(null);
  useBrowserVersions(work.id, sessions);
  const [focus, setFocus] = useState<{
    field: 'title' | 'summary' | 'cover' | 'tags';
    n: number;
  } | null>(null);
  const [followTick, setFollowTick] = useState(0);
  // v2 (QC-161 M4): 同步到其他平台 (open, and the field it was opened from) and its last result.
  const [sync, setSync] = useState<{ field?: PublishField } | null>(null);
  const [synced, setSynced] = useState<{ from: Platform; results: readonly SyncResult[] } | null>(
    null,
  );
  // v2 適配: the platform tabs go across the work (V-03) and its actions into the mode bar.
  // Followed, not read once: the mode bar's slots mount with the loaded work, maybe after this (QC-173).
  const slots = {
    tabs: useSlot(v2 ? `v2-platbar-${work.id}` : null),
    deliver: useSlot(v2 ? `v2-publish-acts-${work.id}` : null),
    checks: useSlot(v2 ? `v2-checks-${work.id}` : null),
  };
  // 發布's 排版 (in 正文's bar) and the deliveries' state (above 發布檢查): elements this draws.
  const [themeSlot, setThemeSlot] = useState<HTMLElement | null>(null);
  const [deliverStatus, setDeliverStatus] = useState<HTMLElement | null>(null);
  // 發布 (QC-192): when the delivery's result above 發布檢查 is closed, 發布檢查 slides up into its place.
  useEffect(() => (deliverStatus === null ? undefined : followGap(deliverStatus)), [deliverStatus]);
  const adapt = v2 && mode === 'adapt';
  // v2 發布 (QC-161 M5, V-06): the same platform tabs across the work, and 發布檢查 beside the preview.
  const publishing = v2 && mode === 'publish';
  const across = adapt || publishing;
  const creating = v2 && mode === 'create';

  useEffect(() => {
    if (open === undefined || !list.includes(open.platform)) return;
    setPlatform(open.platform);
  }, [open, list]);

  useEffect(() => {
    let alive = true;
    let made: Map<Platform, OverrideSession> | null = null;
    client.variants
      .list(work.id)
      .then((r) => {
        if (!alive) return;
        made = new Map();
        for (const v of r.items) {
          if (list.includes(v.platform))
            made.set(v.platform, new OverrideSession(client, work.id, v));
        }
        setSessions(made);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
      if (made !== null) for (const s of made.values()) s.close();
    };
  }, [client, work.id, list]);

  // 從正文提取, AI 候選 and AI 封面 live as long as the split is open.
  const [ai, setAi] = useState<{
    extract: ExtractSession;
    suggest: SuggestSession;
    covers: CoverGenSession;
  } | null>(null);
  useEffect(() => {
    const providers = new AiProviders(client);
    const extract = new ExtractSession(client, work.id, providers);
    const suggest = new SuggestSession(client, work.id, providers);
    const covers = new CoverGenSession(client, work.id, providers);
    setAi({ extract, suggest, covers });
    // v2 asks who a fill goes to itself (`useFill`).
    if (!isV2()) void extract.load();
    void covers.load();
    return () => {
      covers.clear();
      extract.dispose();
      suggest.dispose();
      covers.dispose();
    };
  }, [client, work.id]);

  const panelRef = useRef<HTMLElement>(null);
  const refreshAll = useRef<ReturnType<typeof setTimeout> | null>(null);
  useChangeEvents((event) => {
    if (event.entity === 'job' && event.action.startsWith('ai_job.')) {
      void ai?.extract.jobChanged(event.entity_id);
      void ai?.suggest.jobChanged(event.entity_id);
      void ai?.covers.jobChanged(event.entity_id);
      return;
    }
    if (event.entity !== 'work' || event.entity_id !== work.id || sessions === null) return;
    if (event.action === 'work.variant_changed') {
      const p = list.find((x) => x === event.data['platform']);
      const rev = event.data['revision'];
      if (p !== undefined) void sessions.get(p)?.refresh(typeof rev === 'number' ? rev : undefined);
      return;
    }
    if (event.action === 'work.updated' || event.action === 'work.assets_changed') {
      // The work gives new images or cover: refresh the views (debounced while typing).
      if (refreshAll.current !== null) clearTimeout(refreshAll.current);
      refreshAll.current = setTimeout(() => {
        for (const s of sessions.values()) void s.refresh();
      }, 400);
    }
  });
  useEffect(
    () => () => {
      if (refreshAll.current !== null) clearTimeout(refreshAll.current);
    },
    [],
  );

  const resolved = useResolved(source.text, source.format, resolveImage);
  const bodies = useBodies(source, list, resolved);
  const session = sessions?.get(platform);
  const state = useSession(session);
  const states = useSessions(sessions);
  const statesRef = useRef(states);
  useEffect(() => {
    statesRef.current = states;
  });

  const models = useMemo(() => {
    const out = new Map<Platform, PhoneModel>();
    for (const p of list) {
      const s = states.get(p);
      const b = bodies.get(p);
      if (s === undefined || b === undefined) continue;
      out.set(
        p,
        phoneModel(
          p,
          s,
          source,
          b,
          work,
          workCoverAssetId,
          locale,
          // v2 (QC-161 M2-4, M0 finding): 跟隨 governs the highlight too, as its tip says.
          p === platform && (!v2 || prefs.follow) ? caret : null,
        ),
      );
    }
    return out;
  }, [
    list,
    states,
    bodies,
    source,
    work,
    workCoverAssetId,
    locale,
    platform,
    caret,
    v2,
    prefs.follow,
  ]);
  // 公眾號排版 (QC-136): articles only; the converter runs while 公眾號 is shown.
  const layoutOn = platform === 'wechat_mp' && source.format === 'markdown';
  const wechatSession = sessions?.get('wechat_mp');
  const saveTheme = useCallback(
    (theme: WechatThemeId) => wechatSession?.setLayoutTheme(theme) ?? Promise.resolve(null),
    [wechatSession],
  );
  const article = useWechatArticle({
    workId: work.id,
    title: source.title,
    markdown: layoutOn ? source.text : '',
    lookup: lookupImage,
    serverTheme: states.get('wechat_mp')?.view.layout_theme_effective ?? null,
    saveTheme,
  });
  const eventStatus = useEventStatus();

  // 傳到草稿箱 (QC-137): the 公眾號 version's title and cover; edits on the 確認單 go back to it.
  const wechatState = states.get('wechat_mp');
  const wechatModel = models.get('wechat_mp');
  const draftOptions = useMemo((): DraftOptions | undefined => {
    if (
      !layoutOn ||
      wechatState === undefined ||
      wechatSession === undefined ||
      beforeSend === undefined
    )
      return undefined;
    const cover = wechatState.view.cover;
    const coverAssetId = cover != null && 'asset_id' in cover ? cover.asset_id : null;
    return {
      workId: work.id,
      revision: revisionNumber ?? 0,
      revisionNumberOf: revisionNumberOf ?? (() => null),
      beforeSend,
      variant: {
        title: wechatState.view.title,
        coverAssetId,
        coverUrl: coverAssetId === null ? null : thumbnailUrl(coverAssetId),
      },
      images: (wechatModel?.images.value ?? []).map((im) => ({ assetId: im.id, url: im.url })),
      onSetCover: (assetId) => {
        wechatSession.edit({ cover: { asset_id: assetId } });
      },
      onSaveTitle: (title) => {
        wechatSession.edit({ title });
      },
      onGoPublish: () => {
        setPrefs({ screen: 'publish' });
      },
      onShowRecord: () => {
        onShowHistory?.();
      },
    };
  }, [
    layoutOn,
    wechatState,
    wechatSession,
    wechatModel,
    work.id,
    revisionNumber,
    setPrefs,
    onShowHistory,
  ]);
  const baseModel = models.get(platform) ?? null;
  const model = useMemo(
    () =>
      baseModel !== null && layoutOn
        ? { ...baseModel, wechatHtml: article.preview.html }
        : baseModel,
    [baseModel, layoutOn, article.preview.html],
  );

  // Follow: when the caret's block changes, the body screen scrolls to it.
  const lastBlock = useRef<number | null>(null);
  useEffect(() => {
    if (!prefs.follow || model === null) return;
    if (model.current === lastBlock.current) return;
    lastBlock.current = model.current;
    if (model.current !== null) setFollowTick((n) => n + 1);
  }, [model, prefs.follow]);

  const body = bodies.get(platform);

  const { state: choices } = useAiLibrary();
  const aiModel: AiModelChoice | null = currentModel(choices, 'suggestions');

  const actions = useMemo((): PhoneActions | null => {
    if (session === undefined || model === null) return null;
    const editSource = (start: number, end = start) => {
      onEditSource?.(start, end);
    };
    return {
      goEdit: (field) => {
        // v2: the fields are 適配's, and 發布 does not show them (QC-179).
        if (v2) frame.setMode(work.id, 'adapt');
        setPrefs({ screen: 'publish' });
        setFocus((f) => ({ field, n: (f?.n ?? 0) + 1 }));
      },
      editSource: (offset) => {
        editSource(offset);
      },
      markCut: () => {
        if (body === undefined) return;
        const at = cutSourceOffset(body);
        if (at !== null) editSource(at, at);
      },
      shorten: () => {
        if (model.body.limit !== null) onShorten?.(model.body.limit);
      },
    };
  }, [session, model, body, onEditSource, onShorten, setPrefs, v2, frame, work.id]);

  // v2 (M0 finding): the image limit the editor uses for this kind of work (imagesLimit).
  const overFor = useCallback(
    (p: Platform, m: PhoneModel) => overLimit(m, v2 ? imagesLimit(p, work.type) : m.images.limit),
    [v2, work.type],
  );
  const anyOver = [...models.entries()].some(([p, m]) => overFor(p, m));
  useEffect(() => {
    onOverLimit?.(anyOver);
  }, [anyOver, onOverLimit]);
  // v2: each platform's state for 發布快覽 and 發布's checklist; and a platform it asks for.
  useEffect(() => {
    if (!v2) return;
    frame.setPlatforms(
      work.id,
      list.map((p) => {
        const v = valuesOf(p);
        const done = v === null ? null : completionOf(p, v);
        const m = models.get(p);
        return {
          platform: p,
          filled: done?.filled ?? 0,
          total: done?.total ?? 0,
          over: m !== undefined && overFor(p, m),
          conflict: states.get(p)?.status === 'conflict',
          missing: done?.missing ?? [],
          ...(p === platform && checklist !== null
            ? {
                check: {
                  suggestion: checklist.counts.suggestion,
                  blocking: checklist.counts.blocking,
                },
              }
            : {}),
          overFields: v === null ? [] : FIELD_ORDER.filter((f) => overOf(p, v)[f] === true),
        };
      }),
    );
    frame.setCurrentPlatform(work.id, platform);
    frame.setLiveChecklist(work.id, platform, checklist);
  });
  const ask = v2 ? frame.ask(work.id) : null;
  const fieldAsk = v2 ? frame.fieldAsk(work.id) : null;
  const extractN = v2 ? frame.extractAsk(work.id) : 0;
  const extractAsk = useMemo(
    () => ({
      n: extractN,
      take: () => frame.takeExtract(work.id),
    }),
    [extractN, frame, work.id],
  );
  const answered = useRef(0);
  useEffect(() => {
    if (ask === null || ask.seq === answered.current) return;
    answered.current = ask.seq;
    if (list.includes(ask.platform)) setPlatform(ask.platform);
  }, [ask, list]);
  const fieldAnswered = useRef(0);
  useEffect(() => {
    if (fieldAsk === null || fieldAsk.seq === fieldAnswered.current) return;
    fieldAnswered.current = fieldAsk.seq;
    if (list.includes(fieldAsk.platform)) setPlatform(fieldAsk.platform);
    setFocus((old) => ({ field: fieldAsk.field, n: (old?.n ?? 0) + 1 }));
  }, [fieldAsk, list]);

  // 發布資料: what each platform shows now (pending first), for its cards and 套用到其他平台.
  const valuesOf = useCallback(
    (p: Platform): PublishValues | null => {
      const s = states.get(p);
      if (s === undefined) return null;
      return publishValues(
        s,
        source,
        workCoverAssetId,
        work.type === 'image',
        v2 && work.type === 'image' && p === 'xiaohongshu',
      );
    },
    [states, source, workCoverAssetId, work.type, v2],
  );
  const offline = eventStatus === 'reconnecting';

  // 發布檢查 (v2 發布, V-06): the service's word on 公眾號's draft accounts, the rest live.
  const [accounts, setAccounts] = useState<readonly { name: string }[] | null>(null);
  useEffect(() => {
    if (!publishing || platform !== 'wechat_mp') return;
    let alive = true;
    client.variants
      .checklist(work.id, platform)
      .then((c) => {
        if (!alive) return;
        const a = c.items.find((i) => i.id === 'account');
        setAccounts(
          a === undefined ? null : a.code === 'account_ready' ? [{ name: a.name ?? '' }] : [],
        );
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [client, work.id, publishing, platform]);
  const checklist = useMemo((): PublishChecklist | null => {
    if (!publishing) return null;
    const v = valuesOf(platform);
    const b = bodies.get(platform);
    if (v === null || b === undefined) return null;
    return publishChecklist(
      platform,
      {
        title: v.title,
        summary: v.summary,
        tags: v.tags,
        cover: v.shown,
        body: b.derived.text,
        images: (models.get(platform)?.images.value ?? []).map((i) => i.id),
      },
      { workType: work.type, accounts: platform === 'wechat_mp' ? accounts : null },
    );
  }, [publishing, valuesOf, platform, bodies, models, work.type, accounts]);
  const planButtonId = `v2-fix-${work.id}`;
  // 適配's AI (QC-268; 發布's checklist uses it too): one for the panel, so the tabs, the form and the AI inspector agree.
  const myRows = own?.writable === true ? ownRows(own) : [];
  const headSlot = useSlot(creating ? ownSlotId(work.id, 'head') : null);
  const ownHead = useRef<HTMLElement | null>(null);
  useEffect(() => {
    ownHead.current = headSlot;
  }, [headSlot]);
  const extractSession = ai?.extract ?? null;
  useEffect(() => {
    if (!v2 || extractSession === null) return;
    frame.setOwnEdited(work.id, (field) => {
      extractSession.forgetOwn(field);
    });
    return () => {
      frame.setOwnEdited(work.id, null);
    };
  }, [v2, extractSession, frame, work.id]);
  const [idle] = useState(() => new ExtractSession(client, work.id, new AiProviders(client)));
  const fill = useFill(
    !v2 || ai === null || sessions === null
      ? null
      : {
          client,
          workId: work.id,
          workType: work.type,
          platforms: list,
          platform,
          valuesOf,
          marksOf: (p) => states.get(p)?.view.field_marks ?? {},
          revisionOf: (p) => sessions.get(p)?.snapshot.view.revision ?? 0,
          hasPictures:
            work.type === 'video'
              ? videoAssetId !== null
              : (model?.images.value.length ?? 0) > 0 || workCoverAssetId !== null,
          extract: ai.extract,
          model: aiModel,
          offline,
          save: async () => {
            const open = [...sessions.values()];
            await Promise.all(open.map((s) => s.saveAll()));
            if (open.some((s) => s.hasPending())) throw new NotSaved();
            return (await saveWork?.()) ?? null;
          },
          refresh: () => {
            for (const s of sessions.values()) void s.refresh();
          },
          ...(onOwn === undefined
            ? onDescription === undefined
              ? {}
              : {
                  writeOwn: (_: WorkTextField, text: string) => {
                    onDescription(text);
                  },
                }
            : { writeOwn: onOwn }),
          ...(creating
            ? {
                creating: {
                  rows: myRows,
                  ...(onPickCover === undefined ? {} : { pickCover: onPickCover }),
                },
              }
            : {}),
          onOpenSettings: () => {
            onOpenSettings?.();
          },
          onNotice,
          place: creating ? ownHead : panelRef,
          asked: extractAsk,
          active: across,
          ...(publishing
            ? {
                checklist: {
                  ready: slots.checks !== null,
                  show: () => {
                    side.show('ai');
                  },
                  button: () => document.getElementById(planButtonId),
                },
              }
            : {}),
        },
    ai?.extract ?? idle,
  );
  // 創作 in front while the platforms are filled: the mode bar says how far it is.
  const fillingText = creating && fill !== null ? fillProgress(fill.run) : null;
  const stopFill = extractSession;
  useEffect(() => {
    if (!v2) return;
    frame.setFilling(
      work.id,
      fillingText === null
        ? null
        : {
            text: fillingText,
            stop: () => {
              void stopFill?.stop();
            },
          },
    );
  }, [v2, fillingText, frame, work.id, stopFill]);
  const now = v2 ? valuesOf(platform) : null;
  const nowMarks = states.get(platform)?.view.field_marks;
  // The video's AI tab sits beside this panel: it shortens, takes back and shows 已用 through this.
  const adaptAi =
    fill === null || now === null || creating
      ? null
      : {
          platform,
          off: fill.off || fill.busy,
          busy: fill.running || fill.busy,
          title: { text: now.title, ai: nowMarks?.title === 'ai' },
          summary: { text: now.summary ?? '', ai: nowMarks?.summary === 'ai' },
          frame: now.shown !== null && 'time_seconds' in now.shown ? now.shown.time_seconds : null,
        };
  const adaptKey = JSON.stringify(adaptAi);
  const toAi = useRef<{ adaptAi: typeof adaptAi; fill: typeof fill; refresh: () => void }>({
    adaptAi,
    fill,
    refresh: () => undefined,
  });
  useEffect(() => {
    toAi.current = {
      adaptAi,
      fill,
      refresh: () => {
        for (const s of sessions?.values() ?? []) void s.refresh();
      },
    };
  });
  const adaptUndo = useCallback(
    (field: PublishField) => {
      const revision = statesRef.current.get(platform)?.view.revision ?? 0;
      void ai?.extract.undoField(platform, field, revision).then((r) => {
        if (r !== 'done') onNotice(t('publish.undoKept'));
        toAi.current.refresh();
      });
    },
    [ai, platform, onNotice],
  );
  useEffect(() => {
    const { adaptAi: value } = toAi.current;
    frame.setAdaptAi(
      work.id,
      value === null
        ? null
        : {
            ...value,
            shorten: (field, text, anchor, label) => {
              const row = toAi.current.fill?.rowOf(field) ?? null;
              if (row !== null) toAi.current.fill?.press(row, 'main', anchor, label, text);
            },
            undo: adaptUndo,
          },
    );
  }, [adaptKey, frame, work.id, adaptUndo]);
  // The check chip: to the list in the side panel, once it is there.
  const [seek, setSeek] = useState(false);
  const checksIn = slots.checks;
  useEffect(() => {
    if (!seek || checksIn === null) return;
    const id = requestAnimationFrame(() => {
      setSeek(false);
      checksIn.scrollTop = 0;
      checksIn.querySelector<HTMLElement>('.pcheck')?.focus();
    });
    return () => {
      cancelAnimationFrame(id);
    };
  }, [seek, checksIn]);
  // The text without the title heading: nothing to fill from.
  const bodyEmpty = body !== undefined && body.phone.length === 0;

  // Tab keys and ARIA are UI SDK's Tabs (QC-124); the phone below shows the chosen platform.
  const tabSet = (
    <Tabs
      className="pv-tabset"
      value={platform}
      loop
      onValueChange={(next) => {
        if (next === null) return;
        setPlatform(next);
      }}
    >
      <TabsList className="pv-tabs" aria-label={t('library.platform')}>
        {/* v2 (QC-182 G1): the chosen platform's background slides to the next one. */}
        {v2 && <TabsIndicator className="pv-ind" />}
        {list.map((p) => {
          const m = models.get(p);
          const warn = m !== undefined && overFor(p, m);
          const bad = states.get(p)?.status === 'conflict';
          // 發布資料 completeness (QC-138): ✓ when full, n/total with an amber dot, red when over.
          const v = valuesOf(p);
          const done = v === null ? null : completionOf(p, v);
          const full = done !== null && done.filled === done.total;
          const label =
            done === null ? '' : t('publish.tabDone', { filled: done.filled, total: done.total });
          if (across) {
            // v2 適配 and 發布 (V-03, V-06): each platform says how far its fields are, in words.
            const empty = done !== null && done.filled === 0;
            const gaps = v !== null ? gapsOf(p, v) : null;
            const filling = isFilling(fill?.run, p);
            const state =
              done === null
                ? ''
                : filling
                  ? t('fill.tabRunning')
                  : gaps !== null
                    ? gapsLabel(p, gaps)
                    : full
                      ? t('workV2.allFilled')
                      : empty
                        ? t('workV2.notFilled')
                        : t('workV2.adaptFilled', { filled: done.filled, total: done.total });
            return (
              <TabsTab
                key={p}
                value={p}
                id={`pv-tab-${work.id}-${p}`}
                className="pv-tab pv-tab2"
                data-state={
                  filling
                    ? 'run'
                    : gaps !== null
                      ? gaps.length === 0
                        ? 'full'
                        : 'todo'
                      : full
                        ? 'full'
                        : empty
                          ? 'empty'
                          : 'todo'
                }
                title={gaps === null ? undefined : gapsDetail(p, gaps)}
              >
                {/* QC-222: clean 16 px platform icon without protruding status sub-badge; state text & alert mark convey status. */}
                <PlatformIcon platform={p} size={16} />
                <span className="pv-tab2__name">{shortName(p)}</span>
                {filling && <span className="spin fill-spin" aria-hidden="true" />}
                <span key={state} className="pv-tab2__state num">
                  {gaps?.length === 0 && !filling && <Icon name="check" size={12} />}
                  {state}
                </span>
                {/* The words name a field that is over; the mark stays for the rest (the text, the images). */}
                {warn && gaps?.some((g) => g.kind === 'over') !== true && (
                  <span
                    className="pv-tab__mark pv-tab__mark--over"
                    role="img"
                    aria-label={t('library.overLimit')}
                  >
                    <Icon name="alertCircle" size={12} />
                  </span>
                )}
                {bad && (
                  <span
                    className="pv-tab__mark pv-tab__mark--conflict"
                    role="img"
                    aria-label={t('library.versionConflict')}
                  >
                    <Icon name="xCircle" size={12} />
                  </span>
                )}
              </TabsTab>
            );
          }
          return (
            <TabsTab
              key={p}
              value={p}
              id={`pv-tab-${work.id}-${p}`}
              className="pv-tab"
              title={`${shortName(p)} · ${label}${warn ? ` · ${t('library.overLimit')}` : ''}`}
            >
              <PlatformIcon platform={p} size={14} />
              {shortName(p)}
              {done !== null &&
                (full ? (
                  <span className="pv-tab__full" role="img" aria-label={label}>
                    <Icon name="check" size={11} />
                  </span>
                ) : (
                  <span className="pv-tab__done num" aria-label={label}>
                    {`${String(done.filled)}/${String(done.total)}`}
                  </span>
                ))}
              {v2 ? (
                // v2 (M0 finding): over a limit and a version conflict are each an icon of their own.
                <>
                  {warn && (
                    <span
                      className="pv-tab__mark pv-tab__mark--over"
                      role="img"
                      aria-label={t('library.overLimit')}
                    >
                      <Icon name="alertCircle" size={12} />
                    </span>
                  )}
                  {bad && (
                    <span
                      className="pv-tab__mark pv-tab__mark--conflict"
                      role="img"
                      aria-label={t('library.versionConflict')}
                    >
                      <Icon name="xCircle" size={12} />
                    </span>
                  )}
                </>
              ) : (
                <>
                  {warn ? (
                    <span className="pv-tab__warn" aria-label={t('library.overLimit')} role="img" />
                  ) : (
                    done !== null && !full && <span className="pv-tab__todo" aria-hidden="true" />
                  )}
                  {bad && (
                    <span
                      className="pv-tab__bad"
                      aria-label={t('library.versionConflict')}
                      role="img"
                    />
                  )}
                </>
              )}
            </TabsTab>
          );
        })}
      </TabsList>
    </Tabs>
  );

  return (
    <aside
      ref={panelRef}
      className="panel pv-split"
      aria-label={t('library.preview')}
      id="preview-panel"
      data-adapt={adapt && slots.tabs !== null ? '' : undefined}
      data-across={across && slots.tabs !== null ? '' : undefined}
    >
      <div className="pv-split__head">
        {across && slots.tabs !== null ? createPortal(tabSet, slots.tabs) : tabSet}
        {/* v2: 跟隨 belongs to 正文 (board V-06), the only screen it acts on; across the work it
            sits in the screen bar instead (QC-161 M5), so this row is not drawn. */}
        {(!v2 || (screen === 'body' && !across)) && (
          <div className="pv-split__tools">
            <button
              type="button"
              className="pv-follow"
              aria-pressed={prefs.follow}
              title={t('previewPanel.followHint')}
              onClick={() => {
                setPrefs({ follow: !prefs.follow });
              }}
            >
              <Icon name="follow" size={14} />
              {t('previewPanel.follow')}
            </button>
          </div>
        )}
      </div>
      {failed ? (
        <div className="pv-split__body">
          <div className="state-card" role="alert">
            <Icon name="offline" size={28} />
            <span className="state-card__title">{t('library.previewLoadFailed')}</span>
          </div>
        </div>
      ) : model === null ||
        actions === null ||
        state === null ||
        ai === null ||
        sessions === null ||
        session === undefined ? (
        <div className="pv-split__body" aria-busy="true" />
      ) : (
        <div className="pv-split__body">
          {state.view.body_source === 'legacy_override' && (
            <div className="banner banner--warn pv-legacy" role="status">
              <Icon name="alert" />
              <span className="banner__text">{t('previewPanel.legacyBody')}</span>
              <button
                type="button"
                className="btn btn--small"
                onClick={() => {
                  void client.variants
                    .patch(work.id, platform, { base_revision: state.view.revision, body: null })
                    .then(() => session.refresh())
                    .catch(() => {
                      onNotice(t('library.actionFailed'));
                    });
                }}
              >
                {t('previewPanel.followSource')}
              </button>
            </div>
          )}
          {state.conflict !== null && (
            <ConflictBanner platform={platform} state={state} session={session} />
          )}
          {state.status === 'error' && (
            <div className="banner banner--bad pv-legacy" role="alert">
              <Icon name="alert" />
              <span className="banner__text">{state.errorMessage ?? t('library.saveFailed')}</span>
              <button
                type="button"
                className="btn btn--small"
                onClick={() => {
                  session.retry();
                }}
              >
                {t('common.retry')}
              </button>
            </div>
          )}
          {/* 發布 (QC-215): the delivery's progress, result and images still to add, above the preview. */}
          {publishing && !layoutOn && <div ref={setDeliverStatus} className="v2-deliver__status" />}
          <PreviewStage
            key={platform}
            model={model}
            actions={actions}
            screen={screen}
            {...(screens === undefined ? {} : { screens })}
            onScreen={(s: Screen) => {
              setPrefs({ screen: s });
            }}
            zoom={prefs.zoom}
            onZoom={(z) => {
              setPrefs({ zoom: z });
            }}
            publishTools={
              // v2: AI 補齊 is in 適配's own toolbar (QC-268).
              v2 ? null : (
                <ExtractTools
                  extract={ai.extract}
                  platform={platform}
                  model={aiModel}
                  bodyChars={charCount(source.text)}
                  disabled={offline || bodyEmpty}
                />
              )
            }
            publish={
              <PublishData
                client={client}
                work={work}
                platform={platform}
                platforms={list}
                session={session}
                state={state}
                states={states}
                sessions={sessions}
                valuesOf={valuesOf}
                sourceTitle={source.title}
                bodyEmpty={bodyEmpty}
                images={model.images.value}
                workCoverAssetId={workCoverAssetId}
                videoAssetId={videoAssetId}
                extract={ai.extract}
                suggest={ai.suggest}
                covers={ai.covers}
                extraTitles={extraTitles}
                model={aiModel}
                offline={offline}
                onOpenSettings={() => {
                  onOpenSettings?.();
                }}
                onShowFeed={() => {
                  setPrefs({ screen: 'feed' });
                }}
                focus={focus}
                onNotice={onNotice}
                {...(v2
                  ? {
                      onSync: (field: PublishField) => {
                        setSync({ field });
                      },
                      onFocusField: (f) => {
                        frame.setFocusedField(work.id, f);
                      },
                      onToggleSource: () => {
                        frame.setReferenceOpen(work.id, !frame.referenceOpen(work.id));
                      },
                      sourceOpen: frame.referenceOpen(work.id),
                      bodyChars: charCount(source.text),
                      fill: adapt ? fill : null,
                      ...(onDescription === undefined ? {} : { onDescription }),
                      ...(onTellAi === undefined ? {} : { onTellAi }),
                      tools: adapt ? (
                        <AdaptActions
                          fill={fill}
                          syncOff={offline}
                          onSync={() => {
                            setSync({});
                          }}
                        />
                      ) : undefined,
                      notices:
                        synced !== null && synced.from === platform ? (
                          <SyncNotice
                            key={synced.results.map((r) => r.written_revision ?? 0).join(',')}
                            client={client}
                            workId={work.id}
                            results={synced.results}
                            states={states}
                            sessions={sessions}
                            onNotice={onNotice}
                            onClose={() => {
                              setSynced(null);
                            }}
                          />
                        ) : null,
                    }
                  : {})}
              />
            }
            {...(across && (screen === 'body' || (publishing && layoutOn))
              ? {
                  phoneTools: (
                    <>
                      {screen === 'body' && (
                        <button
                          type="button"
                          className="pv-follow"
                          aria-pressed={prefs.follow}
                          title={t('previewPanel.followHint')}
                          onClick={() => {
                            setPrefs({ follow: !prefs.follow });
                          }}
                        >
                          <Icon name="follow" size={14} />
                          {t('previewPanel.follow')}
                        </button>
                      )}
                      {publishing && layoutOn && (
                        <div ref={setThemeSlot} className="wx-theme-slot wx-theme-slot--inline" />
                      )}
                    </>
                  ),
                }
              : {})}
            {...(publishing && checklist !== null
              ? {
                  checkChip: (
                    <CheckChip
                      rows={now === null ? [] : checkRows(checklist, now, work.type)}
                      onCheck={() => {
                        side.show('ai');
                        setSeek(true);
                      }}
                    />
                  ),
                }
              : {})}
            followTick={followTick}
            follow={prefs.follow}
            {...(layoutOn
              ? publishing
                ? {
                    sideCard: <div ref={setDeliverStatus} className="v2-wx-slot" />,
                    hideSimNote: true,
                  }
                : {
                    bodyBar: (
                      <WechatLayout
                        article={article}
                        draft={draftOptions}
                        title={source.title}
                        external={work.storage_mode === 'external'}
                        serviceUp={eventStatus !== 'reconnecting'}
                      />
                    ),
                    bodyNote: t('wechatLayout.previewIsPaste'),
                  }
              : {})}
          />
        </div>
      )}
      {/* v2 發布 (V-06): the 公眾號 layout stays mounted across 刷到時 and 正文, so its
          deliveries and their state live as long as 發布 does. */}
      {publishing && layoutOn && (
        <WechatLayout
          article={article}
          draft={draftOptions}
          title={source.title}
          external={work.storage_mode === 'external'}
          serviceUp={eventStatus !== 'reconnecting'}
          slots={{ theme: themeSlot, actions: null, status: deliverStatus }}
          onBackToAdapt={() => {
            frame.setMode(work.id, 'adapt');
          }}
        />
      )}
      {publishing &&
        !layoutOn &&
        slots.deliver !== null &&
        createPortal(
          <span className="v2-deliver__none">{t('workV2.deliverPreviewOnly')}</span>,
          slots.deliver,
        )}
      {publishing &&
        checklist !== null &&
        slots.checks !== null &&
        fill !== null &&
        now !== null &&
        createPortal(
          <PublishCheck
            platform={platform}
            check={checklist}
            fill={fill}
            values={now}
            marksOf={(p) => states.get(p)?.view.field_marks ?? {}}
            workType={work.type}
            videoAssetId={videoAssetId}
            planButtonId={planButtonId}
            onGo={(field) => {
              if (field === null) {
                frame.setMode(work.id, 'create');
                return;
              }
              frame.setMode(work.id, 'adapt');
              setFocus((old) => ({ field, n: (old?.n ?? 0) + 1 }));
            }}
            onUndo={(field) => {
              if (field === 'summary' && now.description !== undefined) fill.undoOwn('description');
              else adaptUndo(field);
            }}
            onConnect={() => {
              onOpenSettings?.();
            }}
          />,
          slots.checks,
        )}
      {creating && fill !== null && myRows.length > 0 && (
        <OwnFields
          workId={work.id}
          workType={work.type}
          fill={fill}
          rows={myRows}
          marksOf={(p) => states.get(p)?.view.field_marks ?? {}}
          onGo={(row) => onOwnGap?.(row.field)}
          {...(onTellAi === undefined
            ? {}
            : {
                onTellAi: () => {
                  side.show('ai');
                },
              })}
        />
      )}
      {sync !== null && sessions !== null && (
        <SyncDialog
          client={client}
          workId={work.id}
          from={platform}
          platforms={list}
          states={states}
          sessions={sessions}
          valuesOf={valuesOf}
          {...(sync.field === undefined ? {} : { field: sync.field })}
          onDone={(results) => {
            setSync(null);
            setSynced({ from: platform, results });
          }}
          onClose={() => {
            setSync(null);
          }}
        />
      )}
    </aside>
  );
}

/** Every session's state, re-rendering when any changes (for the tab dots). */
function useSessions(
  sessions: ReadonlyMap<Platform, OverrideSession> | null,
): ReadonlyMap<Platform, OverrideState> {
  const subscribe = useCallback(
    (cb: () => void) => {
      if (sessions === null) return () => undefined;
      const offs = [...sessions.values()].map((s) => s.subscribe(cb));
      return () => {
        for (const off of offs) off();
      };
    },
    [sessions],
  );
  const cache = useRef<{
    key: readonly OverrideState[];
    value: Map<Platform, OverrideState>;
  } | null>(null);
  const get = () => {
    if (sessions === null) return EMPTY;
    const now = [...sessions.values()].map((s) => s.snapshot);
    const prev = cache.current;
    if (prev !== null && prev.key.length === now.length && prev.key.every((s, i) => s === now[i])) {
      return prev.value;
    }
    const value = new Map(now.map((s) => [s.platform, s]));
    cache.current = { key: now, value };
    return value;
  };
  return useSyncExternalStore(subscribe, get);
}
const EMPTY: ReadonlyMap<Platform, OverrideState> = new Map();

/** What a platform's 發布資料 cards show (QC-138): its overrides, pending first, else the work's. */
function publishValues(
  state: OverrideState,
  source: PreviewSource,
  workCover: string | null,
  imageWork: boolean,
  ownText: boolean,
): PublishValues {
  const { view, pending } = state;
  const own = (f: OverrideField) => isOwn(state, f);
  const cover = 'cover' in pending ? (pending.cover ?? null) : view.cover;
  const ownCover = own('cover') ? cover : null;
  // A 貼圖 without a cover of its own shows its first image (in the platform's order).
  const images = 'images' in pending && pending.images != null ? pending.images : view.images;
  const first = imageWork ? (images[0] ?? null) : null;
  const shownCover = ownCover ?? view.cover;
  const shown = coverUrl(shownCover, workCover);
  return {
    title: own('title') ? (pending.title ?? view.title) : source.title,
    summary: 'summary' in pending ? (pending.summary ?? null) : view.summary,
    tags: own('tags') ? (pending.tags ?? view.tags) : source.tags,
    cover: ownCover,
    shown: shownCover,
    coverUrl:
      ownCover === null && first !== null && workCover === null ? thumbnailUrl(first) : shown,
    ...(ownText ? { description: source.text } : {}),
  };
}

const FIELD_ORDER: readonly PublishField[] = ['title', 'summary', 'tags', 'cover'];

const FIELD_KEY = {
  title: 'previewPanel.fieldTitle',
  cover: 'previewPanel.fieldCover',
  images: 'previewPanel.fieldImages',
  tags: 'previewPanel.fieldTags',
  summary: 'publish.summaryOrDescription',
} as const;

/** A 409: 另一處改了這個平台的{欄位}, with 保留我的／使用對方的 (above every screen). */
function ConflictBanner({
  platform,
  state,
  session,
}: {
  platform: Platform;
  state: OverrideState;
  session: OverrideSession;
}) {
  const fields = state.conflict?.fields ?? [];
  const what = fields.map((f) => t(FIELD_KEY[f])).join(t('previewPanel.listSeparator'));
  return (
    <div className="banner banner--warn pv-legacy pv-conflict" role="alert">
      <Icon name="alert" />
      <span className="banner__text">
        <b>{t('previewPanel.conflict', { platform: shortName(platform), field: what })}</b>
        {fields.includes('title') && state.conflict !== null && (
          <span className="pv-conflict__cmp">
            {`${t('previewPanel.mine')}：${state.pending.title ?? t('previewPanel.following')} · ${t('previewPanel.theirs')}：${state.conflict.theirs.title}`}
          </span>
        )}
      </span>
      <button
        type="button"
        className="btn btn--small"
        onClick={() => {
          session.useTheirs();
        }}
      >
        {t('previewPanel.useTheirs')}
      </button>
      <button
        type="button"
        className="btn btn--primary btn--small"
        onClick={() => {
          void session.keepMine();
        }}
      >
        {t('previewPanel.keepMine')}
      </button>
    </div>
  );
}

/**
 * 適配's actions in its toolbar: AI 補齊 (QC-268; 停止 while it runs) and 同步到其他平台, an
 * adaptive toolbar (DESIGN.md 「自適應收合」): nothing folds while they fit; then 同步 gives up
 * its name, then AI 補齊, then 同步 and then AI move into 「更多」.
 */
function AdaptActions({
  fill,
  syncOff,
  onSync,
}: {
  fill: Fill | null;
  syncOff: boolean;
  onSync: () => void;
}) {
  return (
    <>
      <AdaptiveToolbar
        natural
        className="v2-adapt-acts"
        label={t('workV2.adaptActions')}
        groups={[
          {
            id: 'adapt',
            items: [
              ...(fill === null
                ? []
                : [
                    fill.running
                      ? {
                          id: 'stop',
                          label: t('publish.stop'),
                          icon: 'close' as const,
                          variant: 'secondary' as const,
                          iconRank: 2,
                          moreRank: 2,
                          onSelect: fill.stop,
                        }
                      : {
                          id: 'fill',
                          label:
                            fill.count > 0
                              ? t('fill.planButton', { count: fill.count })
                              : t('fill.planButtonNone'),
                          icon: 'spark' as const,
                          variant: 'ai' as const,
                          title: t('fill.planTip'),
                          keyshortcuts: 'Alt+Meta+E',
                          disabled: fill.off || fill.busy || !fill.any,
                          iconRank: 2,
                          moreRank: 2,
                          onSelect: fill.open,
                        },
                  ]),
              {
                id: 'sync',
                label: t('workV2.adaptSync'),
                icon: 'sync',
                variant: 'secondary',
                disabled: syncOff,
                iconRank: 1,
                moreRank: 1,
                onSelect: onSync,
              },
            ],
          },
        ]}
      />
      {fill?.popover}
    </>
  );
}
