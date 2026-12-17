import assert from 'node:assert/strict';
import test from 'node:test';
import { publishCopy } from '../../../packages/contracts/src/publish-copy.ts';
import { copyTexts as copyTextsWith, writeToClipboard } from '../src/lib/copyField.ts';

const copyTexts = (source: Parameters<typeof copyTextsWith>[0]) =>
  copyTextsWith(source, publishCopy);

const source = { title: '阳台薄荷', summary: '选通风的位置', tags: ['薄荷', '阳台'] };

void test('tags are copied with their # and all three come together', () => {
  const copy = copyTexts(source);
  assert.equal(copy.title, '阳台薄荷');
  assert.equal(copy.summary, '选通风的位置');
  assert.equal(copy.tags, '#薄荷 #阳台');
  assert.equal(copy.all, '阳台薄荷\n\n选通风的位置\n\n#薄荷 #阳台');
});

void test('what is copied is what is passed: a value following the work, typed text not yet saved', () => {
  // the screen passes the field's current text; a typed, unsaved title wins over the saved one
  assert.equal(copyTexts({ ...source, title: '刚打的标题' }).title, '刚打的标题');
  assert.equal(copyTexts({ ...source, summary: '刚打的描述' }).all.includes('刚打的描述'), true);
});

void test('an empty field has nothing to copy, and the others still do', () => {
  const copy = copyTexts({ title: '', summary: '   ', tags: [] });
  assert.equal(copy.title, '');
  assert.equal(copy.summary, '');
  assert.equal(copy.tags, '');
  assert.equal(copy.all, '');
  const onlyTags = copyTexts({ title: '', summary: null, tags: ['a'] });
  assert.equal(onlyTags.tags, '#a');
  assert.equal(onlyTags.title, '');
});

void test('a platform without a description copies title and tags only', () => {
  const copy = copyTexts({ title: 'T', summary: null, tags: ['x'] });
  assert.equal(copy.summary, '');
  assert.equal(copy.all, 'T\n\n#x');
});

void test('switching platform changes what is copied', () => {
  const xhs = copyTexts({ title: '短标题', summary: '正文', tags: ['a'] });
  const mp = copyTexts({ title: '一个更长的公众号标题', summary: '摘要', tags: [] });
  assert.notEqual(xhs.all, mp.all);
  assert.equal(mp.tags, '');
});

void test('over the platform limit still copies in full', () => {
  const long = '字'.repeat(300);
  assert.equal(copyTexts({ title: long, summary: null, tags: [] }).title, long);
});

void test('offline makes no difference: copying never asks the service', async () => {
  let written = '';
  const result = await writeToClipboard('#a #b', (text) => {
    written = text;
    return Promise.resolve(true);
  });
  assert.equal(result, 'copied');
  assert.equal(written, '#a #b');
});

void test('a refused or thrown write is a failure, and nothing is written for empty text', async () => {
  assert.equal(await writeToClipboard('x', () => Promise.resolve(false)), 'failed');
  assert.equal(await writeToClipboard('x', () => Promise.reject(new Error('denied'))), 'failed');
  let called = false;
  assert.equal(
    await writeToClipboard('', () => {
      called = true;
      return Promise.resolve(true);
    }),
    'failed',
  );
  assert.equal(called, false);
});
