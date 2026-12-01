import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import { t } from '../i18n.js';

/* The segmented mode switch (創作／適配／發布), QC-161 M2-2. */

export type WorkMode = 'create' | 'adapt' | 'publish';

const MODES: readonly WorkMode[] = ['create', 'adapt', 'publish'];

const LABEL = {
  create: 'ui.modeCreate',
  adapt: 'ui.modeAdapt',
  publish: 'ui.modePublish',
} as const;

export function ModeSwitch({
  value,
  onChange,
}: {
  value: WorkMode;
  onChange: (mode: WorkMode) => void;
}) {
  return (
    <SegmentedControl
      className="ui-seg"
      aria-label={t('ui.modes')}
      value={value}
      onValueChange={(next) => {
        const mode = MODES.find((m) => m === next);
        if (mode !== undefined) onChange(mode);
      }}
    >
      <SegmentedControlIndicator className="ui-seg__indicator" />
      {MODES.map((mode) => (
        <SegmentedControlItem key={mode} value={mode} className="ui-seg__item">
          {t(LABEL[mode])}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}
