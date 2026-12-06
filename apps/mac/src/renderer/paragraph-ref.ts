export type ParagraphPart =
  { kind: 'text'; text: string } | { kind: 'ref'; label: string; index: number };

// Matches Chinese 「第 N 段」 (\u7B2C...\u6BB5) and English "Paragraph N" in assistant replies.
const PARA_REF = /(?:\u7B2C\s*([1-9]\d*)\s*\u6BB5|\b[Pp]aragraph\s+([1-9]\d*)\b)/gu;

/** Split assistant text into plain runs and clickable paragraph references (QC-216). */
export function parseParagraphRefs(text: string): ParagraphPart[] {
  const out: ParagraphPart[] = [];
  let cursor = 0;
  for (const m of text.matchAll(PARA_REF)) {
    const start = m.index;
    const raw = m[0];
    const num = Number(m[1] ?? m[2]);
    if (start > cursor) out.push({ kind: 'text', text: text.slice(cursor, start) });
    if (Number.isSafeInteger(num) && num >= 1) {
      out.push({ kind: 'ref', label: raw, index: num });
    } else {
      out.push({ kind: 'text', text: raw });
    }
    cursor = start + raw.length;
  }
  if (cursor < text.length) out.push({ kind: 'text', text: text.slice(cursor) });
  return out;
}

/**
 * UTF-16 range of the 1-based non-empty paragraph (separated by blank lines) in `markdown`.
 * Returns null when the document has fewer than `index1Based` paragraphs.
 */
export function paragraphRange(
  markdown: string,
  index1Based: number,
): { start: number; end: number } | null {
  if (!Number.isInteger(index1Based) || index1Based < 1 || markdown === '') return null;
  let seen = 0;
  let pos = 0;
  const sep = /\r?\n[ \t]*\r?\n/gu;
  while (pos <= markdown.length) {
    sep.lastIndex = pos;
    const m = sep.exec(markdown);
    const chunkEnd = m === null ? markdown.length : m.index;
    const chunk = markdown.slice(pos, chunkEnd);
    const trimmed = chunk.trim();
    if (trimmed !== '') {
      seen += 1;
      if (seen === index1Based) {
        const lead = chunk.indexOf(trimmed);
        const start = pos + Math.max(0, lead);
        return { start, end: start + trimmed.length };
      }
    }
    if (m === null) break;
    pos = m.index + m[0].length;
  }
  return null;
}
