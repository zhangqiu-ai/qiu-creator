import type { Platform, PublishCopy, WorkType } from '@qiu-creator/contracts';

/** What was on screen when the author tapped copy: the values in force, saved or not. */
export interface CopySource {
  title: string;
  /** The platform's description or summary; null where it has none. */
  summary: string | null;
  tags: readonly string[];
}

/**
 * 小紅書 has no description of its own for a picture post or a video: the text it shows is the
 * work's own description. An article has none there at all.
 */
export function usesWorkDescription(workType: WorkType, platform: Platform): boolean {
  return platform === 'xiaohongshu' && (workType === 'image' || workType === 'video');
}

/** What copying takes from the screen: the values in force for this work on this platform. */
export function copySourceOf(input: {
  workType: WorkType;
  platform: Platform;
  /** The platform has a description or summary field of its own. */
  platformHasSummary: boolean;
  title: string;
  /** What the platform's own summary field holds now, typed or following the work. */
  variantSummary: string;
  /** The work's own description, typed or saved. */
  workDescription: string;
  tags: readonly string[];
}): CopySource {
  return {
    title: input.title,
    summary: usesWorkDescription(input.workType, input.platform)
      ? input.workDescription
      : input.platformHasSummary
        ? input.variantSummary
        : null,
    tags: input.tags,
  };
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

/**
 * The text a press copies: read again at that moment when the screen can give it, because the
 * rendered text may be a keystroke behind a tap that came straight after typing.
 */
export function textAtPress(rendered: string, read?: () => string): string {
  return read === undefined ? rendered : read();
}
