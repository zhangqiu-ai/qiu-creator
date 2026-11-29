import { formatWhen, t } from '../i18n.js';
import { Icon } from '../Icon.js';
import { isActive, taskCounts } from './draft-model.js';
import { useDraftStore } from './context.js';
import { useLiveTasks, useSummariesSnapshot } from './draft-store.js';
import './draft.css';

/**
 * A work's drafts in the work list (QC-137, 原型 v17 紀錄): shown only on works
 * sent before — the count and the last good send, a failure, or the live
 * count while sending — and 「已修改，未重傳」 under it when the work changed
 * since its draft. Works never sent show nothing. Fixed slot, tabular
 * numbers, so the row does not move as the count changes.
 */
export function DraftChip({ workId }: { workId: string }) {
  const store = useDraftStore();
  const summaries = useSummariesSnapshot(store);
  const live = useLiveTasks(store).get(workId) ?? null;
  if (live !== null && isActive(live)) {
    const { done, total } = taskCounts(live);
    return (
      <span className="dr-chip dr-chip--run" data-draft-chip="running">
        <Icon name="send" size={11} />
        {t('draft.chipRunning', { done: String(done), total: String(total) })}
      </span>
    );
  }
  const s = summaries.get(workId);
  const last = s?.last ?? null;
  if (s === undefined || last === null) return null;
  if (!last.ok)
    return (
      <span className="dr-chip dr-chip--bad" data-draft-chip="failed">
        <Icon name="alert" size={11} />
        {t('draft.chipFailed')}
      </span>
    );
  return (
    <span className="dr-chip-wrap">
      <span className="dr-chip dr-chip--ok" data-draft-chip="ok">
        <Icon name="send" size={11} />
        {t('draft.chipDone', { count: String(s.count), when: formatWhen(last.at) })}
      </span>
      {s.modified && <span className="dr-chip__mod">{t('draft.statusModified')}</span>}
    </span>
  );
}
