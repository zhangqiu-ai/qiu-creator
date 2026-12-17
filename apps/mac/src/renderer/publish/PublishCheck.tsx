import {
  charCount,
  type Platform,
  type PublishCheckItem,
  type PublishChecklist,
  type PublishField,
  type VariantFieldMarks,
  type WorkType,
} from '@qiu-creator/contracts';
import { PlatformIcon } from '@qiu-creator/platform-icons';
import { useEffect, useRef, useState } from 'react';
import { assetMediaUrl } from '../../shared/bridge.js';
import { FrameGrabber } from '../frames.js';
import { t } from '../i18n.js';
import { Icon, type IconName } from '../Icon.js';
import { CopyButton } from './CopyButton.js';
import { mainCropRatioLabel } from './CoverCard.js';
import { cutsShared } from './fill-model.js';
import {
  creditsLeft,
  fieldFailed,
  fieldLive,
  FieldOffer,
  FillBanners,
  fillLine,
  refusedAsIs,
  mainLabel,
  retryField,
  type Fill,
} from './Fill.js';
import { CopyAll, fieldName, platformName } from './PublishData.js';
import { checkLeft, checkRows, type CheckRow } from './check-model.js';
import { copyOf, type PublishValues } from './publish-model.js';

/*
 * 發布檢查 (QC-161 M5; in the side panel since QC-268, PT-20261216-001): what the chosen platform
 * would publish, above the conversation. Each item says what is in it or what is wrong, is put
 * right by AI where it stands, and can be taken back; its name goes to where it is written.
 */

export const CHECK_LEVEL_ICON: Record<PublishCheckItem['level'], IconName> = {
  ok: 'checkCircle',
  suggestion: 'alertCircle',
  unverified: 'info',
  blocking: 'xCircle',
};

export function checkItemName(item: PublishCheckItem, platform: Platform): string {
  switch (item.id) {
    case 'title':
    case 'summary':
    case 'cover':
    case 'tags':
      return fieldName(item.id, platform);
    case 'body':
      return t('workV2.checkBody');
    case 'images':
      return t('workV2.checkImages');
    case 'account':
      return t('workV2.checkAccount');
  }
}

export function checkDetail(item: PublishCheckItem): string {
  const over = (item.actual ?? 0) - (item.limit ?? 0);
  switch (item.code) {
    case 'filled':
      return item.actual === null
        ? t('workV2.checkFilled')
        : item.id === 'tags'
          ? t('workV2.checkTags', { count: item.actual })
          : t('workV2.checkChars', { count: item.actual });
    case 'missing':
      if (item.placeholders !== undefined)
        return t('workV2.checkPlaceholders', { count: item.placeholders });
      return item.level === 'blocking' ? t('workV2.checkMissingBlocks') : t('workV2.checkMissing');
    case 'too_long':
      return item.level === 'blocking'
        ? t('workV2.checkOverBlocks', { count: over, limit: item.limit ?? 0 })
        : item.level === 'unverified'
          ? t('workV2.checkOverUnverified', { count: over })
          : t('workV2.checkOverSuggest', { count: over });
    case 'too_many':
      return item.level === 'unverified'
        ? t('workV2.checkManyUnverified', { count: item.actual ?? 0, limit: item.limit ?? 0 })
        : t('workV2.checkMany', { count: item.actual ?? 0, limit: item.limit ?? 0 });
    case 'cover_not_image':
      return t('workV2.checkCoverFrame');
    case 'no_account':
      return t('workV2.checkNoAccount');
    case 'account_ready':
      return t('workV2.checkAccountReady', { name: item.name ?? '' });
  }
}

function summaryLine(rows: readonly CheckRow[]): string {
  const { left, blocking, account, advice } = checkLeft(rows);
  if (left === 0)
    return advice > 0 ? t('workV2.checkAdvice', { count: advice }) : t('workV2.checkAllGood');
  if (account && left === 1) return t('workV2.checkOnlyAccount');
  const why =
    blocking === 0
      ? t('workV2.checkLeftFree')
      : account && blocking === 1
        ? t('workV2.checkLeftAccount')
        : t('workV2.checkLeftBlocks');
  return `${t('workV2.checkLeft', { count: left })} · ${why}`;
}

