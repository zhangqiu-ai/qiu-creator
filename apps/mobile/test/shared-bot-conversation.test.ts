import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const CONVERSATION_PATH = path.resolve(
  import.meta.dirname,
  '../src/components/SharedBotConversation.tsx',
);

void describe('SharedBotConversation ChatGPT Dot contract (QC-254)', () => {
  void it('uses ChatGPT Dot user & AI bubble tokens without inline per-message icon clutter', () => {
    const source = fs.readFileSync(CONVERSATION_PATH, 'utf8');

    // User bubble tokens: bright blue #039CFE, pure white text, 16/22 typography, 22pt radius, 16x11 padding, 82% max width
    assert.match(source, /USER_BUBBLE_BG\s*=\s*'#039CFE'/u);
    assert.match(source, /USER_BUBBLE_TEXT\s*=\s*'#FFFFFF'/u);
    assert.match(source, /fontSize:\s*16/u);
    assert.match(source, /lineHeight:\s*22/u);
    assert.match(source, /borderRadius:\s*22/u);
    assert.match(source, /paddingHorizontal:\s*16/u);
    assert.match(source, /paddingVertical:\s*11/u);
    assert.match(source, /maxWidth:\s*'82%'/u);

    // Latest user turn metadata: 11pt #8E8E93
    assert.match(source, /SEEN_META_COLOR\s*=\s*'#8E8E93'/u);
    assert.match(source, /fontSize:\s*11/u);

    // AI bubble tokens: soft grey #F0F0F0 / #1C1C1E, 22pt radius, 16x13 padding, 84% max width, ChatMarkdownText
    assert.match(source, /AI_BUBBLE_LIGHT_BG\s*=\s*'#F0F0F0'/u);
    assert.match(source, /AI_BUBBLE_DARK_BG\s*=\s*'#1C1C1E'/u);
    assert.match(source, /paddingVertical:\s*13/u);
    assert.match(source, /maxWidth:\s*'84%'/u);
    assert.match(source, /<ChatMarkdownText\b/u);

    // No inline copy or info icon clutter beneath messages
    assert.equal(source.includes("'doc.on.doc'"), false);
    assert.equal(source.includes("'info.circle'"), false);

    // Long-press + light haptics + native ActionSheetIOS menu
    assert.match(source, /onLongPress=/u);
    assert.match(source, /hapticLight\(\)/u);
    assert.match(source, /ActionSheetIOS\.showActionSheetWithOptions\(/u);
  });

  void it('renders a centered 36x36pt floating glass scroll-to-bottom button past 120pt and preserves interactive keyboard + insets', () => {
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
  });

  void it('omits the blue user bubble when rendering proactive Bot-initiated reminder messages', () => {
    const source = fs.readFileSync(CONVERSATION_PATH, 'utf8');
    assert.match(source, /task\.origin === 'proactive_reminder'/u);
    assert.match(source, /\{!isProactive && \(\s*<View style=\{styles\.userGroup\}>/u);
  });
});
