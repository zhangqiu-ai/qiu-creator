import { createFocusRecovery } from '@ui-sdk/core';
import { Button } from '@ui-sdk/react/button';
import type { ComponentProps } from 'react';

const recovery = createFocusRecovery<null>({
  fallback: () => document.querySelector<HTMLElement>('.creator-bot .bot-input'),
});
const keep = (el: HTMLElement | null) =>
  el === null ? undefined : recovery.bind(el, { key: 'act', props: null });

/** A button that ends its own card: focus stays on it while it works, then goes to the input. */
export function ActButton(props: ComponentProps<typeof Button>) {
  return <Button {...props} ref={keep} focusableWhenDisabled />;
}
