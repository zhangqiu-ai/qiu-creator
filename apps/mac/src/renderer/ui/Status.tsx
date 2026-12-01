import { Button } from '@ui-sdk/react/button';
import { Icon, type IconName } from '../Icon.js';
import type { MessageKey } from '@qiu-creator/i18n';
import { t } from '../i18n.js';

/*
 * Status icons and save states (QC-161 M2-2). Every state pairs its icon with
 * text, so colour never carries the meaning alone (this is the M0 finding
 * that the editor tab's conflict and over-limit dots looked the same).
 */

export type Readiness = 'ready' | 'incomplete' | 'blocked' | 'unconfigured' | 'processing';

const READINESS: Record<Readiness, { icon: IconName; key: MessageKey }> = {
  ready: { icon: 'checkCircle', key: 'ui.statusReady' },
  incomplete: { icon: 'alertCircle', key: 'ui.statusIncomplete' },
  blocked: { icon: 'xCircle', key: 'ui.statusBlocked' },
  unconfigured: { icon: 'circleDashed', key: 'ui.statusUnconfigured' },
  processing: { icon: 'loader', key: 'ui.statusProcessing' },
};

export function StatusLabel({ status, label }: { status: Readiness; label?: string }) {
  const { icon, key } = READINESS[status];
  return (
    <span className="ui-status" data-status={status}>
      <Icon name={icon} size={16} />
      <span className="ui-status__text">{label ?? t(key)}</span>
    </span>
  );
}

export type SaveStateKind = 'saved' | 'unsaved' | 'saving' | 'failed' | 'conflict' | 'readOnly';

export function SaveState({
  state,
  at,
  onRetry,
  onCompare,
}: {
  state: SaveStateKind;
  /** When it was saved (「已儲存 15:20」); a narrow status bar hides it. */
  at?: string;
  onRetry?: () => void;
  onCompare?: () => void;
}) {
  return (
    <span className="ui-save" data-state={state} role="status">
      {state === 'saved' && (
        <>
          <Icon name="check" size={14} />
          {t('ui.saved')}
          {at !== undefined && <span className="ui-save__at num">{at}</span>}
        </>
      )}
      {state === 'unsaved' && (
        <>
          <span className="ui-save__dot" aria-hidden="true" />
          {t('ui.unsaved')}
        </>
      )}
      {state === 'saving' && (
        <>
          <Icon name="loader" size={14} />
          {t('ui.saving')}
        </>
      )}
      {state === 'failed' && (
        <>
          <Icon name="alertCircle" size={14} />
          {t('ui.saveFailed')}
          {onRetry !== undefined && (
            <>
              <span aria-hidden="true">·</span>
              <Button className="ui-save__action" onClick={onRetry}>
                {t('ui.retry')}
              </Button>
            </>
          )}
        </>
      )}
      {state === 'conflict' && (
        <>
          <Icon name="merge" size={14} />
          {t('ui.conflict')}
          {onCompare !== undefined && (
            <>
              <span aria-hidden="true">·</span>
              <Button className="ui-save__action" onClick={onCompare}>
                {t('ui.compare')}
              </Button>
            </>
          )}
        </>
      )}
      {state === 'readOnly' && (
        <>
          <Icon name="lock" size={14} />
          {t('ui.readOnly')}
        </>
      )}
    </span>
  );
}
