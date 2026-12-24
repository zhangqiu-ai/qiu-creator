import type { WebContents } from 'electron';
import { setTimeout as delay } from 'node:timers/promises';
import type { DraftPhase, DraftPlatform } from '../shared/draft-browser.js';
import { isolated } from './draft-driver.js';

export const origins = {
  wechat_mp: 'https://mp.weixin.qq.com',
  xiaohongshu: 'https://creator.xiaohongshu.com',
};
const domains = {
  wechat_mp: [
    'weixin.qq.com',
    'wx.qq.com',
    'qpic.cn',
    'qlogo.cn',
    'res.wx.qq.com',
    'weixinbridge.com',
    'gtimg.com',
    'tenpay.com',
    'captcha.qq.com',
    'turing.captcha.qcloud.com',
  ],
  xiaohongshu: ['xiaohongshu.com', 'xhscdn.com', 'xhslink.com', 'xiaohongshu.net', 'rednote.com'],
};
export const isPlatform = (p: unknown): p is DraftPlatform =>
  p === 'wechat_mp' || p === 'xiaohongshu';

export function allowedPage(platform: DraftPlatform, raw: string, testOrigin?: string): boolean {
  try {
    const u = new URL(raw);
    if (u.username || u.password) return false;
    if (testOrigin) return u.protocol === 'http:' && u.origin === testOrigin;
    return u.origin === origins[platform] && u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function allowedResource(platform: DraftPlatform, raw: string, testOrigin?: string) {
  try {
    const u = new URL(raw);
    if (testOrigin) return allowedPage(platform, raw, testOrigin);
    return (
      !u.username &&
      !u.password &&
      !u.port &&
      (u.protocol === 'https:' || u.protocol === 'wss:') &&
      domains[platform].some((d) => u.hostname === d || u.hostname.endsWith('.' + d))
    );
  } catch {
    return false;
  }
}

const publishingPaths =
  /^\/(?:cgi-bin\/(?:masssend|masssendpage|freepublish)(?:\/|$)|api\/sns\/web\/v\d+\/note\/publish(?:\/|$)|web_api\/sns\/v\d+\/note\/?$)/i;
const articlePath = /^\/cgi-bin\/operate_appmsg(?:\/|$)/i;

/**
 * Whether a request would send, publish or preview the work instead of keeping it as a draft.
 * WeChat saves drafts on the path that also deletes and previews them: only `sub` tells which,
 * so anything but one plain create or update is refused.
 */
export function publishingRequest(raw: string): boolean {
  if (!URL.canParse(raw)) return true;
  const { pathname, searchParams } = new URL(raw);
  if (!articlePath.test(pathname)) return publishingPaths.test(pathname);
  const subs = searchParams.getAll('sub');
  return subs.length !== 1 || (subs[0] !== 'create' && subs[0] !== 'update');
}

export function isEditor(platform: DraftPlatform, raw: string, testOrigin?: string) {
  if (!allowedPage(platform, raw, testOrigin)) return false;
  const url = new URL(raw);
  return platform === 'wechat_mp'
    ? url.pathname === '/cgi-bin/appmsg'
    : url.pathname === '/publish/publish';
}

export function existingEditor(raw: string) {
  const query = new URL(raw).searchParams;
  return Array.from(query).some(
    ([key, value]) => /^(?:appmsg|draft|article|note)?_?id$/i.test(key) && value.trim() !== '',
  );
}

// Only allow the initial image-tab selection or the first autosave ID.
// The caller immediately locks the new URL and rejects full navigations.
export function editorTransition(
  platform: DraftPlatform,
  phase: DraftPhase,
  previous: string,
  current: string,
  testOrigin?: string,
) {
  if (
    !isEditor(platform, previous, testOrigin) ||
    !isEditor(platform, current, testOrigin) ||
    existingEditor(previous)
  )
    return false;
  const from = new URL(previous);
  const to = new URL(current);
  if (from.hash !== to.hash) return false;
  const wx = platform === 'wechat_mp';
  const key = wx ? 'appmsgid' : 'target';
  const before = from.searchParams.getAll(key);
  const after = to.searchParams.getAll(key);
  if (before.length > 1 || after.length !== 1) return false;
  if (wx) {
    if (!['filling', 'uploading', 'saving'].includes(phase) || !/^[1-9]\d*$/.test(after[0] ?? ''))
      return false;
  } else if (
    phase !== 'opening' ||
    (before.length && before[0] !== 'video') ||
    after[0] !== 'image'
  )
    return false;
  for (const url of [from, to]) {
    url.searchParams.delete(key);
    url.searchParams.sort();
  }
  return from.href === to.href;
}

// Only the two observed creation controls on the signed-in dashboard.
// Neither the name of a submit button nor page-supplied script is an action.
function enter(platform: DraftPlatform) {
  const wx = platform === 'wechat_mp';
  if (
    Array.from(document.querySelectorAll('input[type=file],[contenteditable=true]')).some(
      (el) => el.getClientRects().length > 0,
    ) ||
    (wx && !document.body.innerText.includes('新的创作'))
  )
    return false;
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>(
      wx ? '.new-creation__menu-item .new-creation__menu-title' : '.publish-video .btn-text',
    ),
  ).filter(
    (el) =>
      el.innerText.trim() === (wx ? '文章' : '发布笔记') &&
      el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
      !el.closest('form,[inert]'),
  );
  const el = candidates[0];
  if (!el || candidates.length !== 1) return false;
  el.scrollIntoView({ block: 'center', behavior: 'instant' });
  const r = el.getBoundingClientRect();
  if (!el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) return false;
  el.click();
  return true;
}
export async function openEditor(
  web: WebContents,
  platform: DraftPlatform,
  guard: () => void,
  testOrigin?: string,
) {
  guard();
  if (!isEditor(platform, web.getURL(), testOrigin)) {
    if (!allowedPage(platform, web.getURL(), testOrigin)) throw Error('navigation');
    if (!(await isolated(web, enter, platform))) throw Error('login');
  }
  const until = Date.now() + 30000;
  do {
    guard();
    if (isEditor(platform, web.getURL(), testOrigin) && !web.isLoadingMainFrame()) {
      const ready = await isolated(
        web,
        (wx) =>
          document.readyState !== 'loading' &&
          !!document.querySelector(wx ? '#js_title_main' : 'input[type=file],.creator-tab'),
        platform === 'wechat_mp',
      ).catch(() => false);
      if (ready) return;
    }
    await delay(180);
  } while (Date.now() < until);
  throw Error('editor');
}
