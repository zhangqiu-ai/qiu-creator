import {
  cropAround,
  coverRatio,
  defaultWechatMasterCrops,
  imagesLimit,
  PLATFORM_COVER_RATIOS,
  type AssetRecord,
  type CoverCrop,
  type Platform,
  type VariantCover,
} from '@qiu-creator/contracts';
import {
  ImageCropper,
  ImageCropperHandle,
  ImageCropperImage,
  ImageCropperSelection,
  ImageCropperViewport,
} from '@ui-sdk/react/image-cropper';
import { Radio, RadioGroup } from '@ui-sdk/react/radio';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { assetMediaUrl, thumbnailUrl } from '../../shared/bridge.js';
import { costUnknownWithin } from '../ai-images.js';
import { AI_BLOCK_LABEL, FAILURE_LABEL } from '../ai-session.js';
import { displayName } from '../asset-session.js';
import { chooseModel, useCostConfirm } from '../AiImageTab.js';
import { FrameGrabber } from '../frames.js';
import { formatDateTime, t } from '../i18n.js';
import { Icon } from '../Icon.js';
import { coverPromptFrom, filterPast, pastChoices, type PastFilter } from '../preview-cover.js';
import { TechnicalDetails } from '../TechnicalDetails.js';
import { uploadFile } from '../upload-wait.js';
import { frameTimes } from '../video-work.js';
import { isV2 } from '../shell.js';
import { PlatformIcon } from '@qiu-creator/platform-icons';
import { FieldFoot, platformName, useStore, type PublishDataProps } from './PublishData.js';
import type { PublishValues } from './publish-model.js';

/**
 * 封面 card of 發布資料 (QC-138, PT-20261129-003): the picture with this
 * platform's crop box drawn on it (drag to move, a corner to resize; arrow
 * keys too), 公眾號 with a second 1:1 box, and where the picture comes from:
 * 正文圖片, AI 生成 (the covers made for this work before, QC-139, and 生成新的…
 * after the cost), 上傳 and 素材庫. A 貼圖's cover is its first image, so
 * picking one moves it first; a video's is one of its frames. The picture
 * file is never cut: only the crop is stored.
 */

type Source = 'body' | 'ai' | 'upload' | 'library';

/**
 * Pixel size of a picture once it loads (null until then, or when it fails).
 * The same object on every render while the picture stays: CropBox derives
 * its crop from it in a memo and an effect, and a new object each time would
 * set that crop again on every render, for ever (QC-161).
 */
function useImageSize(src: string | null): { width: number; height: number } | null {
  const [size, setSize] = useState<{ src: string; width: number; height: number } | null>(null);
  useEffect(() => {
    if (src === null) return;
    let alive = true;
    const img = new Image();
    img.onload = () => {
      if (alive) setSize({ src, width: img.naturalWidth, height: img.naturalHeight });
    };
    img.src = src;
    return () => {
      alive = false;
    };
  }, [src]);
  return size !== null && size.src === src ? size : null;
}

const round = (n: number) => Math.round(n * 10_000) / 10_000;

/** Default crop box for a picture when no explicit crop is saved yet. */
export function resolveDefaultCrop(
  width: number,
  height: number,
  ratio: number,
  wechatWindow?: 'main' | 'square',
): CoverCrop {
  if (wechatWindow === 'main') return defaultWechatMasterCrops(width, height).crop;
  if (wechatWindow === 'square') return defaultWechatMasterCrops(width, height).crop_square;
  return cropAround(width, height, ratio);
}

/**
 * One crop box on the picture. The crop is kept as fractions of the picture
 * (what the platform version stores); absent means the largest box centred
 * (or left 2.35:1 / right 1:1 on a ~3.35:1 WeChat master), as the service
 * reads it. Moving and resizing are UI SDK's ImageCropper.
 */
