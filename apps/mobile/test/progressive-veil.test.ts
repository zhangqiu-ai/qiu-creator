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

// The Bot header as AiBotScreen lays it out: the blur is gone 6pt below the name pill's top
// edge (above its midline), strongest behind the status bar; the page-colour haze stays inside
// the status bar's range.
const INSET = 62;
const HEADER = INSET + 16 + 54 + 24;
const PILL_TOP = HEADER - 24;
const HEIGHT = PILL_TOP + 6;
const HOLD = (INSET * 0.5) / HEIGHT;
const HAZE_END = INSET / HEIGHT;
const pt = (fraction: number) => fraction * HEIGHT;

const header = (reduceTransparency = false) =>
  progressiveVeil({ edge: 'top', hold: HOLD, hazeEnd: HAZE_END, reduceTransparency, ios: true });

void describe('progressive veil under the Bot header', () => {
  void it('blurs the content from the top edge and leaves no page-colour haze below the status bar', () => {
    const plan = header();
    assert.equal(plan.showBlur, true);
    assert.ok(plan.layers.length >= 3);
    for (const layer of plan.layers) {
      assert.ok(layer.intensity > 0);
      assert.equal(valueAt(layer.mask, 0), 1);
    }
    // The page colour is only a small backing for the clock and battery.
    for (const [, alpha] of plan.fade)
      assert.ok(alpha <= 0.6, `page colour ${alpha} hides the blur`);
    assert.equal(valueAt(plan.fade, HAZE_END), 0);
    for (let at = HAZE_END; at <= 1; at += 0.02) assert.equal(valueAt(plan.fade, at), 0);
  });

  void it('has no blur from the pill top edge down: text beside and below it is sharp', () => {
    for (const layer of header().layers) {
      // Gone at the veil's end, which is inside the pill, above its midline.
      assert.equal(valueAt(layer.mask, 1), 0);
      assert.ok(pt(1) <= PILL_TOP + 12);
      // Practically sharp already at the pill's top edge.
      assert.ok(valueAt(layer.mask, PILL_TOP / HEIGHT) < 0.1);
    }
  });

  void it('weakens continuously from the top, never as a cut', () => {
    const plan = header();
    for (const layer of plan.layers) {
      let previous = 1;
      for (let at = 0; at <= HEIGHT; at += 1) {
        const value = valueAt(layer.mask, at / HEIGHT);
        assert.ok(value <= previous + 1e-9);
        previous = value;
      }
      // It leaves its strongest part with no slope: a blur that starts dropping at once lets
      // sharp text switch on along a straight line, cutting the glyphs there in half.
      const solid = layer.solid;
      assert.ok(1 - valueAt(layer.mask, solid + 2 / HEIGHT) < 0.05);
      for (let at = 0; at <= HEIGHT - 4; at += 1) {
        const drop = valueAt(layer.mask, at / HEIGHT) - valueAt(layer.mask, (at + 4) / HEIGHT);
        assert.ok(drop <= 0.25, `layer ${layer.intensity} drops ${drop} at ${at}pt`);
      }
    }
    // The strongest layer lets go first.
    const solids = plan.layers.map((layer) => layer.solid);
    assert.ok(solids.every((value, i) => i === 0 || (solids[i - 1] ?? 0) >= value));
  });

  void it('only lets the colour do the hiding when the blur is off', () => {
    const plan = header(true);
    assert.equal(plan.showBlur, false);
    assert.ok(valueAt(plan.fade, 0) >= 0.9);
    assert.ok(valueAt(plan.fade, PILL_TOP / HEIGHT) >= 0.3);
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
    assert.match(screen, /const HEADER_BLUR_END = 6;/u);
    assert.equal(screen.includes('HEADER_BLUR_FADE'), false);
    const veil = screen.slice(screen.indexOf('<ProgressiveBlurOverlay\n        edge="top"'));
    assert.match(veil, /height=\{topHeaderClearance - HERO_TAG_HEIGHT \+ HEADER_BLUR_END\}/u);
    assert.match(veil, /hold=\{\(topInset \* 0\.5\) \/ /u);
    assert.match(veil, /hazeEnd=\{topInset \/ /u);
    // The veil only overlays the list: the first message still starts 12pt below.
    assert.match(screen, /topHeaderClearance \+ HEADER_VEIL_EXTRA \+ 4/u);
  });
});
