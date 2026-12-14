import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { endOffset, nearEnd } from '../src/lib/assistant.ts';
import { createFocusSignal, whileFocused } from '../src/lib/focusSignal.ts';

const src = (file: string) =>
  fs.readFileSync(path.resolve(import.meta.dirname, '../src', file), 'utf8');

void describe('scrolling to the latest turn (mobile-bot-scroll)', () => {
  void it('lands on the end of the content, its bottom padding included', () => {
    // 2000pt of cells + 190pt of room under the composer, 800pt visible.
    const offset = endOffset(2190, 800);
    assert.equal(offset, 1390);
    // There, the list reads as following the conversation.
    assert.equal(nearEnd(2190, 800, offset), true);
    // FlatList's own scrollToEnd stopped at the last cell (2000 - 800): the newest turn stayed
    // 190pt under the composer and the list did not count as at the end.
    assert.equal(nearEnd(2190, 800, 2000 - 800), false);
  });

  void it('never scrolls past the top of a short list', () => {
    assert.equal(endOffset(300, 800), 0);
  });

  void it('send, a reply and return-to-latest all go through the padded end', () => {
    const viewport = src('components/useChatViewport.ts');
    const conversation = src('components/SharedBotConversation.tsx');
    // FlatList.scrollToEnd leaves out contentContainerStyle's paddingBottom.
    assert.doesNotMatch(viewport, /\.scrollToEnd\(/);
    assert.doesNotMatch(conversation, /(?<!viewport)\.scrollToEnd\(/);
    assert.match(conversation, /viewport\.scrollToEnd\(!reducedMotion\)/);
    // The real sizes come from the list's own events.
    assert.match(viewport, /contentHeight\.current = height/);
    assert.match(viewport, /visibleHeight\.current = event\.nativeEvent\.layout\.height/);
  });

  void it('a reader scrolled up is not pulled back down', () => {
    const viewport = src('components/useChatViewport.ts');
    // Content growth only follows when following; a drag away clears it.
    assert.match(viewport, /else if \(follow\.current\) \{\s*toEnd\(false\);/);
    assert.match(viewport, /follow\.current = end;/);
  });
});

void describe('focus without re-rendering (tab switch)', () => {
  void it('runs the focused work on focus and cleans it up on blur', () => {
    const focus = createFocusSignal(false);
    const log: string[] = [];
    const stop = whileFocused(focus, () => {
      log.push('start');
      return () => log.push('stop');
    });
    assert.deepEqual(log, []);
    focus.set(true);
    focus.set(true);
    focus.set(false);
    focus.set(true);
    stop();
    assert.deepEqual(log, ['start', 'stop', 'start', 'stop']);
    focus.set(true);
    assert.equal(log.length, 4);
  });

  void it('starts at once when already focused', () => {
    const focus = createFocusSignal(true);
    let started = 0;
    const stop = whileFocused(focus, () => {
      started += 1;
      return undefined;
    });
    assert.equal(started, 1);
    stop();
  });

  void it('the tab keeps focus out of React state and the lens no longer waits', () => {
    const tab = src('components/ConversationTab.tsx');
    assert.doesNotMatch(tab, /setFocused|focused=\{/);
    assert.match(tab, /focusSignal=\{focus\}/);
    const tabBar = src('components/LiquidGlassTabBar.tsx');
    assert.doesNotMatch(tabBar, /LENS_HEAD_START_MS|setTimeout\(/);
  });

  void it('passes no dependency arrays to Reanimated hooks (ignored on native, with a warning)', () => {
    for (const file of [
      'screens/AiBotScreen.tsx',
      'components/HomeWelcome.tsx',
      'components/useChatViewport.ts',
    ]) {
      const text = src(file);
      for (const match of text.matchAll(
        /\b(useAnimatedStyle|useDerivedValue|useAnimatedReaction)\(/g,
      )) {
        let depth = 1;
        let i = match.index + match[0].length;
        while (depth > 0) {
          const c = text[i];
          if (c === '(' || c === '[' || c === '{') depth += 1;
          if (c === ')' || c === ']' || c === '}') depth -= 1;
          i += 1;
        }
        const args = text.slice(match.index + match[0].length, i - 1).trimEnd();
        assert.doesNotMatch(args.replace(/,$/, '').trimEnd(), /\]$/, `${file}: ${match[1]}`);
      }
    }
  });
});
