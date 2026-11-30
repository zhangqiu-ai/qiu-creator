import { Field, FieldError, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import type { ComponentProps } from 'react';

/*
 * A v2 single-line field (QC-161 M2-2): 36px, the control border, and on
 * focus or error a 1px coloured edge with a 3px halo, as the Token board
 * draws it. `error` puts the field in its invalid state with that message.
 */
export function TextField({
  label,
  hideLabel = false,
  error,
  className,
  ...input
}: Omit<ComponentProps<typeof Input>, 'className'> & {
  label: string;
  hideLabel?: boolean;
  error?: string;
  className?: string;
}) {
  return (
    <Field
      className={`ui-field${className === undefined ? '' : ` ${className}`}`}
      invalid={error === undefined ? undefined : true}
    >
      <FieldLabel className={hideLabel ? 'ui-field__label visually-hidden' : 'ui-field__label'}>
        {label}
      </FieldLabel>
      <Input {...input} className="ui-input" />
      {error !== undefined && (
        <FieldError match className="ui-field__error">
          {error}
        </FieldError>
      )}
    </Field>
  );
}
