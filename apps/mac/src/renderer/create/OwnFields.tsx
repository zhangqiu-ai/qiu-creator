import type { Platform, VariantFieldMarks, WorkTextField, WorkType } from '@qiu-creator/contracts';
import { createPortal } from 'react-dom';
import { Icon } from '../Icon.js';
import { t } from '../i18n.js';
import {
  FieldAi,
  FieldOffer,
  FieldUnmet,
  FillBanners,
  fillLine,
  type Fill,
} from '../publish/Fill.js';
import type { FillRow } from '../publish/fill-model.js';
import { fieldName } from '../publish/PublishData.js';
import { useSlot } from '../slots.js';

/*
 * 創作's AI on the work's own fields (QC-268): the same buttons, window, undo and errors as 適配's
 * (Fill.tsx), drawn into places the editors' forms leave for them.
 */

export type OwnSlot = 'head' | 'title' | 'description';
export const ownSlotId = (workId: string, slot: OwnSlot): string => `v2-own-${slot}-${workId}`;

/** The place an editor's form leaves for `slot`. */
export function OwnPlace({ workId, slot }: { workId: string; slot: OwnSlot }) {
  return <div id={ownSlotId(workId, slot)} className={`own-place own-place--${slot}`} />;
}

export function OwnFields({
  workId,
  workType,
  fill,
  rows,
  marksOf,
  onGo,
  onTellAi,
}: {
  workId: string;
  workType: WorkType;
  fill: Fill;
  rows: readonly FillRow[];
  marksOf: (platform: Platform) => VariantFieldMarks;
  /** 還差 N 項: to one of them. */
  onGo: (row: FillRow) => void;
  onTellAi?: () => void;
}) {
  const head = useSlot(ownSlotId(workId, 'head'));
  const title = useSlot(ownSlotId(workId, 'title'));
  const description = useSlot(ownSlotId(workId, 'description'));
  const foot = (own: WorkTextField) => (
    <>
      <FieldAi
        fill={fill}
        field={own === 'title' ? 'title' : 'summary'}
        workType={workType}
        mark={
          fill.run.ownWrites[own] !== undefined && (
            <span className="pd-chip pd-chip--ai">
              <Icon name="spark" size={11} />
              {t('publish.aiFilled')}
              <button
                type="button"
                className="pd-chip__act"
                disabled={fill.busy || fill.offline}
                onClick={() => {
                  fill.undoOwn(own);
                }}
              >
                {t('create.undo')}
              </button>
            </span>
          )
        }
        {...(onTellAi === undefined ? {} : { onTell: onTellAi })}
      />
      <FieldOffer fill={fill} field={own === 'title' ? 'title' : 'summary'} />
      <FieldUnmet
        fill={fill}
        field={own === 'title' ? 'title' : 'summary'}
        value={fill.rowOf(own === 'title' ? 'title' : 'summary')?.count ?? 0}
      />
    </>
  );
  return (
    <>
      {head !== null &&
        createPortal(<OwnHead fill={fill} rows={rows} marksOf={marksOf} onGo={onGo} />, head)}
      {title !== null && createPortal(foot('title'), title)}
      {description !== null && createPortal(foot('description'), description)}
      {fill.popover}
    </>
  );
}

function OwnHead({
  fill,
  rows,
  marksOf,
  onGo,
}: {
  fill: Fill;
  rows: readonly FillRow[];
  marksOf: (platform: Platform) => VariantFieldMarks;
  onGo: (row: FillRow) => void;
}) {
  const line = fillLine(fill, marksOf);
  const gaps = rows.filter((r) => r.need !== null);
  return (
    <>
      <div className="own-head">
        <p className="pd-gaps">
          <span role="status" className="fill-line">
            {line !== null && (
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
              className="link-btn pd-gap"
              disabled={fill.busy || fill.offline}
              onClick={fill.undoAll}
            >
              {t('fill.undoAll')}
            </button>
          )}
          {line?.undo === true && gaps.length > 0 && <span aria-hidden="true"> · </span>}
          {line?.running !== true && gaps.length > 0 && (
            <>
              {t('create.gapsLead', { count: gaps.length })}
              {gaps.map((r, i) => (
                <span key={r.field}>
                  {i > 0 && t('publish.listSep')}
                  <button
                    type="button"
                    className={
                      r.need === 'over' ? 'link-btn pd-gap pd-gap--over' : 'link-btn pd-gap'
                    }
                    onClick={() => {
                      onGo(r);
                    }}
                  >
                    {fieldName(r.field, r.platform)}
                  </button>
                </span>
              ))}
            </>
          )}
        </p>
        {fill.running ? (
          <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={fill.stop}>
            <Icon name="close" size={13} />
            {t('publish.stop')}
          </button>
        ) : (
          fill.any && (
            <button
              type="button"
              className="ui-btn ui-btn--ai ui-btn--sm"
              data-item="fill"
              title={t('fill.planTip')}
              aria-keyshortcuts="Alt+Meta+E"
              disabled={fill.off || fill.busy}
              onClick={fill.open}
            >
              <Icon name="spark" size={13} />
              {fill.count > 0
                ? t('fill.planButton', { count: fill.count })
                : t('fill.planButtonNone')}
            </button>
          )
        )}
      </div>
      <FillBanners fill={fill} />
    </>
  );
}
