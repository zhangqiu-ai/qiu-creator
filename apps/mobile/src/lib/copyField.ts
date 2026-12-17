import type { PublishCopy } from '@qiu-creator/contracts';

/** What was on screen when the author tapped copy: the values in force, saved or not. */
export interface CopySource {
  title: string;
  /** The platform's description or summary; null where it has none. */
  summary: string | null;
  tags: readonly string[];
}

export type CopyKey = 'title' | 'summary' | 'tags' | 'all';
export type CopyResult = 'copied' | 'failed';

/**
 * The text each copy button puts on the clipboard ('' = nothing to copy, button off). The
 * wording rules are the shared `publishCopy` (Mac and phone), passed in by the screen.
 */
export function copyTexts(
  source: CopySource,
  format: (source: CopySource) => PublishCopy,
): PublishCopy {
  return format(source);
}

/** Writes `text`; empty text, a refusal and a throw all come back as 'failed'. */
export async function writeToClipboard(
  text: string,
  write: (text: string) => Promise<boolean>,
): Promise<CopyResult> {
  if (text === '') return 'failed';
  try {
    return (await write(text)) ? 'copied' : 'failed';
  } catch {
    return 'failed';
  }
}
