import { Radio, RadioGroup } from '@ui-sdk/react/radio';
import type { AiImageAspectRatio, AiImagePlacement } from '@qiu-creator/contracts';
import type { MessageKey } from '@qiu-creator/i18n';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  canSend,
  savedCount,
  type ImageCandidateView,
  type ImageGenSession,
  type ImageJobView,
  type ImageRequest,
} from './ai-images.js';
import { AI_BLOCK_LABEL, FAILURE_LABEL } from './ai-session.js';
import { Dialog } from './Dialog.js';
import { t } from './i18n.js';
import { Icon } from './Icon.js';
import { AnimatedItem, Presence } from './motion.js';
import { TechnicalDetails } from './TechnicalDetails.js';

/** The ratios offered (PT-20261122-002), with what each is for. */
export const RATIOS: readonly { value: AiImageAspectRatio; label: MessageKey }[] = [
  { value: '16:9', label: 'ai.ratioWide' },
  { value: '3.35:1', label: 'ai.ratioWechat' },
  { value: '3:4', label: 'ai.ratioRed' },
  { value: '1:1', label: 'ai.ratioSquare' },
  { value: '9:16', label: 'ai.ratioTall' },
  { value: '3:2', label: 'ai.ratioPhoto' },
];

/** Pixel dimensions for a ratio preview box (wide 3.35:1 gets a slightly wider cap so both zones read clearly). */
export function ratioDimensions(value: AiImageAspectRatio): { width: number; height: number } {
  const [w = 1, h = 1] = value.split(':').map(Number);
  const maxEdge = w / h >= 3 ? 28 : 22;
  const scale = maxEdge / Math.max(w, h);
  return { width: w * scale, height: h * scale };
}
/** 插圖 only (QC-076): titles and covers are generated per platform in 預覽. */
const DEFAULT_RATIO: AiImageAspectRatio = '16:9';
const COUNTS = [1, 2, 3, 4] as const;

const MODEL_KEY = 'qc.ai.imageModel';
const COST_ACK_KEY = 'qc.ai.imageCostAcknowledged';

/** Per-viewer conveniences: the last image model, and models whose unknown cost was accepted. */
function readModel(): string | null {
  try {
    return localStorage.getItem(MODEL_KEY);
  } catch {
    return null;
  }
}
function writeModel(id: string): void {
  try {
    localStorage.setItem(MODEL_KEY, id);
  } catch {
    // only a convenience
  }
}
export function costAcknowledged(model: string): boolean {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(COST_ACK_KEY) ?? '[]');
    return Array.isArray(list) && list.includes(model);
  } catch {
    return false;
  }
}
export function acknowledgeCost(model: string): void {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(COST_ACK_KEY) ?? '[]');
    const list = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
    if (!list.includes(model)) localStorage.setItem(COST_ACK_KEY, JSON.stringify([...list, model]));
  } catch {
    // only a convenience
  }
}

/** The image model to use: the one chosen before if the relay still offers it, else the first. */
export function chooseModel(models: readonly { id: string }[] | null): string {
  if (models === null || models.length === 0) return '';
  const last = readModel();
  return models.some((m) => m.id === last) && last !== null ? last : (models[0]?.id ?? '');
}

function useStore<S>(store: { subscribe: (l: (s: S) => void) => () => void; snapshot: S }): S {
  return useSyncExternalStore(
    useCallback((cb) => store.subscribe(cb), [store]),
    () => store.snapshot,
  );
}

/**
 * The first generation with a model whose cost cannot be estimated asks once
 * (PT-20261122-002: 取消／仍要生成, 「這個模型不再提示」); afterwards the panel
 * keeps saying 「費用無法預估」. Resolves to whether to send.
 */
