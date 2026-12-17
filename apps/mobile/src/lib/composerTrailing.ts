/**
 * What the composer shows at its right end (the conversation pages, Home and Bot):
 * - `stop` while a stoppable job runs;
 * - `busy` while a message is being sent;
 * - `label` for the draft flows, a text button (起草 / 繼續草稿);
 * - `send` once there is text: a black round button with an up arrow;
 * - `mic` when the box is empty.
 */
export type ComposerTrailing =
  | { kind: 'stop' }
  | { kind: 'busy' }
  | { kind: 'label'; enabled: boolean }
  | { kind: 'send'; enabled: boolean }
  | { kind: 'mic'; enabled: boolean };

export function composerTrailing(input: {
  text: string;
  /** A job the composer can stop (Home's running request). */
  stoppable: boolean;
  /**
   * What is running takes one more wish into the same reply: with text in the box the button
   * sends it (instead of stopping) and the author can still stop with an empty box.
   */
  joinable?: boolean;
  sending: boolean;
  /** A draft flow, whose button says what it does. */
  labelled: boolean;
  /** Sending is not possible now (offline, waiting for a confirmation, …). */
  disabled: boolean;
}): ComposerTrailing {
  const hasText = input.text.trim() !== '';
  if (input.stoppable && !(input.joinable === true && hasText)) return { kind: 'stop' };
  if (input.sending) return { kind: 'busy' };
  if (input.labelled) return { kind: 'label', enabled: hasText && !input.disabled };
  if (hasText) return { kind: 'send', enabled: !input.disabled };
  return { kind: 'mic', enabled: !input.disabled };
}

/** The placeholder is centred while the empty box is not focused, and starts left otherwise. */
export function composerTextAlign(input: {
  focused: boolean;
  text: string;
  labelled: boolean;
}): 'left' | 'center' {
  return input.focused || input.text.length > 0 || input.labelled ? 'left' : 'center';
}
