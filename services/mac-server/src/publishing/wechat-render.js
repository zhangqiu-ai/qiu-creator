// QC-137: the 公眾號 renderer, re-exported through plain JS so the server's
// type program does not load highlight.js's types (via lowlight), whose
// `/// <reference lib="dom" />` would add DOM globals to the whole server.
// Types: wechat-render.d.ts (the subset of `@qiu-creator/platform-preview/wechat`
// this service uses; a test checks they agree).
export { renderWechatArticle } from '@qiu-creator/platform-preview/wechat';
