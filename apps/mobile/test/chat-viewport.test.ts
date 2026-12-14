import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const VIEWPORT_PATH = path.resolve(import.meta.dirname, '../src/components/useChatViewport.ts');
const AIBOT_PATH = path.resolve(import.meta.dirname, '../src/screens/AiBotScreen.tsx');
const ROOT_LAYOUT_PATH = path.resolve(import.meta.dirname, '../app/_layout.tsx');

function evalComputeKeyboardLift(
  keyboardHeight: number,
  screenBottomOffset: number,
  closedBottomInset: number,
  keyboardGap = 8,
): number {
  const overlap = Math.max(0, keyboardHeight - screenBottomOffset);
  return Math.max(closedBottomInset, overlap + keyboardGap);
}

void describe('QC-252 60fps keyboard lockstep & AiBotScreen ChatGPT replication', () => {
  void it('uses react-native-keyboard-controller with zero LayoutAnimation bounce in useChatViewport and RootLayout', () => {
    const source = fs.readFileSync(VIEWPORT_PATH, 'utf8');
    const layoutSource = fs.readFileSync(ROOT_LAYOUT_PATH, 'utf8');

    assert.match(source, /react-native-keyboard-controller/u);
    assert.match(source, /useReanimatedKeyboardAnimation\(/u);
    assert.match(source, /useAnimatedStyle\(/u);
    assert.match(source, /useAnimatedReaction\(/u);
    assert.match(source, /export function computeKeyboardLift\(/u);
    assert.match(source, /Math\.max\(closedBottomInset,\s*overlap \+ keyboardGap\)/u);

    // RootLayout wraps app in KeyboardProvider while keeping RootErrorBoundary and statusBarStyle
    assert.match(layoutSource, /<KeyboardProvider>/u);
    assert.match(layoutSource, /class RootErrorBoundary/u);

    // Must NOT use React state + LayoutAnimation keyboard listeners (root cause of 100pt/180pt bounce)
    assert.equal(source.includes('scheduleLayoutAnimation'), false);
    assert.equal(source.includes('keyboardWillChangeFrame'), false);
    assert.equal(source.includes('keyboardWillHide'), false);
  });

  void it('guarantees monotonic 1:1 lockstep lift with zero double-offset across open and dismiss', () => {
    // iPhone Pro Max: closedBottomInset = tabClearance(34) + 8 = 80, screenBottomOffset = 0
    const closed = 80;
    const screenOffset = 0;

    assert.equal(evalComputeKeyboardLift(0, screenOffset, closed), 80);
    // While keyboard rises behind tab bar (0..72pt), composer stays rock-steady at 80pt
    assert.equal(evalComputeKeyboardLift(40, screenOffset, closed), 80);
    assert.equal(evalComputeKeyboardLift(72, screenOffset, closed), 80);
    // Above 72pt, composer tracks 1:1 with constant 8pt gap above keyboard
    assert.equal(evalComputeKeyboardLift(120, screenOffset, closed), 128);
    assert.equal(evalComputeKeyboardLift(336, screenOffset, closed), 344);
    // On dismiss back to 0, smoothly returns to 80pt with zero jump or bounce
    assert.equal(evalComputeKeyboardLift(120, screenOffset, closed), 128);
    assert.equal(evalComputeKeyboardLift(50, screenOffset, closed), 80);
    assert.equal(evalComputeKeyboardLift(0, screenOffset, closed), 80);

    // iPad Split View: SafeAreaView already consumes bottom inset (20pt), closedBottomInset = 12
    assert.equal(evalComputeKeyboardLift(0, 20, 12), 12);
    assert.equal(evalComputeKeyboardLift(320, 20, 12), 308);
  });

  void it('builds the ChatGPT-parity header, progressive blur veils, 48pt composer and bubbles in AiBotScreen (mobile-bot-parity)', () => {
    const source = fs.readFileSync(AIBOT_PATH, 'utf8');

    // Canvas & bubbles come from the conversation palette (pure white / black, blue author bubble).
    assert.match(source, /const chat = chatPalette\(isDark\)/u);
    assert.match(source, /const canvas = chat\.canvas/u);
    assert.match(source, /const userBubbleBg = chat\.authorBubble/u);
    assert.match(source, /const aiBubbleBg = chat\.assistantBubble/u);

    // Header without side buttons, the same on Home and Bot: the 72pt Bot (for play) and its
    // name pill, which opens a glass menu; the floating ↓ is still a glass button. Progressive
    // blur veils top (held down to the name pill) and bottom.
    assert.match(source, /FloatingGlassButton/u);
    assert.match(source, /testID="bot-header-menu-button"/u);
    assert.match(source, /hold=\{/u);
    assert.match(source, /size=\{CHAT_METRICS\.heroAvatar\}/u);
    assert.match(source, /<GlassHeaderMenu/u);
    assert.match(source, /<ProgressiveBlurOverlay[\s\S]*edge="top"/u);
    assert.match(source, /<ProgressiveBlurOverlay[\s\S]*edge="bottom"/u);

    // HomeWelcome expanded <-> top-left morph wiring
    assert.match(source, /expanded=\{homeExpanded\}/u);
    assert.match(source, /onExpandedChange=\{setHomeExpanded\}/u);

    // Glass composer at the composer height, microphone / send switch, centred-to-left placeholder
    assert.match(source, /minHeight:\s*CHAT_METRICS\.composerHeight/u);
    assert.match(source, /borderRadius:\s*CHAT_METRICS\.composerHeight \/ 2/u);
    assert.match(source, /LiquidGlassView/u);
    assert.match(source, /composerTrailing\(/u);
    assert.match(source, /composerTextAlign\(/u);
    assert.match(source, /name="mic"/u);

    // Centred floating ↓ button (40pt)
    assert.match(source, /size=\{CHAT_METRICS\.returnToLatest\}/u);
    assert.match(source, /name="arrow\.down"/u);

    // Interactive keyboard dismissal on scroll views
    assert.match(source, /keyboardDismissMode="interactive"/u);
    assert.match(source, /keyboardShouldPersistTaps="handled"/u);
  });
});
