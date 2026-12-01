import {
  activeEditor$,
  applyFormat$,
  applyListType$,
  convertSelectionToNode$,
  currentBlockType$,
  currentFormat$,
  currentListType$,
  editorInTable$,
  insertCodeBlock$,
  insertTable$,
  insertThematicBreak$,
  IS_BOLD,
  IS_CODE,
  IS_ITALIC,
  IS_UNDERLINE,
  openLinkEditDialog$,
  readOnly$,
  realmPlugin,
} from '@mdxeditor/editor';
import { $createHeadingNode, $createQuoteNode } from '@lexical/rich-text';
import { mergeRegister } from '@lexical/utils';
import {
  $createParagraphNode,
  CAN_REDO_COMMAND,
  CAN_UNDO_COMMAND,
  COMMAND_PRIORITY_CRITICAL,
  REDO_COMMAND,
  UNDO_COMMAND,
  type LexicalEditor,
} from 'lexical';

/*
 * The visual editor's formatting, for a toolbar the host draws itself
 * (QC-161 M3: the v2 toolbar collapses into 「更多」 by width, which
 * MDXEditor's own toolbar cannot). The same commands MDXEditor's toolbar
 * components publish, and the state they read, behind a small store; nothing
 * of the document model changes.
 */

export type BlockStyle = 'paragraph' | 'quote' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
export const BLOCK_STYLES: readonly BlockStyle[] = [
  'paragraph',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'quote',
];
export type ListStyle = 'bullet' | 'number' | 'check';

export type FormatCommand =
  | 'undo'
  | 'redo'
  | 'bold'
  | 'italic'
  | 'underline'
  | 'code'
  | ListStyle
  | 'link'
  | 'table'
  | 'codeBlock'
  | 'divider'
  | { block: BlockStyle };

export interface FormatState {
  /** False in source mode, while read-only and before the visual editor is ready. */
  available: boolean;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  code: boolean;
  list: ListStyle | null;
  /** null for a block the menu has no name for (a list item, a table cell…). */
  block: BlockStyle | null;
  inTable: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

export const NO_FORMATTING: FormatState = {
  available: false,
  bold: false,
  italic: false,
  underline: false,
  code: false,
  list: null,
  block: null,
  inTable: false,
  canUndo: false,
  canRedo: false,
};

export interface EditorFormatting {
  getState: () => FormatState;
  subscribe: (listener: () => void) => () => void;
  run: (command: FormatCommand) => void;
}

type Realm = Parameters<NonNullable<Parameters<typeof realmPlugin>[0]['init']>>[0];

const isBlock = (v: string): v is BlockStyle => BLOCK_STYLES.some((b) => b === v);

/** One per editor; the plugin below attaches each visual editor (re)mount to it. */
export class FormattingBridge implements EditorFormatting {
  private realm: Realm | null = null;
  private state: FormatState = NO_FORMATTING;
  private history = { canUndo: false, canRedo: false };
  private stop: (() => void) | null = null;
  private readonly listeners = new Set<() => void>();

  readonly getState = (): FormatState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  attach(realm: Realm): void {
    this.detach();
    this.realm = realm;
    let historyOff: (() => void) | null = null;
    const watchHistory = (editor: LexicalEditor | null) => {
      historyOff?.();
      historyOff = null;
      // A nested editor (a table cell, a code block) taking focus keeps the last state;
      // the next CAN_UNDO／CAN_REDO from it corrects it.
      if (editor === null) return;
      historyOff = mergeRegister(
        editor.registerCommand(
          CAN_UNDO_COMMAND,
          (can) => {
            this.history = { ...this.history, canUndo: can };
            this.refresh();
            return false;
          },
          COMMAND_PRIORITY_CRITICAL,
        ),
        editor.registerCommand(
          CAN_REDO_COMMAND,
          (can) => {
            this.history = { ...this.history, canRedo: can };
            this.refresh();
            return false;
          },
          COMMAND_PRIORITY_CRITICAL,
        ),
      );
    };
    const offs = [
      realm.sub(currentFormat$, () => {
        this.refresh();
      }),
      realm.sub(currentBlockType$, () => {
        this.refresh();
      }),
      realm.sub(currentListType$, () => {
        this.refresh();
      }),
      realm.sub(editorInTable$, () => {
        this.refresh();
      }),
      realm.sub(readOnly$, () => {
        this.refresh();
      }),
      realm.sub(activeEditor$, (editor) => {
        watchHistory(editor);
        this.refresh();
      }),
    ];
    watchHistory(realm.getValue(activeEditor$));
    this.stop = () => {
      for (const off of offs) off();
      historyOff?.();
    };
    this.refresh();
  }

  /** The visual editor went away (source mode, a remount): nothing to format. */
  detach(): void {
    this.stop?.();
    this.stop = null;
    this.realm = null;
    this.history = { canUndo: false, canRedo: false };
    this.refresh();
  }

  readonly run = (command: FormatCommand): void => {
    const realm = this.realm;
    if (realm === null || !this.state.available) return;
    const editor = realm.getValue(activeEditor$);
    if (typeof command === 'object') {
      const b = command.block;
      realm.pub(
        convertSelectionToNode$,
        b === 'paragraph'
          ? () => $createParagraphNode()
          : b === 'quote'
            ? () => $createQuoteNode()
            : () => $createHeadingNode(b),
      );
    } else {
      switch (command) {
        case 'undo':
          editor?.dispatchCommand(UNDO_COMMAND, undefined);
          break;
        case 'redo':
          editor?.dispatchCommand(REDO_COMMAND, undefined);
          break;
        case 'bold':
        case 'italic':
        case 'underline':
        case 'code':
          realm.pub(applyFormat$, command);
          break;
        case 'bullet':
        case 'number':
        case 'check':
          // Pressing the list the caret is in takes it out of the list, as MDXEditor's toggle does.
          realm.pub(applyListType$, this.state.list === command ? '' : command);
          break;
        case 'link':
          realm.pub(openLinkEditDialog$);
          break;
        case 'table':
          if (!this.state.inTable) realm.pub(insertTable$, { rows: 3, columns: 3 });
          break;
        case 'codeBlock':
          realm.pub(insertCodeBlock$, {});
          break;
        case 'divider':
          realm.pub(insertThematicBreak$);
          break;
      }
    }
    editor?.focus();
  };

  private refresh(): void {
    const realm = this.realm;
    let next: FormatState;
    if (realm === null) {
      next = NO_FORMATTING;
    } else {
      const format = realm.getValue(currentFormat$);
      const block = realm.getValue(currentBlockType$);
      const list = realm.getValue(currentListType$);
      next = {
        available: !realm.getValue(readOnly$),
        bold: (format & IS_BOLD) !== 0,
        italic: (format & IS_ITALIC) !== 0,
        underline: (format & IS_UNDERLINE) !== 0,
        code: (format & IS_CODE) !== 0,
        list: list === '' ? null : list,
        block: isBlock(block) ? block : null,
        inTable: realm.getValue(editorInTable$),
        ...this.history,
      };
    }
    const old = this.state;
    if ((Object.keys(next) as (keyof FormatState)[]).every((k) => old[k] === next[k])) return;
    this.state = next;
    for (const l of this.listeners) l();
  }
}

/** Hands each visual editor's realm to `bridge` (QC-161 M3). */
export const formattingBridgePlugin = realmPlugin<{ bridge: FormattingBridge }>({
  postInit(realm, params) {
    params?.bridge.attach(realm);
  },
});