function CropBox({
  src,
  ratio,
  crop,
  wechatWindow,
  label,
  className,
  disabled,
  onCommit,
}: {
  src: string;
  ratio: number;
  crop: CoverCrop | undefined;
  wechatWindow?: 'main' | 'square';
  label: string;
  className?: string;
  disabled: boolean;
  onCommit: (crop: CoverCrop) => void;
}) {
  const size = useImageSize(src);
  const fromFractions = useMemo(() => {
    if (size === null) return null;
    const c = crop ?? resolveDefaultCrop(size.width, size.height, ratio, wechatWindow);
    return {
      x: c.x * size.width,
      y: c.y * size.height,
      width: c.w * size.width,
      height: c.h * size.height,
    };
  }, [size, crop, ratio, wechatWindow]);
  const [px, setPx] = useState(fromFractions);
  useEffect(() => {
    setPx(fromFractions);
  }, [fromFractions]);
  if (size === null || px === null)
    return <div className={`pd-crop pd-crop--loading ${className ?? ''}`} aria-busy="true" />;
  return (
    <ImageCropper
      className={`pd-crop ${className ?? ''}`}
      aria-label={label}
      src={src}
      aspectRatio={ratio}
      crop={px}
      disabled={disabled}
      minWidth={Math.round(size.width / 10)}
      minHeight={Math.round(size.height / 10)}
      onCropChange={(next) => {
        setPx({ x: next.x, y: next.y, width: next.width, height: next.height });
      }}
      onCropCommit={(next, details) => {
        if (details.reason === 'image-load') return;
        const w = Math.min(next.width / size.width, 1);
        const h = Math.min(next.height / size.height, 1);
        onCommit({
          x: round(Math.min(Math.max(next.x / size.width, 0), 1 - w)),
          y: round(Math.min(Math.max(next.y / size.height, 0), 1 - h)),
          w: round(w),
          h: round(h),
        });
      }}
    >
      <ImageCropperViewport className="pd-crop__view">
        <ImageCropperImage alt="" />
        <ImageCropperSelection
          className="pd-crop__sel"
          aria-label={t('publish.cropArea')}
          aria-roledescription={t('publish.cropAreaRole')}
        />
        <ImageCropperHandle
          className="pd-crop__handle"
          position="se"
          aria-label={t('publish.cropCorner')}
          aria-roledescription={t('publish.cropHandleRole')}
        />
      </ImageCropperViewport>
    </ImageCropper>
  );
}

/** Display ratio label for the main crop box (`2.35:1` on 公眾號, even though AI generates a `3.35:1` dual-window master). */
export function mainCropRatioLabel(platform: Platform): string {
  return platform === 'wechat_mp' ? '2.35:1' : PLATFORM_COVER_RATIOS[platform];
}

function ratioLabel(platform: Platform): string {
  const r = mainCropRatioLabel(platform);
  return platform === 'wechat_mp' ? `${r} ＋ 1:1` : r;
}

function timeLabel(at: number): string {
  const m = Math.floor(at / 60);
  const s = (at % 60).toFixed(1).padStart(4, '0');
  return `${String(m).padStart(2, '0')}:${s}`;
}

