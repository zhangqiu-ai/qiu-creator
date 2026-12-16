import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { headerVeil, progressiveVeil, type VeilStop } from '../src/lib/progressiveVeil.ts';
import { cardSnippet, cardTags } from '../src/lib/worksCard.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

/** A gradient's value at `at`, interpolated between stops. */
function valueAt(stops: readonly VeilStop[], at: number): number {
  for (let i = 1; i < stops.length; i++) {
    const prev = stops[i - 1];
    const next = stops[i];
    if (prev === undefined || next === undefined || at > next[0]) continue;
    const span = next[0] - prev[0];
    return span === 0 ? next[1] : prev[1] + ((at - prev[0]) / span) * (next[1] - prev[1]);
  }
  return stops[stops.length - 1]?.[1] ?? 0;
}

const luminance = (value: number) => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
/** Contrast of a grey on a grey. */
const contrast = (a: number, b: number) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

void describe('library card text', () => {
  void it('drops tags that only repeat a project of the work, however they are written', () => {
    assert.deepEqual(cardTags(['阳台菜园', '#Garden ', '生活', ''], ['阳台菜园', 'garden']), [
      '生活',
    ]);
    assert.deepEqual(cardTags(['阳台菜园'], []), ['阳台菜园']);
  });

  void it('has an excerpt only without a cover, and always the passage that matched a search', () => {
    const item = { title: '标题', excerpt: '摘要', match_excerpt: null };
    assert.equal(cardSnippet(item, { hasCover: true, searching: false }), null);
    assert.equal(cardSnippet(item, { hasCover: false, searching: false }), '摘要');
    const found = { ...item, match_excerpt: '命中的一句' };
    assert.equal(cardSnippet(found, { hasCover: true, searching: true }), '命中的一句');
  });

  void it('never repeats the title or leaves an empty line', () => {
    const options = { hasCover: false, searching: false };
    assert.equal(
      cardSnippet({ title: '标题', excerpt: ' 标题 ', match_excerpt: null }, options),
      null,
    );
    assert.equal(cardSnippet({ title: '标题', excerpt: '  ', match_excerpt: null }, options), null);
  });
});

void describe('library veils', () => {
  void it('uses the Bot page header veil, number for number', () => {
    const bot = read('src/screens/AiBotScreen.tsx');
    const constant = (name: string) => {
      const value = new RegExp(`const ${name} = (\\d+);`, 'u').exec(bot)?.[1];
      assert.ok(value !== undefined, name);
      return Number(value);
    };
    const avatar = /heroAvatar: (\d+)/u.exec(read('src/theme/chatPalette.ts'))?.[1];
    assert.ok(avatar !== undefined);
    const inset = 62;
    const height =
      inset + constant('HEADER_TOP') + Number(avatar) * 0.75 + constant('HEADER_BLUR_END');
    assert.deepEqual(headerVeil(inset), {
      height,
      hold: (inset * 0.5) / height,
      hazeEnd: inset / height,
    });
  });

  void it('backs the whole clock over a white cover in the dark theme, and nothing below it', () => {
    const inset = 62;
    const veil = headerVeil(inset);
    const { fade } = progressiveVeil({
      edge: 'top',
      ...veil,
      pictures: true,
      reduceTransparency: false,
      ios: true,
    });
    // The status bar's glyphs are between 22pt and 40pt down.
    for (let y = 22; y <= 40; y += 2) {
      const behind = 255 * (1 - valueAt(fade, y / veil.height));
      assert.ok(contrast(255, behind) >= 3, `${contrast(255, behind)} at ${y}pt`);
    }
    for (let at = veil.hazeEnd; at <= 1; at += 0.02) assert.equal(valueAt(fade, at), 0);
  });

  void it('lets the colour under the tab bar through, and covers it with Reduce Transparency', () => {
    const dock = (reduceTransparency: boolean) =>
      progressiveVeil({ edge: 'bottom', dock: true, reduceTransparency, ios: true });
    const clear = dock(false);
    assert.equal(clear.showBlur, true);
    for (const [, alpha] of clear.fade) assert.ok(alpha > 0 ? alpha < 0.6 : true);
    assert.equal(valueAt(clear.fade, 1), 0);
    const covered = dock(true);
    assert.equal(covered.showBlur, false);
    for (let at = 0; at <= 0.6; at += 0.1) assert.ok(valueAt(covered.fade, at) >= 0.95);
  });

  void it('leaves the veil to the pages that have a composer, so it is never there twice', () => {
    const bar = read('src/components/LiquidGlassTabBar.tsx');
    assert.match(bar, /COMPOSER_TABS: readonly string\[\] = \['index', 'ai-bot'\]/u);
    assert.match(bar, /!COMPOSER_TABS\.includes\([^\n]+\) && \(\s*<ProgressiveBlurOverlay/u);
    assert.match(read('src/screens/AiBotScreen.tsx'), /edge="bottom"/u);
  });
});

void describe('library page structure', () => {
  void it('has no system header, and still gives VoiceOver its title', () => {
    assert.doesNotMatch(read('app/(tabs)/_layout.tsx'), /headerShown: true/u);
    assert.match(
      read('src/components/WorksHeader.tsx'),
      /accessibilityRole="header"\s+accessibilityLabel=\{title\}/u,
    );
  });

  void it('hides the red swipe action while the card is closed', () => {
    const screen = read('src/screens/WorksScreen.tsx');
    const action = screen.slice(screen.indexOf('function SwipeTrash'));
    assert.match(action, /useAnimatedStyle\(/u);
    assert.match(action, /opacity: [^\n]+ \? [01] : [01]/u);
  });
});
