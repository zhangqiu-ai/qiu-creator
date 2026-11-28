import {
  createChange,
  createReorder,
  createRovingFocus,
  definePrimitive,
  reorderMessage,
  type ChangeDetails,
  type ReorderDraft,
  type ReorderMessage,
  type ReorderReason,
} from '@ui-sdk/core';

/**
 * The simulated phone's row of images (QC-084), sorted by pointer or keyboard
 * with UI SDK's `createReorder` (QC-124): drag a picture, or focus one, pick
 * it up with Space, move it with ← →, put it down with Space; Esc puts it
 * back. Screen readers hear each step in the interface language (`message`).
 */
export interface ImageStripOptions {
  value?: string[];
  onValueChange?: (value: string[], details: ChangeDetails<ReorderReason>) => void;
  /** What screen readers hear at each step; UI SDK's English otherwise. */
  message?: (message: ReorderMessage) => string;
}

export const imageStrip = definePrimitive({
  name: 'image-strip',
  options: { value: 'list', onValueChange: 'callback', message: 'callback' },
  controlled: ['value'],
  state: (options: ImageStripOptions) => ({
    value: options.value ?? [],
    moving: null as ReorderDraft | null,
    focused: null as string | null,
  }),
  sync: (options) => (options.value === undefined ? {} : { value: options.value }),
  api: (context) => {
    const change = createChange(context);
    const roving = createRovingFocus(context, {
      slot: 'thumb',
      key: 'focused',
      orientation: () => 'horizontal',
    });
    const reorder = createReorder(context, {
      slot: 'thumb',
      key: 'value',
      draft: 'moving',
      orientation: () => 'horizontal',
      set: (value, details) => change('value', value, details),
      message: (m) => context.options().message?.(m) ?? reorderMessage(m),
    });
    return { roving, reorder };
  },
  slots: (slot) => ({
    root: slot({
      role: 'listbox',
      keys: { none: 'Each picture handles the arrows, Space and Esc.' },
      attrs: () => ({ 'aria-orientation': 'horizontal' }),
      // The order to draw: the draft's while a picture moves.
      state: (state, part) => ({ order: part.api.reorder.order(state) }),
    }),
    thumb: slot<{ value: string }>({
      role: 'option',
      props: { value: 'string' },
      focus: 'roving',
      press: { none: 'A press does nothing: Space picks the picture up, a drag moves it.' },
      keys: ['ArrowLeft', 'ArrowRight', 'Home', 'End', ' ', 'Enter', 'Escape'],
      attrs: (state, part) => ({
        tabindex: part.api.roving.tabIndex(state, part),
        'aria-selected': String(part.api.reorder.moving(state, part.key)),
        'data-grabbed': part.api.reorder.dragging(state, part.key) ? '' : undefined,
      }),
      on: {
        keydown: (event, { el, api, key }) => {
          if (el === undefined) return;
          if (!api.reorder.keydown(event, key)) {
            api.roving.keydown(event, el);
          }
        },
        pointerdown: (event, { api, key }) => {
          api.reorder.pointerdown(event, key);
        },
      },
      bind: (el, part) => {
        const cleanups = [part.api.roving.bind(el, part), part.api.reorder.bind(el, part)];
        return () => {
          for (const cleanup of cleanups) cleanup();
        };
      },
    }),
  }),
});
