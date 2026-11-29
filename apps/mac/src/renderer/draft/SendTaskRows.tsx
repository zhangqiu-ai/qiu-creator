import { Chip } from '../Chip.js';
import { t } from '../i18n.js';
import { Icon } from '../Icon.js';
import { progressStyle } from '../motion.js';
import { isActive, taskCounts } from './draft-model.js';
import { useDraftStore } from './context.js';
import { useRecentSends } from './draft-store.js';

/**
 * Sends to Drafts in 匯入任務 (QC-137, 原型 v17 進度): they are long tasks
 * of the local service like imports, so a send started in a closed window
 * is still found here with its real count.
 */
export function SendTaskRows() {
  const sends = useRecentSends(useDraftStore()).slice(0, 10);
  if (sends.length === 0) return null;
  return (
    <ul className="trows trows--sends" aria-label={t('draft.sendToDraft')}>
      {sends.map((task) => {
        const { done, total } = taskCounts(task);
        const active = isActive(task);
        const pct = total === 0 ? null : Math.round((done / total) * 100);
        const ok = task.state === 'done';
        return (
          <li key={task.id} className="trow" data-send-task={task.id}>
            <span className="trow__icon" aria-hidden="true">
              <Icon name="send" size={14} />
            </span>
            <div className="trow__main">
              <div className="trow__line">
                <span className="trow__name">{t('draft.taskTitle', { title: task.title })}</span>
              </div>
            </div>
            <div className="trow__status">
              <span className="trow__chip">
                <Chip tone={active ? 'warn' : ok ? 'ok' : 'bad'}>
                  {active
                    ? `${String(done)}/${String(total)}`
                    : ok
                      ? t('draft.taskDone')
                      : t('draft.taskFailed')}
                </Chip>
              </span>
              {active && (
                <div
                  className={pct === null ? 'bar bar--indeterminate' : 'bar'}
                  role="progressbar"
                  aria-label={task.title}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct ?? undefined}
                >
                  <span style={progressStyle(pct)} />
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
