import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// Stub React Native & Expo fetch modules and resolve workspace `.js` -> `.ts` imports for Node test runner.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'react-native') {
      return {
        url: 'data:text/javascript,export const Appearance = { setColorScheme: () => undefined }; export const StyleSheet = { hairlineWidth: 0.5, create: (s) => s }; export const useColorScheme = () => "light";',
        shortCircuit: true,
      };
    }
    if (specifier === 'expo/fetch') {
      return {
        url: 'data:text/javascript,export const fetch = globalThis.fetch;',
        shortCircuit: true,
      };
    }
    if (specifier === '@qiu-creator/api-client') {
      const apiClientStub = [
        'export class ApiError extends Error {',
        '  constructor(status, body, message) {',
        '    super(message);',
        '    this.name = "ApiError";',
        '    this.status = status;',
        '    this.body = body;',
        '  }',
        '  get code() { return this.body?.error?.code; }',
        '}',
        'export function createClient({ baseUrl, token, fetch: f }) {',
        '  const getBase = () => (typeof baseUrl === "function" ? baseUrl() : baseUrl);',
        '  return {',
        '    health: async () => (await f(`${getBase()}/api/v1/health`)).json(),',
        '    session: async () => (await f(`${getBase()}/api/v1/session`, { headers: { authorization: `Bearer ${token}` } })).json(),',
        '  };',
        '}',
      ].join('\n');
      return {
        url: `data:text/javascript,${encodeURIComponent(apiClientStub)}`,
        shortCircuit: true,
      };
    }
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (
        specifier.endsWith('.js') &&
        (specifier.startsWith('./') || specifier.startsWith('../')) &&
        context.parentURL !== undefined
      ) {
        const tsUrl = new URL(`${specifier.slice(0, -3)}.ts`, context.parentURL);
        if (fs.existsSync(fileURLToPath(tsUrl.href))) {
          return nextResolve(tsUrl.href, context);
        }
      }
      throw err;
    }
  },
});

const i18n = await import('../src/i18n/index.ts');
const storage = await import('../src/lib/storage.ts');
const fmt = await import('../src/lib/format.ts');
const cover = await import('../src/lib/coverHelpers.ts');
const clientMod = await import('../src/lib/client.ts');
const themeMod = await import('../src/theme/theme.ts');

function relativeLuminance(hex: string): number {
  const r = Number.parseInt(hex.slice(1, 3), 16) / 255;
  const g = Number.parseInt(hex.slice(3, 5), 16) / 255;
  const b = Number.parseInt(hex.slice(5, 7), 16) / 255;
  const channel = (c: number): number =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  return (Math.max(lumA, lumB) + 0.05) / (Math.min(lumA, lumB) + 0.05);
}

void describe('Apple HIG / Shadowrocket iOS 26-27 mobile theme palettes', async () => {
  await it('aligns light mode colors strictly to Apple HIG systemGroupedBackground palette', () => {
    const light = themeMod.buildTheme('light');
    assert.equal(light.scheme, 'light');
    assert.equal(light.isDark, false);
    assert.equal(light.colors.bg, '#F2F2F7');
    assert.equal(light.colors.surface, '#FFFFFF');
    assert.equal(light.colors.surfaceElevated, '#FFFFFF');
    assert.equal(light.colors.accent, '#007AFF');
    assert.equal(light.colors.onAccent, '#FFFFFF');
    assert.equal(light.colors.border, 'rgba(60,60,67,0.12)');
    assert.equal(light.colors.line, 'rgba(60,60,67,0.12)');
    assert.equal(light.colors.fill, 'rgba(120,120,128,0.14)');
    assert.equal(light.colors.ink, '#242429');
    assert.equal(light.colors.ink2, '#64646f');
    assert.equal(light.colors.ink3, '#686873');
    assert.equal(light.colors.ok, '#1a6e4f');
    assert.equal(light.colors.okSoft, '#e3f1e8');
    assert.equal(light.colors.warn, '#85580f');
    assert.equal(light.colors.warnSoft, '#fbefd9');
    assert.equal(light.colors.bad, '#b42323');
    assert.equal(light.colors.badSoft, '#fbe7e4');
    assert.equal(light.v2.bgSelected, '#e9e9ed');
    assert.ok(contrastRatio(light.colors.accent, '#FFFFFF') >= 4.0);
  });

  await it('aligns dark mode colors strictly to Apple HIG pure OLED palette', () => {
    const dark = themeMod.buildTheme('dark');
    assert.equal(dark.scheme, 'dark');
    assert.equal(dark.isDark, true);
    assert.equal(dark.colors.bg, '#000000');
    assert.equal(dark.colors.surface, '#1C1C1E');
    assert.equal(dark.colors.surfaceElevated, '#2C2C2E');
    assert.equal(dark.colors.accent, '#0A84FF');
    assert.equal(dark.colors.onAccent, '#FFFFFF');
    assert.equal(dark.colors.border, 'rgba(255,255,255,0.08)');
    assert.equal(dark.colors.line, 'rgba(255,255,255,0.08)');
    assert.equal(dark.colors.fill, 'rgba(120,120,128,0.24)');
    assert.equal(dark.colors.ink, '#f0f0f3');

    // `#0A84FF` stays crisp against OLED black (`#000000`), elevated surface (`#1C1C1E`), and white text.
    assert.ok(contrastRatio(dark.colors.accent, '#FFFFFF') >= 3.5);
    assert.ok(contrastRatio(dark.colors.accent, dark.colors.bg) >= 5.5);
    assert.ok(contrastRatio(dark.colors.accent, dark.colors.surface) >= 4.5);
  });

  await it('keeps Appearance.setColorScheme sync and animated StatusBar wired against invisible status bar regressions', () => {
    const mobileRoot = path.resolve(import.meta.dirname, '..');
    const themeSrc = fs.readFileSync(path.join(mobileRoot, 'src', 'theme', 'theme.ts'), 'utf8');
    const layoutSrc = fs.readFileSync(path.join(mobileRoot, 'app', '_layout.tsx'), 'utf8');
    assert.equal(
      themeSrc.includes("Appearance.setColorScheme(preference === 'system' ? 'auto' : preference)"),
      true,
    );
    assert.equal(
      layoutSrc.includes("<StatusBar style={theme.isDark ? 'light' : 'dark'} animated />"),
      true,
    );
  });
});

