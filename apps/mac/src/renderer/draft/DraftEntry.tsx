import { PlatformIcon } from '@qiu-creator/platform-icons';
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover';
import { useState } from 'react';
import { Dialog } from '../Dialog.js';
import { formatBytes, formatWhen, t } from '../i18n.js';
import './draft.css';
import { Icon } from '../Icon.js';
import { requestSettings } from '../navigation.js';
import { ownName } from '../ui-sdk-fixes.js';
import { DraftErrorCard } from './DraftErrorCard.js';
import type { SendFailure } from './useDraftSend.js';
import {
  isActive,
  taskCounts,
  type ErrorActionId,
  type PublishState,
  type SendImage,
  type SendStep,
  type SendTask,
  type StepState,
  type WorkDraftSummary,
} from './draft-model.js';

/**
 * 傳到草稿箱 on the 公眾號 排版 row (QC-137, 原型 v17 入口、進度、結果):
 * - not connected: 複製 leads; 傳到草稿箱 opens a guide card (先用複製, or
 *   前往 設定 › 發布帳號);
 * - connected: 傳到草稿箱 leads (⌘⇧D opens the sheet, never sends), with a
 *   line about this work's drafts under the row;
 * - sending: the button shows progress and cancels; the four steps and each
 *   picture show below, failures are handled there, the result stays there.
 */

export function DraftButton({
  publish,
  task,
  disabled,
  onOpen,
  onCancel,
  onCopy,
}: {
  publish: PublishState;
  task: SendTask | null;
  /** A request is on its way, or the relay is too old to send with. */
  disabled: boolean;
  onOpen: () => void;
  onCancel: () => void;
  onCopy: () => void;
}) {
  const [guide, setGuide] = useState(false);
  const guideName = ownName(t('draft.guideTitle'));
  if (task !== null && isActive(task)) {
    const { done, total } = taskCounts(task);
    return (
      <button type="button" className="btn btn--small wx-draft wx-draft--busy" onClick={onCancel}>
        <Icon name="send" size={13} />
        {task.steps.images === 'running' && total > 0
          ? t('draft.progressButton', { done: String(done), total: String(total) })
          : t('draft.progressBusy')}
      </button>
    );
  }
  if (publish.status === 'connected') {
    return (
      <button
        type="button"
        className="btn btn--small btn--primary wx-draft"
        disabled={disabled}
        title={t('draft.sendShortcut')}
        aria-keyshortcuts="Meta+Shift+D"
        onClick={onOpen}
      >
        <Icon name="send" size={13} />
        {t('draft.sendToDraft')}
      </button>
    );
  }
  return (
    <Popover open={guide} modal={false} onOpenChange={setGuide}>
      <PopoverTrigger className="btn btn--small wx-draft" disabled={publish.status === 'loading'}>
        <Icon name="send" size={13} />
        {t('draft.sendToDraft')}
      </PopoverTrigger>
      {guide && (
        <PopoverContent
          ref={guideName}
          className="pop dr-guide"
          side="bottom"
          align="end"
          sideOffset={6}
        >
          <b className="dr-guide__title pi-name">
            <PlatformIcon platform="wechat_mp" size={16} />
            {t('draft.guideTitle')}
          </b>
          <p>{t('draft.guideBody')}</p>
          <div className="dr-guide__actions">
            <button
              type="button"
              className="btn btn--small"
              onClick={() => {
                setGuide(false);
                onCopy();
              }}
            >
              {t('draft.guideCopy')}
            </button>
            <button
              type="button"
              className="btn btn--small btn--primary"
              data-autofocus
              onClick={() => {
                setGuide(false);
                requestSettings('publish');
              }}
            >
              {t('draft.guideSettings')}
            </button>
          </div>
        </PopoverContent>
      )}
    </Popover>
  );
}

const STEP_LABEL: Readonly<
  Record<SendStep, 'draft.stepLayout' | 'draft.stepImages' | 'draft.stepCover' | 'draft.stepDraft'>
> = {
  layout: 'draft.stepLayout',
  images: 'draft.stepImages',
  cover: 'draft.stepCover',
  draft: 'draft.stepDraft',
};

function stepState(state: StepState): string {
  switch (state) {
    case 'done':
      return t('draft.stateDone');
    case 'running':
      return t('draft.stateRunning');
    case 'failed':
      return t('draft.stateFailed');
    default:
      return t('draft.stateWaiting');
  }
}

