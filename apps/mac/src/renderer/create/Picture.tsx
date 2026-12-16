import type { AiImageAspectRatio, AiImageEstimateResponse } from '@qiu-creator/contracts';
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AnchoredPopover } from '../AnchoredPopover.js';
import { acknowledgeCost, chooseModel } from '../AiImageTab.js';
import {
  canSend,
  type ImageGenSession,
  type ImageJobView,
  type ImageRequest,
} from '../ai-images.js';
import { messageOf } from '../ai-session.js';
import { t } from '../i18n.js';
import { CostText, receiver } from '../publish/Fill.js';
import { noticeText } from '../server-text.js';

const RATIOS: readonly AiImageAspectRatio[] = ['3:4', '1:1', '16:9'];

/** 配一張圖／AI 生成圖片 (QC-268): what to draw, its ratio, who gets it and what it costs. */
export function PicturePopover({
  anchor,
  images,
  title,
  place,
  prompt: first = '',
  ratio: firstRatio,
  agree,
  onClose,
  onGo,
  onOpenSettings,
}: {
  anchor: HTMLElement;
  images: ImageGenSession;
  title: string;
  /** Where the picture will go, in words. */
  place: string;
  prompt?: string;
  ratio: AiImageAspectRatio;
  /** Tells the service its notice was agreed to. */
  agree: () => Promise<void>;
  onClose: () => void;
  onGo: (request: ImageRequest) => void;
  onOpenSettings: () => void;
}) {
  const state = useSyncExternalStore(
    useCallback((cb: () => void) => images.subscribe(cb), [images]),
    () => images.snapshot,
  );
  const [prompt, setPrompt] = useState(first);
  const [ratio, setRatio] = useState(firstRatio);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    // A key or a model may have been added in the settings since.
    void images.load();
  }, [images]);
  const model = chooseModel(state.models);
  const none = state.block === 'key' || (state.models !== null && model === '');
  const fresh = state.block === 'consent';
  const request: ImageRequest = { purpose: 'image', model, prompt, aspectRatio: ratio, count: 1 };
  const key = JSON.stringify(request);
  const [costed, setCosted] = useState<{ key: string; res: AiImageEstimateResponse | null } | null>(
    null,
  );
  const latest = useRef(request);
  useEffect(() => {
    latest.current = request;
  });
  useEffect(() => {
    const now = latest.current;
    if (!canSend(now)) return;
    const alive = { now: true };
    const id = setTimeout(() => {
      void images.estimate(now).then((res) => {
        if (alive.now) setCosted({ key, res });
      });
    }, 300);
    return () => {
      alive.now = false;
      clearTimeout(id);
    };
  }, [images, key]);
  const ready = canSend(request);
  const loading = ready && costed?.key !== key;
  const cost = costed?.res?.estimate.max_cost_usd ?? null;
  return (
    <AnchoredPopover
      anchor={anchor}
      side="bottom"
      align="end"
      sideOffset={6}
      label={title}
      className="fill-pop pic-pop"
      initialFocus={none ? '.ui-btn--primary' : 'textarea'}
      onClose={onClose}
    >
      <div className="fill-pop__head">
        <b>{none ? t('create.pictureNone') : title}</b>
        {!none && <span className="fill-sub">{place}</span>}
      </div>
      {none ? (
        <>
          <div className="fill-pop__body">
            <p className="fill-sub">{t('create.pictureNoneBody')}</p>
          </div>
          <div className="fill-pop__foot">
            <span />
            <button type="button" className="ui-btn ui-btn--primary" onClick={onOpenSettings}>
              {t('fill.goSettings')}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="fill-pop__body">
            <label className="pic-pop__field">
              <span>{t('create.pictureWhat')}</span>
              <textarea
                className="input"
                rows={3}
                maxLength={4000}
                value={prompt}
                placeholder={t('create.picturePlaceholder')}
                onChange={(e) => {
                  setPrompt(e.target.value);
                }}
              />
            </label>
            <div className="pic-pop__field">
              <span>{t('create.pictureRatio')}</span>
              <SegmentedControl
                className="ui-seg ui-seg--sm"
                aria-label={t('create.pictureRatio')}
                value={ratio}
                onValueChange={(next) => {
                  const r = RATIOS.find((x) => x === next);
                  if (r !== undefined) setRatio(r);
                }}
              >
                <SegmentedControlIndicator className="ui-seg__indicator" />
                {RATIOS.map((r) => (
                  <SegmentedControlItem key={r} value={r} className="ui-seg__item">
                    {r}
                  </SegmentedControlItem>
                ))}
              </SegmentedControl>
            </div>
            {fresh && state.provider !== null && (
              <p className="fill-legal">{noticeText(state.provider.notice)}</p>
            )}
            {error !== null && (
              <p className="fill-warn" role="alert">
                {error}
              </p>
            )}
          </div>
          <div className="fill-pop__foot">
            <span className="fill-cost" role="status">
              <span className={ready && !loading && cost === null ? 'num fill-warn' : 'num'}>
                {ready && <CostText loading={loading} cost={cost} calls={1} />}
              </span>
              {state.provider !== null && (
                <span className="fill-model">{`${receiver(state.provider)} · ${model}`}</span>
              )}
            </span>
            <button
              type="button"
              className="ui-btn ui-btn--primary"
              disabled={!ready || loading || busy}
              onClick={() => {
                setBusy(true);
                void (async () => {
                  try {
                    if (fresh) await agree();
                    // The cost, or that nobody knows it, was shown beside this button.
                    if (cost === null) acknowledgeCost(model);
                    onGo(request);
                  } catch (err) {
                    setError(messageOf(err));
                    setBusy(false);
                  }
                })();
              }}
            >
              {t(fresh ? 'create.pictureAgree' : 'create.pictureGo')}
            </button>
          </div>
        </>
      )}
    </AnchoredPopover>
  );
}

/** Follows one picture asked for here, and hands it over once when it is ready. */
export function usePictureJob(
  images: ImageGenSession | null,
  onReady: (job: ImageJobView) => void,
): { job: ImageJobView | null; start: (r: ImageRequest) => void; clear: () => void } {
  const jobs = useSyncExternalStore(
    useCallback((cb: () => void) => images?.subscribe(cb) ?? (() => undefined), [images]),
    () => images?.snapshot.jobs ?? null,
  );
  const [key, setKey] = useState<string | null>(null);
  const job = jobs?.find((j) => j.key === key) ?? null;
  const ready = useRef(onReady);
  useEffect(() => {
    ready.current = onReady;
  });
  const handed = useRef<string | null>(null);
  useEffect(() => {
    if (job?.phase !== 'ready' || handed.current === job.key) return;
    handed.current = job.key;
    ready.current(job);
  }, [job]);
  return {
    job,
    start: (r) => {
      if (images === null) return;
      void images.generate(r, { origin: 'panel' });
      // It is on the list from the start, newest first; its key comes back only once it was sent.
      setKey(images.snapshot.jobs[0]?.key ?? null);
    },
    clear: () => {
      setKey(null);
    },
  };
}

/** The picture of a finished job to place: its first one still there; null when none is. */
export function insertedIndex(job: ImageJobView): number | null {
  return job.candidates.find((c) => c.fate === 'new')?.index ?? null;
}