void describe('mobile i18n runtime, storage persistence, and dynamic helper labels', async () => {
  beforeEach(async () => {
    storage.resetMemoryStorageForTesting();
    i18n.setSystemLocaleTagsForTesting(null);
    await i18n.setLanguagePreference('system');
  });

  await it('defaults to system -> zh-Hant in Node and resolves simulated system locale tags', () => {
    assert.equal(i18n.getLanguagePreference(), 'system');
    assert.equal(i18n.getSystemLocale(), 'zh-Hant');
    assert.equal(i18n.getLocale(), 'zh-Hant');

    i18n.setSystemLocaleTagsForTesting(['zh-Hans-CN']);
    assert.equal(i18n.getSystemLocale(), 'zh-Hans');
    assert.equal(i18n.getLocale(), 'zh-Hans');

    i18n.setSystemLocaleTagsForTesting(['en-US']);
    assert.equal(i18n.getSystemLocale(), 'en');
    assert.equal(i18n.getLocale(), 'en');

    i18n.setSystemLocaleTagsForTesting(['ja-JP']);
    assert.equal(i18n.getSystemLocale(), 'en');

    i18n.setSystemLocaleTagsForTesting(['zh-HK']);
    assert.equal(i18n.getSystemLocale(), 'zh-Hant');
  });

  await it('persists and hydrates language preferences cleanly', async () => {
    assert.equal(await storage.loadStoredLanguagePreference(), 'system');

    await i18n.setLanguagePreference('zh-Hans');
    assert.equal(await storage.loadStoredLanguagePreference(), 'zh-Hans');
    assert.equal(i18n.getLanguagePreference(), 'zh-Hans');
    assert.equal(i18n.getLocale(), 'zh-Hans');

    await storage.saveStoredLanguagePreference('en');
    const hydrated = await i18n.hydrateLanguagePreference();
    assert.equal(hydrated, 'en');
    assert.equal(i18n.getLanguagePreference(), 'en');
    assert.equal(i18n.getLocale(), 'en');
  });

  await it('translates navigation tabs, AI Bot, Settings, and placeholders across all 3 locales', async () => {
    function tabs() {
      return [
        i18n.t('mobile.tabWorks'),
        i18n.t('mobile.tabHome'),
        i18n.t('mobile.tabBot'),
        i18n.t('mobile.tabTools'),
      ];
    }
    await i18n.setLanguagePreference('zh-Hant');
    assert.equal(i18n.t('mobile.tabAiBot'), 'AI Bot');
    assert.equal(i18n.t('mobile.tabWorks'), '作品');
    assert.equal(i18n.t('mobile.tabAssets'), '素材');
    assert.equal(i18n.t('mobile.tabSettings'), '設定');
    assert.equal(i18n.t('mobile.headerSettings'), '設定');
    assert.deepEqual(tabs(), ['作品', '首頁', 'Bot', '工具']);
    assert.equal(i18n.t('mobile.botFreeCreation'), '查詢與創作');
    assert.equal(i18n.t('mobile.settingsOfflinePendingCount', { count: 3 }), '3 篇待同步');

    await i18n.setLanguagePreference('zh-Hans');
    assert.equal(i18n.t('mobile.tabSettings'), '设置');
    assert.equal(i18n.t('mobile.headerSettings'), '设置');
    assert.deepEqual(tabs(), ['作品', '首页', 'Bot', '工具']);
    assert.equal(i18n.t('mobile.botFreeCreation'), '查询与创作');
    assert.equal(i18n.t('mobile.connStatusOnlineLan'), '已通过局域网连接');
    assert.equal(i18n.t('mobile.settingsOfflineConflictCount', { count: 2 }), '2 篇冲突');

    await i18n.setLanguagePreference('en');
    assert.equal(i18n.t('mobile.tabWorks'), 'Works');
    assert.equal(i18n.t('mobile.tabAssets'), 'Assets');
    assert.equal(i18n.t('mobile.tabSettings'), 'Settings');
    assert.equal(i18n.t('mobile.headerSettings'), 'Settings');
    assert.deepEqual(tabs(), ['Works', 'Home', 'Bot', 'Tools']);
    assert.equal(i18n.t('mobile.botFreeCreation'), 'Ask or create');
    assert.equal(i18n.t('mobile.studioGenerateCoversBtn', { count: 1 }), 'Generate 1 Cover');
    assert.equal(i18n.t('mobile.studioGenerateCoversBtn', { count: 2 }), 'Generate 2 Covers');
  });

  await it('dynamically localizes getter-backed domain labels, cover helpers, and API errors', async () => {
    await i18n.setLanguagePreference('zh-Hant');
    assert.equal(fmt.WORK_STATUS_LABELS.drafting, '創作中');
    assert.equal(fmt.WORK_TYPE_LABELS.video, '視頻腳本');
    assert.equal(fmt.PLATFORM_LABELS.wechat_mp, '公眾號');
    assert.equal(fmt.PLATFORM_FULL_LABELS.wechat_mp, '微信公眾號');
    assert.equal(cover.STUDIO_ASPECT_RATIO_PRESETS[0]?.label, '公眾號封面');

    await i18n.setLanguagePreference('zh-Hans');
    assert.equal(fmt.WORK_STATUS_LABELS.drafting, '创作中');
    assert.equal(fmt.WORK_TYPE_LABELS.video, '视频脚本');
    assert.equal(fmt.PLATFORM_LABELS.wechat_mp, '公众号');
    assert.equal(cover.coverAspectRatioLabel('2.35:1'), '2.35:1 公众号封面');
    assert.deepEqual(
      [...cover.AI_IMAGE_STYLE_CHIPS],
      ['简约杂志', '摄影写实', '扁平插画', '3D 质感'],
    );

    await i18n.setLanguagePreference('en');
    assert.equal(fmt.WORK_STATUS_LABELS.drafting, 'Drafting');
    assert.equal(fmt.WORK_TYPE_LABELS.article, 'Article');
    assert.equal(fmt.WORK_TYPE_LABELS.video, 'Video Script');
    assert.equal(fmt.PLATFORM_LABELS.wechat_mp, 'WeChat MP');
    assert.equal(fmt.PLATFORM_FULL_LABELS.wechat_channels, 'WeChat Channels');
    assert.equal(cover.coverAspectRatioLabel('2.35:1'), '2.35:1 WeChat Cover');
    assert.deepEqual(
      [...cover.AI_IMAGE_STYLE_CHIPS],
      ['Editorial Minimal', 'Photorealistic', 'Flat Illustration', '3D Render'],
    );
    assert.equal(
      cover.buildDefaultCoverPrompt({ title: 'Workflow Notes', platform: 'wechat_mp' }),
      'WeChat Official Account cover key visual, Topic: “Workflow Notes”',
    );

    const missingUrlPing = await clientMod.pingMacServer('', '');
    assert.equal(missingUrlPing.errorMessage, 'Mac server address not configured');

    const conflictErr = new clientMod.ApiError(
      409,
      { error: { code: 'revision_conflict', message: 'Revision conflict' } },
      'Revision conflict',
    );
    assert.equal(
      clientMod.formatApiError(conflictErr),
      'Updated on another device. Reload and try again (409).',
    );

    const missingKeyErr = new clientMod.ApiError(
      400,
      { error: { code: 'ai_key_missing', message: 'API key missing' } },
      'API key missing',
    );
    assert.equal(clientMod.formatApiError(missingKeyErr), 'No API key has been set up');

    assert.equal(
      clientMod.formatApiError(new Error('Network request failed')),
      'Can’t reach the Mac service. Check that it is running and reachable.',
    );

    assert.equal(i18n.formatBytes(1_500_000), '1.5 MB');
    assert.equal(i18n.formatNumber(12345), '12,345');
  });
});