function imageState(im: SendImage): string {
  switch (im.status) {
    case 'done':
      return im.compressed === null
        ? t('draft.stateDone')
        : t('draft.compressed', {
            from: formatBytes(im.compressed.from),
            to: formatBytes(im.compressed.to),
          });
    case 'reused':
      return t('draft.stateReused');
    case 'skipped':
      return t('draft.stateSkipped');
    case 'uploading':
      return t('draft.stateUploading');
    case 'failed':
      return t('draft.stateFailed');
    default:
      return t('draft.stateWaiting');
  }
}

function Progress({
  task,
  themeName,
  onRetryOne,
}: {
  task: SendTask;
  themeName: string;
  onRetryOne: () => void;
}) {
  const { done, total } = taskCounts(task);
  return (
    <ol className="dr-steps" aria-label={t('draft.progressLabel')}>
      {(['layout', 'images', 'cover', 'draft'] as const).map((step, i) => {
        const s = task.steps[step];
        const label =
          step === 'draft' && task.state === 'paused'
            ? t('draft.stepDraftPaused')
            : t(STEP_LABEL[step], { theme: themeName });
        return (
          <li key={step} className={`dr-step dr-step--${s}`} data-step={step}>
            <div className="dr-step__row">
              <span className="dr-step__n" aria-hidden="true">
                {s === 'done' ? (
                  <Icon name="check" size={12} />
                ) : s === 'failed' ? (
                  '!'
                ) : (
                  String(i + 1)
                )}
              </span>
              <span className="dr-step__label">{label}</span>
              <span className="dr-step__state">
                {step === 'images' && total > 0 && s !== 'waiting'
                  ? `${String(done)}/${String(total)}`
                  : stepState(s)}
              </span>
            </div>
            {step === 'images' && total > 0 && s !== 'waiting' && (
              <>
                <div className="dr-bar" aria-hidden="true">
                  <i style={{ transform: `scaleX(${String(total === 0 ? 0 : done / total)})` }} />
                </div>
                <ul className="dr-images">
                  {task.images.map((im) => (
                    <li key={im.n} className={`dr-img dr-img--${im.status}`} data-image={im.n}>
                      <span className="dr-img__name">{im.label}</span>
                      <span className="dr-img__state">{imageState(im)}</span>
                      {im.status === 'failed' && (
                        <button type="button" className="btn btn--small" onClick={onRetryOne}>
                          <Icon name="retry" size={12} />
                          {t('draft.retryOne')}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export interface DraftAreaProps {
  publish: PublishState;
  task: SendTask | null;
  summary: WorkDraftSummary | null;
  /** The service turned the send down before starting it. */
  failure: SendFailure | null;
  themeName: string;
  /** A choice (重試、略過、照樣上傳) is on its way. */
  busy: boolean;
  /** The confirm-to-cancel dialog is open. */
  cancelAsk: boolean;
  onCancelAsk: (open: boolean) => void;
  onCancelConfirm: () => void;
  onAction: (action: ErrorActionId) => void;
  onDismiss: () => void;
  onOpenBackstage: () => void;
  onShowRecord: () => void;
  ipCopied: boolean;
}

/** Under the 排版 row: the drafts line, progress, the result or what went wrong. */
function DraftAreaBody(p: DraftAreaProps) {
  const { publish, task, summary } = p;
  if (publish.status !== 'connected') return null;
  const account = publish.account;
  const cancel = p.cancelAsk && task !== null && (
    <Dialog
      title={t('draft.cancelTitle')}
      onClose={() => {
        p.onCancelAsk(false);
      }}
      width={420}
      footer={
        <>
          <button
            type="button"
            className="btn"
            data-autofocus
            onClick={() => {
              p.onCancelAsk(false);
            }}
          >
            {t('draft.keepSending')}
          </button>
          <button type="button" className="btn btn--danger" onClick={p.onCancelConfirm}>
            {t('draft.cancelSend')}
          </button>
        </>
      }
    >
      <p className="dr-p">{t('draft.cancelBody', { count: String(taskCounts(task).done) })}</p>
    </Dialog>
  );

  if (task !== null && isActive(task)) {
    const failed = task.images.filter((i) => i.status === 'failed').length;
    return (
      <div className="dr-area" aria-live="polite">
        {task.state === 'paused' && task.error !== null && (
          <DraftErrorCard
            error={task.error}
            counts={{ failed, ok: task.images.length - failed }}
            copied={p.ipCopied}
            busy={p.busy}
            onAction={p.onAction}
          />
        )}
        <Progress
          task={task}
          themeName={p.themeName}
          onRetryOne={() => {
            p.onAction('retryFailed');
          }}
        />
        <p className="dr-note">{t('draft.backgroundNote')}</p>
        {cancel}
      </div>
    );
  }

  if (task !== null && task.state === 'done') {
    const done = taskCounts(task);
    return (
      <div className="dr-area">
        <section
          className="dr-ok"
          role="status"
          aria-label={task.action === 'update' ? t('draft.doneUpdated') : t('draft.doneTitle')}
        >
          <b>
            <Icon name="check" size={14} />
            {task.action === 'update' ? t('draft.doneUpdated') : t('draft.doneTitle')}
          </b>
          <p>
            {t('draft.doneMeta', {
              when: formatWhen(task.finishedAt ?? task.startedAt),
              account: task.account,
              theme: p.themeName,
              count: String(done.total),
            })}
          </p>
          <div className="dr-ok__actions">
            <button type="button" className="btn btn--small" onClick={p.onOpenBackstage}>
              <Icon name="link" size={13} />
              {t('draft.openBackstage')}
            </button>
            <button type="button" className="btn btn--small btn--ghost" onClick={p.onShowRecord}>
              {t('draft.viewRecord')}
            </button>
            <button
              type="button"
              className="btn btn--small btn--ghost btn--icon"
              aria-label={t('draft.dismiss')}
              onClick={p.onDismiss}
            >
              <Icon name="close" size={13} />
            </button>
          </div>
        </section>
        <p className="dr-note">{t('draft.doneNote')}</p>
      </div>
    );
  }

  if (task !== null && task.state === 'draft_missing') {
    return (
      <div className="dr-area">
        <section className="dr-missing" role="alert" aria-label={t('draft.missingTitle')}>
          <b>
            <Icon name="alert" size={14} />
            {t('draft.missingTitle')}
          </b>
          <p>{t('draft.missingBody')}</p>
          <div className="dr-ok__actions">
            <button
              type="button"
              className="btn btn--small btn--primary"
              onClick={() => {
                p.onAction('createNew');
              }}
            >
              <Icon name="send" size={13} />
              {t('draft.createAnother')}
            </button>
            <button type="button" className="btn btn--small" onClick={p.onOpenBackstage}>
              <Icon name="link" size={13} />
              {t('draft.checkBackstage')}
            </button>
            <button type="button" className="btn btn--small btn--ghost" onClick={p.onDismiss}>
              {t('draft.later')}
            </button>
          </div>
        </section>
        <p className="dr-note">{t('draft.missingNote')}</p>
      </div>
    );
  }

  if (task !== null && task.state === 'failed' && task.error !== null) {
    const failed = task.images.filter((i) => i.status === 'failed').length;
    return (
      <div className="dr-area">
        <DraftErrorCard
          error={task.error}
          counts={{ failed, ok: task.images.length - failed }}
          copied={p.ipCopied}
          onAction={p.onAction}
        />
      </div>
    );
  }

  // Idle: one line about this work's drafts.
  const last = summary?.last ?? null;
  const modified = summary?.modified === true;
  return (
    <p className="dr-line" role="status">
      <Icon name="send" size={12} />
      <span className="dr-line__text">
        {last === null
          ? t('draft.statusNever')
          : t('draft.statusLast', {
              when: formatWhen(last.at),
              result: last.ok ? t('draft.statusOk') : t('draft.statusFailed'),
              count: String(summary?.count ?? 0),
            })}
        {modified && <span className="dr-line__mod"> · {t('draft.statusModified')}</span>}
      </span>
      <span className="dr-line__via">{t('draft.via', { account: account.name })}</span>
    </p>
  );
}

/** Under the 排版 row: a refused send first, then the drafts line, progress or result. */
export function DraftArea(p: DraftAreaProps) {
  const failure = p.failure;
  if (failure === null) return <DraftAreaBody {...p} />;
  return (
    <div className="dr-area">
      {failure.card === null ? (
        <p className="ps-fail" role="alert">
          {failure.text}
        </p>
      ) : (
        <DraftErrorCard
          error={failure.card}
          copied={p.ipCopied}
          busy={p.busy}
          onAction={p.onAction}
        />
      )}
      <DraftAreaBody {...p} />
    </div>
  );
}