export function useCostConfirm(): {
  confirm: (model: string, unknownCost: boolean) => Promise<boolean>;
  node: ReactNode;
} {
  const [ask, setAsk] = useState<{ model: string; done: (ok: boolean) => void } | null>(null);
  const [dontAsk, setDontAsk] = useState(false);
  const confirm = useCallback((model: string, unknownCost: boolean): Promise<boolean> => {
    if (!unknownCost || costAcknowledged(model)) return Promise.resolve(true);
    setDontAsk(false);
    return new Promise((resolve) => {
      setAsk({ model, done: resolve });
    });
  }, []);
  const close = (ok: boolean) => {
    if (ask === null) return;
    if (ok && dontAsk) acknowledgeCost(ask.model);
    ask.done(ok);
    setAsk(null);
  };
  const node =
    ask === null ? null : (
      <Dialog
        title={t('ai.costConfirmTitle')}
        onClose={() => {
          close(false);
        }}
        footer={
          <>
            <button
              type="button"
              className="btn dialog__primary"
              data-autofocus
              onClick={() => {
                close(false);
              }}
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => {
                close(true);
              }}
            >
              {t('ai.generateAnyway')}
            </button>
          </>
        }
      >
        <p>{t('ai.costConfirmBody', { model: ask.model })}</p>
        <label className="check">
          <input
            type="checkbox"
            checked={dontAsk}
            onChange={(e) => {
              setDontAsk(e.target.checked);
            }}
          />
          {t('ai.dontAskModel')}
        </label>
      </Dialog>
    );
  return { confirm, node };
}

/**
 * 圖片 tab of the AI panel (QC-070, PT-20261122-002, narrowed by QC-076 /
 * PT-20261122-004): 插圖 only — a prompt (the selection can be brought in),
 * style, ratio, count, model and the cost before sending, then this editor's
 * generations (生成記錄) with 插入到游標處 and 設為封面 (the work's own cover).
 * QC-139: each finished job says its images are in 素材庫; 移到回收站 can be
 * undone with 還原, and the images made for this work before (這件作品生成過
 * 的圖) show again after switching pages. Platform covers are generated in the
 * 預覽 split, at each platform's ratio.
 */
