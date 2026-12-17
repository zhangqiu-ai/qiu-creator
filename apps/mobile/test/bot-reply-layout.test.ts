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

void describe('Change text by character', async () => {
  const { changeParts, awaitsConfirmation, failureShownOnCard, wholeRetryOffered } =
    await import('../src/lib/botCards.ts');
  void it('marks only the characters that changed, in one run of text', () => {
    const parts = changeParts('「先说街口的早点店，天没亮」\n→「先说街口的早点铺，天没亮」');
    assert.deepEqual(parts, [
      { op: 'same', text: '先说街口的早点' },
      { op: 'removed', text: '店' },
      { op: 'added', text: '铺' },
      { op: 'same', text: '，天没亮' },
    ]);
  });
  void it('handles several changes and a plain insertion', () => {
    const parts = changeParts('「店里的店」\n→「铺里的铺」');
    assert.equal(parts?.filter((p) => p.op === 'removed').length, 2);
    assert.equal(parts.map((p) => (p.op === 'removed' ? '' : p.text)).join(''), '铺里的铺');
    assert.equal(parts.map((p) => (p.op === 'added' ? '' : p.text)).join(''), '店里的店');
    assert.deepEqual(changeParts('「甲乙」\n→「甲丙乙」'), [
      { op: 'same', text: '甲' },
      { op: 'added', text: '丙' },
      { op: 'same', text: '乙' },
    ]);
  });
  void it('leaves other shapes alone', () => {
    assert.equal(changeParts('删掉「这一句。」'), null);
    assert.equal(changeParts('《旧》→《新》'), null);
  });
  void it('waiting for a confirmation is not working', () => {
    assert.equal(
      awaitsConfirmation({
        status: 'waiting',
        cards: [{ kind: 'confirmation', state: 'pending' }],
      }),
      true,
    );
    assert.equal(awaitsConfirmation({ status: 'waiting', confirmation: { id: 'c' } }), true);
    assert.equal(
      awaitsConfirmation({
        status: 'running',
        cards: [{ kind: 'confirmation', state: 'pending' }],
      }),
      false,
    );
    assert.equal(
      awaitsConfirmation({
        status: 'waiting',
        cards: [{ kind: 'confirmation', state: 'confirmed' }],
      }),
      false,
    );
  });
  void it('a failed card step with an answer is told on the card only', () => {
    const base = {
      status: 'failed',
      reply: '打算这样改',
      error: { code: 'unknown' },
      steps: [{ status: 'succeeded' }],
      cards: [{ kind: 'confirmation', state: 'failed' }],
    };
    assert.equal(failureShownOnCard(base), true);
    assert.equal(failureShownOnCard({ ...base, reply: '' }), false);
    assert.equal(failureShownOnCard({ ...base, steps: [{ status: 'failed' }] }), false);
    assert.equal(failureShownOnCard({ ...base, cards: [] }), false);
    assert.equal(failureShownOnCard({ ...base, status: 'succeeded' }), false);
    // The author asked for the edit directly: its failed step is the card's, still not the whole.
    const direct = {
      ...base,
      cards: [{ kind: 'done', steps: [{ state: 'failed', can_retry: true }] }],
    };
    assert.equal(failureShownOnCard(direct), true);
    assert.equal(
      failureShownOnCard({ ...direct, cards: [{ kind: 'done', steps: [{ state: 'failed' }] }] }),
      false,
    );
  });
  void it('a reply that broke off is retried as a whole, also when a step failed before', () => {
    const card = { kind: 'confirmation', state: 'failed' };
    const off = {
      status: 'failed',
      reply: '这次没能完成。',
      error: { code: 'unknown' },
      steps: [{ status: 'succeeded' }],
      cards: [card],
    };
    // The step that failed on the way is undone, or the provider's own error came with it.
    const undone = { ...off, steps: [{ status: 'failed' }] };
    const again = { ...off, details: { error: 'HTTP 400' } };
    for (const task of [undone, again]) {
      assert.equal(failureShownOnCard(task), false);
      assert.equal(wholeRetryOffered(task), true);
    }
    // Only the step failed: its own retry, no whole one.
    assert.equal(wholeRetryOffered(off), false);
    assert.equal(wholeRetryOffered({ ...off, status: 'succeeded' }), false);
    // The whole cannot be retried now: the step keeps its button.
    assert.equal(wholeRetryOffered({ ...undone, attempt: 2, retry: { can_retry: false } }), false);
    assert.equal(wholeRetryOffered({ ...undone, attempt: 2, retry: { can_retry: true } }), true);
    assert.equal(wholeRetryOffered({ ...undone, retry: { can_retry: false } }), true);
  });
});
