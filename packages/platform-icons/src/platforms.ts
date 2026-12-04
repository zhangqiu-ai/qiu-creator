import { CHANNELS_GLYPH } from './channels.js';
import { TIKTOK_PATH, WECHAT_PATH, XIAOHONGSHU_PATH } from './glyphs.js';

/** The four platforms (same ids as `PlatformSchema` in `@qiu-creator/contracts`). */
export type PlatformId = 'xiaohongshu' | 'wechat_mp' | 'douyin' | 'wechat_channels';

export const PLATFORM_IDS: readonly PlatformId[] = [
  'xiaohongshu',
  'wechat_mp',
  'douyin',
  'wechat_channels',
];

export interface PlatformArt {
  /** Tile colour. */
  color: string;
  /** Main glyph, white on the tile. */
  path: string;
  /** Share of the tile the glyph fills. */
  scale: number;
  /** Douyin draws the note twice, offset in cyan and red, behind the white one. */
  echo?: { cyan: string; red: string; offset: number };
  /** True while the art is a placeholder rather than the platform's own icon. */
  standIn: boolean;
}

export const PLATFORM_ART: Readonly<Record<PlatformId, PlatformArt>> = {
  xiaohongshu: { color: '#FF2442', path: XIAOHONGSHU_PATH, scale: 0.9, standIn: false },
  wechat_mp: { color: '#07C160', path: WECHAT_PATH, scale: 0.7, standIn: false },
  douyin: {
    color: '#000000',
    path: TIKTOK_PATH,
    scale: 0.7,
    echo: { cyan: '#25F4EE', red: '#FE2C55', offset: 0.9 },
    standIn: false,
  },
  wechat_channels: {
    color: CHANNELS_GLYPH.color,
    path: CHANNELS_GLYPH.path,
    scale: 0.7,
    standIn: CHANNELS_GLYPH.standIn,
  },
};

export function isPlatformId(value: string): value is PlatformId {
  return (PLATFORM_IDS as readonly string[]).includes(value);
}
