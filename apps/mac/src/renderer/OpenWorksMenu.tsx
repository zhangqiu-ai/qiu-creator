import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@ui-sdk/react/menu';
import { useState } from 'react';
import { WORK_TYPE } from './format.js';
import { Icon } from './Icon.js';
import { t } from './i18n.js';
import type { Tab } from './tabs.js';
import { ownName } from './ui-sdk-fixes.js';

const CLOSE_ALL = '__close-all__';

/** ⌘1–⌘8 for the first eight tabs, ⌘9 for the last one. */
export function shortcutFor(index: number, count: number): string | null {
  if (index < 8) return `⌘${String(index + 1)}`;
  if (index === count - 1) return '⌘9';
  return null;
}

const titleOf = (tab: Pick<Tab, 'title'>): string =>
  tab.title.trim() === '' ? t('tabs.untitled') : tab.title;

/**
 * QC-197 (qc197.md §8, A): off the work pages the top bar keeps one button, 「已開 N 個作品 ⌄」,
 * where the tabs folded to. Its menu lists them with their ⌘n and closes them all.
 */
export function OpenWorksMenu({
  tabs,
  activeId,
  away,
  onOpen,
  onCloseAll,
}: {
  tabs: readonly Tab[];
  activeId: string | null;
  /** Another page is in front: the button shows (on a work page it is gone, the tabs are back). */
  away: boolean;
  onOpen: (id: string) => void;
  onCloseAll: () => void;
}) {
  const [open, setOpen] = useState(false);
  const label = t('shellV2.openWorks', { count: tabs.length });
  return (
    <div className="v2-top__open" data-away={away ? '' : undefined} inert={!away}>
      <Menu
        open={open && away}
        onOpenChange={setOpen}
        onAction={(value) => {
          if (value === CLOSE_ALL) onCloseAll();
          else onOpen(value);
        }}
      >
        <MenuTrigger className="v2-top__open-btn" aria-label={label}>
          <Icon name="openWorks" size={16} />
          <span>{label}</span>
          <Icon name="chevronDown" size={13} />
        </MenuTrigger>
        <MenuContent
          // Its own name, not its trigger's (the count changes).
          ref={ownName(t('shellV2.openWorksTitle'))}
          className="pop v2-menu v2-open__pop"
          side="bottom"
          align="start"
          sideOffset={4}
        >
          {tabs.map((tab, i) => {
            const key = shortcutFor(i, tabs.length);
            return (
              <MenuItem
                key={tab.id}
                value={tab.id}
                label={titleOf(tab)}
                className="pop__item v2-open__item"
                data-current={tab.id === activeId ? '' : undefined}
              >
                <Icon name={WORK_TYPE[tab.kind].icon} size={14} />
                <span className="v2-open__title">{titleOf(tab)}</span>
                {key !== null && <kbd>{key}</kbd>}
              </MenuItem>
            );
          })}
          <MenuSeparator className="pop__sep" />
          <MenuItem
            value={CLOSE_ALL}
            label={t('shellV2.closeAllWorks')}
            className="pop__item v2-open__item"
          >
            <Icon name="close" size={14} />
            <span className="v2-open__title">{t('shellV2.closeAllWorks')}</span>
          </MenuItem>
        </MenuContent>
      </Menu>
    </div>
  );
}
