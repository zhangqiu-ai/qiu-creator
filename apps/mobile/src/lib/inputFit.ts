/**
 * A multiline input that does not scroll grows with its text but, on iOS, can stay
 * tall after the text was replaced by a shorter one (a shortened description, then
 * an undo that brings the long text back clips the last lines). The height follows
 * the measured content both ways.
 */
export function inputHeightFor(contentHeight: number, minHeight: number, padding = 8): number {
  if (!Number.isFinite(contentHeight) || contentHeight <= 0) return minHeight;
  return Math.max(minHeight, Math.ceil(contentHeight) + padding);
}
