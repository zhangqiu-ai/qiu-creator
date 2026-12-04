import { WECHAT_PATH } from './glyphs.js';

/**
 * 微信視頻號 has no open-source glyph. Until the official icon is supplied, this stands in with the
 * WeChat glyph on 視頻號 orange. Replacing it means editing this one file (QC-198): set `path` to the
 * official outline (24 x 24 grid), `color` if it differs, and `standIn` to false.
 */
export const CHANNELS_GLYPH = {
  path: WECHAT_PATH,
  color: '#FA9D3B',
  standIn: true,
} as const;
