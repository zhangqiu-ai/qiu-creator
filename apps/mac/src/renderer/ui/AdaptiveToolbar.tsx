import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu';
import { Toolbar, ToolbarButton, ToolbarSeparator } from '@ui-sdk/react/toolbar';
import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icon, type IconName } from '../Icon.js';
import { t } from '../i18n.js';
import { Tip } from '../Tip.js';
import { collapseAt, type FitGroup, type FitMetrics } from './collapse.js';

/*
 * The adaptive toolbar (QC-161 M2-2, DESIGN.md 「自適應收合」). It measures its
 * own width, which is its column's, and each item once (with its label and as
 * an icon) in a hidden ruler; it collapses only when its content does not fit,
 * in the order of collapse.ts: tighter gaps, icons only, 「更多」 (a UI SDK
 * Menu), then whole groups wrap. Arrow keys, the one tab stop and the menu are
 * UI SDK's Toolbar and Menu.
 */

export interface ToolItem {
  id: string;
  label: string;
  icon?: IconName;
  /** Always icon-only (its name is the tip), like 粗體 or 斜體. */
  iconOnly?: boolean;
  /** Gives up its label at this rank (lower first); leave out to keep it. */
  iconRank?: number;
  /** Moves into 「更多」 at this rank (lower first); leave out to keep it in the bar. */
  moreRank?: number;
  variant?: 'ghost' | 'ai' | 'secondary';
  /** Off, with `title` saying why (QC-161 M4). */
  disabled?: boolean;
  title?: string;
  keyshortcuts?: string;
  onSelect: () => void;
}

export interface ToolGroup {
  id: string;
  items: readonly ToolItem[];
}

export function useContainerWidth<T extends HTMLElement>(): [
  React.RefObject<T | null>,
  number | null,
] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const style = getComputedStyle(el);
    setWidth(el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setWidth(entry.contentRect.width);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, []);
  return [ref, width];
}

const GAPS = { itemGap: 2, groupGap: 8, tightGroupGap: 2, separator: 1 } as const;

type Measured = Readonly<Record<string, number>>;

const sameWidths = (a: Measured, b: Measured): boolean => {
  const keys = Object.keys(b);
  return keys.length === Object.keys(a).length && keys.every((k) => a[k] === b[k]);
};

const itemClass = (item: ToolItem, iconOnly: boolean): string =>
  `ui-btn ui-btn--${item.variant ?? 'ghost'} ui-btn--sm${iconOnly ? ' ui-btn--icon' : ''}`;