export function PublishCheck({
  platform,
  check,
  fill,
  values,
  marksOf,
  workType,
  videoAssetId,
  planButtonId,
  onGo,
  onUndo,
  onConnect,
}: {
  platform: Platform;
  check: PublishChecklist;
  fill: Fill;
  values: PublishValues;
  marksOf: (platform: Platform) => VariantFieldMarks;
  workType: WorkType;
  /** The video a cover frame is taken from. */
  videoAssetId: string | null;
  planButtonId: string;
  /** To where an item is written: its field in 適配, the text or the pictures in 創作. */
  onGo: (field: PublishField | null) => void;
  onUndo: (field: PublishField) => void;
  onConnect: () => void;
}) {
  const rows = checkRows(check, values, workType);
  const line = fillLine(fill, marksOf);
  const fixes = fill.running || fill.fixable;
  return (
    <section
      className="pcheck"
      aria-label={t('workV2.checkTitle')}
      data-platform={platform}
      tabIndex={-1}
    >
      <header className="pcheck__head">
        <h2 className="pcheck__title">
          <PlatformIcon platform={platform} size={16} />
          {t('yejian.checkTitle', { platform: platformName(platform) })}
        </h2>
        {fixes &&
          (fill.running ? (
            <button
              type="button"
              className="ui-btn ui-btn--secondary ui-btn--sm"
              onClick={fill.stop}
            >
              <Icon name="close" size={12} />
              <span className="ui-btn__label">{t('publish.stop')}</span>
            </button>
          ) : (
            <button
              id={planButtonId}
              type="button"
              className="ui-btn ui-btn--ai ui-btn--sm"
              aria-haspopup="dialog"
              aria-keyshortcuts="Alt+Meta+E"
              title={t('fill.planTip')}
              disabled={fill.off || fill.busy}
              onClick={fill.open}
            >
              <Icon name="spark" size={14} />
              <span className="ui-btn__label">
                {fill.count > 0
                  ? t('workV2.checkFixAll', { count: fill.count })
                  : t('workV2.checkFixOthers')}
              </span>
            </button>
          ))}
      </header>
      <div className="pcheck__sum">
        <p className="pcheck__line">
          <span role="status" className="fill-line">
            {line === null ? (
              <>
                {checkLeft(rows).left === 0 && <Icon name="check" size={13} />}
                {summaryLine(rows)}
              </>
            ) : (
              <>
                {line.running && <span className="spin fill-spin" aria-hidden="true" />}
                {line.ok && <Icon name="check" size={13} />}
                {line.text}
              </>
            )}
          </span>
          {line?.undo === true && (
            <button
              type="button"
              className="link-btn"
              disabled={fill.busy || fill.offline}
              onClick={fill.undoAll}
            >
              {t('publish.undoAll')}
            </button>
          )}
        </p>
        <CopyAll platform={platform} values={values} />
      </div>
      <FillBanners fill={fill} />
      <ul className="pcheck__list">
        {rows.map((row) =>
          row.field === null ? (
            <PlainRow
              key={row.id}
              row={row}
              platform={platform}
              onGo={() => {
                if (row.id === 'account') onConnect();
                else onGo(null);
              }}
            />
          ) : (
            <FieldRow
              key={row.id}
              row={row}
              field={row.field}
              fill={fill}
              values={values}
              ai={
                row.field === 'summary' && values.description !== undefined
                  ? fill.run.ownWrites.description !== undefined
                  : marksOf(platform)[row.field] === 'ai'
              }
              workType={workType}
              videoAssetId={videoAssetId}
              onGo={onGo}
              onUndo={onUndo}
            />
          ),
        )}
      </ul>
      {fill.popover}
    </section>
  );
}

