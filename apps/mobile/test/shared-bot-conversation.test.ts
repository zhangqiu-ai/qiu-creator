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
  void it('uses refined OLED dark & Mac v2 light editorial bubble tokens without inline per-message icon clutter', () => {
    const source = fs.readFileSync(CONVERSATION_PATH, 'utf8');

    // Restrained user bubble tokens: calm blue-slate in dark mode, Mac v2 ink in light mode, 16/24 editorial typography, 20pt radius
    assert.match(source, /USER_BUBBLE_DARK_BG\s*=\s*'#1E56A0'/u);
    assert.match(source, /USER_BUBBLE_LIGHT_BG\s*=\s*'#242429'/u);
    assert.match(source, /USER_BUBBLE_TEXT\s*=\s*'#FFFFFF'/u);
    assert.match(source, /fontSize:\s*16/u);
    assert.match(source, /lineHeight:\s*24/u);
    assert.match(source, /borderRadius:\s*20/u);
    assert.match(source, /paddingHorizontal:\s*16/u);
    assert.match(source, /paddingVertical:\s*12/u);
    assert.match(source, /maxWidth:\s*'82%'/u);

    // Latest user turn metadata: 11pt #8E8E93
    assert.match(source, /SEEN_META_COLOR\s*=\s*'#8E8E93'/u);
    assert.match(source, /fontSize:\s*11/u);

    // Editorial assistant card tokens: elevated #17171A dark / crisp #FFFFFF light with hairline rim, 20pt radius, 16x14 padding
    assert.match(source, /AI_BUBBLE_LIGHT_BG\s*=\s*'#FFFFFF'/u);
    assert.match(source, /AI_BUBBLE_DARK_BG\s*=\s*'#17171A'/u);
    assert.match(source, /AI_BUBBLE_DARK_BORDER\s*=\s*'rgba\(255, 255, 255, 0\.07\)'/u);
    assert.match(source, /paddingVertical:\s*14/u);
    assert.match(source, /maxWidth:\s*'86%'/u);
    assert.match(source, /<ChatMarkdownText\b/u);

    // Hermes-safe centered time separators (>15 min gap or day boundary, zero raw Intl.RelativeTimeFormat)
    assert.match(source, /TIME_SEPARATOR_GAP_MS\s*=\s*15 \* 60 \* 1000/u);
    assert.match(source, /export function shouldShowTimeSeparator\b/u);
    assert.match(source, /export function formatTimeSeparatorLabel\b/u);
    assert.match(source, /formatWhen\(/u);
    assert.match(source, /formatShortDate\(/u);
    assert.equal(source.includes('RelativeTimeFormat'), false);

    // No inline copy or info icon clutter beneath messages
    assert.equal(source.includes("'doc.on.doc'"), false);
    assert.equal(source.includes("'info.circle'"), false);

    // Long-press + light haptics + native ActionSheetIOS menu
    assert.match(source, /onLongPress=/u);
    assert.match(source, /hapticLight\(\)/u);
    assert.match(source, /ActionSheetIOS\.showActionSheetWithOptions\(/u);
  });

  void it('renders an absolutely positioned 36x36pt floating glass scroll-to-bottom button past 120pt and preserves interactive keyboard + insets', () => {
    const source = fs.readFileSync(CONVERSATION_PATH, 'utf8');

    assert.match(source, /SCROLL_TO_BOTTOM_THRESHOLD\s*=\s*120/u);
    assert.match(source, /SCROLL_BUTTON_SIZE\s*=\s*36/u);
    assert.match(source, /<FloatingGlassButton\b/u);
    assert.match(source, /name="arrow\.down"/u);
    assert.match(source, /testID="shared-bot-scroll-to-bottom"/u);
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
    assert.match(source, /\{!isProactive && \(\s*<View style=\{styles\.userGroup\}>/u);
  });

  void it('pairs a freely floating 44pt hero mascot and full-bleed stream with an airy borderless tab bar', () => {
    const tabBarSource = fs.readFileSync(TAB_BAR_PATH, 'utf8');
    const botScreenSource = fs.readFileSync(BOT_SCREEN_PATH, 'utf8');

    // Airy, borderless tab bar with active-only soft pill highlight and zero divider line
    assert.equal(tabBarSource.includes('borderTopWidth'), false);
    assert.match(tabBarSource, /rgba\(255, 255, 255, 0\.12\)/u);
    assert.match(tabBarSource, /rgba\(36, 36, 41, 0\.08\)/u);

    // Floating 44pt dimensional hero mascot + tucked Bot tag pill + full-bleed shared content stage
    assert.match(botScreenSource, /<BotMascotAvatar[\s\S]*?size=\{44\}[\s\S]*?dimensional/u);
    assert.match(botScreenSource, /sharedContentAnimatedStyle/u);
    assert.match(botScreenSource, /scrollButtonBottom=\{sharedScrollButtonBottom\}/u);
  });
});
