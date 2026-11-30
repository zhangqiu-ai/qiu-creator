import { Button } from '@ui-sdk/react/button';
import { Icon } from '../Icon.js';
import { t } from '../i18n.js';

/* Tag and suggestion pills, and where a field's value came from (QC-161 M2-2). */

export function TagPill({ tag, onRemove }: { tag: string; onRemove?: () => void }) {
  return (
    <span className="ui-tag">
      <span className="ui-tag__text">{tag}</span>
      {onRemove !== undefined && (
        <Button
          className="ui-tag__remove"
          aria-label={t('ui.removeTag', { tag })}
          onClick={onRemove}
        >
          <Icon name="close" size={12} />
        </Button>
      )}
    </span>
  );
}

/** A suggested value the user can take with one press (dashed: not theirs yet). */
export function SuggestPill({ label, onAccept }: { label: string; onAccept: () => void }) {
  return (
    <Button className="ui-suggest" onClick={onAccept}>
      <Icon name="plus" size={12} />
      {label}
    </Button>
  );
}

/** AI filled the field (with its undo), or the user changed it by hand. */
export function FieldOrigin({ origin, onUndo }: { origin: 'ai' | 'manual'; onUndo?: () => void }) {
  if (origin === 'manual')
    return (
      <span className="ui-origin" data-origin="manual">
        <Icon name="lock" size={14} />
        {t('ui.manualEdited')}
      </span>
    );
  return (
    <span className="ui-origin" data-origin="ai">
      <span className="ui-origin__ai">
        <Icon name="spark" size={14} />
        {t('ui.aiFilled')}
      </span>
      {onUndo !== undefined && (
        <Button className="ui-origin__undo" onClick={onUndo}>
          <Icon name="undo" size={14} />
          {t('ui.undoFill')}
        </Button>
      )}
    </span>
  );
}