export function AdaptiveToolbar({
  label,
  groups,
  natural = false,
  className,
}: {
  label: string;
  groups: readonly ToolGroup[];
  /**
   * QC-161 M4: in a row with other things (the mode bar), take the width the
   * uncollapsed content needs and shrink from there, instead of filling the column.
   */
  natural?: boolean;
  className?: string;
}) {
  const [ref, width] = useContainerWidth<HTMLDivElement>();
  const ruler = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<Measured>({});

  // Measured after every render: the language, the font or a label may have changed.
  useLayoutEffect(() => {
    const next: Record<string, number> = {};
    for (const el of ruler.current?.querySelectorAll<HTMLElement>('[data-measure]') ?? [])
      next[el.dataset['measure'] ?? ''] = el.getBoundingClientRect().width;
    if (!sameWidths(measured, next)) setMeasured(next);
  });

  const fit: FitGroup[] = useMemo(
    () =>
      groups.map((g) => ({
        id: g.id,
        items: g.items.map((item) => {
          const full = measured[`${item.id}:full`] ?? 0;
          const icon = measured[`${item.id}:icon`];
          return {
            id: item.id,
            full,
            ...(icon === undefined ? {} : { icon }),
            ...(item.iconRank === undefined ? {} : { iconRank: item.iconRank }),
            ...(item.moreRank === undefined ? {} : { moreRank: item.moreRank }),
          };
        }),
      })),
    [groups, measured],
  );
  const metrics: FitMetrics = { ...GAPS, more: measured['more'] ?? 28 };
  const ready = width !== null && Object.keys(measured).length > 0;
  const state = ready ? collapseAt(width, fit, metrics) : null;
  // What it needs with nothing collapsed, and the pixel `fits` keeps spare: its basis in a row.
  const full = ready ? collapseAt(Number.POSITIVE_INFINITY, fit, metrics).width : null;
  const more = new Set(state?.inMore ?? []);
  const iconOnlyNow = state?.iconOnly ?? new Set<string>();
  const byId = new Map(groups.flatMap((g) => g.items.map((i) => [i.id, i] as const)));
  const visible = groups
    .map((g) => ({ ...g, items: g.items.filter((i) => !more.has(i.id)) }))
    .filter((g) => g.items.length > 0);
  const last = visible.length - 1;

  // A separator that ends a line once groups wrap stays out of sight. Only its
  // visibility changes, so hiding it cannot change where the line breaks.
  useLayoutEffect(() => {
    for (const sep of ref.current?.querySelectorAll<HTMLElement>('.ui-tb__sep') ?? []) {
      const next = sep.nextElementSibling;
      const ends = next instanceof HTMLElement && next.offsetTop > sep.offsetTop + 4;
      sep.toggleAttribute('data-line-end', ends);
    }
  });

  return (
    <div
      ref={ref}
      className={`ui-tb-frame${natural ? ' ui-tb-frame--natural' : ''}${className === undefined ? '' : ` ${className}`}`}
      // A measured size, not a state: the room it asks for in the row.
      style={
        natural && full !== null ? { flexBasis: `${String(Math.ceil(full) + 1)}px` } : undefined
      }
      data-step={state === null ? undefined : String(state.step)}
      data-tight={state?.tight === true ? '' : undefined}
      data-wraps={state?.wraps === true ? '' : undefined}
      data-content={state === null ? undefined : state.width.toFixed(2)}
      data-previous={state?.previousWidth == null ? undefined : state.previousWidth.toFixed(2)}
    >
      <div ref={ruler} className="ui-tb__ruler" aria-hidden="true" inert>
        <span className="ui-tb__ruler-row">
          {groups.flatMap((g) =>
            g.items.flatMap((item) => {
              const full = (
                <span
                  key={`${item.id}:full`}
                  data-measure={`${item.id}:full`}
                  className={itemClass(item, item.iconOnly === true)}
                >
                  {item.icon !== undefined && <Icon name={item.icon} size={16} />}
                  {item.iconOnly !== true && <span className="ui-btn__label">{item.label}</span>}
                </span>
              );
              if (item.icon === undefined || item.iconOnly === true) return [full];
              return [
                full,
                <span
                  key={`${item.id}:icon`}
                  data-measure={`${item.id}:icon`}
                  className={itemClass(item, true)}
                >
                  <Icon name={item.icon} size={16} />
                </span>,
              ];
            }),
          )}
          <span data-measure="more" className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon">
            <Icon name="more" size={16} />
          </span>
        </span>
      </div>
      <Toolbar className="ui-tb" aria-label={label}>
        {visible.map((group, index) => (
          <Fragment key={group.id}>
            {index > 0 && <ToolbarSeparator className="ui-tb__sep" />}
            {/* A group wraps as one: never one button alone on a line. */}
            <span className="ui-tb__group" data-group={group.id}>
              {group.items.map((item) => {
                const iconOnly =
                  item.icon !== undefined && (item.iconOnly === true || iconOnlyNow.has(item.id));
                const button = (
                  <ToolbarButton
                    key={item.id}
                    className={itemClass(item, iconOnly)}
                    aria-label={iconOnly ? item.label : undefined}
                    aria-keyshortcuts={item.keyshortcuts}
                    disabled={item.disabled}
                    title={iconOnly ? undefined : item.title}
                    data-item={item.id}
                    onClick={item.onSelect}
                  >
                    {item.icon !== undefined && <Icon name={item.icon} size={16} />}
                    {!iconOnly && <span className="ui-btn__label">{item.label}</span>}
                  </ToolbarButton>
                );
                return iconOnly ? (
                  <Tip key={item.id} text={item.title ?? item.label}>
                    {button}
                  </Tip>
                ) : (
                  button
                );
              })}
              {index === last && more.size > 0 && (
                <Menu
                  onAction={(value) => {
                    byId.get(value)?.onSelect();
                  }}
                >
                  <Tip text={t('ui.more')}>
                    <ToolbarButton
                      render={<MenuTrigger />}
                      className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon"
                      aria-label={t('ui.more')}
                      data-item="more"
                    >
                      <Icon name="more" size={16} />
                    </ToolbarButton>
                  </Tip>
                  <MenuContent className="pop ui-menu" side="bottom" align="end" sideOffset={4}>
                    {(state?.inMore ?? []).map((id) => {
                      const item = byId.get(id);
                      if (item === undefined) return null;
                      return (
                        <MenuItem
                          key={id}
                          value={id}
                          label={item.label}
                          className="pop__item ui-menu__item"
                          disabled={item.disabled}
                        >
                          {item.icon !== undefined && <Icon name={item.icon} size={16} />}
                          {item.label}
                        </MenuItem>
                      );
                    })}
                  </MenuContent>
                </Menu>
              )}
            </span>
          </Fragment>
        ))}
      </Toolbar>
    </div>
  );
}