export function AiImageTab({
  images,
  selectionText,
  readOnly,
  insertOffset,
  onOpenSettings,
  onNotice,
}: {
  images: ImageGenSession;
  /** The selected text, for 「帶入選取」. */
  selectionText: string;
  readOnly: boolean;
  /** Where 插入到游標處 puts an image: the end of the block holding the caret. */
  insertOffset: () => number;
  onOpenSettings: () => void;
  onNotice: (text: string) => void;
}) {
  const s = useStore(images);
  const [prompt, setPrompt] = useState('');
  const [style, setStyle] = useState('');
  const [ratio, setRatio] = useState<AiImageAspectRatio>(DEFAULT_RATIO);
  const [count, setCount] = useState<number>(2);
  const [model, setModel] = useState('');
  const cost = useCostConfirm();

  useEffect(() => {
    void images.load();
    void images.loadPast();
  }, [images]);
  useEffect(() => {
    if (model === '' || s.models?.some((m) => m.id === model) !== true)
      setModel(chooseModel(s.models));
  }, [s.models, model]);

  const request = useMemo(
    (): ImageRequest => ({ purpose: 'image', model, prompt, style, aspectRatio: ratio, count }),
    [model, prompt, style, ratio, count],
  );
  // The cost follows the request (a little after the last change).
  useEffect(() => {
    if (s.block !== null || model === '') return;
    const timer = setTimeout(() => {
      void images.estimate(request);
    }, 300);
    return () => {
      clearTimeout(timer);
    };
  }, [images, request, s.block, model]);

  const noModel = s.block === null && s.models !== null && s.models.length === 0;
  const unknownCost = s.estimate !== null && s.estimate.estimate.max_cost_usd === null;
  // Between pressing 生成 and the cost being settled (the ref also holds until the send is made,
  // so a second press never sends twice).
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  const disabled = readOnly || s.block !== null || noModel || !canSend(request) || checking;

  const generate = async () => {
    if (disabled || checkingRef.current) return;
    checkingRef.current = true;
    setChecking(true);
    try {
      // Whatever the estimate says by now: when it has not come back, wait for it (the confirm
      // follows the same rule as when it came back first).
      const unknown = await images.costUnknown(request);
      setChecking(false);
      if (!(await cost.confirm(model, unknown))) return;
      await images.generate(request, { origin: 'panel' });
    } finally {
      checkingRef.current = false;
      setChecking(false);
    }
  };

  const place = (job: ImageJobView, c: ImageCandidateView, where: 'insert' | 'cover') => {
    const placement: AiImagePlacement =
      where === 'cover' ? { type: 'cover' } : { type: 'insert', offset: insertOffset() };
    void images.keep(job.key, c.index, placement).then((r) => {
      // Placed: the line above the form says so and offers 復原.
      if (r === 'expired') onNotice(t('ai.candidateExpired'));
    });
  };
  const acts: CellActions = {
    place,
    trash: (job, c) => {
      void images.discard(job.key, c.index).then((ok) => {
        if (!ok) onNotice(t('library.actionFailed'));
      });
    },
    restore: (job, c) => {
      void images.restore(job.key, c.index).then((ok) => {
        if (!ok) onNotice(t('library.actionFailed'));
      });
    },
  };

  const panelJobs = s.jobs.filter((j) => j.origin === 'panel');
  const pastJobs = s.jobs.filter(
    (j) => j.origin === 'past' && j.candidates.some((c) => c.fate !== 'expired'),
  );
  // The newest panel job, once done, says where its images went.
  const saved = panelJobs[0] === undefined ? 0 : savedCount(panelJobs[0]);

  return (
    <div className="ai__body ai-img">
      {s.block !== null && (
        <div className="ai__notice" role="alert">
          <Icon name="key" />
          <span className="ai__notice-text">{AI_BLOCK_LABEL[s.block]}</span>
          <button type="button" className="btn btn--small" onClick={onOpenSettings}>
            {t('ai.goToSettings')}
          </button>
        </div>
      )}
      {noModel && (
        <div className="ai__notice" role="alert">
          <Icon name="image" />
          <span className="ai__notice-text">
            <b>{t('ai.noImageModel')}</b> {t('ai.noImageModelHint')}
          </span>
          <button type="button" className="btn btn--small" onClick={onOpenSettings}>
            {t('ai.goAiServices')}
          </button>
        </div>
      )}
      {s.undo !== null && (
        <div className="ai__done" role="status">
          <Icon name="check" />
          {s.undo.placement === 'cover' ? t('ai.coverSet') : t('ai.keptImage')}
          <button
            type="button"
            className="btn btn--ghost btn--small ai__undo"
            onClick={() => {
              void images.undo();
            }}
          >
            <Icon name="undo" />
            {t('common.undo')}
          </button>
        </div>
      )}

      <p className="post__hint">{t('editor.imagesIllustrationOnly')}</p>

      <div className="ai-img__field">
        <span className="ai-img__label" id="ai-img-prompt">
          {t('ai.prompt')}
          {selectionText.trim() !== '' && (
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                setPrompt(selectionText.trim().slice(0, 4000));
              }}
            >
              {t('ai.promptFromSelection')}
            </button>
          )}
        </span>
        <textarea
          className="ai-img__prompt"
          aria-labelledby="ai-img-prompt"
          rows={3}
          placeholder={t('ai.promptPlaceholder')}
          value={prompt}
          onChange={(e) => {
            setPrompt(e.target.value);
          }}
        />
      </div>

      <label className="ai-img__field">
        <span className="ai-img__label">{t('ai.style')}</span>
        <input
          type="text"
          className="ai-img__input"
          placeholder={t('ai.stylePlaceholder')}
          value={style}
          onChange={(e) => {
            setStyle(e.target.value);
          }}
        />
      </label>

      <div className="ai-img__field">
        <span className="ai-img__label" id="ai-img-ratio">
          {t('ai.ratio')}
        </span>
        {/* Arrow keys, the one tab stop and ARIA are UI SDK's RadioGroup (QC-124). */}
        <RadioGroup
          className="ai-img__ratios"
          aria-labelledby="ai-img-ratio"
          value={ratio}
          loop
          onValueChange={(next) => {
            if (next !== null) setRatio(next);
          }}
        >
          {RATIOS.map((r) => {
            const dim = ratioDimensions(r.value);
            const dual = r.value === '3.35:1';
            return (
              <Radio key={r.value} value={r.value} className="ai-img__ratio">
                <span
                  className={dual ? 'ai-img__shape ai-img__shape--dual' : 'ai-img__shape'}
                  style={{ width: dim.width, height: dim.height }}
                  aria-hidden="true"
                />
                <span className="num">{r.value}</span>
                <span className="ai-img__ratio-for">{t(r.label)}</span>
              </Radio>
            );
          })}
        </RadioGroup>
        {ratio === '3.35:1' && (
          <p className="post__hint ai-img__ratio-hint" role="note">
            {t('ai.wechatMasterHint')}
          </p>
        )}
      </div>

      <div className="ai-img__row">
        <div className="ai-img__field">
          <span className="ai-img__label" id="ai-img-count">
            {t('ai.count')}
          </span>
          <RadioGroup
            className="seg"
            aria-labelledby="ai-img-count"
            value={String(count)}
            loop
            onValueChange={(next) => {
              if (next !== null) setCount(Number(next));
            }}
          >
            {COUNTS.map((n) => (
              <Radio key={n} value={String(n)}>
                {n}
              </Radio>
            ))}
          </RadioGroup>
        </div>
        <label className="ai-img__field ai-img__model">
          <span className="ai-img__label">{t('ai.model')}</span>
          <select
            value={model}
            disabled={s.models === null || s.models.length === 0}
            onChange={(e) => {
              setModel(e.target.value);
              writeModel(e.target.value);
            }}
          >
            {(s.models ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.id}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="ai-img__go">
        <span className="ai-img__cost" role="status">
          {checking
            ? t('ai.costChecking')
            : s.estimate === null || model === ''
              ? ''
              : unknownCost
                ? t('ai.costUnknown')
                : t('ai.costAbout', {
                    cost: (s.estimate.estimate.max_cost_usd ?? 0).toFixed(2),
                  })}
        </span>
        <button
          type="button"
          className="btn btn--primary"
          disabled={disabled}
          aria-busy={checking}
          onClick={() => {
            void generate();
          }}
        >
          <Icon name="spark" />
          {t('ai.generateCount', { count })}
        </button>
      </div>

      {panelJobs.length > 0 && (
        <section className="ai-img__history" aria-label={t('ai.history')}>
          <h3 className="ai-img__label">{t('ai.history')}</h3>
          <p className="ai-img__saved" role="status">
            {saved > 0 && (
              <>
                <Icon name="check" size={13} />
                {t('ai.imageSaved', { count: saved })}
              </>
            )}
          </p>
          <ul className="ai-img__grid">
            <Presence popLayout>{panelJobs.flatMap((job) => cells(job, acts, images))}</Presence>
          </ul>
        </section>
      )}
      {pastJobs.length > 0 && (
        <section className="ai-img__history" aria-label={t('ai.pastImages')}>
          <h3 className="ai-img__label">{t('ai.pastImages')}</h3>
          <ul className="ai-img__grid">
            <Presence popLayout>{pastJobs.flatMap((job) => cells(job, acts, images))}</Presence>
          </ul>
        </section>
      )}
      {(panelJobs.length > 0 || pastJobs.length > 0) && (
        <p className="post__hint">{t('ai.imageLibraryNote')}</p>
      )}
      {cost.node}
    </div>
  );
}

