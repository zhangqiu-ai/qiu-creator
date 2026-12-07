export interface TextSelection {
  start: number;
  end: number;
}

export type MarkdownFormatAction = 'h1' | 'h2' | 'bold' | 'quote' | 'list';

export interface MarkdownFormatResult {
  text: string;
  selection: TextSelection;
}

function clampSelection(text: string, selection: TextSelection): TextSelection {
  const len = text.length;
  const rawStart = Math.max(0, Math.min(len, selection.start));
  const rawEnd = Math.max(0, Math.min(len, selection.end));
  return rawStart <= rawEnd ? { start: rawStart, end: rawEnd } : { start: rawEnd, end: rawStart };
}

function applyHeadingPrefix(
  text: string,
  selection: TextSelection,
  prefix: '# ' | '## ',
): MarkdownFormatResult {
  const { start, end } = clampSelection(text, selection);
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const lineEndIdx = text.indexOf('\n', lineStart);
  const lineEnd = lineEndIdx === -1 ? text.length : lineEndIdx;
  const line = text.slice(lineStart, lineEnd);

  const headingMatch = /^(#{1,6})\s+/.exec(line);
  let nextLine: string;
  let delta: number;

  if (headingMatch !== null) {
    const existingPrefix = headingMatch[0];
    if (existingPrefix === prefix) {
      // Toggle off the same heading level
      nextLine = line.slice(existingPrefix.length);
      delta = -existingPrefix.length;
    } else {
      // Replace heading level (e.g. H1 -> H2 or H2 -> H1)
      nextLine = `${prefix}${line.slice(existingPrefix.length)}`;
      delta = prefix.length - existingPrefix.length;
    }
  } else {
    nextLine = `${prefix}${line}`;
    delta = prefix.length;
  }

  const nextText = `${text.slice(0, lineStart)}${nextLine}${text.slice(lineEnd)}`;
  const nextStart = Math.max(lineStart, start + delta);
  const nextEnd = Math.max(nextStart, end + delta);
  return {
    text: nextText,
    selection: { start: nextStart, end: nextEnd },
  };
}

function applyBold(text: string, selection: TextSelection): MarkdownFormatResult {
  const { start, end } = clampSelection(text, selection);
  const selected = text.slice(start, end);

  // Empty selection: insert **** and place cursor inside so user can type bold text immediately
  if (start === end) {
    const nextText = `${text.slice(0, start)}****${text.slice(end)}`;
    return {
      text: nextText,
      selection: { start: start + 2, end: start + 2 },
    };
  }

  // Already wrapped inside selection: **text** -> text
  if (selected.length >= 4 && selected.startsWith('**') && selected.endsWith('**')) {
    const inner = selected.slice(2, -2);
    const nextText = `${text.slice(0, start)}${inner}${text.slice(end)}`;
    return {
      text: nextText,
      selection: { start, end: start + inner.length },
    };
  }

  // Already wrapped around selection: **[text]** -> text
  if (start >= 2 && text.slice(start - 2, start) === '**' && text.slice(end, end + 2) === '**') {
    const nextText = `${text.slice(0, start - 2)}${selected}${text.slice(end + 2)}`;
    return {
      text: nextText,
      selection: { start: start - 2, end: end - 2 },
    };
  }

  // Wrap selection with **...**
  const nextText = `${text.slice(0, start)}**${selected}**${text.slice(end)}`;
  return {
    text: nextText,
    selection: { start: start + 2, end: end + 2 },
  };
}

function applyLinePrefix(
  text: string,
  selection: TextSelection,
  prefix: '> ' | '- ',
): MarkdownFormatResult {
  const { start, end } = clampSelection(text, selection);
  const blockStart = text.lastIndexOf('\n', start - 1) + 1;
  const blockEndIdx = text.indexOf('\n', end);
  const blockEnd = blockEndIdx === -1 ? text.length : blockEndIdx;

  const block = text.slice(blockStart, blockEnd);
  const lines = block.split('\n');
  const allPrefixed = lines.every((line) => line.startsWith(prefix));

  const nextLines = lines.map((line) =>
    allPrefixed ? line.slice(prefix.length) : `${prefix}${line}`,
  );
  const nextBlock = nextLines.join('\n');
  const nextText = `${text.slice(0, blockStart)}${nextBlock}${text.slice(blockEnd)}`;

  const firstLineDelta = allPrefixed ? -prefix.length : prefix.length;
  const totalDelta = nextBlock.length - block.length;
  const nextStart = Math.max(blockStart, start + firstLineDelta);
  const nextEnd = Math.max(nextStart, end + totalDelta);

  return {
    text: nextText,
    selection: { start: nextStart, end: nextEnd },
  };
}

/**
 * Pure Markdown formatting helper for the mobile source editor toolbar.
 * Inserts or toggles H1, H2, bold, blockquote, and bullet list prefixes while
 * preserving cursor / selection coordinates cleanly.
 */
export function applyMarkdownFormat(
  text: string,
  selection: TextSelection,
  action: MarkdownFormatAction,
): MarkdownFormatResult {
  switch (action) {
    case 'h1':
      return applyHeadingPrefix(text, selection, '# ');
    case 'h2':
      return applyHeadingPrefix(text, selection, '## ');
    case 'bold':
      return applyBold(text, selection);
    case 'quote':
      return applyLinePrefix(text, selection, '> ');
    case 'list':
      return applyLinePrefix(text, selection, '- ');
  }
}
