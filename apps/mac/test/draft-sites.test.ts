import { describe, expect, it } from 'vitest';
import {
  allowedPage,
  editorTransition,
  allowedResource,
  existingEditor,
  isEditor,
  isPlatform,
  origins,
} from '../src/main/draft-sites.js';

describe('desktop draft destinations', () => {
  it('distinguishes a trusted editor from other pages, paths and platform keys', () => {
    expect(isPlatform('douyin')).toBe(false);
    expect(isPlatform('wechat_mp')).toBe(true);
    const article = origins.wechat_mp + '/cgi-bin/appmsg?action=edit';
    expect(isEditor('wechat_mp', article)).toBe(true);
    expect(isEditor('xiaohongshu', article)).toBe(false);
    expect(isEditor('wechat_mp', origins.wechat_mp + '/cgi-bin/appmsg/fake')).toBe(false);
    expect(isEditor('xiaohongshu', origins.xiaohongshu + '/publish/publish')).toBe(true);
    expect(isEditor('wechat_mp', origins.wechat_mp)).toBe(false);
  });
  it('rejects other origins and protocols even when the site name is present', () => {
    for (const url of [
      'http://mp.weixin.qq.com',
      'https://mp.weixin.qq.com.invalid',
      'https://mp.weixin.qq.com:8080',
      'https://mp.weixin.qq.com@invalid.test',
      'https://name@mp.weixin.qq.com',
      'file:///mp.weixin.qq.com',
      'blob:https://mp.weixin.qq.com/a',
      'javascript:void(0)',
      '',
      'https://creator.xiaohongshu.com',
      'https://fakeweixin.qq.com',
    ]) {
      expect(allowedPage('wechat_mp', url)).toBe(false);
      expect(allowedResource('wechat_mp', url)).toBe(false);
    }
  });
  it('allows site-specific media only as resources, without navigation privileges', () => {
    for (const [platform, url] of [
      ['wechat_mp', 'https://mmbiz.qpic.cn/image'],
      ['xiaohongshu', 'https://fe-platform.xhscdn.com/app.js'],
      ['xiaohongshu', 'wss://creator.xiaohongshu.com/api'],
    ] as const) {
      expect(allowedResource(platform, url)).toBe(true);
      expect(allowedPage(platform, url)).toBe(false);
    }
    expect(allowedResource('wechat_mp', 'https://fe-platform.xhscdn.com')).toBe(false);
  });
  it('blocks duplicate, case-variant and encoded existing article and note identifiers', () => {
    for (const key of [
      'id',
      'APPMSGID',
      'appmsg_id',
      'article_id',
      'draftId',
      'note_id',
      '%64raft_id',
    ]) {
      expect(existingEditor(origins.wechat_mp + '/?' + key + '=&' + key + '=123')).toBe(true);
    }
    expect(existingEditor(origins.wechat_mp + '/?action=edit&appmsgid=')).toBe(false);
  });
  it('allows only the image tab on the same empty editor before upload', () => {
    const url = origins.xiaohongshu + '/publish/publish?from=menu';
    const image = url + '&target=image';
    for (const from of [url, url + '&target=video']) {
      expect(editorTransition('xiaohongshu', 'opening', from, image)).toBe(true);
    }
    expect(editorTransition('xiaohongshu', 'uploading', url, image)).toBe(false);
    expect(editorTransition('xiaohongshu', 'opening', image, url)).toBe(false);
    for (const changed of [
      url + '&target=video',
      image + '&target=image',
      image + '&note_id=3',
      image + '#other',
      image.replace('menu', 'elsewhere'),
      image.replace('/publish/publish', '/other'),
      image.replace('creator.xiaohongshu.com', 'example.org'),
    ]) {
      expect(editorTransition('xiaohongshu', 'opening', url, changed)).toBe(false);
    }
  });
  it('locks the first numeric autosave id without switching articles or other parameters', () => {
    const url = origins.wechat_mp + '/cgi-bin/appmsg?action=edit';
    const saved = url + '&appmsgid=1201';
    expect(editorTransition('wechat_mp', 'filling', url, saved)).toBe(true);
    expect(editorTransition('wechat_mp', 'opening', url, saved)).toBe(false);
    expect(editorTransition('wechat_mp', 'uploading', saved, saved + '2')).toBe(false);
    for (const changed of [
      saved + '&appmsgid=1201',
      saved + '&id=9',
      saved + 'x',
      saved.replace('1201', '0'),
      saved.replace('edit', 'preview'),
    ]) {
      expect(editorTransition('wechat_mp', 'uploading', url, changed)).toBe(false);
    }
  });
  it('keeps fixture sessions confined to the configured local origin', () => {
    const origin = 'http://127.0.0.1:4567';
    expect(allowedPage('wechat_mp', origin, origin)).toBe(true);
    expect(allowedResource('wechat_mp', origins.wechat_mp, origin)).toBe(false);
    expect(allowedPage('wechat_mp', 'blob:' + origin + '/a', origin)).toBe(false);
    expect(allowedPage('wechat_mp', 'http://127.0.0.1:4568', origin)).toBe(false);
    expect(allowedPage('wechat_mp', origin)).toBe(false);
  });
});
