import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { headerMenuAnchorA11y, headerMenuItems, nextHeaderMenu } from '../src/lib/headerMenu.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

void describe('conversation header menu (mobile-bot-parity feedback)', () => {
  void it('offers what the removed side buttons did, and on Home the old 「×」 while its cards are open', () => {
    assert.deepEqual(
      headerMenuItems('shared').map((i) => i.action),
      ['pickWork', 'modelMemory'],
    );
    assert.deepEqual(
      headerMenuItems('assistant').map((i) => i.action),
      ['chatSettings', 'modelMemory'],
    );
    assert.deepEqual(
      headerMenuItems('assistant', { cardsExpanded: true }).map((i) => i.action),
      ['collapseCards', 'chatSettings', 'modelMemory'],
    );
  });

  void it('opens on the anchor, toggles closed on it, and closes on a pick or a dismiss', () => {
    assert.deepEqual(nextHeaderMenu(false, { type: 'anchorPress' }), { open: true, run: null });
    assert.deepEqual(nextHeaderMenu(true, { type: 'anchorPress' }), { open: false, run: null });
    assert.deepEqual(nextHeaderMenu(true, { type: 'dismiss' }), { open: false, run: null });
    assert.deepEqual(nextHeaderMenu(true, { type: 'pick', action: 'pickWork' }), {
      open: false,
      run: 'pickWork',
    });
  });

  void it('runs nothing for a pick that arrives after the menu closed', () => {
    assert.deepEqual(nextHeaderMenu(false, { type: 'pick', action: 'modelMemory' }), {
      open: false,
      run: null,
    });
  });

  void it('makes the anchor a button that says it opens the menu and whether it is open', () => {
    assert.deepEqual(headerMenuAnchorA11y('Bot，打開選單', false), {
      role: 'button',
      label: 'Bot，打開選單',
      expanded: false,
    });
    assert.equal(headerMenuAnchorA11y('Bot，打開選單', true).expanded, true);
  });

  void it('opens the menu from the name pill only; the Bot itself never opens it', () => {
    const screen = read('src/screens/AiBotScreen.tsx');
    // The pill is the menu button, labelled 「Bot，打開選單」 with its expanded state.
    const pill = screen.slice(screen.indexOf('testID="bot-header-menu-button"') - 400);
    assert.match(pill, /accessibilityRole="button"/u);
    assert.match(
      pill,
      /accessibilityLabel=\{t\('mobile\.headerMenuOpen', \{ name: headerName \}\)\}/u,
    );
    assert.match(pill, /accessibilityState=\{\{ expanded: menuOpen \}\}/u);
    assert.match(screen, /onPress=\{\(\) => \{\s*hapticLight\(\);\s*openHeaderMenu\(\);/u);
    assert.equal(screen.split('openHeaderMenu()').length - 1, 1, 'only the pill opens the menu');
    // The Bot: 「Bot 頭像」, pettable, no onPress that could open the menu.
    const avatar = screen.slice(
      screen.indexOf('<BotMascotAvatar\n                size={CHAT_METRICS.heroAvatar}'),
      screen.indexOf('testID="bot-header-avatar"'),
    );
    assert.match(avatar, /pettable/u);
    assert.match(avatar, /mobile\.botAvatarA11y/u);
    assert.equal(avatar.includes('onPress'), false);
    assert.match(screen, /<GlassHeaderMenu/u);
    // No side buttons left in the header (the two-line menu and the sliders).
    assert.equal(screen.includes('<TwoLineIcon'), false);
    assert.equal(screen.includes('name="slider.horizontal.3"'), false);
    // Home and Bot share the header: the same name pill for both, named per page.
    assert.match(screen, /const headerName = shared \? 'Bot' : t\('mobile\.homeMenuName'\)/u);
    // One haptic per tap: the menu adds none of its own.
    const menu = read('src/components/GlassHeaderMenu.tsx');
    assert.equal(/haptic/iu.test(menu), false);
  });

  void it('lets VoiceOver pet the Bot through an accessibility action', () => {
    const avatar = read('src/components/BotMascotAvatar.tsx');
    assert.match(avatar, /\{ name: 'pet', label: petActionLabel \?\? 'Pet' \}/u);
    assert.match(avatar, /actionName === 'pet'\) petOnce\(\)/u);
    // Only strokes that start on the Bot: the gestures sit on the Bot's own view.
    assert.match(avatar, /<GestureDetector gesture=\{gesture\}>/u);
  });

  void it('keeps the Bot tab icon still: no animation in the tab icon at all', () => {
    const icons = read('src/components/TabBarIcons.tsx');
    assert.equal(icons.includes('Animated'), false);
    assert.equal(icons.includes('react-native-reanimated'), false);
    assert.match(icons, /<BotMascotAvatar size=\{box\} animated=\{false\} interactive=\{false\}/u);
  });
});
