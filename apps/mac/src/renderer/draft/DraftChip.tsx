import { formatWhen, t } from '../i18n.js';
import { PlatformIcon } from '@qiu-creator/platform-icons';
import { Tip } from '../Tip.js';
import { isActive, taskCounts } from './draft-model.js';
import { useDraftStore } from './context.js';
import { useLiveTasks, useSummariesSnapshot } from './draft-store.js';
import './draft.css';

/**
 * A work's drafts in the work list (QC-137, 原型 v17 紀錄), as a small mark (QC-193): shown only on
 * works sent before — 「已送草稿」, 「草稿失敗」 or the live count while sending — and the full
 * account of it (the count, when, how it ended, 「已修改，未重傳」) in its tooltip. It is short and
 * never wraps, so a card's lines and a row do not change with it; a failure is red, a draft the
 * work has moved on from carries a dot.
 */
export function DraftChip({ workId }: { workId: string }) {
  const store = useDraftStore();
  const summaries = useSummariesSnapshot(store);
  const live = useLiveTasks(store).get(workId) ?? null;
  if (live !== null && isActive(live)) {
    const { done, total } = taskCounts(live);
    const text = t('draft.chipRunning', { done: String(done), total: String(total) });
    return (
      <Tip text={text}>
        <span
          className="dr-chip dr-chip--run"
          data-draft-chip="running"
          role="img"
          aria-label={text}
        >
          <PlatformIcon platform="wechat_mp" size={12} />
          <span className="dr-chip__text">{text}</span>
        </span>
      </Tip>
    );
  }
  const s = summaries.get(workId);
  const last = s?.last ?? null;
  if (s === undefined || last === null) return null;
  if (!last.ok) {
    const tip = t('draft.chipTipFailed', { when: formatWhen(last.at) });
    return (
      <Tip text={tip}>
        <span className="dr-chip dr-chip--bad" data-draft-chip="failed" role="img" aria-label={tip}>
          <PlatformIcon platform="wechat_mp" size={12} status="warn" />
          <span className="dr-chip__text">{t('draft.chipMarkFailed')}</span>
        </span>
      </Tip>
    );
  }
  const tip = [
    t('draft.chipDone', { count: String(s.count), when: formatWhen(last.at) }),
    s.modified ? t('draft.statusModified') : '',
  ]
    .filter((x) => x !== '')
    .join(' · ');
  return (
    <Tip text={tip}>
      <span
        className="dr-chip dr-chip--ok"
        data-draft-chip="ok"
        data-modified={s.modified ? 'true' : undefined}
        role="img"
        aria-label={tip}
      >
        <PlatformIcon platform="wechat_mp" size={12} />
        <span className="dr-chip__text">{t('draft.chipMark')}</span>
        {s.modified && <span className="dr-chip__dot" aria-hidden="true" />}
      </span>
    </Tip>
  );
}
