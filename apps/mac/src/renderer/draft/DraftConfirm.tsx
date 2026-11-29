import { Radio, RadioGroup } from '@ui-sdk/react/radio';
import { useState } from 'react';
import { Dialog } from '../Dialog.js';
import { formatWhen, t } from '../i18n.js';
import { Icon } from '../Icon.js';
import type { PublishAccount } from '@qiu-creator/contracts';
import type { DraftFields, LastDraft, SendAction } from './draft-model.js';

/**
 * 送出前 (QC-137, 原型 v17 DraftConfirm): every send opens this sheet first.
 * The first time it explains where the content goes; the fields come from the
 * 公眾號 version and edits there are written back to it; a draft must have a
 * cover, so a missing one blocks the send and the fix is offered right there;
 * a work sent before offers 更新原草稿 (default, it replaces edits made in the
 * back office) or 另建一份.
 */

const INTRO = 'qc.draft.introSeen';

export function draftIntroSeen(): boolean {
  try {
    return localStorage.getItem(INTRO) === '1';
  } catch {
    return false;
  }
}

function setDraftIntroSeen(): void {
  try {
    localStorage.setItem(INTRO, '1');
  } catch {
    // Shown again next time.
  }
}

/** 第一次傳到草稿箱: where it goes, before the sheet. */
export function DraftIntro({
  account,
  onContinue,
  onCancel,
}: {
  account: PublishAccount;
  onContinue: () => void;
  onCancel: () => void;
}) {
  const [dontShow, setDontShow] = useState(false);
  return (
    <Dialog
      title={t('draft.firstTitle')}
      onClose={onCancel}
      width={420}
      footer={
        <>
          <button type="button" className="btn" onClick={onCancel}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn--primary"
            data-autofocus
            onClick={() => {
              if (dontShow) setDraftIntroSeen();
              onContinue();
            }}
          >
            {t('draft.continue')}
          </button>
        </>
      }
    >
      <p className="dr-p">{t('draft.firstIntro')}</p>
      <ul className="dr-route">
        <li>
          <Icon name="server" size={14} />
          <span>{t('draft.firstRelay', { url: account.relay?.url_masked ?? '' })}</span>
        </li>
        <li>
          <Icon name="send" size={14} />
          <span>{t('draft.firstWechat')}</span>
        </li>
      </ul>
      <p className="dr-p dr-p--muted">{t('draft.firstNote')}</p>
      <label className="dr-check">
        <input
          type="checkbox"
          checked={dontShow}
          onChange={(e) => {
            setDontShow(e.target.checked);
          }}
        />
        {t('draft.firstDontShow')}
      </label>
    </Dialog>
  );
}

export interface CoverChoice {
  assetId: string;
  url: string;
}

export interface DraftConfirmProps {
  account: PublishAccount;
  initial: DraftFields;
  /** The cover's picture for the sheet, or null. */
  coverUrl: string | null;
  /** The article's own pictures, to pick a cover from. */
  images: readonly CoverChoice[];
  themeName: string;
  chars: number;
  pictures: number;
  lastDraft: LastDraft | null;
  currentRevision: number;
  /** r14 for a revision id; null when unknown. */
  revisionNumberOf: (revisionId: string) => number | null;
  onSetCover: (assetId: string) => void;
  onGoPublish: () => void;
  onCancel: () => void;
  onSend: (fields: DraftFields, action: SendAction) => void;
}

