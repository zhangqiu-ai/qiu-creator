import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { progressiveVeil, type VeilStop } from '../src/lib/progressiveVeil.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

/** The page colour's alpha at `at`, interpolated between stops. */
function alphaAt(fade: readonly VeilStop[], at: number): number {
  for (let i = 1; i < fade.length; i++) {
    const prev = fade[i - 1];
    const next = fade[i];
    if (prev === undefined || next === undefined) continue;
    if (at <= next[0]) {
      const span = next[0] - prev[0];
      return span === 0 ? next[1] : prev[1] + ((at - prev[0]) / span) * (next[1] - prev[1]);
    }
  }
  return fade[fade.length - 1]?.[1] ?? 0;
}

// The Bot header: the hold ends at the name pill's lower edge, then 12pt of fade.
const HEADER = 62 + 16 + 54 + 24;
const HOLD = HEADER / (HEADER + 12);

void describe('progressive veil under the Bot header', () => {
  void it('blurs the content instead of covering it with page colour', () => {
    const plan = progressiveVeil({ edge: 'top', hold: HOLD, reduceTransparency: false, ios: true });
    assert.equal(plan.showBlur, true);
    assert.ok(plan.layers.length >= 3);
    for (const layer of plan.layers) {
      assert.ok(layer.intensity > 0);
      // Full blur right down to the pill's lower edge, clear within the 12pt below it.
      assert.equal(layer.solid, HOLD);
      assert.ok(layer.clear > HOLD && layer.clear <= 1);
    }
    // No opaque cover anywhere: blurred text and bubble colour must show through.
    for (const [, alpha] of plan.fade)
      assert.ok(alpha <= 0.6, `page colour ${alpha} hides the blur`);
    // Through the header itself (below the status bar) it is only a haze.
    for (let at = HOLD * 0.5; at <= HOLD; at += 0.02) assert.ok(alphaAt(plan.fade, at) <= 0.36);
    assert.ok(alphaAt(plan.fade, HOLD) <= 0.25);
    assert.equal(alphaAt(plan.fade, 1), 0);
  });

  void it('only lets the colour do the hiding when the blur is off', () => {
    const plan = progressiveVeil({ edge: 'top', hold: HOLD, reduceTransparency: true, ios: true });
    assert.equal(plan.showBlur, false);
    assert.ok(alphaAt(plan.fade, HOLD * 0.5) >= 0.7);
    assert.equal(alphaAt(plan.fade, 1), 0);
  });

  void it('keeps the blur in dark mode, tinted to match, with nothing opaque on top', () => {
    const overlay = read('src/components/ProgressiveBlurOverlay.tsx');
    // The blur layer exists whatever the theme; only its tint follows it. Under the header the
    // thinnest material keeps a bubble's own colour in the fog instead of blacking it out.
    assert.match(overlay, /tint=\{tint\}/u);
    assert.match(
      overlay,
      /isDark\s*\?\s*'systemUltraThinMaterialDark'\s*:\s*'systemUltraThinMaterialLight'/u,
    );
    assert.equal(/showBlur[^\n]*isDark/u.test(overlay), false);
    assert.match(overlay, /intensity=\{layer\.intensity\}/u);
    // The only thing over the blur is the page-colour gradient from the plan.
    assert.match(overlay, /colors=\{stops\(fade\.map/u);
    const screen = read('src/screens/AiBotScreen.tsx');
    const veil = screen.slice(screen.indexOf('<ProgressiveBlurOverlay\n        edge="top"'));
    assert.match(
      veil,
      /hold=\{topHeaderClearance \/ \(topHeaderClearance \+ HEADER_VEIL_EXTRA\)\}/u,
    );
    assert.match(screen, /const HEADER_VEIL_EXTRA = 12;/u);
  });
});
