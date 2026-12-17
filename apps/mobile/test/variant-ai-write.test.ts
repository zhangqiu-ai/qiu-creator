import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dirtyFieldsOf,
  settleSaved,
  syncDraft,
  variantPatchOf,
  withLive,
  type VariantText,
} from '../src/lib/variantDraft.ts';

const text = (title: string, summary = '', tags = ''): VariantText => ({ title, summary, tags });
const parse = (s: string) => s.split(' ').filter((t) => t !== '');

// The work is titled 「作品标题」; the platform has no title of its own, so the
// service shows the work's.
const loaded = () => syncDraft(undefined, text('作品标题', 's', 'a'));

/** The author empties the title and the form saves it before the AI is sent. */
function clearedAndSaved() {
  const typed = withLive(loaded(), text('', 's', 'a'));
  assert.ok(typed !== undefined);
  assert.deepEqual(variantPatchOf(typed, true, parse), { title: null });
  return settleSaved(typed, typed.draft, text('作品标题', 's', 'a'));
}

void test('after a save the emptied title follows the service and nothing is dirty', () => {
  const settled = clearedAndSaved();
  assert.equal(settled.draft.title, '作品标题');
  assert.deepEqual(dirtyFieldsOf(settled), []);
});

void test('an AI title written after the author emptied the field is shown', () => {
  const afterAi = syncDraft(clearedAndSaved(), text('AI 写的标题', 's', 'a'));
  assert.equal(afterAi.draft.title, 'AI 写的标题');
  assert.deepEqual(dirtyFieldsOf(afterAi), []);
});

void test('saving right after the AI wrote does not send the title again', () => {
  const afterAi = syncDraft(clearedAndSaved(), text('AI 写的标题', 's', 'a'));
  assert.deepEqual(variantPatchOf(afterAi, true, parse), {});
});

void test('typing while the AI runs keeps what was typed', () => {
  const typed = withLive(clearedAndSaved(), text('我又改的', 's', 'a'));
  const afterAi = syncDraft(typed, text('AI 写的标题', 's', 'a'));
  assert.equal(afterAi.draft.title, '我又改的');
  assert.deepEqual(dirtyFieldsOf(afterAi), ['title']);
});

void test('emptying again while the AI runs keeps the empty field', () => {
  const typed = withLive(clearedAndSaved(), text('', 's', 'a'));
  const afterAi = syncDraft(typed, text('AI 写的标题', 's', 'a'));
  assert.equal(afterAi.draft.title, '');
  assert.deepEqual(variantPatchOf(afterAi, true, parse), { title: null });
});

void test('summary and tags follow the same rule', () => {
  const typed = withLive(loaded(), text('作品标题', '', ''));
  assert.ok(typed !== undefined);
  const settled = settleSaved(typed, typed.draft, text('作品标题', '', ''));
  const afterAi = syncDraft(settled, text('作品标题', 'AI 摘要', 'x y'));
  assert.equal(afterAi.draft.summary, 'AI 摘要');
  assert.equal(afterAi.draft.tags, 'x y');
  const again = withLive(settled, text('作品标题', '我写的', ''));
  assert.ok(again !== undefined);
  assert.equal(syncDraft(again, text('作品标题', 'AI 摘要', 'x y')).draft.summary, '我写的');
});

void test('text typed while the save was in flight survives the save', () => {
  const sent = text('', 's', 'a');
  const now = withLive(loaded(), text('又打的', 's', 'a'));
  assert.ok(now !== undefined);
  const settled = settleSaved(now, sent, text('作品标题', 's', 'a'));
  assert.equal(settled.draft.title, '又打的');
  assert.deepEqual(dirtyFieldsOf(settled), ['title']);
});

void test('the author emptying and saving still goes back to the work title', () => {
  const settled = clearedAndSaved();
  assert.equal(settled.base.title, '作品标题');
  assert.deepEqual(variantPatchOf(settled, true, parse), {});
});

void test('unsaved typing on any platform counts, a saved or untouched one does not', async () => {
  const { anyDirty } = await import('../src/lib/variantDraft.ts');
  const clean = loaded();
  const typed = withLive(loaded(), text('改了', 's', 'a'));
  assert.equal(anyDirty([clean, undefined]), false);
  assert.equal(anyDirty([clean, typed]), true);
  assert.ok(typed !== undefined);
  assert.equal(anyDirty([settleSaved(typed, typed.draft, text('改了', 's', 'a'))]), false);
});

void test('replacedFields: typing never rebuilds, only an outside replacement does', async () => {
  const { replacedFields } = await import('../src/lib/variantDraft.ts');
  const typed = { title: 'a', summary: 'b', tags: 'c' };
  assert.deepEqual(replacedFields(typed, { title: 'a', summary: 'b', tags: 'c' }), []);
  // the author types in the title: the typed text is updated first, so nothing is replaced
  assert.deepEqual(
    replacedFields({ ...typed, title: 'ab' }, { title: 'ab', summary: 'b', tags: 'c' }),
    [],
  );
  // the AI writes the tags while the author is in the title: only the tags are rebuilt
  assert.deepEqual(replacedFields(typed, { title: 'a', summary: 'b', tags: 'x y' }), ['tags']);
  // switching platform: only the fields that differ are rebuilt
  assert.deepEqual(replacedFields(typed, { title: 'other', summary: 'b', tags: 'c' }), ['title']);
  assert.deepEqual(replacedFields(typed, { title: 'p', summary: 'q', tags: 'c' }), [
    'title',
    'summary',
  ]);
});
