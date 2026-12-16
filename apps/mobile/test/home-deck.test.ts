import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  CARD_BORDER,
  CARD_PADDING_VERTICAL,
  collapsedCardHeight,
  deckBackCard,
  dragProgress,
  settleExpanded,
} from '../src/lib/homeDeck.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

void describe('collapsedCardHeight', () => {
  void it('is the header plus the card padding and border, nothing that animates', () => {
    assert.equal(collapsedCardHeight(50), 50 + 2 * CARD_PADDING_VERTICAL + 2 * CARD_BORDER);
    // A larger system font makes the header taller; the stack follows it.
    assert.equal(collapsedCardHeight(70), 70 + 2 * CARD_PADDING_VERTICAL + 2 * CARD_BORDER);
  });

  void it('ignores an unmeasured or absurd header height', () => {
    assert.equal(collapsedCardHeight(0), collapsedCardHeight(50));
    assert.equal(collapsedCardHeight(Number.NaN), collapsedCardHeight(50));
  });
});

void describe('deckBackCard: where the cards behind the front one sit', () => {
  const collapsed = collapsedCardHeight(50);

  void it('collapsed: every back card is pulled exactly up behind the front card', () => {
    for (const index of [1, 2, 3, 4]) {
      const style = deckBackCard(index, 5, 0, collapsed);
      assert.equal(style.marginTop, -collapsed, `card ${index}`);
    }
  });

  void it('expanded: back cards sit below with the gap, full size and opacity', () => {
    for (const index of [1, 2, 3]) {
      const style = deckBackCard(index, 5, 1, collapsed);
      assert.equal(style.marginTop, 12);
      assert.equal(style.translateY, 0);
      assert.equal(style.scale, 1);
      assert.equal(style.opacity, 1);
    }
  });

  void it('stacks in front-to-back order', () => {
    const z = [1, 2, 3].map((index) => deckBackCard(index, 4, 0, collapsed).zIndex);
    assert.deepEqual(z, [3, 2, 1]);
  });

  void it('moves with progress and clamps outside 0..1', () => {
    const half = deckBackCard(1, 4, 0.5, collapsed);
    assert.ok(half.marginTop > -collapsed && half.marginTop < 12);
    assert.deepEqual(deckBackCard(1, 4, -3, collapsed), deckBackCard(1, 4, 0, collapsed));
    assert.deepEqual(deckBackCard(1, 4, 9, collapsed), deckBackCard(1, 4, 1, collapsed));
  });

  void it('hides the fourth card and beyond while collapsed', () => {
    assert.equal(deckBackCard(3, 5, 0, collapsed).opacity, 0);
    assert.ok(deckBackCard(1, 5, 0, collapsed).opacity > 0);
  });
});

void describe('dragProgress', () => {
  void it('follows the finger from where the drag began', () => {
    assert.equal(dragProgress(0, -80), 0.5);
    assert.equal(dragProgress(1, 80), 0.5);
    // Grabbing a deck that is still springing continues from its current place.
    assert.equal(dragProgress(0.5, -40), 0.75);
  });

  void it('stays within 0..1', () => {
    assert.equal(dragProgress(0, -500), 1);
    assert.equal(dragProgress(1, 500), 0);
    assert.equal(dragProgress(0, 500), 0);
  });
  void it('does not count the travel before the drag took hold', () => {
    // The pan activated at 12pt of travel while the deck was at 0.4 (a spring was moving it).
    assert.equal(dragProgress(0.4, -12, -12), 0.4);
    assert.equal(dragProgress(0.4, -52, -12), 0.4 + 40 / 160);
  });
});

void describe('settleExpanded: a release always ends fully open or fully closed', () => {
  void it('opens past the threshold or with an upward flick, from closed', () => {
    assert.equal(settleExpanded({ progress: 0.34, velocityY: 0, wasExpanded: false }), false);
    assert.equal(settleExpanded({ progress: 0.36, velocityY: 0, wasExpanded: false }), true);
    assert.equal(settleExpanded({ progress: 0.05, velocityY: -800, wasExpanded: false }), true);
  });

  void it('closes past the threshold or with a downward flick, from open', () => {
    assert.equal(settleExpanded({ progress: 0.66, velocityY: 0, wasExpanded: true }), true);
    assert.equal(settleExpanded({ progress: 0.64, velocityY: 0, wasExpanded: true }), false);
    assert.equal(settleExpanded({ progress: 0.95, velocityY: 800, wasExpanded: true }), false);
  });

  void it('a cancelled gesture settles the same way (no velocity)', () => {
    for (const wasExpanded of [false, true]) {
      for (let p = 0; p <= 1; p += 0.05) {
        const open = settleExpanded({ progress: p, velocityY: 0, wasExpanded });
        assert.equal(typeof open, 'boolean');
      }
    }
  });
});

void describe('HomeWelcome measures nothing that animates', () => {
  const source = read('src/components/HomeWelcome.tsx');

  void it('does not read the front card height from its own layout event', () => {
    // The card grows with the pull (its button area), so its layout events carry mid-animation
    // heights, and a final one that arrives while the old expanded flag is still set was dropped.
    assert.doesNotMatch(source, /onLayout=\{index === 0/u);
    assert.doesNotMatch(source, /handleFrontCardLayout/u);
  });

  void it('measures a hidden one-line header instead, whatever the expanded state', () => {
    assert.match(source, /collapsedCardHeight\(/u);
    assert.match(source, /measureHeader|onHeaderLayout/u);
  });

  void it('takes the stack position from the pure function', () => {
    assert.match(source, /deckBackCard\(/u);
    assert.doesNotMatch(source, /-collapsedCardHeight\.value/u);
  });
});

void describe('HomeWelcome starts a drag from where the deck is when the drag takes hold', () => {
  const source = read('src/components/HomeWelcome.tsx');

  void it('captures the start in onActivate, not onBegin', () => {
    // A pan needs a few points of travel to activate; a spring may still be moving the deck in
    // that time, so a start taken at touch-down made the deck jump when the drag took hold.
    assert.doesNotMatch(source, /onBegin/u);
    assert.equal(source.match(/onActivate/gu)?.length, 2);
  });
});