export function DraftConfirm(props: DraftConfirmProps) {
  const { account, initial, lastDraft } = props;
  const [f, setF] = useState<DraftFields>(initial);
  const [action, setAction] = useState<SendAction>(lastDraft === null ? 'create' : 'update');
  const [picking, setPicking] = useState(false);
  const [portrait, setPortrait] = useState(false);
  const cover = props.initial.coverAssetId;
  const blocked = cover === null;
  const set = <K extends keyof DraftFields>(k: K, v: DraftFields[K]) => {
    setF((prev) => ({ ...prev, [k]: v }));
  };
  const count = (s: string) => Array.from(s).length;
  const submitLabel = action === 'update' ? t('draft.submitUpdate') : t('draft.submitCreate');

  const coverPicker = (
    <div className="dr-covers" role="listbox" aria-label={t('draft.coverPickerTitle')}>
      {props.images.map((img) => (
        <button
          key={img.assetId}
          type="button"
          role="option"
          aria-selected={img.assetId === cover}
          className="dr-covers__item"
          onClick={() => {
            props.onSetCover(img.assetId);
            setPicking(false);
          }}
        >
          <img src={img.url} alt="" />
        </button>
      ))}
    </div>
  );

  return (
    <Dialog
      title={t('draft.sendToDraft')}
      onClose={props.onCancel}
      width={560}
      footer={
        <>
          <span className="dr-foot-note">{t('draft.draftOnly')}</span>
          <button type="button" className="btn" onClick={props.onCancel}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={blocked || f.title.trim() === ''}
            onClick={() => {
              props.onSend({ ...f, coverAssetId: cover }, action);
            }}
          >
            <Icon name="send" size={14} />
            {submitLabel}
          </button>
        </>
      }
    >
      <p className="dr-via">
        <Icon name="server" size={12} />
        {t('draft.via', { account: account.name })}
      </p>
      <p className="dr-p dr-p--muted">{t('draft.confirmFrom')}</p>
      <div className="dr-form">
        <label className="dr-form__k" htmlFor="dr-title">
          {t('draft.fieldTitle')}
        </label>
        <div className="dr-form__v dr-field">
          <input
            id="dr-title"
            maxLength={64}
            className="input"
            value={f.title}
            data-autofocus
            onChange={(e) => {
              set('title', e.target.value);
            }}
          />
          <span className="dr-field__n">{t('draft.chars', { n: String(count(f.title)) })}</span>
        </div>
        <label className="dr-form__k" htmlFor="dr-author">
          {t('draft.fieldAuthor')}
        </label>
        <div className="dr-form__v">
          <input
            id="dr-author"
            maxLength={16}
            className="input"
            value={f.author}
            placeholder={t('draft.optional')}
            onChange={(e) => {
              set('author', e.target.value);
            }}
          />
        </div>
        <label className="dr-form__k" htmlFor="dr-digest">
          {t('draft.fieldDigest')}
        </label>
        <div className="dr-form__v dr-field">
          <textarea
            id="dr-digest"
            maxLength={120}
            className="input"
            rows={2}
            value={f.digest}
            onChange={(e) => {
              set('digest', e.target.value);
            }}
          />
          <span className="dr-field__n">{t('draft.chars', { n: String(count(f.digest)) })}</span>
        </div>
        <span className="dr-form__k">{t('draft.fieldCover')}</span>
        <div className="dr-form__v">
          {blocked ? (
            <div className="dr-nocover" role="alert">
              <b>
                <Icon name="alert" size={14} />
                {t('draft.noCoverTitle')}
              </b>
              <p>{t('draft.noCoverBody')}</p>
              <div className="dr-nocover__actions">
                <button
                  type="button"
                  className="btn btn--small btn--primary"
                  disabled={props.images.length === 0}
                  onClick={() => {
                    setPicking((p) => !p);
                  }}
                >
                  <Icon name="image" size={13} />
                  {t('draft.pickCover')}
                </button>
                <button type="button" className="btn btn--small" onClick={props.onGoPublish}>
                  {t('draft.toPublishEdit')}
                </button>
              </div>
              {picking && coverPicker}
            </div>
          ) : (
            <div className="dr-cover">
              {props.coverUrl !== null && (
                <img
                  className="dr-cover__wide"
                  src={props.coverUrl}
                  alt=""
                  onLoad={(e) => {
                    // A portrait cover does not fit 2.35:1 (the service does not check it).
                    const img = e.currentTarget;
                    setPortrait(img.naturalHeight > img.naturalWidth);
                  }}
                />
              )}
              {props.coverUrl !== null && (
                <img className="dr-cover__square" src={props.coverUrl} alt="" />
              )}
              <div className="dr-cover__meta">
                <span>{t('draft.coverCrops')}</span>
                <button
                  type="button"
                  className="btn btn--small btn--ghost"
                  disabled={props.images.length === 0}
                  onClick={() => {
                    setPicking((p) => !p);
                  }}
                >
                  {t('draft.changeCover')}
                </button>
              </div>
              {portrait && (
                <p className="dr-cover__warn" role="status">
                  <Icon name="alert" size={12} />
                  {t('draft.errCoverRatioBody')}
                </p>
              )}
              {picking && coverPicker}
            </div>
          )}
        </div>
        <span className="dr-form__k">{t('draft.fieldBody')}</span>
        <div className="dr-form__v dr-p">
          {t('draft.bodySummary', {
            theme: props.themeName,
            chars: String(props.chars),
            count: props.pictures,
          })}
          <br />
          <span className="dr-p--muted">{t('draft.bodyCompress')}</span>
        </div>
        <span className="dr-form__k">{t('draft.fieldComments')}</span>
        <div className="dr-form__v dr-checks">
          <label className="dr-check">
            <input
              type="checkbox"
              checked={f.comments}
              onChange={(e) => {
                set('comments', e.target.checked);
              }}
            />
            {t('draft.commentsOn')}
          </label>
          <label className="dr-check">
            <input
              type="checkbox"
              checked={f.fansOnlyComments}
              disabled={!f.comments}
              onChange={(e) => {
                set('fansOnlyComments', e.target.checked);
              }}
            />
            {t('draft.fansOnly')}
          </label>
        </div>
        <span className="dr-form__k">{t('draft.fieldOriginal')}</span>
        <p className="dr-form__v dr-p dr-p--muted">{t('draft.originalNote')}</p>
        <label className="dr-form__k" htmlFor="dr-source">
          {t('draft.fieldSource')}
        </label>
        <div className="dr-form__v">
          <input
            id="dr-source"
            maxLength={1024}
            className="input"
            value={f.sourceUrl}
            placeholder={t('draft.optional')}
            onChange={(e) => {
              set('sourceUrl', e.target.value);
            }}
          />
        </div>
        {lastDraft !== null && (
          <>
            <span className="dr-form__k">{t('draft.sentBefore')}</span>
            <div className="dr-form__v">
              <p className="dr-p dr-p--muted">
                {t('draft.sentBeforeNote', {
                  when: formatWhen(lastDraft.at),
                  rev: String(props.revisionNumberOf(lastDraft.revisionId) ?? '?'),
                  now: String(props.currentRevision),
                })}
              </p>
              <RadioGroup
                className="dr-actions"
                aria-label={t('draft.sentBefore')}
                value={action}
                onValueChange={(v) => {
                  if (v === 'update' || v === 'create') setAction(v);
                }}
              >
                <Radio value="update" className="dr-choice">
                  <span className="dr-choice__dot" aria-hidden="true" />
                  <span>
                    <b>{t('draft.updateTitle')}</b>
                    <span className="dr-choice__d">{t('draft.updateBody')}</span>
                  </span>
                </Radio>
                <Radio value="create" className="dr-choice">
                  <span className="dr-choice__dot" aria-hidden="true" />
                  <span>
                    <b>{t('draft.createTitle')}</b>
                    <span className="dr-choice__d">{t('draft.createBody')}</span>
                  </span>
                </Radio>
              </RadioGroup>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
