import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  getStoreRevision,
  setLanguagePreference,
  setSystemLocaleTagsForTesting,
} from '../src/i18n/index.ts';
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
      ['/ai-bot', '(tabs)'],
      ['/assets', '(tabs)'],
      ['/settings', '(tabs)'],
      ['/settings/connection', 'settings/connection'],
      ['/work/demo-123', 'work/[id]'],
    ];

    for (const [url, rootChildName] of expected) {
      const state = getStateFromPath(url, linking.config);
      const top = state?.routes?.[0];
      const child = top?.state?.routes?.[0];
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
});
