import {
  BlockTypeSelect,
  BoldItalicUnderlineToggles,
  CodeToggle,
  CreateLink,
  InsertCodeBlock,
  InsertTable,
  InsertThematicBreak,
  ListsToggle,
  Separator,
  UndoRedo,
  codeBlockPlugin,
  codeMirrorPlugin,
  frontmatterPlugin,
  headingsPlugin,
  imagePlugin,
  linkDialogPlugin,
  linkPlugin,
  listsPlugin,
  markdownShortcutPlugin,
  quotePlugin,
  realmPlugin,
  tablePlugin,
  thematicBreakPlugin,
  toolbarPlugin,
  createActiveEditorSubscription$,
  createRootEditorSubscription$,
  openLinkEditDialog$,
  readOnly$,
  translation$,
  type RealmPlugin,
} from '@mdxeditor/editor';
import { $getSelection, $isRangeSelection, COMMAND_PRIORITY_HIGH, KEY_DOWN_COMMAND } from 'lexical';
import { rawSyntaxPlugin } from './raw-nodes.js';
import { SOURCE_LOCALE, translate, type Locale } from '@qiu-creator/i18n';

/** Code-block languages the editor offers; 純文字 is the only interface text (QC-042). */
export function codeBlockLanguages(
  locale: Locale = SOURCE_LOCALE,
): Readonly<Record<string, string>> {
  const plain = translate(locale, 'editor.plainText');
  return { '': plain, txt: plain, ...LANGUAGE_NAMES };
}

/** Language names, which are proper names and the same in every language. */
const LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  md: 'Markdown',
  js: 'JavaScript',
  ts: 'TypeScript',
  tsx: 'TSX',
  json: 'JSON',
  css: 'CSS',
  html: 'HTML',
  sh: 'Shell',
  bash: 'Bash',
  python: 'Python',
  yaml: 'YAML',
};

function Toolbar() {
  return (
    <>
      <UndoRedo />
      <Separator />
      <BlockTypeSelect />
      <BoldItalicUnderlineToggles />
      <CodeToggle />
      <Separator />
      <ListsToggle />
      <CreateLink />
      <InsertTable />
      <InsertCodeBlock />
      <InsertThematicBreak />
    </>
  );
}

/**
 * MDXEditor reads its `translation` prop only when it is created; its own
 * plugins re-apply their options on every render through `update`. This one
 * does the same for the translation, so switching the interface language
 * relabels the toolbar, dialogs, tooltips and placeholders of an editor that
 * stays open (QC-047: tabs keep editors mounted), with no remount: the
 * document, caret, undo history and scroll stay as they are.
 */
export const liveTranslationPlugin = realmPlugin<{
  translation: (
    key: string,
    defaultValue: string,
    interpolations?: Record<string, unknown>,
  ) => string;
}>({
  update(realm, params) {
    if (params !== undefined) realm.pub(translation$, params.translation);
  },
});

export interface EditorPluginOptions {
  /** Include the formatting toolbar (off in headless tests). */
  toolbar?: boolean;
  /** Interface language for the parts the plugins name themselves. */
  locale?: Locale;
  /**
   * Map an image `src` as written in the Markdown to a URL the view can load.
   * Display only: the Markdown keeps the original `src`.
   */
  resolveImage?: (src: string) => Promise<string>;
  /**
   * The original text behind each `<qc-raw n="…" />` placeholder (see raw.ts),
   * read when a document is imported. Omit for documents with no raw syntax.
   */
  rawOriginals?: { current: readonly string[] };
  /** The key that opens the link dialog on a selection (default ⌘K). */
  linkShortcut?: LinkShortcut;
}

/**
 * ⌘K is MDXEditor's own; `alt-mod-k` adds ⌥⌘K for apps that give ⌘K to
 * something else (QC-161 M2-4: the v2 shell's global search). ⌥ changes the
 * typed character on macOS, so the physical key is matched.
 */
export type LinkShortcut = 'mod-k' | 'alt-mod-k';

const altLinkShortcutPlugin = realmPlugin({
  init(realm) {
    realm.pub(createActiveEditorSubscription$, (editor) =>
      editor.registerCommand(
        KEY_DOWN_COMMAND,
        (event) => {
          if (event.code !== 'KeyK' || !event.metaKey || !event.altKey || event.shiftKey)
            return false;
          if (realm.getValue(readOnly$) || !$isRangeSelection($getSelection())) return false;
          realm.pub(openLinkEditDialog$);
          event.preventDefault();
          event.stopPropagation();
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    );
  },
});

/**
 * Marks the editing surface, and only it, with `qc-md-editor__content`.
 * MDXEditor's `contentEditableClassName` also lands on the placeholder it
 * renders while a document is empty, so a blank work had two "content areas"
 * (QC-165). The root listener runs as soon as Lexical's root is attached.
 */
const contentClassPlugin = realmPlugin({
  init(realm) {
    realm.pub(createRootEditorSubscription$, (editor) =>
      editor.registerRootListener((root, previous) => {
        previous?.classList.remove('qc-md-editor__content');
        root?.classList.add('qc-md-editor__content');
      }),
    );
  },
});

/**
 * The syntax set the visual editor supports. Kept in one place so the round-trip
 * tests exercise exactly what users get.
 */
export function createEditorPlugins(options: EditorPluginOptions = {}): RealmPlugin[] {
  const plugins: RealmPlugin[] = [
    headingsPlugin(),
    listsPlugin(),
    quotePlugin(),
    thematicBreakPlugin(),
    linkPlugin(),
    linkDialogPlugin(),
    imagePlugin(
      options.resolveImage === undefined ? {} : { imagePreviewHandler: options.resolveImage },
    ),
    // No column padding: editing one cell must not rewrite every row of the table.
    tablePlugin({ tablePipeAlign: false }),
    frontmatterPlugin(),
    codeBlockPlugin({ defaultCodeBlockLanguage: '' }),
    codeMirrorPlugin({ codeBlockLanguages: codeBlockLanguages(options.locale) }),
    markdownShortcutPlugin(),
    rawSyntaxPlugin({
      originals: options.rawOriginals ?? { current: [] },
      ...(options.resolveImage === undefined ? {} : { resolveImage: options.resolveImage }),
    }),
    contentClassPlugin(),
  ];
  if (options.linkShortcut === 'alt-mod-k') plugins.push(altLinkShortcutPlugin());
  if (options.toolbar !== false) {
    plugins.push(toolbarPlugin({ toolbarContents: () => <Toolbar /> }));
  }
  return plugins;
}

/** Serialise with the most common Markdown spellings to keep diffs against the original small. */
export const TO_MARKDOWN_OPTIONS = {
  bullet: '-',
  rule: '-',
  emphasis: '*',
  strong: '*',
  fence: '`',
  listItemIndent: 'one',
} as const;
