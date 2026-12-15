import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  layoutMessageMenu,
  menuBubbleFrame,
  menuOriginalHeld,
  type MenuLayoutInput,
} from '../src/lib/messageMenuLayout.ts';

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

  void it('moves a lifted bubble from where the message sits to its new place, and back', () => {
    // A long reply whose top is above the screen: neither side has room, so it is lifted.
    const long = { ...base, bubble: { x: 30, y: -200, w: 300, h: 900 } };
    const layout = layoutMessageMenu(long);
    assert.equal(layout.placement, 'below');
    assert.notEqual(layout.bubbleTop, long.bubble.y);
    const start = menuBubbleFrame(long.bubble, layout, 0, false);
    assert.deepEqual(start, { top: -200, height: 900, opacity: 1 });
    const end = menuBubbleFrame(long.bubble, layout, 1, false);
    assert.equal(end.top, layout.bubbleTop);
    assert.equal(end.height, layout.bubbleHeight);
    const mid = menuBubbleFrame(long.bubble, layout, 0.5, false);
    assert.ok(mid.top > Math.min(start.top, end.top) && mid.top < Math.max(start.top, end.top));
    assert.ok(mid.height < start.height && mid.height > end.height);
    // Spring overshoot never leaves the two places.
    assert.equal(menuBubbleFrame(long.bubble, layout, 1.2, false).top, layout.bubbleTop);
    assert.equal(menuBubbleFrame(long.bubble, layout, -0.2, false).top, -200);
  });

  void it('does not move at all when the bubble stays where it is', () => {
    const layout = layoutMessageMenu(base);
    for (const progress of [0, 0.3, 1]) {
      const frame = menuBubbleFrame(base.bubble, layout, progress, false);
      assert.equal(frame.top, base.bubble.y);
      assert.equal(frame.height, base.bubble.h);
    }
  });

  void it('fades in place instead of travelling with Reduce Motion', () => {
    const long = { ...base, bubble: { x: 30, y: -200, w: 300, h: 900 } };
    const layout = layoutMessageMenu(long);
    for (const progress of [0, 0.5, 1]) {
      const frame = menuBubbleFrame(long.bubble, layout, progress, true);
      assert.equal(frame.top, layout.bubbleTop);
      assert.equal(frame.height, layout.bubbleHeight);
      assert.equal(frame.opacity, progress);
    }
  });

  void it('keeps the message visible until the overlay is really up, then hides it', () => {
    // Before onShow nothing has been asked to hide the message: no event holds it.
    for (const reduced of [false, true]) {
      assert.equal(menuOriginalHeld('finished', reduced), false);
    }
    // Normal: hidden from the first frame of the overlay (it is in the same place).
    assert.equal(menuOriginalHeld('shown', false), true);
    assert.equal(menuOriginalHeld('opened', false), null);
    // Reduce Motion: the overlay fades in over the message, which hides only when done...
    assert.equal(menuOriginalHeld('shown', true), null);
    assert.equal(menuOriginalHeld('opened', true), true);
    // ...and shows again as the fade out begins.
    assert.equal(menuOriginalHeld('closing', true), false);
    assert.equal(menuOriginalHeld('closing', false), null);
  });

  void it('wires the hold to the modal being shown, and never leaves a hidden bubble', () => {
    const menu = readFileSync(
      path.resolve(import.meta.dirname, '../src/components/MessageMenu.tsx'),
      'utf8',
    );
    assert.match(menu, /onShow=\{\(\) => \{\s*setReady\(true\);/u);
    const effect = menu.substring(menu.indexOf('const note ='), menu.indexOf('const layout ='));
    // Nothing runs, and nothing is hidden, until the modal is shown.
    assert.ok(effect.indexOf('if (!ready) return;') < effect.indexOf("note('shown')"));
    // Dismissed before it showed: finish at once (which hands the message back).
    assert.match(effect, /if \(!ready\) \{[^}]*finish\(\);/u);
    // Restore first, unmount two frames later.
    const finish = effect.substring(
      effect.indexOf('const finish ='),
      effect.indexOf('if (open) {'),
    );
    assert.ok(finish.indexOf("note('finished')") < finish.indexOf('setMounted(false)'));
    assert.match(finish, /requestAnimationFrame/u);
    const screen = readFileSync(
      path.resolve(import.meta.dirname, '../src/components/SharedBotConversation.tsx'),
      'utf8',
    );
    // Hidden by opacity (the list keeps its place), only while held, and not at open time.
    assert.match(screen, /heldByMenu:\s*\{\s*opacity:\s*0\s*\}/u);
    assert.match(screen, /menu\.part === part && menu\.held/u);
    assert.match(screen, /open: true, held: false/u);
    assert.match(screen, /onHold=\{menuHold\}/u);
  });
});
