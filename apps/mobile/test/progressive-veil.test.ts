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
    }
    // At the pill's top edge what is left is a sliver of the very smallest blur.
    const total = header().layers.reduce(
      (sum, layer) => sum + valueAt(layer.mask, PILL_TOP / HEIGHT),
      0,
    );
    assert.ok(total <= 0.3, `${total} layers of blur at the pill's top edge`);
  });

  void it('is a cascade of small blurs that only ever mixes neighbouring levels', () => {
    const { layers } = header();
    assert.ok(layers.length >= 6 && layers.length <= 10, `${layers.length} layers`);
    for (const layer of layers) {
      // Small radius each (and so small tint): the size comes from stacking them.
      assert.ok(layer.intensity <= 4);
      assert.equal(valueAt(layer.mask, 0), 1);
      let previous = 1;
      for (let at = 0; at <= HEIGHT; at += 1) {
        const value = valueAt(layer.mask, at / HEIGHT);
        assert.ok(value <= previous + 1e-9);
        previous = value;
      }
    }
    // Layer 0 is the widest, each next one reaches less deep.
    const solids = layers.map((layer) => layer.solid);
    assert.ok(solids.every((value, i) => i === 0 || (solids[i - 1] ?? 0) > value));
    // At any depth the layers that are neither fully on nor off are at most two, and next to
    // each other; every wider layer is fully on and every narrower one is off. So a blur of n
    // layers only mixes with n - 1 or n + 1, never a large radius with the sharp page.
    for (let at = 0; at <= HEIGHT; at += 0.5) {
      const alphas = layers.map((layer) => valueAt(layer.mask, at / HEIGHT));
      const partial = alphas.flatMap((alpha, index) =>
        alpha > 1e-6 && alpha < 1 - 1e-6 ? [index] : [],
      );
      assert.ok(partial.length <= 2, `${partial.length} layers mix at ${at}pt`);
      if (partial.length === 2) assert.equal((partial[1] ?? 0) - (partial[0] ?? 0), 1);
      // Layer i is the i-th widest: all layers before the first partial one are on…
      const first = partial[0] ?? alphas.findIndex((alpha) => alpha < 1 - 1e-6);
      if (first > 0) for (let i = 0; i < first; i++) assert.ok((alphas[i] ?? 0) > 1 - 1e-6);
    }
    // The sharp page itself is mixed only with the widest layer (one small blur).
    const end = layers[0];
    assert.ok(end !== undefined && valueAt(end.mask, 1) === 0);
    for (const layer of layers.slice(1)) assert.ok(valueAt(layer.mask, 0.96) < 1e-6);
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
    // The blur layer exists whatever the theme; only its tint follows it. Every material tints
    // the page a little and a cascade stacks it, so under the header only the two that measured
    // as no tint on an empty page (black stays 0, white 255) are used.
    assert.match(overlay, /tint=\{tint\}/u);
    assert.match(overlay, /isDark\s*\?\s*'systemChromeMaterialDark'\s*:\s*'light'/u);
    assert.equal(overlay.includes('systemUltraThinMaterial'), false);
    assert.equal(overlay.includes('mixBlendMode'), false);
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
