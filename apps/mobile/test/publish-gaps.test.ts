import assert from 'node:assert/strict';
import { test } from 'node:test';
import { descriptionGapOf } from '../src/lib/aiFill.ts';
import { fillTemplate } from '../src/i18n/template.ts';
import {
  checklistGaps,
  checklistRows,
  suggestionBadge,
  summaryIsDescription,
} from '../src/lib/publishGaps.ts';

void test('an article body past the suggested length is advice, not a gap', () => {
  const only = checklistGaps(
    [
      { id: 'title', code: 'filled', level: 'ok' },
      { id: 'body', code: 'too_long', level: 'suggestion' },
    ],
    'article',
  );
  assert.deepEqual(only, { gaps: 0, adviceOnly: 1, blocking: 0 });
  const unverified = checklistGaps(
    [{ id: 'body', code: 'too_long', level: 'unverified' }],
    'article',
  );
  assert.equal(unverified.gaps, 0);
  const more = checklistGaps(
    [
      { id: 'body', code: 'too_long', level: 'suggestion' },
      { id: 'tags', code: 'missing', level: 'suggestion' },
      { id: 'cover', code: 'missing', level: 'blocking' },
    ],
    'article',
  );
  assert.deepEqual(more, { gaps: 2, adviceOnly: 1, blocking: 1 });
});

void test('an image post description past its limit stays a gap to fix', () => {
  // The description of a 貼圖 is the check's body item too.
  const image = checklistGaps([{ id: 'body', code: 'too_long', level: 'suggestion' }], 'image');
  assert.deepEqual(image, { gaps: 1, adviceOnly: 0, blocking: 0 });
  assert.equal(
    checklistGaps([{ id: 'body', code: 'too_long', level: 'suggestion' }], 'video').gaps,
    1,
  );
});

void test('the platform row counts an over-long description like an empty one', () => {
  assert.deepEqual(descriptionGapOf('', 1000), { gap: true, over: 0 });
  assert.deepEqual(descriptionGapOf('字'.repeat(1151), 1000), { gap: true, over: 151 });
  assert.deepEqual(descriptionGapOf('字'.repeat(1000), 1000), { gap: false, over: 0 });
  assert.deepEqual(descriptionGapOf('字'.repeat(5000), null), { gap: false, over: 0 });
});

void test('English copy has plurals', () => {
  const copy = 'All set · {count|suggestion|suggestions}';
  assert.equal(fillTemplate(copy, { count: 1 }), 'All set · 1 suggestion');
  assert.equal(fillTemplate(copy, { count: 2 }), 'All set · 2 suggestions');
  assert.equal(fillTemplate('Fill {count}', { count: 3 }), 'Fill 3');
});

void test('a video publish check has no 正文 row, and 抖音 calls the summary 描述', () => {
  const items = [{ id: 'summary' }, { id: 'body' }, { id: 'tags' }];
  assert.deepEqual(
    checklistRows(items, 'video').map((i) => i.id),
    ['summary', 'tags'],
  );
  assert.equal(checklistRows(items, 'article').length, 3);
  assert.equal(summaryIsDescription('douyin'), true);
  assert.equal(summaryIsDescription('wechat_channels'), true);
  assert.equal(summaryIsDescription('xiaohongshu'), false);
});

void test('an image post description past its limit wears 還差, not 建議', () => {
  const row = { id: 'body', code: 'too_long', level: 'suggestion' } as const;
  assert.equal(suggestionBadge(row, 'image'), 'gap');
  assert.equal(suggestionBadge(row, 'article'), 'advice');
  assert.equal(suggestionBadge({ ...row, level: 'ok' }, 'image'), null);
});

void test('the browser checklist leaves relay status on its own card and preserves content blockers', () => {
  const items = [
    { id: 'body', code: 'filled', level: 'ok' },
    { id: 'cover', code: 'missing', level: 'blocking' },
    { id: 'account', code: 'no_account', level: 'blocking' },
  ] as const;
  const rows = checklistRows(items, 'article', true);
  assert.deepEqual(rows, items.slice(0, 2));
  assert.equal(checklistGaps(rows, 'article').blocking, 1);
  assert.deepEqual(checklistRows(items, 'article'), items);
  assert.deepEqual(checklistRows([{ id: 'account', code: 'account_ready' }], 'article', true), []);
});
