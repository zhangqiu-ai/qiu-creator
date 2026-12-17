import type { PublishCopy } from '@qiu-creator/contracts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  copySourceOf,
  copyTexts as copyTextsWith,
  textAtPress,
  usesWorkDescription,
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
  const first = seen.at(-1);
  assert.ok(first);
  assert.equal(first.title, '刚打的标题');
  assert.deepEqual(first.tags, ['半截']);
});

void test('a platform without a description passes no summary', () => {
  seen.length = 0;
  assert.equal(copyTexts({ title: 'T', summary: null, tags: ['x'] }).summary, '');
  assert.equal(seen.at(-1)?.summary, null);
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

// Which text each work type hands over, on every platform.
const platforms = ['xiaohongshu', 'wechat_mp', 'douyin', 'wechat_channels'] as const;
// Whether the platform has a description or summary field of its own (PLATFORM_LIMITS).
const ownSummary = { xiaohongshu: false, wechat_mp: true, douyin: true, wechat_channels: true };

const handed = (workType: 'article' | 'image' | 'video', platform: (typeof platforms)[number]) =>
  copySourceOf({
    workType,
    platform,
    platformHasSummary: ownSummary[platform],
    title: '标题',
    variantSummary: '平台摘要',
    workDescription: '作品描述',
    tags: ['a'],
  }).summary;

void test('a video or picture post on 小紅書 copies the work description; the other platforms their own', () => {
  for (const workType of ['image', 'video'] as const) {
    assert.equal(handed(workType, 'xiaohongshu'), '作品描述', workType);
    for (const platform of ['wechat_mp', 'douyin', 'wechat_channels'] as const)
      assert.equal(handed(workType, platform), '平台摘要', `${workType} ${platform}`);
  }
});

void test('an article has no description on 小紅書 and keeps its summaries elsewhere', () => {
  assert.equal(handed('article', 'xiaohongshu'), null);
  for (const platform of ['wechat_mp', 'douyin', 'wechat_channels'] as const)
    assert.equal(handed('article', platform), '平台摘要');
});

void test('only a video or picture post on 小紅書 takes the work description', () => {
  const rows = [];
  for (const workType of ['article', 'image', 'video'] as const)
    for (const platform of platforms) rows.push(usesWorkDescription(workType, platform));
  assert.equal(rows.filter(Boolean).length, 2);
});

void test('the title, tags and an empty description pass through unchanged', () => {
  const source = copySourceOf({
    workType: 'video',
    platform: 'xiaohongshu',
    platformHasSummary: false,
    title: '未命名',
    variantSummary: '',
    workDescription: '',
    tags: ['x', 'y'],
  });
  assert.deepEqual(source, { title: '未命名', summary: '', tags: ['x', 'y'] });
});

void test('a press copies what the field holds then, not the render a keystroke behind', () => {
  // The render still has the old text; the field has the pinyin just typed.
  assert.equal(
    textAtPress('薄荷', () => '薄荷 ni hao'),
    '薄荷 ni hao',
  );
  assert.equal(textAtPress('薄荷'), '薄荷');
  assert.equal(
    textAtPress('薄荷', () => ''),
    '',
  );
});
