import { defineMessages } from '../define.js';

/**
 * Our own labels inside the simulated phone (QC-084, PT-20261123-001 v2).
 * The platforms' own interface text lives in `@qiu-creator/platform-preview`
 * templates and is never translated.
 */
export const phone = defineMessages({
  'zh-Hant': {
    noCover: '無封面',
    bodyFollows: '正文跟隨左邊原稿',
    editInSource: '在原稿編輯',
    cutLine: '第 {limit} 字 · 之後 {count} 字會被截斷',
    markCut: '在原稿標出第 {limit} 字',
    shorten: '用 AI 縮寫',
    yourNote: '你的筆記',
    editTitle: '編輯標題',
    editCover: '編輯封面',
    editTags: '編輯話題',
  },
  'zh-Hans': {
    noCover: '无封面',
    bodyFollows: '正文跟随左边原稿',
    editInSource: '在原稿编辑',
    cutLine: '第 {limit} 字 · 之后 {count} 字会被截断',
    markCut: '在原稿标出第 {limit} 字',
    shorten: '用 AI 缩写',
    yourNote: '你的笔记',
    editTitle: '编辑标题',
    editCover: '编辑封面',
    editTags: '编辑话题',
  },
  en: {
    noCover: 'No cover',
    bodyFollows: 'Body follows the source',
    editInSource: 'Edit in source',
    cutLine: 'Character {limit} · {count} more get cut',
    markCut: 'Mark character {limit} in source',
    shorten: 'Shorten with AI',
    yourNote: 'Your note',
    editTitle: 'Edit title',
    editCover: 'Edit cover',
    editTags: 'Edit topics',
  },
});
