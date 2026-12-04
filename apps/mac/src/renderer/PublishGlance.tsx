import { Button } from '@ui-sdk/react/button';
import { PlatformIcon } from '@qiu-creator/platform-icons';
import { Icon } from './Icon.js';
import { t } from './i18n.js';
import { shortPlatform } from './image-post.js';
import { useWorkFrameOf, type PlatformReport } from './work-v2.js';

/*
 * 發布快覽 (QC-161 M2-4, board 06): each platform's state for this work, as
 * its preview reports it. It only shows; changing anything is in 適配, which a
 * row opens on that platform. The same list is 發布's checklist column.
 * Every state is an icon and words, never a colour alone (the M0 finding that
 * an over-limit and a conflict looked the same).
 */

type Tone = 'done' | 'partial' | 'empty' | 'over' | 'conflict';

function toneOf(p: PlatformReport): Tone {
  if (p.conflict) return 'conflict';
  if (p.over) return 'over';
  if (p.filled === 0) return 'empty';
  return p.filled >= p.total ? 'done' : 'partial';
}

function stateText(p: PlatformReport, tone: Tone): string {
  if (tone === 'conflict') return t('workV2.conflict');
  if (tone === 'done') return t('workV2.allFilled');
  if (tone === 'empty') return t('workV2.notFilled');
  const filled = t('publish.tabDone', { filled: p.filled, total: p.total });
  return tone === 'over' ? `${filled} · ${t('workV2.over')}` : filled;
}

export function PublishGlance({
  workId,
  checklist = false,
}: {
  workId: string;
  /** 發布's column: titled 發布檢查, without the mode buttons. */
  checklist?: boolean;
}) {
  const frame = useWorkFrameOf((f) => f.platformsOf(workId));
  const list = frame.platformsOf(workId);
  const toAdapt = (platform?: PlatformReport['platform']) => {
    if (platform !== undefined) frame.askPlatform(workId, platform);
    frame.setMode(workId, 'adapt');
  };
  return (
    <aside
      className={checklist ? 'panel v2-glance v2-glance--checklist' : 'panel v2-glance'}
      aria-label={t(checklist ? 'workV2.checklist' : 'workV2.glance')}
    >
      {checklist && <h2 className="v2-glance__title">{t('workV2.checklist')}</h2>}
      {list.length === 0 ? (
        <p className="v2-glance__note">{t('workV2.glanceEmpty')}</p>
      ) : (
        <ul className="v2-glance__list">
          {list.map((p) => {
            const tone = toneOf(p);
            return (
              <li key={p.platform}>
                <Button
                  className="v2-glance__row"
                  data-tone={tone}
                  onClick={() => {
                    toAdapt(p.platform);
                  }}
                >
                  <PlatformIcon
                    platform={p.platform}
                    size={16}
                    status={tone === 'done' ? 'ok' : 'warn'}
                  />
                  <span className="v2-glance__text">
                    <b>{shortPlatform(p.platform)}</b>
                    <span className="v2-glance__state">{stateText(p, tone)}</span>
                  </span>
                  <Icon name="chevronRight" size={14} />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {!checklist && (
        <div className="v2-glance__actions">
          <Button
            className="ui-btn ui-btn--secondary ui-btn--sm"
            onClick={() => {
              toAdapt();
            }}
          >
            {t('workV2.toAdapt')}
          </Button>
          <Button
            className="ui-btn ui-btn--secondary ui-btn--sm"
            onClick={() => {
              frame.setMode(workId, 'publish');
            }}
          >
            {t('workV2.toPublish')}
          </Button>
        </div>
      )}
      <p className="v2-glance__note">
        {t(checklist ? 'workV2.checklistNote' : 'workV2.glanceNote')}
      </p>
    </aside>
  );
}
