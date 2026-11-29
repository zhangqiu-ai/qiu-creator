import {
  DEFAULT_WECHAT_LAYOUT_THEME,
  WechatLayoutThemeSchema,
  type WechatLayoutTheme,
  type WechatLayoutThemeSetting,
} from '@qiu-creator/contracts';
import type { Db } from '../db/database.js';

/** `app_settings` key of the 公眾號 theme the user last picked (QC-136). */
export const WECHAT_LAYOUT_THEME_KEY = 'wechat_layout_theme';

/**
 * 公眾號排版主題 (QC-136, PT-20261129-001): the theme the user last picked,
 * which 公眾號 variants without their own theme follow. Only the owner's
 * writes set it (see `VariantService.patch`); an agent's choice for one work
 * does not change the user's default for the next.
 */
export class WechatLayoutThemePreference {
  constructor(
    private readonly db: Db,
    private readonly now: () => Date = () => new Date(),
  ) {}

  setting(): WechatLayoutThemeSetting {
    const row = this.db
      .prepare<[string], { value: string; updated_at: string }>(
        'SELECT value, updated_at FROM app_settings WHERE key = ?',
      )
      .get(WECHAT_LAYOUT_THEME_KEY);
    const parsed = WechatLayoutThemeSchema.safeParse(row?.value);
    const theme = parsed.success ? parsed.data : null;
    return {
      theme,
      effective: theme ?? DEFAULT_WECHAT_LAYOUT_THEME,
      updated_at: theme === null || row === undefined ? null : row.updated_at,
    };
  }

  /** The last picked theme, or null when the user never picked one. */
  current(): WechatLayoutTheme | null {
    return this.setting().theme;
  }

  /** Remember `theme` as the last picked one. */
  remember(theme: WechatLayoutTheme): void {
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(WECHAT_LAYOUT_THEME_KEY, theme, this.now().toISOString());
  }
}
