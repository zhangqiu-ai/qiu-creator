import {
  BLOCK_STYLES,
  NO_FORMATTING,
  type BlockStyle,
  type EditorFormatting,
  type FormatCommand,
} from '@qiu-creator/markdown-editor-web';
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from '@ui-sdk/react/menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select';
import { Toggle } from '@ui-sdk/react/toggle';
import { Toolbar, ToolbarButton, ToolbarSeparator } from '@ui-sdk/react/toolbar';
import { Fragment, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon.js';
import { t } from './i18n.js';
import { Tip } from './Tip.js';
import { useContainerWidth } from './ui/AdaptiveToolbar.js';

/*
 * The v2 editor toolbar (QC-161 M3, PT-20261130-003 V-01 and the collapse
 * board ③): 撤銷 重做 | 段落 | 粗體 斜體 底線 | 清單 編號 | 連結 | 插入 ⋯.
 * When its row is too narrow for everything, measured with the labels as they
 * are (the language changes them), 底線 and 編號 go into 「⋯」 first, then 清單
 * and 連結, then 粗體 and 斜體 (selecting text still shows the floating bar);
 * the board drew these at about 700, 560 and 440. 撤銷, 重做, 段落, 插入 and 「⋯」 always stay; 「⋯」 always
 * holds 行內程式碼, 待辦清單, 表格, 程式碼區塊 and 分隔線. It never scrolls
 * sideways. The commands are the visual editor's own (`formatting`); in source
 * mode they are off and only 插入 works. Keys, focus and menus are UI SDK's.
 */

type Tool = {
  id: 'bold' | 'italic' | 'underline' | 'bullet' | 'number' | 'link';
  icon: IconName;
  label: Parameters<typeof t>[0];
  shortcut?: string;
  /** At this fold level (1 first) it moves into 「⋯」. */
  fold: 1 | 2 | 3;
};

const TOOLS: readonly (readonly Tool[])[] = [
  [
    { id: 'bold', icon: 'bold', label: 'ui.tbBold', shortcut: 'Meta+B', fold: 3 },
    { id: 'italic', icon: 'italic', label: 'ui.tbItalic', shortcut: 'Meta+I', fold: 3 },
    { id: 'underline', icon: 'underline', label: 'ui.tbUnderline', shortcut: 'Meta+U', fold: 1 },
  ],
  [
    { id: 'bullet', icon: 'listBullet', label: 'ui.tbBullets', fold: 2 },
    { id: 'number', icon: 'listOrdered', label: 'ui.tbNumbers', fold: 1 },
  ],
  [{ id: 'link', icon: 'link', label: 'ui.tbLink', shortcut: 'Alt+Meta+K', fold: 2 }],
];

const MORE: readonly {
  id: FormatCommand & string;
  icon: IconName;
  label: Parameters<typeof t>[0];
}[] = [
  { id: 'code', icon: 'code', label: 'ui.tbInlineCode' },
  { id: 'check', icon: 'check', label: 'ui.tbTodo' },
  { id: 'table', icon: 'grid', label: 'ui.tbTable' },
  { id: 'codeBlock', icon: 'lines', label: 'ui.tbCodeBlock' },
  { id: 'divider', icon: 'minus', label: 'ui.tbDivider' },
];

const BLOCK_LABEL = (b: BlockStyle): string =>
  b === 'paragraph'
    ? t('editor.mdx.toolbar.blockTypes.paragraph')
    : b === 'quote'
      ? t('editor.mdx.toolbar.blockTypes.quote')
      : t('editor.mdx.toolbar.blockTypes.heading').replace('{{level}}', b.slice(1));

const KEYS: Partial<Record<Tool['id'] | 'undo' | 'redo', string>> = {
  undo: '⌘Z',
  redo: '⇧⌘Z',
  bold: '⌘B',
  italic: '⌘I',
  underline: '⌘U',
  link: '⌥⌘K',
};

const tipText = (label: string, id: keyof typeof KEYS): string => {
  const key = KEYS[id];
  return key === undefined ? label : `${label}  ${key}`;
};

const BTN = 'ui-btn ui-btn--ghost ui-btn--sm';

export interface InsertActions {
  /** Why inserting is off (an external folder, read-only…), or null. */
  blocked: string | null;
  onLibrary: () => void;
  onUpload: () => void;
}

const noFormatting: EditorFormatting = {
  getState: () => NO_FORMATTING,
  subscribe: () => () => undefined,
  run: () => undefined,
};

export function EditorToolbarV2({
  formatting,
  insert,
  ai = null,
}: {
  /** The editor's formatting, or null before the editor is ready. */
  formatting: EditorFormatting | null;
  insert: InsertActions;
  /** 「AI ▾」 at the end (QC-268), which always stays. */
  ai?: ReactNode;
}) {
  const f = formatting ?? noFormatting;
  const state = useSyncExternalStore(f.subscribe, f.getState);
  const [ref, width] = useContainerWidth<HTMLDivElement>();
  const [level, setLevel] = useState(0);
  // The fold level that fits, from the widths of what is on the bar now (an icon button, a
  // separator with its margins, 段落 and 插入, whose labels change with the language), not
  // from fixed breakpoints. These do not change with the level, so this settles at once.
  useLayoutEffect(() => {
    const bar = ref.current?.querySelector<HTMLElement>('.v2-edtb__bar');
    if (width === null || bar === null || bar === undefined) return;
    const box = (sel: string): number => {
      const el = bar.querySelector<HTMLElement>(sel);
      if (el === null) return 0;
      const style = getComputedStyle(el);
      return (
        el.getBoundingClientRect().width +
        (parseFloat(style.marginLeft) || 0) +
        (parseFloat(style.marginRight) || 0)
      );
    };
    const icon = box('[data-tb="undo"]');
    const sep = box('.v2-edtb__sep');
    const aiWidth = box('[data-tb="ai"]');
    const fixed = box('[data-tb="block"]') + box('[data-tb="insert"]') + aiWidth;
    const gap = parseFloat(getComputedStyle(bar).columnGap) || 0;
    const need = (l: number): number => {
      const groups = TOOLS.map((g) => g.filter((tool) => tool.fold > l)).filter((g) => g.length);
      const icons = 3 + groups.reduce((n, g) => n + g.length, 0);
      const seps = 2 + groups.length;
      return icons * icon + seps * sep + fixed + gap * (icons + seps + (aiWidth > 0 ? 2 : 1));
    };
    let next = 3;
    for (let l = 0; l <= 3; l += 1)
      if (need(l) <= width + 0.5) {
        next = l;
        break;
      }
    if (next !== level) setLevel(next);
  });
  const off = !state.available;
  const inBar = TOOLS.map((group) => group.filter((tool) => tool.fold > level));
  const folded = TOOLS.flat().filter((tool) => tool.fold <= level);
  const pressed = (id: Tool['id']): boolean => {
    if (id === 'bullet' || id === 'number') return state.list === id;
    if (id === 'link') return false;
    return state[id];
  };
  const run = (command: FormatCommand) => {
    f.run(command);
  };

  const button = (tool: Tool): ReactNode => {
    const label = t(tool.label);
    if (tool.id === 'link')
      return (
        <Tip key={tool.id} text={tipText(label, tool.id)}>
          <ToolbarButton
            className={`${BTN} ui-btn--icon`}
            aria-label={label}
            aria-keyshortcuts={tool.shortcut}
            disabled={off}
            onClick={() => {
              run('link');
            }}
          >
            <Icon name={tool.icon} size={16} />
          </ToolbarButton>
        </Tip>
      );
    return (
      <Tip key={tool.id} text={tipText(label, tool.id)}>
        <Toggle
          className={`${BTN} ui-btn--icon`}
          aria-label={label}
          aria-keyshortcuts={tool.shortcut}
          disabled={off}
          pressed={pressed(tool.id)}
          onPressedChange={() => {
            run(tool.id);
          }}
        >
          <Icon name={tool.icon} size={16} />
        </Toggle>
      </Tip>
    );
  };

  const groups = inBar.filter((g) => g.length > 0);
  return (
    <div ref={ref} className="v2-edtb">
      <Toolbar className="v2-edtb__bar" aria-label={t('ui.toolbarLabel')}>
        {(['undo', 'redo'] as const).map((id) => {
          const label = t(id === 'undo' ? 'ui.tbUndo' : 'ui.tbRedo');
          return (
            <Tip key={id} text={tipText(label, id)}>
              <ToolbarButton
                className={`${BTN} ui-btn--icon`}
                data-tb={id}
                aria-label={label}
                aria-keyshortcuts={id === 'undo' ? 'Meta+Z' : 'Shift+Meta+Z'}
                disabled={off || !(id === 'undo' ? state.canUndo : state.canRedo)}
                onClick={() => {
                  run(id);
                }}
              >
                <Icon name={id} size={16} />
              </ToolbarButton>
            </Tip>
          );
        })}
        <ToolbarSeparator className="v2-edtb__sep" />
        <Select
          value={state.block ?? ''}
          onValueChange={(value) => {
            const b = BLOCK_STYLES.find((x) => x === value);
            if (b !== undefined) run({ block: b });
          }}
        >
          <ToolbarButton
            render={<SelectTrigger />}
            className={`${BTN} v2-edtb__block`}
            data-tb="block"
            aria-label={t('ui.tbParagraph')}
            disabled={off}
          >
            <Icon name="heading" size={16} />
            {/* As wide as its longest name, whatever the caret is in: the fold level measures this
                button, so moving the caret never moves buttons into 「更多」 and back. */}
            <span className="v2-edtb__block-name">
              <span className="v2-edtb__block-now">
                {state.block === null || state.block === 'paragraph' ? (
                  t('ui.tbParagraph')
                ) : (
                  <SelectValue />
                )}
              </span>
              {[t('ui.tbParagraph'), ...BLOCK_STYLES.map(BLOCK_LABEL)].map((name) => (
                <span key={name} className="v2-edtb__block-size" aria-hidden="true">
                  {name}
                </span>
              ))}
            </span>
            <Icon name="chevronDown" size={14} />
          </ToolbarButton>
          <SelectContent className="pop v2-edtb__pop" side="bottom" align="start" sideOffset={4}>
            {BLOCK_STYLES.map((b) => (
              <SelectItem key={b} value={b} label={BLOCK_LABEL(b)} className="pop__item">
                <span className={`v2-edtb__style v2-edtb__style--${b}`}>{BLOCK_LABEL(b)}</span>
                <SelectItemIndicator className="v2-edtb__check">
                  <Icon name="check" size={14} />
                </SelectItemIndicator>
                {b !== 'quote' && (
                  <kbd aria-hidden="true">⌃⌥{b === 'paragraph' ? '0' : b.slice(1)}</kbd>
                )}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {groups.map((g) => (
          <Fragment key={g[0]?.id}>
            <ToolbarSeparator className="v2-edtb__sep" />
            {g.map(button)}
          </Fragment>
        ))}
        <ToolbarSeparator className="v2-edtb__sep" />
        <Menu>
          <ToolbarButton
            render={<MenuTrigger />}
            className={BTN}
            data-tb="insert"
            disabled={insert.blocked !== null}
            title={insert.blocked ?? undefined}
          >
            <Icon name="plus" size={16} />
            {t('ui.tbInsert')}
            <Icon name="chevronDown" size={14} />
          </ToolbarButton>
          <MenuContent
            className="pop v2-edtb__pop"
            aria-label={t('ui.tbInsert')}
            side="bottom"
            align="start"
            sideOffset={4}
          >
            <MenuItem
              value="library"
              label={t('editor.insertFromLibrary')}
              className="pop__item"
              shortcut="mod+shift+i"
              onSelect={insert.onLibrary}
            >
              <Icon name="assets" size={16} />
              {t('editor.insertFromLibrary')}
            </MenuItem>
            <MenuItem
              value="upload"
              label={t('editor.uploadImage')}
              className="pop__item"
              shortcut="mod+shift+u"
              onSelect={insert.onUpload}
            >
              <Icon name="upload" size={16} />
              {t('editor.uploadImage')}
            </MenuItem>
            <MenuSeparator className="pop__sep" />
            <div className="pop__hint">
              <span>{t('editor.hintPaste')}</span>
              <span>{t('editor.hintDrag')}</span>
              <span>{t('editor.hintSlash')}</span>
            </div>
          </MenuContent>
        </Menu>
        <Menu>
          <Tip text={t('ui.more')}>
            <ToolbarButton
              render={<MenuTrigger />}
              className={`${BTN} ui-btn--icon`}
              aria-label={t('ui.more')}
            >
              <Icon name="more" size={16} />
            </ToolbarButton>
          </Tip>
          <MenuContent
            className="pop v2-edtb__pop"
            aria-label={t('ui.more')}
            side="bottom"
            align="end"
            sideOffset={4}
          >
            {folded.map((tool) =>
              tool.id === 'link' ? (
                <MenuItem
                  key={tool.id}
                  value={tool.id}
                  label={t(tool.label)}
                  className="pop__item"
                  disabled={off}
                  onSelect={() => {
                    run(tool.id);
                  }}
                >
                  <Icon name={tool.icon} size={16} />
                  {t(tool.label)}
                  <kbd>{KEYS[tool.id]}</kbd>
                </MenuItem>
              ) : (
                // A mark or a list in here still says whether it is on (a check, and the checkbox role).
                <MenuCheckboxItem
                  key={tool.id}
                  value={tool.id}
                  label={t(tool.label)}
                  className="pop__item"
                  disabled={off}
                  checked={pressed(tool.id)}
                  onCheckedChange={() => {
                    run(tool.id);
                  }}
                >
                  <Icon name={tool.icon} size={16} />
                  {t(tool.label)}
                  {KEYS[tool.id] !== undefined && <kbd>{KEYS[tool.id]}</kbd>}
                  <MenuItemIndicator className="v2-edtb__check">
                    <Icon name="check" size={14} />
                  </MenuItemIndicator>
                </MenuCheckboxItem>
              ),
            )}
            {folded.length > 0 && <MenuSeparator className="pop__sep" />}
            {MORE.map((item) => (
              <MenuItem
                key={item.id}
                value={item.id}
                label={t(item.label)}
                className="pop__item"
                disabled={off || (item.id === 'table' && state.inTable)}
                onSelect={() => {
                  run(item.id);
                }}
              >
                <Icon name={item.icon} size={16} />
                {t(item.label)}
              </MenuItem>
            ))}
          </MenuContent>
        </Menu>
        {ai}
      </Toolbar>
    </div>
  );
}
