import { parseWorkSource } from './front-matter.js';

/** An ATX level-1 heading line: indent, `#`, spaces, then the text with an optional closing `#` run. */
const H1 = /^( {0,3}#[ \t]+)(.*?)([ \t]+#+)?[ \t]*$/;

function headingText(line: string): string | null {
  const m = H1.exec(line);
  return m === null ? null : (m[2] ?? '').trim();
}

/**
 * QC-205: renaming a work also renames the text's first block when that block
 * is a level-1 `#` heading reading exactly the old title (after front matter
 * and blank lines). Returns the new Markdown, or null when nothing should
 * change: no such heading, a different heading, or a new title that would not
 * read back as the same heading text. Setext headings and headings with
 * inline formatting are left alone.
 */
export function renameLeadingHeading(
  markdown: string,
  oldTitle: string,
  newTitle: string,
): string | null {
  const from = oldTitle.trim();
  const to = newTitle.trim();
  if (from === '' || to === '' || from === to) return null;
  const body = parseWorkSource(markdown).body;
  const bodyStart = markdown.length - body.length;
  const blank = /^(?:[ \t]*\r?\n)*/.exec(body)?.[0] ?? '';
  const start = bodyStart + blank.length;
  const newline = markdown.indexOf('\n', start);
  const end = newline === -1 ? markdown.length : newline;
  const cr = end > start && markdown[end - 1] === '\r' ? 1 : 0;
  const line = markdown.slice(start, end - cr);
  const m = H1.exec(line);
  if (m === null || headingText(line) !== from) return null;
  const next = `${m[1] ?? '# '}${to}${m[3] ?? ''}`;
  if (headingText(next) !== to) return null;
  return markdown.slice(0, start) + next + markdown.slice(end - cr);
}
