import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const CONVERSATION_PATH = path.resolve(
  import.meta.dirname,
  '../src/components/SharedBotConversation.tsx',
);
const TAB_BAR_PATH = path.resolve(import.meta.dirname, '../src/components/LiquidGlassTabBar.tsx');
const BOT_SCREEN_PATH = path.resolve(import.meta.dirname, '../src/screens/AiBotScreen.tsx');

void describe('SharedBotConversation refined personal-companion contract', () => {
  void it('uses the conversation palette: blue author bubble in both modes, grey assistant bubble, 19pt text, no read receipt (mobile-bot-parity)', () => {
    const source = fs.readFileSync(CONVERSATION_PATH, 'utf8');

    // Bubble colours come from the conversation palette, never hard-coded here.
    assert.match(source, /const chat = chatPalette\(isDark\)/u);
    assert.match(source, /const userBubbleBg = chat\.authorBubble/u);
    assert.match(source, /const aiBubbleBg = chat\.assistantBubble/u);
    assert.match(source, /color: chat\.authorText/u);
    assert.match(source, /const timeSeparatorColor = chat\.timestamp/u);

    // Sizes: 19pt body, 28pt radius, 80% max width, 15pt timestamps.
    assert.match(source, /fontSize: CHAT_METRICS\.bodySize/u);
    assert.match(source, /lineHeight: CHAT_METRICS\.bodyLineHeight/u);
    assert.match(source, /borderRadius: CHAT_METRICS\.bubbleRadius/u);
    assert.match(source, /maxWidth: CHAT_METRICS\.bubbleMaxWidth/u);
    assert.match(source, /fontSize: CHAT_METRICS\.timestampSize/u);
    assert.match(source, /<ChatMarkdownText[\s\S]*?size=\{CHAT_METRICS\.bodySize\}/u);

    // No read receipt under the author bubble (the Bot has no "seen" semantics).
    assert.equal(source.includes('已讀'), false);
    assert.equal(source.includes("en: 'Seen'"), false);

    // Hermes-safe centered time separators (>15 min gap or day boundary, zero raw Intl.RelativeTimeFormat)
    assert.match(source, /TIME_SEPARATOR_GAP_MS\s*=\s*15 \* 60 \* 1000/u);
    assert.match(source, /export function shouldShowTimeSeparator\b/u);
    assert.match(source, /export function formatTimeSeparatorLabel\b/u);
    assert.match(source, /formatWhen\(/u);
    assert.match(source, /formatShortDate\(/u);
    assert.equal(source.includes('RelativeTimeFormat'), false);

    // No inline copy or info icon under messages: the icons live only in the long-press menu
    // (one entry each in actionsFor, shown by MessageMenu).
    assert.equal(source.match(/icon: 'doc\.on\.doc'/gu)?.length, 1);
    assert.equal(source.match(/icon: 'info\.circle'/gu)?.length, 1);
    assert.equal(source.includes('<SymbolIcon name="doc.on.doc"'), false);

    // Long-press + light haptics + the message menu over the bubble (no system action sheet)
    assert.match(source, /onLongPress=/u);
    assert.match(source, /hapticLight\(\)/u);
    assert.match(source, /<MessageMenu\b/u);
    assert.equal(source.includes('ActionSheetIOS'), false);
  });

  void it('renders a 40pt floating glass return-to-latest button past 120pt that fades and grows from 0.9 in 200 ms, and keeps interactive keyboard + insets', () => {
    const source = fs.readFileSync(CONVERSATION_PATH, 'utf8');

    assert.match(source, /SCROLL_TO_BOTTOM_THRESHOLD\s*=\s*120/u);
    assert.match(source, /size=\{CHAT_METRICS\.returnToLatest\}/u);
    assert.match(source, /<FloatingGlassButton\b/u);
    assert.match(source, /name="arrow\.down"/u);
    assert.match(source, /testID="shared-bot-scroll-to-bottom"/u);
    assert.match(source, /duration: 200/u);
    assert.match(source, /outputRange: \[0\.9, 1\]/u);
    assert.match(source, /keyboardDismissMode="interactive"/u);
    assert.match(source, /keyboardShouldPersistTaps="handled"/u);
    assert.match(source, /FLOATING_HEADER_HEIGHT/u);
    assert.match(source, /tabClearance\(/u);
    assert.match(source, /export interface SharedBotConversationProps/u);
    assert.match(source, /scrollDownWrap:\s*\{\s*position:\s*'absolute'/u);
  });

  void it('omits the user bubble when rendering proactive Bot-initiated reminder messages', () => {
    const source = fs.readFileSync(CONVERSATION_PATH, 'utf8');
    assert.match(source, /task\.origin === 'proactive_reminder'/u);
    assert.match(
      source,
      /\{!isProactive && \(\s*<CleanupBubble\s[^>]*part="text"[^>]*>\s*\{\(bubbleRef\) => \(\s*<View style=\{styles\.userGroup\}>/u,
    );
  });

  void it('pairs the 72pt hero Bot and full-bleed stream with a borderless tab bar whose pill lifts into a lens (mobile-bot-parity)', () => {
    const tabBarSource = fs.readFileSync(TAB_BAR_PATH, 'utf8');
    const botScreenSource = fs.readFileSync(BOT_SCREEN_PATH, 'utf8');

    // Borderless tab bar: a soft resting pill, a clear lens with a chromatic edge while pressed.
    assert.equal(tabBarSource.includes('borderTopWidth'), false);
    assert.match(tabBarSource, /rgba\(255, 255, 255, 0\.14\)/u);
    assert.match(tabBarSource, /rgba\(0, 0, 0, 0\.07\)/u);
    assert.match(tabBarSource, /TAB_LENS_SPRING/u);
    assert.match(tabBarSource, /hapticSelection\(\)/u);

    // 72pt hero Bot + name tag pressed over its lower quarter + full-bleed shared content stage
    assert.match(
      botScreenSource,
      /<BotMascotAvatar[\s\S]*?size=\{CHAT_METRICS\.heroAvatar\}[\s\S]*?dimensional/u,
    );
    assert.match(botScreenSource, /marginTop: -CHAT_METRICS\.heroAvatar \/ 4/u);
    assert.match(botScreenSource, /sharedContentAnimatedStyle/u);
    assert.match(botScreenSource, /scrollButtonBottom=\{sharedScrollButtonBottom\}/u);
  });
});
