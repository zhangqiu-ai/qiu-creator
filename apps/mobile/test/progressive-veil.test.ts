import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { progressiveVeil, type VeilStop } from '../src/lib/progressiveVeil.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

/** A gradient's value at `at`, interpolated between stops. */
function valueAt(stops: readonly VeilStop[], at: number): number {
  for (let i = 1; i < stops.length; i++) {
    const prev = stops[i - 1];
    const next = stops[i];
    if (prev === undefined || next === undefined) continue;
    if (at <= next[0]) {
      const span = next[0] - prev[0];
      return span === 0 ? next[1] : prev[1] + ((at - prev[0]) / span) * (next[1] - prev[1]);
    }
  }
  return stops[stops.length - 1]?.[1] ?? 0;
}

// The Bot header as AiBotScreen lays it out: full blur down to the name pill's lower edge,
// the blur easing out over 36pt below it, the page-colour haze gone within 12pt.
const HEADER = 62 + 16 + 54 + 24;
const HEIGHT = HEADER + 36;
const HOLD = HEADER / HEIGHT;
const HAZE_END = (HEADER + 12) / HEIGHT;
const pt = (fraction: number) => fraction * HEIGHT;

const header = (reduceTransparency = false) =>
  progressiveVeil({ edge: 'top', hold: HOLD, hazeEnd: HAZE_END, reduceTransparency, ios: true });

void describe('progressive veil under the Bot header', () => {
  void it('blurs the content instead of covering it with page colour', () => {
    const plan = header();
    assert.equal(plan.showBlur, true);
    assert.ok(plan.layers.length >= 3);
    for (const layer of plan.layers) {
      assert.ok(layer.intensity > 0);
      // Full blur right down to the pill's lower edge.
      assert.equal(valueAt(layer.mask, 0), 1);
      assert.equal(valueAt(layer.mask, HOLD), 1);
    }
    // No opaque cover anywhere: blurred text and bubble colour must show through.
    for (const [, alpha] of plan.fade) {
      assert.ok(alpha <= 0.6, `page colour ${alpha} hides the blur`);
    }
    // Through the header itself (below the status bar) it is only a haze, gone 12pt below.
    for (let at = HOLD * 0.5; at <= HOLD; at += 0.02) assert.ok(valueAt(plan.fade, at) <= 0.36);
    assert.ok(valueAt(plan.fade, HOLD) <= 0.25);
    assert.equal(valueAt(plan.fade, HAZE_END), 0);
    assert.equal(valueAt(plan.fade, 1), 0);
  });

  void it('eases the blur out over at least 28pt below the pill, never as a cut', () => {
    for (const layer of header().layers) {
      // From full strength to none takes at least 28pt.
      const end = layer.mask.find(([at, alpha]) => at > HOLD && alpha === 0);
      assert.ok(end !== undefined);
      assert.ok(
        pt(end[0] - HOLD) >= 28,
        `layer ${layer.intensity} clears in ${pt(end[0] - HOLD)}pt`,
      );
      // It keeps getting fainter, the first 4pt keep most of it, and no 4pt step below the
      // pill loses more than a third of the blur.
      let previous = 1;
      for (let below = 0; below <= 40; below += 1) {
        const value = valueAt(layer.mask, HOLD + below / HEIGHT);
        assert.ok(value <= previous + 1e-9);
        previous = value;
      }
      assert.ok(valueAt(layer.mask, HOLD + 4 / HEIGHT) > 0.5);
      // It leaves the pill with no slope: a blur that starts dropping at once lets sharp text
      // switch on along a straight line, cutting the glyphs there in half.
      assert.ok(1 - valueAt(layer.mask, HOLD + 2 / HEIGHT) < 0.05);
      for (let below = 0; below <= 36; below += 1) {
        const drop =
          valueAt(layer.mask, HOLD + below / HEIGHT) -
          valueAt(layer.mask, HOLD + (below + 4) / HEIGHT);
        assert.ok(drop <= 1 / 3, `layer ${layer.intensity} drops ${drop} at ${below}pt`);
      }
    }
  });

  void it('only lets the colour do the hiding when the blur is off', () => {
    const plan = header(true);
    assert.equal(plan.showBlur, false);
    assert.ok(valueAt(plan.fade, HOLD * 0.5) >= 0.7);
    assert.equal(valueAt(plan.fade, 1), 0);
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
    // Each layer's mask is the plan's curve, and the only thing over the blur is its haze.
    assert.match(overlay, /locations=\{stops\(layer\.mask\.map/u);
    assert.match(overlay, /colors=\{stops\(fade\.map/u);
    const screen = read('src/screens/AiBotScreen.tsx');
    assert.match(screen, /const HEADER_VEIL_EXTRA = 12;/u);
    assert.match(screen, /const HEADER_BLUR_FADE = 36;/u);
    const veil = screen.slice(screen.indexOf('<ProgressiveBlurOverlay\n        edge="top"'));
    assert.match(veil, /height=\{topHeaderClearance \+ HEADER_BLUR_FADE\}/u);
    assert.match(
      veil,
      /hold=\{topHeaderClearance \/ \(topHeaderClearance \+ HEADER_BLUR_FADE\)\}/u,
    );
    assert.match(veil, /hazeEnd=\{\s*\(topHeaderClearance \+ HEADER_VEIL_EXTRA\)/u);
    // The longer fade only overlays the list: the first message still starts 12pt below.
    assert.match(screen, /topHeaderClearance \+ HEADER_VEIL_EXTRA \+ 4/u);
  });
});
