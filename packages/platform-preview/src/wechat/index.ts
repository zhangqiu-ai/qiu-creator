/**
 * 公眾號排版 (QC-136): themes and the Markdown → inline-styled HTML converter.
 * Pure TypeScript, no DOM or Electron, so the phase-two apps can use it too.
 */
export * from './themes.js';
export * from './render.js';
export { fullWidthPunctuation } from './punct.js';
export { highlightCode, knowsLanguage, type CodeRun } from './highlight.js';
