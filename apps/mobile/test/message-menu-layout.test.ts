import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { layoutMessageMenu, type MenuLayoutInput } from '../src/lib/messageMenuLayout.ts';

const base: MenuLayoutInput = {
  bubble: { x: 30, y: 300, w: 250, h: 120 },
  side: 'left',
  screen: { w: 402, h: 874 },
  insets: { top: 59, bottom: 34 },
  keyboard: 0,
  card: { w: 240, h: 150 },
};

void describe('message menu layout', () => {
  void it('puts the card under the bubble, on its side', () => {
    const left = layoutMessageMenu(base);
    assert.equal(left.placement, 'below');
    assert.equal(left.bubbleTop, 300);
    assert.equal(left.cardTop, 300 + 120 + 14);
    assert.equal(left.cardLeft, 30);
    const right = layoutMessageMenu({
      ...base,
      side: 'right',
      bubble: { x: 150, y: 300, w: 230, h: 60 },
    });
    // The card's right edge lines up with the bubble's.
    assert.equal(right.cardLeft + 240, 380);
    assert.equal(right.origin.x, 240);
  });

  void it('keeps the card on screen when the bubble is narrow or near an edge', () => {
    const narrow = layoutMessageMenu({
      ...base,
      side: 'right',
      bubble: { x: 340, y: 300, w: 50, h: 40 },
    });
    assert.ok(narrow.cardLeft >= 12 && narrow.cardLeft + 240 <= 402 - 12);
  });

  void it('goes above the bubble when there is no room below', () => {
    const layout = layoutMessageMenu({ ...base, bubble: { x: 30, y: 640, w: 250, h: 120 } });
    assert.equal(layout.placement, 'above');
    assert.equal(layout.bubbleTop, 640);
    assert.equal(layout.cardTop, 640 - 14 - 150);
    assert.equal(layout.origin.y, 150);
  });

  void it('lifts the bubble just enough when neither side has room', () => {
    const layout = layoutMessageMenu({ ...base, bubble: { x: 30, y: 120, w: 250, h: 560 } });
    assert.equal(layout.clipped, false);
    assert.ok(layout.cardTop + 150 <= 874 - 34 - 12);
    assert.ok(layout.bubbleTop >= 59 + 12);
  });

  void it('clips a long bubble so the card is always fully visible', () => {
    const layout = layoutMessageMenu({ ...base, bubble: { x: 30, y: 100, w: 250, h: 1500 } });
    assert.equal(layout.clipped, true);
    assert.ok(layout.bubbleTop >= 59 + 12);
    assert.ok(layout.cardTop >= 59 + 12);
    assert.ok(layout.cardTop + 150 <= 874 - 34 - 12 + 1e-9);
    assert.ok(layout.bubbleHeight > 200);
  });

  void it('leaves room for the keyboard', () => {
    const layout = layoutMessageMenu({
      ...base,
      keyboard: 336,
      bubble: { x: 30, y: 400, w: 250, h: 100 },
    });
    assert.ok(layout.cardTop + 150 <= 874 - 336 - 12 + 1e-9);
  });
});
