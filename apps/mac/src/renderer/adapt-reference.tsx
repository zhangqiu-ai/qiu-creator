import { useSyncExternalStore } from 'react';
import { t } from './i18n.js';
import { Icon } from './Icon.js';
import { isV2 } from './shell.js';
import { workFrame } from './work-v2.js';

/*
 * v2 適配 (QC-161 M4 for articles, M5 for 貼圖 and 視頻; V-03): the work's
 * own content is a reference to read beside the platform fields. It cannot
 * be changed there; 編輯原稿 goes back to 創作.
 */

/** True while the work is in v2's 適配: its editor is a read-only reference. */
export function useReference(workId: string): boolean {
  return useSyncExternalStore(
    workFrame().subscribe,
    () => isV2() && workFrame().mode(workId) === 'adapt',
  );
}

/** 「原稿參考 · 唯讀」 above the reference, with 編輯原稿. */
export function ReferenceBar({ workId, onEdit }: { workId: string; onEdit?: () => void }) {
  return (
    <div className="v2-srcbar" role="group" aria-label={t('workV2.adaptSource')}>
      <Icon name="lock" size={13} />
      <span className="v2-srcbar__label">{t('workV2.adaptSource')}</span>
      <span className="v2-srcbar__grow" />
      <button
        type="button"
        className="ui-btn ui-btn--ghost ui-btn--sm v2-srcbar__close"
        onClick={() => {
          workFrame().setReferenceOpen(workId, false);
        }}
      >
        <Icon name="close" size={14} />
        {t('workV2.closeSource')}
      </button>
      <button
        type="button"
        className="ui-btn ui-btn--ghost ui-btn--sm v2-srcbar__edit"
        onClick={() => {
          workFrame().setMode(workId, 'create');
          if (onEdit !== undefined) requestAnimationFrame(onEdit);
        }}
      >
        <Icon name="doc" size={14} />
        {t('workV2.adaptEditSource')}
      </button>
    </div>
  );
}