export function CoverCard(
  props: PublishDataProps & {
    values: PublishValues;
    chip: ReactNode;
    retry: boolean;
    aiOff: boolean;
    noImage: boolean;
    onApply: () => void;
  },
) {
  const {
    client,
    work,
    platform,
    session,
    values,
    images,
    workCoverAssetId,
    videoAssetId,
    extract,
    chip,
    retry,
    aiOff,
    noImage,
    onNotice,
  } = props;
  const [source, setSource] = useState<Source>('body');
  const own = values.cover;
  // The picture the crop is drawn on: the one the platform shows, else the work's cover.
  const shown = values.shown;
  const assetId =
    shown !== null && 'asset_id' in shown
      ? shown.asset_id
      : shown === null
        ? workCoverAssetId
        : null;
  const frameAt = shown !== null && 'time_seconds' in shown ? shown.time_seconds : null;
  const picture = assetId === null ? null : thumbnailUrl(assetId);
  const ratio = coverRatio(platform);
  const imageWork = work.type === 'image';
  const videoWork = work.type === 'video' && videoAssetId !== null;
  const frames = useFrames(videoWork ? videoAssetId : null, client, frameAt);

  const setCover = (cover: VariantCover | null) => {
    session.edit({ cover });
    extract.forget(platform, 'cover');
  };
  const commitCrop = (key: 'crop' | 'crop_square', crop: CoverCrop) => {
    const base: VariantCover =
      shown ?? (assetId !== null ? { asset_id: assetId } : { time_seconds: frameAt ?? 0 });
    setCover({ ...base, [key]: crop });
  };
  const pick = (id: string) => {
    if (imageWork) {
      // A 貼圖's cover is its first image: picking one moves it first.
      const ids = images.map((i) => i.id);
      session.edit({ images: [id, ...ids.filter((x) => x !== id)], cover: null });
      extract.forget(platform, 'cover');
      return;
    }
    setCover({ asset_id: id });
  };

  const empty = picture === null && frameAt === null;
  // v2 (QC-268) 換一格／換一張: the work's next picture, round and round; no AI is asked.
  const order = useRef<string[]>([]);
  const ids = images.map((i) => i.id);
  const nextPicture = ((): (() => void) | undefined => {
    if (empty) return undefined;
    if (videoWork) {
      if (frames.times.length < 2) return undefined;
      const at = frames.times.find((x) => x > (frameAt ?? -1) + 0.05) ?? frames.times[0] ?? 0;
      return () => {
        setCover({ time_seconds: at });
      };
    }
    if (ids.length < 2) return undefined;
    return () => {
      const known = order.current;
      // Picking moves a 貼圖's image first: go on from the order it had before.
      if (known.length !== ids.length || ids.some((x) => !known.includes(x))) order.current = ids;
      const now = order.current.indexOf(imageWork ? (ids[0] ?? '') : (assetId ?? ''));
      const next = order.current[(now + 1) % order.current.length];
      if (next === undefined) return;
      if (!imageWork) pick(next);
      else {
        session.edit({ images: [next, ...order.current.filter((x) => x !== next)], cover: null });
        extract.forget(platform, 'cover');
      }
    };
  })();
  // A 貼圖's images count against the platform's limit (only a hint, QC-048).
  const imageCap = imagesLimit(platform, work.type);
  const imagesOver = imageCap !== null && images.length > imageCap;
  return (
    <section className="pd-card pd-cover" data-field="cover" aria-label={t('publish.cover')}>
      <div className="pd-card__head">
        <h3 className="pd-card__title">
          {isV2() && <Icon name="image" size={14} />}
          {t('publish.cover')}
        </h3>
        {!isV2() && chip}
        <span className="pd-card__grow" />
        {!isV2() && retry && (
          <button
            type="button"
            className="btn btn--ghost btn--small"
            disabled={props.offline}
            onClick={() => {
              void extract.start(platform, props.model, ['cover']);
            }}
          >
            <Icon name="retry" size={13} />
            {t('common.retry')}
          </button>
        )}
        <span className="pd-card__count num">
          {ratioLabel(platform)}
          {imageWork && images.length > 0 ? ` · ${t('publish.firstImage')}` : ''}
        </span>
        {imageWork && (
          <span className={imagesOver ? 'pd-card__count pd-over num' : 'pd-card__count num'}>
            {imageCap === null
              ? t('publish.imagesNoLimit', { count: images.length })
              : t('publish.imagesCount', { count: images.length, limit: imageCap })}
          </span>
        )}
      </div>

      {empty ? (
        <div className="pd-cover__empty" role="status">
          {work.type !== 'video' && (noImage || images.length === 0) ? (
            <>
              <span>{t(work.type === 'article' ? 'publish.noBodyImage' : 'publish.noCover')}</span>
              <span className="pd-cover__empty-acts">
                <button
                  type="button"
                  className="btn btn--small"
                  disabled={aiOff}
                  onClick={() => {
                    setSource('ai');
                  }}
                >
                  <Icon name="spark" size={13} />
                  {t('publish.aiGenerateEllipsis')}
                </button>
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={() => {
                    setSource('upload');
                  }}
                >
                  <Icon name="upload" size={13} />
                  {t('publish.upload')}
                </button>
              </span>
            </>
          ) : (
            <span>{t('publish.noCover')}</span>
          )}
        </div>
      ) : frameAt !== null ? (
        <figure className="pd-cover__frame">
          {(frames.urls[frameAt] ?? values.coverUrl) !== null && (
            <img src={frames.urls[frameAt] ?? values.coverUrl ?? ''} alt="" draggable={false} />
          )}
          <figcaption className="pd-cover__badge">
            <Icon name="video" size={12} />
            {t('publish.frameAt', { time: timeLabel(frameAt) })}
          </figcaption>
        </figure>
      ) : picture !== null ? (
        <div className={platform === 'wechat_mp' ? 'pd-crops pd-crops--two' : 'pd-crops'}>
          <figure className="pd-crops__main">
            <CropBox
              key={`${picture}-main`}
              src={picture}
              ratio={ratio}
              crop={shown?.crop}
              wechatWindow={platform === 'wechat_mp' ? 'main' : undefined}
              label={t('publish.cropBox', { ratio: mainCropRatioLabel(platform) })}
              disabled={false}
              onCommit={(c) => {
                commitCrop('crop', c);
              }}
            />
            <figcaption className="pd-hint">
              {platform === 'wechat_mp'
                ? t('publish.cropWechatMain')
                : t('publish.cropHint', { ratio: mainCropRatioLabel(platform) })}
            </figcaption>
          </figure>
          {platform === 'wechat_mp' && (
            <figure className="pd-crops__square">
              <CropBox
                key={`${picture}-square`}
                src={picture}
                ratio={1}
                crop={shown?.crop_square}
                wechatWindow="square"
                label={t('publish.cropBox', { ratio: '1:1' })}
                disabled={false}
                onCommit={(c) => {
                  commitCrop('crop_square', c);
                }}
              />
              <figcaption className="pd-hint">{t('publish.cropWechatSquare')}</figcaption>
            </figure>
          )}
        </div>
      ) : null}

      {/* Tab keys and ARIA are UI SDK's Tabs (QC-124). */}
      <Tabs
        className="pd-sources"
        value={source}
        onValueChange={(next) => {
          if (next !== null) setSource(next);
        }}
      >
        <TabsList className="seg pd-sources__tabs" aria-label={t('publish.coverSources')}>
          <TabsTab value="body">
            {work.type === 'video'
              ? t('publish.srcFrames')
              : imageWork
                ? t('publish.srcImages')
                : t('publish.srcBody')}
          </TabsTab>
          <TabsTab value="ai">
            <Icon name="spark" size={12} />
            {t('publish.srcAi')}
          </TabsTab>
          <TabsTab value="upload">{t('publish.srcUpload')}</TabsTab>
          <TabsTab value="library">{t('publish.srcLibrary')}</TabsTab>
        </TabsList>
        <TabsPanel value="body" className="pd-sources__panel">
          {videoWork ? (
            <>
              <span className="pd-sub">{t('publish.framesHint')}</span>
              <div className="pd-strip" role="group" aria-label={t('publish.srcFrames')}>
                {frames.times.map((at) => (
                  <button
                    key={at}
                    type="button"
                    className="pd-thumb"
                    aria-pressed={frameAt === at}
                    aria-label={t('publish.frameAt', { time: timeLabel(at) })}
                    onClick={() => {
                      setCover({ time_seconds: at });
                    }}
                  >
                    {frames.urls[at] !== undefined && (
                      <img src={frames.urls[at]} alt="" draggable={false} />
                    )}
                  </button>
                ))}
              </div>
            </>
          ) : images.length === 0 ? (
            // The empty cover above already says so.
            empty || work.type !== 'article' ? null : (
              <p className="pd-hint">{t('publish.noBodyImage')}</p>
            )
          ) : (
            <>
              <span className="pd-sub">
                {imageWork
                  ? t('publish.imageWorkHint')
                  : t('publish.fromBody', { count: images.length })}
              </span>
              <div className="pd-strip" role="group" aria-label={t('publish.srcBody')}>
                {images.map((img, i) => (
                  <button
                    key={img.id}
                    type="button"
                    className="pd-thumb"
                    aria-pressed={imageWork ? i === 0 && own === null : assetId === img.id}
                    aria-label={t('library.imageAt', { index: i + 1 })}
                    onClick={() => {
                      pick(img.id);
                    }}
                  >
                    <img src={img.url} alt="" draggable={false} />
                  </button>
                ))}
              </div>
            </>
          )}
        </TabsPanel>
        <TabsPanel value="ai" className="pd-sources__panel">
          <AiCovers
            {...props}
            current={assetId}
            aiOff={aiOff}
            onPick={(id) => {
              setCover({ asset_id: id });
            }}
          />
        </TabsPanel>
        <TabsPanel value="upload" className="pd-sources__panel">
          <UploadCover
            onUploaded={(a) => {
              setCover({ asset_id: a.id });
            }}
            onNotice={onNotice}
          />
        </TabsPanel>
        <TabsPanel value="library" className="pd-sources__panel">
          {source === 'library' && (
            <LibraryCovers
              {...props}
              current={assetId}
              onPick={(id) => {
                setCover({ asset_id: id });
              }}
            />
          )}
        </TabsPanel>
      </Tabs>

      {isV2() ? (
        // v2 (QC-268): AI's pick and the field's mark; 同步 opens the one dialog, with the cover chosen.
        <FieldFoot
          props={props}
          field="cover"
          mark={chip}
          {...(nextPicture === undefined ? {} : { next: nextPicture })}
          menu={
            <button type="button" className="link-btn pd-apply" onClick={props.onApply}>
              <Icon name="sync" size={13} />
              {t('workV2.syncField')}
            </button>
          }
        />
      ) : (
        <div className="pd-card__foot">
          <button type="button" className="link-btn pd-apply" onClick={props.onApply}>
            <Icon name="copy" size={13} />
            {t('publish.applyOthers')}
          </button>
        </div>
      )}
    </section>
  );
}

