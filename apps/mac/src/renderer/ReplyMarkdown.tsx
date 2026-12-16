import { parseMarkdown } from '@qiu-creator/markdown-editor-web';
import { useMemo, type ReactNode } from 'react';
import { renderMarkdown } from './MarkdownReader.js';
import { joinBold, withoutJoiner } from './reply-bold.js';

/**
 * A reply of the AI laid out: emphasis, lists, code, quotes. As in the reader, everything is
 * React text, so HTML shows as written and a link is its words, with the address as a tooltip.
 */
export function ReplyMarkdown({
  text,
  renderText,
}: {
  text: string;
  renderText: (value: string) => ReactNode;
}) {
  const shown = useMemo(() => {
    try {
      const source = joinBold(text);
      return { source, tree: parseMarkdown(source) };
    } catch {
      return null;
    }
  }, [text]);
  return (
    <div className="yj-md">
      {shown === null ? (
        <p>{renderText(text)}</p>
      ) : (
        renderMarkdown(shown.tree, {
          source: shown.source,
          renderText: (value) => renderText(withoutJoiner(value)),
        })
      )}
    </div>
  );
}
