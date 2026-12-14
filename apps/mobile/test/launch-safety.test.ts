import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  formatBytes,
  formatDateTime,
  formatNumber,
  formatRelative,
  formatShortDate,
  formatWhen,
  getStoreRevision,
  setLanguagePreference,
  setSystemLocaleTagsForTesting,
  t,
  translate,
} from '../src/i18n/index.ts';
import { formatRelativeTime } from '../src/lib/format.ts';
import { resetMemoryStorageForTesting } from '../src/lib/storage.ts';

const MOBILE_ROOT = path.resolve(import.meta.dirname, '..');
const APP_DIR = path.join(MOBILE_ROOT, 'app');

function collectRelativeFiles(dir: string, base: string = dir): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectRelativeFiles(full, base));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(`./${path.relative(base, full).split(path.sep).join('/')}`);
    }
  }
  return results.sort();
}

void describe('iOS launch-crash regression guards (route tree & tab navigator)', () => {
  void it('keeps app/(tabs)/ flat with zero nested _layout files and zero NativeTabs imports', () => {
    const files = collectRelativeFiles(APP_DIR);

    // No nested stack _layout files inside app/(tabs)/ (avoids RN 0.86+ Fabric Release boot hang #57511)
    const nestedTabLayouts = files.filter(
      (f) =>
        f.startsWith('./(tabs)/') && f !== './(tabs)/_layout.tsx' && f.endsWith('/_layout.tsx'),
    );
    assert.deepEqual(nestedTabLayouts, []);

    // No NativeTabs / expo-router/native-tabs imports (avoids RNScreens RNSTabBarController iOS 26/27 TestFlight crash #3940/#4141/#4197)
    for (const rel of files) {
      const content = fs.readFileSync(path.join(APP_DIR, rel.slice(2)), 'utf8');
      assert.equal(
        content.includes('expo-router/native-tabs'),
        false,
        `${rel} must not import expo-router/native-tabs`,
      );
      assert.equal(content.includes('<NativeTabs'), false, `${rel} must not render <NativeTabs>`);
    }
  });

  // The TestFlight launch crash fixed in 63de976e came from Hermes Intl calls and i18n's dynamic
  // loading (guarded below); the Reanimated ban on the tab bar was added alongside as a precaution.
  // The first screen (Home: AiBotScreen, HomeWelcome, useChatViewport) already runs Reanimated at
  // launch, so mobile-bot-parity's lens tab bar may use it too (approved 2026-12-14). What stays
  // forbidden: rendering NativeTabs (9029ac68), and running worklets at module top level, which
  // would execute before the Reanimated runtime is ready.
  void it('keeps the tab bar off NativeTabs and module-level worklet calls, i18n synchronous at T=0, and RootErrorBoundary mounted', () => {
    for (const rel of ['src/components/LiquidGlassTabBar.tsx', 'src/lib/tabLens.ts']) {
      const source = fs.readFileSync(path.join(MOBILE_ROOT, rel), 'utf8');
      assert.equal(source.includes('<NativeTabs'), false, `${rel} must not render <NativeTabs>`);
      const topLevelCalls = source
        .split('\n')
        .filter((line) => /^[^\s/*]/u.test(line))
        .filter((line) =>
          /\b(runOnUI|scheduleOnUI|executeOnUIRuntimeSync|makeMutable)\s*\(/u.test(line),
        );
      assert.deepEqual(topLevelCalls, [], `${rel} must not run worklets at module top level`);
    }

    const i18nSource = fs.readFileSync(path.join(MOBILE_ROOT, 'src', 'i18n', 'index.ts'), 'utf8');
    assert.equal(i18nSource.includes('import.meta'), false, 'i18n must not reference import.meta');
    assert.equal(
      /import\s*\(/.test(i18nSource),
      false,
      'i18n must not use non-async dynamic import() traps on startup',
    );
    assert.equal(
      i18nSource.includes('new Intl.'),
      false,
      'mobile i18n wrapper must not contain unguarded new Intl.* calls',
    );

    const rootLayoutSource = fs.readFileSync(path.join(APP_DIR, '_layout.tsx'), 'utf8');
    assert.equal(rootLayoutSource.includes('class RootErrorBoundary'), true);
    assert.equal(rootLayoutSource.includes('getDerivedStateFromError'), true);
    assert.equal(rootLayoutSource.includes('statusBarStyle'), true);
    assert.equal(rootLayoutSource.includes("statusBarAnimation: 'fade'"), true);

    const tabsLayoutSource = fs.readFileSync(path.join(APP_DIR, '(tabs)', '_layout.tsx'), 'utf8');
    const routes = Array.from(
      tabsLayoutSource.matchAll(/<Tabs\.Screen\s+name="([^"]+)"/gu),
      (match) => match[1],
    );
    assert.deepEqual(routes, ['index', 'ai-bot', 'works', 'tools']);
    assert.match(tabsLayoutSource, /initialRouteName: 'index'/u);
    assert.doesNotMatch(rootLayoutSource, /name="ai-bot"/u);

    const tabIconsSource = fs.readFileSync(
      path.join(MOBILE_ROOT, 'src', 'components', 'TabBarIcons.tsx'),
      'utf8',
    );
    assert.equal(
      tabIconsSource.includes('react-native-reanimated'),
      false,
      'TabBarIcons must stay free of startup Reanimated worklets',
    );
    assert.equal(tabIconsSource.includes('book.pages'), true);
    assert.equal(tabIconsSource.includes('circle.grid.2x2'), true);
    assert.equal(tabIconsSource.includes('BotTabIcon'), true);
  });

  void it('resolves all core mobile URLs cleanly through expo-router getRoutes + getStateFromPath', () => {
    const req = createRequire(import.meta.url);
    const { getRoutes } = req('expo-router/build/getRoutes.js') as {
      getRoutes: (ctx: unknown, options: { ignoreRequireErrors?: boolean }) => unknown;
    };
    const { getLinkingConfig } = req('expo-router/build/getLinkingConfig.js') as {
      getLinkingConfig: (
        tree: unknown,
        ctx: unknown,
        options: Record<string, unknown>,
      ) => {
        config: unknown;
      };
    };
    const { getStateFromPath } = req('expo-router/build/fork/getStateFromPath.js') as {
      getStateFromPath: (
        pathStr: string,
        config: unknown,
      ) => {
        routes?: Array<{ name: string; state?: { routes?: Array<{ name: string }> } }>;
      } | null;
    };

    const keys = collectRelativeFiles(APP_DIR);
    const ctx = Object.assign(() => ({ default: () => null }), { keys: () => keys });
    const tree = getRoutes(ctx, { ignoreRequireErrors: true });
    assert.ok(tree !== null && tree !== undefined);

    const linking = getLinkingConfig(tree, ctx, {});
    const expected: ReadonlyArray<readonly [string, string]> = [
      ['/', '(tabs)'],
      ['/works', '(tabs)'],
      ['/ai-bot', '(tabs)'],
      ['/tools', '(tabs)'],
      ['/assets', 'assets'],
      ['/settings', 'settings'],
      ['/settings/connection', 'settings/connection'],
      ['/work/demo-123', 'work/[id]'],
    ];

    for (const [url, rootChildName] of expected) {
      const state = getStateFromPath(url, linking.config);
      const top = state?.routes?.[0];
      const child = top?.state?.routes?.[0];
      if (rootChildName === '(tabs)') {
        const tab = child as { state?: { routes?: Array<{ name: string }> } } | undefined;
        assert.equal(tab?.state?.routes?.[0]?.name, url === '/' ? 'index' : url.slice(1));
      }
      assert.equal(child?.name, rootChildName, `Expected ${url} to resolve to ${rootChildName}`);
    }
  });

  void it('keeps i18n storeRevision snapshot primitive and strictly stable between mutations', async () => {
    resetMemoryStorageForTesting();
    setSystemLocaleTagsForTesting(['zh-Hant']);
    await setLanguagePreference('system');

    const rev1 = getStoreRevision();
    const rev2 = getStoreRevision();
    assert.equal(typeof rev1, 'number');
    assert.equal(Object.is(rev1, rev2), true);

    await setLanguagePreference('en');
    const rev3 = getStoreRevision();
    assert.ok(rev3 > rev2, 'storeRevision must advance when language preference changes');

    await setLanguagePreference('system');
    setSystemLocaleTagsForTesting(null);
  });

  void it('never throws when Hermes iOS lacks Intl.RelativeTimeFormat and Intl.PluralRules', async () => {
    const origRTF = Intl.RelativeTimeFormat;
    const origPR = Intl.PluralRules;
    Reflect.set(Intl, 'RelativeTimeFormat', undefined);
    Reflect.set(Intl, 'PluralRules', undefined);

    try {
      const now = new Date(2026, 10, 21, 15, 0);
      const justNowIso = new Date(2026, 10, 21, 14, 59, 30).toISOString();
      const yesterdayIso = new Date(2026, 10, 20, 9, 0).toISOString();

      await setLanguagePreference('zh-Hant');
      assert.equal(formatRelativeTime(justNowIso, now), '剛剛');
      assert.equal(formatRelativeTime(yesterdayIso, now), '昨天');
      assert.equal(formatWhen(yesterdayIso, now), '昨天');
      assert.equal(formatRelative(-180), '3 分鐘前');
      assert.equal(t('mobile.revCount', { count: 3 }), '共 3 個快照');

      await setLanguagePreference('zh-Hans');
      assert.equal(formatRelativeTime(justNowIso, now), '刚刚');
      assert.equal(formatRelative(-180), '3 分钟前');

      await setLanguagePreference('en');
      assert.equal(formatRelativeTime(justNowIso, now), 'Just now');
      assert.equal(formatRelativeTime(yesterdayIso, now), 'Yesterday');
      assert.equal(formatRelative(-180), '3 minutes ago');
      assert.equal(t('mobile.studioCountItem', { count: 1 }), '1 image');
      assert.equal(t('mobile.studioCountItem', { count: 4 }), '4 images');
      assert.equal(translate('en', 'mobile.revCount', { count: 1 }), '1 snapshot');
      assert.equal(translate('en', 'mobile.revCount', { count: 2 }), '2 snapshots');
      assert.equal(formatNumber(12345), '12,345');
      assert.equal(formatBytes(1_500_000), '1.5 MB');
      assert.equal(formatShortDate(now), 'Nov 21');
      assert.ok(formatDateTime(now).includes('2026'));
    } finally {
      Reflect.set(Intl, 'RelativeTimeFormat', origRTF);
      Reflect.set(Intl, 'PluralRules', origPR);
      await setLanguagePreference('system');
      setSystemLocaleTagsForTesting(null);
    }
  });
});
