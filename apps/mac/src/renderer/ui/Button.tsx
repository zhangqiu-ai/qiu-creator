import { Button } from '@ui-sdk/react/button';
import type { ComponentProps, ReactNode } from 'react';
import { Icon, type IconName } from '../Icon.js';
import { Tip } from '../Tip.js';

/*
 * v2 buttons (QC-161 M2-2, the Token board's component row): primary,
 * secondary, ghost, AI, danger, and icon-only, which is named by `label` and
 * shows it as its tip. 32px tall (the board), 28px with `size="sm"`.
 */

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'ai' | 'danger';

type BaseProps = Omit<ComponentProps<typeof Button>, 'children' | 'className'> & {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  icon?: IconName;
  /** After the label, like the › of 「進入適配」. */
  iconEnd?: IconName;
  className?: string;
};

export function buttonClass(
  variant: ButtonVariant,
  size: 'sm' | 'md' = 'md',
  iconOnly = false,
): string {
  return `ui-btn ui-btn--${variant}${size === 'sm' ? ' ui-btn--sm' : ''}${
    iconOnly ? ' ui-btn--icon' : ''
  }`;
}

export function UiButton({
  variant = 'secondary',
  size = 'md',
  icon,
  iconEnd,
  className,
  children,
  ...rest
}: BaseProps & { children: ReactNode }) {
  return (
    <Button
      {...rest}
      className={`${buttonClass(variant, size)}${className === undefined ? '' : ` ${className}`}`}
    >
      {icon !== undefined && <Icon name={icon} size={14} />}
      <span className="ui-btn__label">{children}</span>
      {iconEnd !== undefined && <Icon name={iconEnd} size={14} />}
    </Button>
  );
}

export function UiIconButton({
  variant = 'secondary',
  size = 'md',
  icon,
  label,
  className,
  ...rest
}: Omit<BaseProps, 'iconEnd'> & { icon: IconName; label: string }) {
  return (
    <Tip text={label}>
      <Button
        {...rest}
        aria-label={label}
        className={`${buttonClass(variant, size, true)}${
          className === undefined ? '' : ` ${className}`
        }`}
      >
        <Icon name={icon} size={16} />
      </Button>
    </Tip>
  );
}
