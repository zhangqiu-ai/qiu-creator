import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const read = (file: string) =>
  fs.readFileSync(path.resolve(import.meta.dirname, '../src', file), 'utf8');

void describe('Bot reply layout details', () => {
  void it('puts the stop notice under what was already said, and only then', () => {
    const source = read('components/SharedBotConversation.tsx');
    assert.match(source, /const stoppedBelow = stopped && task\.reply !== ''/u);
    assert.match(source, /\(failed \|\| \(stopped && !stoppedBelow\)\) &&/u);
    assert.ok(
      source.indexOf('{stopped && stoppedBelow && (') > source.indexOf('<TypewriterText'),
      'the stopped line comes after the reply text',
    );
  });

  void it('stretches the memory/source row so it never collapses to an empty line', () => {
    const source = read('components/ChatMemoryControls.tsx');
    assert.match(source, /alignSelf: 'stretch'/u);
    assert.match(source, /<View style=\{sourcesRowStyle\}>\s*<InsetRow/u);
  });

  void it('keeps what was set readable after a confirmation, with change and take back', () => {
    const source = read('components/BotReplyCards.tsx');
    assert.match(source, /\n {8}done\n/u);
    assert.match(source, /br\('cancelReminder'\)/u);
    const cards = read('components/BotCards.tsx');
    assert.match(cards, /props\.done !== true && \(/u);
    assert.match(cards, /props\.onSkip !== undefined && \(/u);
  });
});

void describe('Reminder once flag', async () => {
  const { withOnce } = await import('../src/i18n/botReply.ts');
  void it('says 只提醒一次 only for an explicit true', () => {
    assert.match(withOnce('明天 15:00', true), /明天 15:00 · /u);
    assert.equal(withOnce('每天 20:00', false), '每天 20:00');
    assert.equal(withOnce('每天 20:00', undefined), '每天 20:00');
  });
  void it('does not say it twice', () => {
    const once = withOnce('明天', true);
    assert.equal(withOnce(once, true), once);
  });
});

void describe('Change confirmation text', async () => {
  const { parseChanges } = await import('../src/lib/botCards.ts');
  void it('splits places and notes', () => {
    const parsed = parseChanges(
      '「旧一」\n→「新一」\n「旧二」\n→「新二」\n其中 1 处较长，只列出开头\n另外还有 4 处没有列出',
    );
    assert.equal(parsed?.places.length, 2);
    assert.equal(parsed.places[0], '「旧一」\n→「新一」');
    assert.deepEqual(parsed.notes, ['其中 1 处较长，只列出开头', '另外还有 4 处没有列出']);
  });
  void it('takes removals and title changes as places', () => {
    assert.equal(parseChanges('删掉「这一句。」')?.places.length, 1);
    assert.equal(parseChanges('《旧标题》→《新标题》')?.places.length, 1);
  });
  void it('is null for plain text', () => {
    assert.equal(parseChanges('标题不超过 18 字'), null);
  });
});
