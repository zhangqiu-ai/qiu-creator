import type { Platform } from '@qiu-creator/contracts';

/**
 * What the simulated phone shows for one platform (QC-084, PT-20261123-001
 * v2). The panel builds it from the platform's overrides and the body derived
 * live from the unsaved editor draft; the screens only render it and report
 * edits through `PhoneActions`. Nothing here talks to the server.
 */

/** The three screens of every platform, in swipe order. */
export const SCREENS = ['publish', 'body', 'feed'] as const;
export type Screen = (typeof SCREENS)[number];

/** The screens drawn in the phone (QC-138: 發布資料 is cards beside it, not in it; QC-223: 正文 on the left, 刷到時 on the right). */
export const PHONE_SCREENS = ['body', 'feed'] as const;

/** A per-platform field: `own` is true when the platform overrides the source (「自訂」). */
export interface PhoneField<T> {
  value: T;
  own: boolean;
}

export interface PhoneImage {
  id: string;
  url: string;
}

/** One block of the derived body, with its place in the Markdown source (for follow). */
export interface PhoneBlock {
  kind: 'heading' | 'paragraph' | 'item' | 'image';
  /** Plain text; empty for images. */
  text: string;
  /** Image URL for `image` blocks (公眾號 renders images inline). */
  src?: string;
  /** Code-point offset of the block's first character in `PhoneBody.text` (-1 for images). */
  at: number;
  /** Source range in the work's Markdown, for follow and 在原稿編輯. */
  sourceStart: number;
  sourceEnd: number;
}

export interface PhoneBody {
  /** The derived plain text the platform would publish. */
  text: string;
  blocks: readonly PhoneBlock[];
  /** Code points in `text`. */
  length: number;
  limit: number | null;
  /** Where the platform cuts (code points into `text`), or null within the limit. */
  cutAt: number | null;
}

export interface PhoneModel {
  platform: Platform;
  /** Account name and date line for the simulation (already formatted). */
  author: string;
  dateLabel: string;
  title: PhoneField<string> & { length: number; limit: number | null };
  /** Resolved cover URL (platform override, else the work's cover cropped); null shows a placeholder. */
  cover: PhoneField<string | null>;
  /** Cover aspect ratio, width / height (小紅書 3/4, 公眾號 2.35, 抖音 3/4, 視頻號 6/7). */
  coverRatio: number;
  coverRatioLabel: string;
  images: PhoneField<readonly PhoneImage[]> & { limit: number | null };
  tags: PhoneField<readonly string[]> & { limit: number | null };
  body: PhoneBody;
  /** The platform's own 描述 stands where the body does (抖音, 視頻號): it does not follow the source. */
  ownText: boolean;
  /** Index into `body.blocks` the editor caret is in (follow highlight), or null. */
  current: number | null;
  /**
   * 公眾號 正文 with a layout theme (QC-136): the converter's HTML, shown as is
   * (what pastes into the editor); '' for an empty body. Absent elsewhere.
   */
  wechatHtml?: string;
}

/** What the 刷到時 and 正文 screens can ask for (QC-138: editing is on 發布資料, outside the phone). */
export interface PhoneActions {
  /** Tapping title, cover or tags: back to 發布資料. */
  goEdit: (field: 'title' | 'cover' | 'tags') => void;
  /** 「在原稿編輯」: put the editor caret at a source offset. */
  editSource: (sourceOffset: number) => void;
  /** 「在原稿標出第 N 字」: select the cut point in the editor (source offset). */
  markCut: () => void;
  /** 「用 AI 縮寫」: a shortened source as a candidate with diff in the editor. */
  shorten: () => void;
}