/** The text, too many pictures, and 公眾號's account: nothing AI can put right. */
function PlainRow({
  row,
  platform,
  onGo,
}: {
  row: CheckRow;
  platform: Platform;
  onGo: () => void;
}) {
  const { item, level } = row;
  if (item === null) return null;
  const name = checkItemName(item, platform);
  const missing = row.id === 'account' && level !== 'ok';
  return (
    <li className="pcheck__row" data-level={level} data-item={row.id}>
      <Icon key={level} name={CHECK_LEVEL_ICON[level]} size={15} />
      <div className="pcheck__what">
        {row.id === 'account' ? (
          <b className="pcheck__name">{name}</b>
        ) : (
          <button type="button" className="pcheck__name" onClick={onGo}>
            {name}
          </button>
        )}
        <span key={`${level}-${item.code}`} className="pcheck__detail">
          {item.code === 'filled' && item.actual !== null
            ? t('workV2.checkLength', { count: item.actual })
            : row.advice
              ? t('workV2.checkBodyLong', { count: (item.actual ?? 0) - (item.limit ?? 0) })
              : checkDetail(item)}
        </span>
      </div>
      {missing && (
        <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={onGo}>
          {t('workV2.checkConnect')}
        </button>
      )}
      {row.advice && (
        <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={onGo}>
          {t('workV2.checkGoShorten')}
        </button>
      )}
      {item.placeholders !== undefined && (
        <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={onGo}>
          {t('yejian.checkFix')}
        </button>
      )}
    </li>
  );
}

/** A cover that is a moment of the video has no picture of its own: take it from the video. */
function useFrame(videoId: string | null, at: number | null): string | null {
  const [frame, setFrame] = useState<{ at: number; url: string } | null>(null);
  useEffect(() => {
    setFrame(null);
    if (videoId === null || at === null) return;
    const grabber = new FrameGrabber(assetMediaUrl(videoId));
    let live = true;
    grabber
      .thumbnail(at)
      .then((url) => {
        if (live) setFrame({ at, url });
      })
      .catch(() => undefined);
    return () => {
      live = false;
      grabber.dispose();
    };
  }, [videoId, at]);
  return frame !== null && frame.at === at ? frame.url : null;
}

