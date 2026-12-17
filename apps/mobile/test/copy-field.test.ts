import type { PublishCopy } from '@qiu-creator/contracts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  copyTexts as copyTextsWith,
  writeToClipboard,
  type CopySource,
} from '../src/lib/copyField.ts';

// The wording rules (the # on tags, the blank lines, skipping what the description already
// says, placeholder titles) are the shared publishCopy and are tested in packages/contracts.
// Here a recording stand-in shows what the phone hands it and what comes back.
const seen: CopySource[] = [];
const format = (source: CopySource): PublishCopy => {
  seen.push(source);
  return {
    title: source.title,
    summary: source.summary ?? '',
    tags: source.tags.map((tag) => `#${tag}`).join(' '),
    all: 'ALL',
  };
};
const copyTexts = (source: CopySource) => copyTextsWith(source, format);

const source = { title: '阳台薄荷', summary: '选通风的位置', tags: ['薄荷', '阳台'] };

void test('the shared format decides the text, the phone adds nothing', () => {
  const copy = copyTexts(source);
  assert.deepEqual(copy, {
    title: '阳台薄荷',
    summary: '选通风的位置',
    tags: '#薄荷 #阳台',
    all: 'ALL',
  });
});

void test('what is passed is what is on screen: typed text not yet saved, tags as typed', () => {
  seen.length = 0;
  copyTexts({ ...source, title: '刚打的标题', tags: ['半截'] });
  assert.equal(seen[0].title, '刚打的标题');
  assert.deepEqual(seen[0].tags, ['半截']);
});

void test('a platform without a description passes no summary', () => {
  seen.length = 0;
  assert.equal(copyTexts({ title: 'T', summary: null, tags: ['x'] }).summary, '');
  assert.equal(seen[0].summary, null);
});

void test("switching platform hands over that platform's values", () => {
  seen.length = 0;
  copyTexts({ title: '短标题', summary: '正文', tags: ['a'] });
  copyTexts({ title: '一个更长的公众号标题', summary: '摘要', tags: [] });
  assert.deepEqual(
    seen.map((s) => s.title),
    ['短标题', '一个更长的公众号标题'],
  );
});

void test('over the platform limit still passes the whole text', () => {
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
