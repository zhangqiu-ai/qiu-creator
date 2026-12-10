import { createRovingFocus, definePrimitive } from '@ui-sdk/core';

/**
 * The asset drawer's grid of tiles (QC-039), on UI SDK's roving focus
 * (QC-124): one tab stop, ← → by one, ↑ ↓ by a row, Home and End; a tile is
 * pressed (a click, ↩ or Space) to insert it.
 */
export interface DrawerGridOptions {
  /** Tiles per row, for ↑ ↓. */
  columns?: number;
  onActivate?: (key: string, el?: HTMLElement) => void;
}

const STEP: Readonly<Record<string, 'left' | 'right' | 'up' | 'down'>> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

/** Where a key moves in a grid of `columns` flowing left to right; stays at the edges. */
export function gridStep(
  keys: readonly string[],
  from: string,
  key: string,
  columns: number,
): string | undefined {
  const at = keys.indexOf(from);
  if (at < 0) return undefined;
  if (key === 'Home') return keys[0];
  if (key === 'End') return keys.at(-1);
  const dir = STEP[key];
  if (dir === undefined) return undefined;
  const by = dir === 'left' ? -1 : dir === 'right' ? 1 : dir === 'up' ? -columns : columns;
  return keys[Math.max(0, Math.min(keys.length - 1, at + by))];
}

export const drawerGrid = definePrimitive({
  name: 'drawer-grid',
  options: { columns: 'number', onActivate: 'callback' },
  state: (options: DrawerGridOptions) => ({
    focused: null as string | null,
    columns: options.columns ?? 2,
  }),
  api: (context) => {
    // The tiles in order, read when a key is pressed (filled in once roving exists).
    const tiles = { keys: (): string[] => [] };
    const roving = createRovingFocus(context, {
      slot: 'tile',
      key: 'focused',
      orientation: () => 'both',
      move: (event, { from }): string | undefined =>
        gridStep(tiles.keys(), from.key, event.key, context.options().columns ?? 2),
    });
    tiles.keys = () => roving.items().map((item) => item.key);
    return {
      roving,
      activate: (key: string, el?: HTMLElement) => {
        context.options().onActivate?.(key, el);
      },
    };
  },
  slots: (slot) => ({
    root: slot({
      role: 'listbox',
      keys: { none: 'Each tile handles the arrows, Home and End.' },
    }),
    tile: slot<{ value: string }>({
      role: 'option',
      props: { value: 'string' },
      focus: 'roving',
      keys: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'],
      attrs: (state, part) => ({
        tabindex: part.api.roving.tabIndex(state, part),
        'aria-selected': String(state.focused === part.key),
      }),
      press: ({ api, key, el }) => {
        api.activate(key, el);
      },
      on: {
        keydown: (event, { el, api }) => {
          if (el !== undefined) api.roving.keydown(event, el);
        },
      },
      bind: (el, part) => part.api.roving.bind(el, part),
    }),
  }),
});