interface CellActions {
  place: (job: ImageJobView, c: ImageCandidateView, where: 'insert' | 'cover') => void;
  trash: (job: ImageJobView, c: ImageCandidateView) => void;
  restore: (job: ImageJobView, c: ImageCandidateView) => void;
}

/** The history cells of one job: placeholders while it runs, then its images. */
function cells(job: ImageJobView, acts: CellActions, images: ImageGenSession) {
  const ratio = job.request.aspectRatio.replace(':', ' / ');
  if (job.phase === 'generating')
    return Array.from({ length: job.request.count }, (_, i) => (
      <AnimatedItem
        key={`${job.key}-sk-${String(i)}`}
        layout={false}
        quiet={false}
        preset={{ kind: 'reveal' }}
      >
        <div
          className="ai-img__cell ai-img__cell--sk"
          style={{ aspectRatio: ratio }}
          role="status"
          aria-label={t('ai.generating')}
        >
          {/* One quiet signal (QC-074): a small spinner in the first cell, nothing else moves. */}
          {i === 0 && <span className="spin ai-img__spin" aria-hidden="true" />}
          {i === 0 && (
            <button
              type="button"
              className="ai-img__cancel"
              aria-label={t('common.cancel')}
              onClick={() => {
                void images.stop(job.key);
              }}
            >
              <Icon name="close" size={12} />
            </button>
          )}
        </div>
      </AnimatedItem>
    ));
  if (job.phase === 'failed' || job.phase === 'cancelled')
    return [
      <AnimatedItem key={`${job.key}-err`} layout={false} quiet={false} preset={{ kind: 'reveal' }}>
        <div
          className="ai-img__cell ai-img__cell--err"
          role={job.phase === 'failed' ? 'alert' : 'status'}
        >
          <span>
            {job.phase === 'cancelled'
              ? t('ai.cancelled')
              : job.failure?.code == null
                ? (job.failure?.message ?? t('ai.generateFailed'))
                : FAILURE_LABEL[job.failure.code]}
          </span>
          <span className="ai-img__acts">
            <button
              type="button"
              className="btn btn--small"
              onClick={() => {
                void images.retry(job.key);
              }}
            >
              {t('common.retry')}
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--small"
              onClick={() => {
                void images.remove(job.key);
              }}
            >
              {t('common.remove')}
            </button>
          </span>
          <TechnicalDetails text={job.failure?.detail} />
        </div>
      </AnimatedItem>,
    ];
  return job.candidates
    .filter((c) => c.fate !== 'expired')
    .map((c) =>
      c.fate === 'discarded' ? (
        <AnimatedItem
          key={`${job.key}-${String(c.index)}`}
          layout={false}
          quiet={false}
          preset={{ kind: 'reveal' }}
        >
          <div className="ai-img__cell ai-img__cell--trashed" style={{ aspectRatio: ratio }}>
            <span className="ai-img__trashed" role="status">
              <Icon name="trash" size={13} />
              {t('ai.imageTrashed')}
            </span>
            <button
              type="button"
              className="btn btn--small"
              onClick={() => {
                acts.restore(job, c);
              }}
            >
              <Icon name="undo" size={13} />
              {t('ai.imageRestore')}
            </button>
          </div>
        </AnimatedItem>
      ) : (
        <AnimatedItem
          key={`${job.key}-${String(c.index)}`}
          layout={false}
          quiet={false}
          preset={{ kind: 'reveal' }}
        >
          <div
            className={c.fate === 'kept' ? 'ai-img__cell ai-img__cell--kept' : 'ai-img__cell'}
            style={{ aspectRatio: ratio }}
            tabIndex={0}
          >
            {c.src !== null && <img className="ai-img__thumb" src={c.src} alt="" />}
            {c.fate === 'kept' ? (
              <span className="ai-img__badge">
                <Icon name="check" size={12} />
                {c.keptAs === 'cover' ? t('ai.coverSet') : t('ai.inserted')}
              </span>
            ) : (
              <span className="ai-img__hover">
                <button
                  type="button"
                  disabled={job.busy !== null}
                  onClick={() => {
                    acts.place(job, c, 'insert');
                  }}
                >
                  {t('ai.insertAtCursor')}
                </button>
                <button
                  type="button"
                  disabled={job.busy !== null}
                  onClick={() => {
                    acts.place(job, c, 'cover');
                  }}
                >
                  {t('ai.setAsCover')}
                </button>
                <button
                  type="button"
                  className="ai-img__x"
                  aria-label={t('ai.imageTrash')}
                  title={t('ai.imageTrash')}
                  disabled={job.busy !== null}
                  onClick={() => {
                    acts.trash(job, c);
                  }}
                >
                  <Icon name="trash" size={12} />
                </button>
              </span>
            )}
          </div>
        </AnimatedItem>
      ),
    );
}