function FieldRow({
  row,
  field,
  fill,
  values,
  ai,
  workType,
  videoAssetId,
  onGo,
  onUndo,
}: {
  row: CheckRow;
  field: PublishField;
  fill: Fill;
  values: PublishValues;
  ai: boolean;
  workType: WorkType;
  videoAssetId: string | null;
  onGo: (field: PublishField) => void;
  onUndo: (field: PublishField) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const shown = field === 'cover' ? values.shown : null;
  const frame = useFrame(
    videoAssetId,
    shown !== null && 'time_seconds' in shown ? shown.time_seconds : null,
  );
  const cover = frame ?? values.coverUrl;
  const f = fill.rowOf(field);
  if (f === null) return null;
  const name = fieldName(field, f.platform);
  /** Gaps left for the person: they are said first, and AI is not offered. */
  const gaps = row.item?.placeholders !== undefined ? row.item : null;
  const live = fieldLive(fill, f);
  const failed = fieldFailed(fill, f);
  // A frame of the video stops 草稿箱 although the field has something in it.
  const level = row.level;
  const go = () => {
    onGo(field);
  };
  const press = (label: string) => {
    if (button.current !== null) fill.press(f, 'main', button.current, label);
  };
  const text =
    field === 'title'
      ? values.title
      : field === 'summary'
        ? (values.description ?? values.summary ?? '')
        : field === 'tags'
          ? values.tags.map((x) => `#${x}`).join(' ')
          : '';
  const state =
    live === 'queued'
      ? t('fill.queued')
      : (live ??
        failed ??
        (gaps !== null
          ? checkDetail(gaps)
          : f.stuck
            ? t('workV2.checkNoPicture')
            : f.need === 'empty'
              ? level === 'blocking'
                ? t('workV2.checkEmptyBlocks')
                : t('workV2.checkEmpty')
              : f.need === 'over' && f.limit !== null
                ? t(field === 'tags' ? 'workV2.checkTagsOver' : 'workV2.checkOver', {
                    count: f.count - f.limit,
                  }) + (level === 'blocking' ? ` · ${t('workV2.checkStopsDraft')}` : '')
                : level === 'blocking' && row.item !== null
                  ? checkDetail(row.item)
                  : field === 'cover'
                    ? t('workV2.checkCover', { ratio: mainCropRatioLabel(f.platform) })
                    : field === 'tags'
                      ? t('workV2.checkTags', { count: f.count })
                      : f.limit === null
                        ? t('workV2.checkLength', { count: charCount(text) })
                        : t('workV2.checkOf', { count: f.count, limit: f.limit })));
  const writing = live !== null && live !== 'queued';
  return (
    <>
      <li
        className="pcheck__row"
        data-level={writing ? 'run' : level}
        data-item={field}
        data-failed={failed === null ? undefined : ''}
      >
        {writing ? (
          <span className="spin fill-spin" aria-hidden="true" />
        ) : (
          <Icon key={level} name={CHECK_LEVEL_ICON[level]} size={15} />
        )}
        <div className="pcheck__what">
          <button
            type="button"
            className="pcheck__name"
            title={t('workV2.checkGo')}
            aria-label={t('workV2.checkFixNamed', { field: name })}
            onClick={go}
          >
            {name}
          </button>
          <span
            key={`${level}-${state}`}
            className="pcheck__detail num"
            {...(failed === null ? {} : { role: 'alert' })}
          >
            {state}
          </span>
          {gaps === null && cutsShared(f) && (
            <span className="pcheck__detail pcheck__detail--do">{t('fill.sharedOver')}</span>
          )}
          {creditsLeft(fill, f) && (
            <span className="pcheck__detail pcheck__detail--do">{t('fill.creditsLeft')}</span>
          )}
          {text !== '' && (
            <button
              type="button"
              className="pcheck__value"
              tabIndex={-1}
              title={t('workV2.checkGo')}
              dir="auto"
              onClick={go}
            >
              {text}
            </button>
          )}
          {field === 'cover' && cover !== null && (
            <img className="pcheck__cover" src={cover} alt={t('workV2.checkCoverNow')} />
          )}
        </div>
        <div className="pcheck__acts">
          {live !== null ? null : gaps !== null ? (
            <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={go}>
              {t('yejian.checkFix')}
            </button>
          ) : failed !== null ? (
            <button
              ref={button}
              type="button"
              className="ui-btn ui-btn--ai ui-btn--sm"
              disabled={fill.off || fill.busy}
              onClick={() => {
                retryField(fill, f, () => {
                  press(t('common.retry'));
                });
              }}
            >
              <Icon name="retry" size={13} />
              <span className="ui-btn__label">
                {t(refusedAsIs(fill, f) ? 'fill.tryAgain' : 'common.retry')}
              </span>
            </button>
          ) : f.need !== null && !f.stuck ? (
            <button
              ref={button}
              type="button"
              className="ui-btn ui-btn--ai ui-btn--sm"
              disabled={fill.off || fill.busy}
              onClick={() => {
                press(
                  f.need === 'empty' && field !== 'cover'
                    ? t('fill.fillVerb')
                    : mainLabel(f, workType),
                );
              }}
            >
              <Icon name="spark" size={13} />
              <span className="ui-btn__label">{mainLabel(f, workType)}</span>
            </button>
          ) : ai ? (
            <button
              type="button"
              className="link-btn pcheck__undo"
              aria-label={t('workV2.checkUndoNamed', { field: name })}
              disabled={fill.busy || fill.offline || fill.running}
              onClick={() => {
                onUndo(field);
              }}
            >
              {t('publish.undo')}
            </button>
          ) : null}
          {text !== '' && (
            <CopyButton
              key={f.platform}
              text={field === 'cover' ? '' : copyOf(f.platform, values)[field]}
              what={name}
            />
          )}
        </div>
      </li>
      <li className="pcheck__offer">
        <FieldOffer fill={fill} field={field} />
      </li>
    </>
  );
}

/** The preview toolbar's short answer; it opens the list in the side panel. */
export function CheckChip({ rows, onCheck }: { rows: readonly CheckRow[]; onCheck: () => void }) {
  const { left, blocking, account, advice } = checkLeft(rows);
  const tone = blocking > 0 ? 'block' : left + advice > 0 ? 'sug' : 'ok';
  return (
    <button
      type="button"
      className="ui-btn ui-btn--secondary ui-btn--sm v2-checkchip"
      data-tone={tone}
      aria-label={t('workV2.checkOpen')}
      title={t('workV2.checkOpen')}
      onClick={onCheck}
    >
      <span className="v2-checkchip__dot" aria-hidden="true" />
      {left === 0
        ? advice > 0
          ? t('workV2.checkAdvice', { count: advice })
          : t('workV2.checkAllGood')
        : account && left === 1
          ? t('workV2.checkChipAccount')
          : t('workV2.checkLeft', { count: left })}
    </button>
  );
}
