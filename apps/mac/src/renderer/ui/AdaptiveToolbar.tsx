import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu';
import { Toolbar, ToolbarButton, ToolbarSeparator } from '@ui-sdk/react/toolbar';
import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icon, type IconName } from '../Icon.js';
import { t } from '../i18n.js';
import { Tip } from '../Tip.js';
import { collapseAt, type CollapseSpec, type CollapseState } from './collapse.js';

/*
 * The adaptive toolbar (QC-161 M2-2, DESIGN.md 「自適應收合」). It measures
 * its own width, which is its column's, and collapses in the fixed order of
 * collapse.ts: tighter gaps, then icons only, then 「更多」 (a UI SDK Menu),
 * then whole groups wrap. Arrow keys, the one tab stop and the menu are UI
 * SDK's Toolbar and Menu.
 */

export interface ToolItem {
  id: string;
  label: string;
  icon?: IconName;
  /** Always icon-only (its name is the tip), like 粗體 or 斜體. */
  iconOnly?: boolean;
  iconOnlyBelow?: number;
  moreBelow?: number;
  variant?: 'ghost' | 'ai';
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
    setWidth(el.getBoundingClientRect().width);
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

export function toolbarSpec(groups: readonly ToolGroup[], tightBelow?: number): CollapseSpec {
  return {
    ...(tightBelow === undefined ? {} : { tightBelow }),
    items: groups.flatMap((g) =>
      g.items.map((item) => ({
        id: item.id,
        hasIcon: item.icon !== undefined,
        ...(item.iconOnlyBelow === undefined ? {} : { iconOnlyBelow: item.iconOnlyBelow }),
        ...(item.moreBelow === undefined ? {} : { moreBelow: item.moreBelow }),
      })),
    ),
  };
}

const NONE: CollapseState = { tight: false, iconOnly: new Set(), inMore: [] };

export function AdaptiveToolbar({
  label,
  groups,
  tightBelow,
}: {
  label: string;
  groups: readonly ToolGroup[];
  tightBelow?: number;
}) {
  const [ref, width] = useContainerWidth<HTMLDivElement>();
  const spec = useMemo(() => toolbarSpec(groups, tightBelow), [groups, tightBelow]);
  const state = width === null ? NONE : collapseAt(width, spec);
  const more = new Set(state.inMore);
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
      className="ui-tb-frame"
      data-tight={state.tight ? '' : undefined}
      data-more={state.inMore.length > 0 ? String(state.inMore.length) : undefined}
    >
      <Toolbar className="ui-tb" aria-label={label}>
        {visible.map((group, index) => (
          <Fragment key={group.id}>
            {index > 0 && <ToolbarSeparator className="ui-tb__sep" />}
            {/* A group wraps as one: never one button alone on a line. */}
            <span className="ui-tb__group" data-group={group.id}>
              {group.items.map((item) => {
                const iconOnly =
                  item.icon !== undefined &&
                  (item.iconOnly === true || state.iconOnly.has(item.id));
                const button = (
                  <ToolbarButton
                    key={item.id}
                    className={`ui-btn ui-btn--${item.variant ?? 'ghost'} ui-btn--sm${
                      iconOnly ? ' ui-btn--icon' : ''
                    }`}
                    aria-label={iconOnly ? item.label : undefined}
                    data-item={item.id}
                    onClick={item.onSelect}
                  >
                    {item.icon !== undefined && <Icon name={item.icon} size={16} />}
                    {!iconOnly && <span className="ui-btn__label">{item.label}</span>}
                  </ToolbarButton>
                );
                return iconOnly ? (
                  <Tip key={item.id} text={item.label}>
                    {button}
                  </Tip>
                ) : (
                  button
                );
              })}
              {index === last && state.inMore.length > 0 && (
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
                    {state.inMore.map((id) => {
                      const item = byId.get(id);
                      if (item === undefined) return null;
                      return (
                        <MenuItem
                          key={id}
                          value={id}
                          label={item.label}
                          className="pop__item ui-menu__item"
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