/** A video's frames for the strip: eight times across it, thumbnails as they are grabbed. */
function useFrames(
  videoId: string | null,
  client: PublishDataProps['client'],
  /** The cover's own time: AI and the video's suggestions pick others than the strip's. */
  chosen: number | null,
): { times: number[]; urls: Record<number, string> } {
  const [duration, setDuration] = useState(0);
  const [urls, setUrls] = useState<Record<number, string>>({});
  useEffect(() => {
    setDuration(0);
    if (videoId === null) return;
    let alive = true;
    client.assets
      .get(videoId)
      .then((a) => {
        if (alive) setDuration(a.duration ?? 0);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [client, videoId]);
  const times = useMemo(() => frameTimes(duration), [duration]);
  useEffect(() => {
    setUrls({});
    if (videoId === null || times.length === 0) return;
    const grabber = new FrameGrabber(assetMediaUrl(videoId));
    const run = { live: true };
    void (async () => {
      for (const at of times) {
        try {
          const url = await grabber.thumbnail(at);
          if (!run.live) return;
          setUrls((u) => ({ ...u, [at]: url }));
        } catch {
          return;
        }
      }
    })();
    return () => {
      run.live = false;
      grabber.dispose();
    };
  }, [videoId, times]);
  const [own, setOwn] = useState<{ at: number; url: string } | null>(null);
  useEffect(() => {
    setOwn(null);
    if (videoId === null || chosen === null || times.length === 0 || times.includes(chosen)) return;
    const grabber = new FrameGrabber(assetMediaUrl(videoId));
    const run = { live: true };
    grabber
      .thumbnail(chosen)
      .then((url) => {
        if (run.live) setOwn({ at: chosen, url });
      })
      .catch(() => undefined);
    return () => {
      run.live = false;
      grabber.dispose();
    };
  }, [videoId, chosen, times]);
  return { times, urls: own === null ? urls : { ...urls, [own.at]: own.url } };
}

/**
 * AI 生成: the covers made for this work before (QC-139), filtered by
 * platform and ratio, then 生成新的… — the cost first, four at this
 * platform's ratio, each in the library as soon as it is made.
 */
function AiCovers({
  work,
  platform,
  covers,
  values,
  current,
  aiOff,
  onPick,
  onNotice,
}: PublishDataProps & {
  values: PublishValues;
  current: string | null;
  aiOff: boolean;
  onPick: (assetId: string) => void;
}) {
  const s = useStore(covers);
  const [composing, setComposing] = useState(false);
  const [prompt, setPrompt] = useState(() => coverPromptFrom(values.title, values.summary ?? ''));
  const [model, setModel] = useState('');
  const [filter, setFilter] = useState<PastFilter | null>(null);
  const cost = useCostConfirm();
  useEffect(() => {
    void covers.loadPast();
  }, [covers]);
  useEffect(() => {
    if (model === '' || s.models?.some((m) => m.id === model) !== true)
      setModel(chooseModel(s.models));
  }, [s.models, model]);
  const mine = s.platform === platform;
  const generating = mine && s.phase === 'generating';
  const all = useMemo(
    () => filterPast(s.past ?? [], { platform: 'all', ratio: 'all' }, mine ? s.jobId : null),
    [s.past, mine, s.jobId],
  );
  const choices = useMemo(() => pastChoices(all), [all]);
  const shown: PastFilter = filter ?? {
    platform: choices.platforms.includes(platform) ? platform : 'all',
    ratio: 'all',
  };
  const list = filterPast(all, shown);
  const noModel = s.block === null && s.models !== null && s.models.length === 0;
  const unknownCost = s.estimate !== null && s.estimate.estimate.max_cost_usd === null;
  const generate = () => {
    if (model === '') return;
    void costUnknownWithin(covers.estimate(platform, model, prompt)).then(async (noPrice) => {
      if (!(await cost.confirm(model, noPrice || unknownCost))) return;
      await covers.generate(platform, model, prompt);
    });
  };
  const useCandidate = (index: number, assetId: string | null) => {
    if (assetId !== null) {
      onPick(assetId);
      return;
    }
    // An older service: the picked image goes into the library first.
    void covers.keep(index, work.current_revision_id).then((r) => {
      if (r.ok) onPick(r.assetId);
      else onNotice(r.reason === 'expired' ? t('ai.candidateExpired') : t('library.actionFailed'));
    });
  };
  const platformLabel = (p: Platform | 'work') =>
    p === 'work' ? t('ai.pastWorkCover') : platformName(p);
  return (
    <div className="pd-ai">
      {mine && (generating || s.candidates.length > 0) && (
        <ul className="pd-grid" aria-label={t('publish.newCovers')}>
          {generating
            ? Array.from({ length: s.pending }, (_, i) => (
                <li key={`sk-${String(i)}`}>
                  <div
                    className="pd-grid__cell pd-grid__cell--sk"
                    role="status"
                    aria-label={t('library.generatingCover')}
                  >
                    {i === 0 && <span className="spin" aria-hidden="true" />}
                  </div>
                </li>
              ))
            : s.candidates
                .filter((c) => c.fate === 'new' || c.fate === 'kept')
                .map((c) => (
                  <li key={`new-${String(c.index)}`}>
                    <button
                      type="button"
                      className="pd-grid__cell"
                      aria-pressed={c.assetId !== null && c.assetId === current}
                      aria-label={t('library.coverCandidate', { index: c.index + 1 })}
                      onClick={() => {
                        useCandidate(c.index, c.assetId);
                      }}
                    >
                      {c.src !== null && <img src={c.src} alt="" draggable={false} />}
                    </button>
                    <span className="pd-grid__meta">{t('publish.justMade')}</span>
                  </li>
                ))}
        </ul>
      )}
      {mine && s.phase === 'ready' && s.candidates.some((c) => c.assetId !== null) && (
        <p className="pd-saved" role="status">
          <Icon name="check" size={12} />
          {t('ai.imageSaved', { count: s.candidates.filter((c) => c.assetId !== null).length })}
        </p>
      )}
      {mine && s.phase === 'failed' && (
        <div className="banner banner--bad" role="alert">
          <Icon name="alert" />
          <span className="banner__text">
            {s.failure?.code == null
              ? (s.failure?.message ?? t('ai.generateFailed'))
              : FAILURE_LABEL[s.failure.code]}
          </span>
          <TechnicalDetails text={s.failure?.detail} />
        </div>
      )}
      {all.length > 0 && (
        <section className="pd-ai__past" aria-label={t('ai.pastCovers')}>
          <div className="pd-ai__filters">
            <span className="pd-sub">{t('ai.pastCovers')}</span>
            <span className="pd-card__grow" />
            {/* Arrow keys, the one tab stop and ARIA are UI SDK's RadioGroup (QC-124). */}
            <RadioGroup
              className="seg"
              aria-label={t('ai.pastPlatform')}
              value={shown.platform}
              loop
              onValueChange={(next) => {
                if (next !== null) setFilter({ ...shown, platform: next });
              }}
            >
              <Radio value="all">{t('ai.pastAll')}</Radio>
              {choices.platforms.map((p) => (
                <Radio key={p} value={p}>
                  {p !== 'work' && <PlatformIcon platform={p} size={14} />}
                  {platformLabel(p)}
                </Radio>
              ))}
            </RadioGroup>
            {choices.ratios.length > 1 && (
              <RadioGroup
                className="seg"
                aria-label={t('ai.pastRatio')}
                value={shown.ratio}
                loop
                onValueChange={(next) => {
                  if (next !== null) setFilter({ ...shown, ratio: next });
                }}
              >
                <Radio value="all">{t('ai.pastAll')}</Radio>
                {choices.ratios.map((r) => (
                  <Radio key={r} value={r}>
                    <span className="num">{r}</span>
                  </Radio>
                ))}
              </RadioGroup>
            )}
          </div>
          {list.length === 0 ? (
            <p className="pd-hint">{t('ai.pastCoversEmpty')}</p>
          ) : (
            <ul className="pd-grid">
              {list.map((a: AssetRecord, i) => (
                <li key={a.id}>
                  <button
                    type="button"
                    className="pd-grid__cell"
                    aria-pressed={a.id === current}
                    aria-label={t('library.coverCandidate', { index: i + 1 })}
                    onClick={() => {
                      onPick(a.id);
                    }}
                  >
                    <img src={thumbnailUrl(a.id)} alt="" draggable={false} />
                  </button>
                  {a.ai_source != null && (
                    <span className="pd-grid__meta">
                      {`${formatDateTime(new Date(a.ai_source.generated_at))} · ${a.ai_source.model}`}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {s.pastFailed && <p className="pd-hint">{t('ai.pastCoversFailed')}</p>}
      <button
        type="button"
        className="pd-new"
        aria-expanded={composing}
        disabled={aiOff || generating}
        onClick={() => {
          setComposing((v) => !v);
        }}
      >
        <Icon name="spark" size={13} />
        {t('publish.generateNew')}
      </button>
      {composing && (
        <div className="pd-ai__new">
          {s.block !== null && (
            <div className="ai__notice" role="alert">
              <Icon name="key" />
              <span className="ai__notice-text">{AI_BLOCK_LABEL[s.block]}</span>
            </div>
          )}
          {noModel && (
            <div className="ai__notice" role="alert">
              <Icon name="image" />
              <span className="ai__notice-text">{t('ai.noImageModel')}</span>
            </div>
          )}
          <textarea
            className="input pd-input"
            rows={2}
            aria-label={t('ai.prompt')}
            value={prompt}
            onChange={(e) => {
              setPrompt(e.target.value);
            }}
          />
          <div className="pd-card__acts">
            <span className="pd-hint">
              {s.estimate === null || s.estimate.estimate.max_cost_usd === null
                ? t('ai.costUnknown')
                : t('ai.costAbout', { cost: s.estimate.estimate.max_cost_usd.toFixed(2) })}
            </span>
            <span className="pd-card__grow" />
            <button
              type="button"
              className="btn btn--small btn--primary"
              disabled={s.block !== null || noModel || model === '' || generating || aiOff}
              onClick={generate}
            >
              {generating ? t('ai.generating') : t('ai.generateCount', { count: 4 })}
            </button>
          </div>
        </div>
      )}
      {cost.node}
    </div>
  );
}

function UploadCover({
  onUploaded,
  onNotice,
}: {
  onUploaded: (asset: AssetRecord) => void;
  onNotice: (text: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const bridge = window.creatorhub ?? null;
  return (
    <div className="pd-upload">
      <button
        type="button"
        className="btn btn--small"
        disabled={bridge === null || busy}
        onClick={() => {
          input.current?.click();
        }}
      >
        <Icon name="upload" size={13} />
        {busy ? t('publish.uploading') : t('publish.chooseImage')}
      </button>
      <span className="pd-hint">{t('publish.uploadHint')}</span>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file === undefined || bridge === null) return;
          setBusy(true);
          uploadFile(bridge, file)
            .then(onUploaded)
            .catch((err: unknown) => {
              onNotice(err instanceof Error ? err.message : t('library.actionFailed'));
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      />
    </div>
  );
}

function LibraryCovers({
  client,
  current,
  onPick,
}: PublishDataProps & { current: string | null; onPick: (assetId: string) => void }) {
  const [items, setItems] = useState<AssetRecord[] | null>(null);
  useEffect(() => {
    let alive = true;
    client.assets
      .list({ kind: 'image', limit: 60 })
      .then((r) => {
        if (alive) setItems(r.items);
      })
      .catch(() => {
        if (alive) setItems([]);
      });
    return () => {
      alive = false;
    };
  }, [client]);
  if (items === null) return <div className="pd-grid pd-grid--loading" aria-busy="true" />;
  if (items.length === 0) return <p className="pd-hint">{t('publish.libraryEmpty')}</p>;
  return (
    <ul className="pd-grid" aria-label={t('publish.srcLibrary')}>
      {items.map((a) => (
        <li key={a.id}>
          <button
            type="button"
            className="pd-grid__cell"
            aria-pressed={a.id === current}
            aria-label={displayName(a)}
            onClick={() => {
              onPick(a.id);
            }}
          >
            <img src={thumbnailUrl(a.id)} alt="" draggable={false} />
          </button>
        </li>
      ))}
    </ul>
  );
}
