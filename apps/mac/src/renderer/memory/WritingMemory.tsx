import type { MemoryItem, MemoryUnmet } from '@qiu-creator/contracts';
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox';
import { MenuCheckboxItem, MenuItemIndicator, MenuSeparator } from '@ui-sdk/react/menu';
import { useState } from 'react';
import { Icon } from '../Icon.js';
import { requestSettings } from '../navigation.js';
import { m } from './messages.js';
import './memory.css';

export function MemoryUseRow({
  items,
  failed,
  offline,
  checked,
  onCheckedChange,
  scopeLabel,
  variant = 'card',
}: {
  items: readonly MemoryItem[];
  failed: boolean;
  offline: boolean;
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  scopeLabel: (item: Pick<MemoryItem, 'scope' | 'scope_id'>) => string;
  variant?: 'card' | 'plan';
}) {
  const [open, setOpen] = useState(false);
  if (offline) return null;
  if (failed) {
    return (
      <div className={variant === 'plan' ? 'fill-row mx-planrow is-sub' : 'mx-userow is-sub'}>
        {m('cantReadWriting')}
      </div>
    );
  }
  if (items.length === 0) return null;
  const countText = m('itemCount', { count: items.length });
  const list = open && checked && (
    <ul className="mx-list">
      {items.map((item) => (
        <li key={item.id}>
          {item.content}
          <small>{scopeLabel(item)}</small>
        </li>
      ))}
      <li>
        <button
          type="button"
          className="mx-link"
          onClick={() => {
            requestSettings('memory');
          }}
        >
          {m('manageMemory')}
        </button>
      </li>
    </ul>
  );
  if (variant === 'plan') {
    return (
      <div className="fill-row mx-planrow">
        <Checkbox
          className="mx-box"
          checked={checked}
          aria-label={m('useMyMemory')}
          onCheckedChange={(next) => {
            onCheckedChange(next === true);
          }}
        >
          <CheckboxIndicator>
            <Icon name="check" size={12} />
          </CheckboxIndicator>
        </Checkbox>
        <span>
          <span className="mx-planrow__head">
            <span>{m('useMyMemory')}</span>
            {checked ? (
              <button
                type="button"
                className="mx-link num"
                aria-expanded={open}
                title={m('showItems')}
                aria-label={`${countText}, ${m('showItems')}`}
                onClick={() => {
                  setOpen((v) => !v);
                }}
              >
                {countText}
              </button>
            ) : (
              <span className="mx-n">{m('notThisTime')}</span>
            )}
          </span>
          {list}
        </span>
      </div>
    );
  }
  return (
    <>
      <div className="mx-userow">
        <label className="mx-use">
          <Checkbox
            className="mx-box"
            checked={checked}
            aria-label={m('useMyMemory')}
            onCheckedChange={(next) => {
              onCheckedChange(next === true);
            }}
          >
            <CheckboxIndicator>
              <Icon name="check" size={12} />
            </CheckboxIndicator>
          </Checkbox>
          <span>{m('useMyMemory')}</span>
        </label>
        {checked ? (
          <button
            type="button"
            className="mx-link num"
            aria-expanded={open}
            title={m('showItems')}
            aria-label={`${countText}, ${m('showItems')}`}
            onClick={() => {
              setOpen((v) => !v);
            }}
          >
            {countText}
          </button>
        ) : (
          <span className="mx-n">{m('notThisTime')}</span>
        )}
      </div>
      {list}
    </>
  );
}

export function MemoryMenuCheckbox({
  count,
  offline,
  checked,
  onCheckedChange,
  itemClass = 'pop__item',
  withSeparator = true,
}: {
  count: number;
  offline: boolean;
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  itemClass?: string;
  withSeparator?: boolean;
}) {
  if (offline || count === 0) return null;
  const label = m('useMyMemory');
  return (
    <>
      {withSeparator && <MenuSeparator className="pop__sep" />}
      <MenuCheckboxItem
        value="use-memory"
        label={label}
        className={`${itemClass} mx-mi`}
        checked={checked}
        onCheckedChange={(next) => {
          onCheckedChange(next);
        }}
      >
        <MenuItemIndicator keepMounted className="mx-mi__ck">
          <Icon name="check" size={15} />
        </MenuItemIndicator>
        <span>{label}</span>
        <span className="mx-mi__n num">
          {checked ? m('itemCount', { count }) : m('notThisTime')}
        </span>
      </MenuCheckboxItem>
    </>
  );
}

export function unmetMessage(
  unmet: MemoryUnmet,
  field: 'title' | 'summary' | 'tags' | 'body',
): string {
  if (unmet.actual !== undefined && unmet.limit !== undefined) {
    if (field === 'title') return m('unmetLongTitle', { actual: unmet.actual, limit: unmet.limit });
    if (field === 'summary')
      return m('unmetLongSummary', { actual: unmet.actual, limit: unmet.limit });
    if (field === 'body') return m('unmetLongBody', { actual: unmet.actual, limit: unmet.limit });
    return m('unmetTooManyTags', { actual: unmet.actual, limit: unmet.limit });
  }
  return m('unmetGeneric', { content: unmet.content });
}

export function unmetActionLabel(
  unmet: MemoryUnmet,
  field: 'title' | 'summary' | 'tags' | 'body',
  targetLimit?: number,
): string {
  const limit = targetLimit ?? unmet.limit;
  if (limit !== undefined) {
    return field === 'tags' ? m('unmetTrimTags', { limit }) : m('unmetShorten', { limit });
  }
  return m('unmetFix');
}

export function UnmetNotice({
  unmet,
  field,
  targetLimit,
  disabled,
  onFix,
  onDismiss,
}: {
  unmet: MemoryUnmet;
  field: 'title' | 'summary' | 'tags' | 'body';
  targetLimit?: number;
  disabled?: boolean;
  onFix: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className="mx-unmet" role="status">
      <Icon name="alertCircle" size={14} />
      <span className="num">{unmetMessage(unmet, field)}</span>
      <button type="button" className="mx-go num" disabled={disabled} onClick={onFix}>
        {unmetActionLabel(unmet, field, targetLimit)}
      </button>
      <button
        type="button"
        className="mx-x"
        aria-label={m('unmetDismiss')}
        title={m('unmetDismiss')}
        onClick={onDismiss}
      >
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}
