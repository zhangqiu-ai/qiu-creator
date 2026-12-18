import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BotCardOf } from '@qiu-creator/contracts';
import { z } from 'zod';
import { ProviderError } from '../../ai/provider.js';
import { SPEND_LIMIT } from '../../ai/spending.js';
import { DownloadError, safeDownload } from '../../net/safe-download.js';
import { tool, ToolError, type ToolOutcome } from './tool.js';

const WEB_READ_MAX_BYTES = 1024 * 1024; // 1 MB
const WEB_READ_MAX_CHARS = 12_000;
const WEB_READ_ALLOWED_TYPES: readonly RegExp[] = [
  /^text\/html$/,
  /^text\/plain$/,
  /^text\/(x-)?markdown$/,
  /^application\/xhtml\+xml$/,
];

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/giu, (match, code: string) => {
    const lower = code.toLowerCase();
    if (lower in ENTITIES) return ENTITIES[lower] ?? match;
    if (lower.startsWith('#x')) {
      const n = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : match;
    }
    if (lower.startsWith('#')) {
      const n = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : match;
    }
    return match;
  });
}

/** Extract `<title>` and readable plain text from HTML or plain text/Markdown. */
export function extractWebPage(
  raw: string,
  contentType: string | null,
  fallbackSite: string,
): { title: string; text: string } {
  const isHtml =
    contentType === null
      ? /<(?:!doctype\s+html|html|head|body|title|p|div|article)\b/iu.test(raw.slice(0, 2000))
      : /^text\/html|^application\/xhtml\+xml/iu.test(contentType);
  if (!isHtml) {
    const firstLine =
      raw
        .split(/\r?\n/u)
        .map((line) => line.replace(/^#+\s*/u, '').trim())
        .find((line) => line !== '') ?? fallbackSite;
    return {
      title: firstLine.slice(0, 120),
      text: raw.trim().slice(0, WEB_READ_MAX_CHARS),
    };
  }
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/iu.exec(raw);
  const title =
    (titleMatch?.[1] !== undefined
      ? decodeEntities(titleMatch[1].replace(/\s+/gu, ' ').trim())
      : '') || fallbackSite;
  const cleaned = raw
    .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/giu, ' ')
    .replace(/<!--[\s\S]*?-->/gu, ' ')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|br|section|article|blockquote)>/giu, '\n')
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<[^>]+>/gu, ' ');
  const text = decodeEntities(cleaned)
    .replace(/[ \t\r\f\v]+/gu, ' ')
    .replace(/\n[ \t]+/gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim()
    .slice(0, WEB_READ_MAX_CHARS);
  return { title: title.slice(0, 200), text };
}

const webSearch = tool({
  name: 'web_search',
  label: (t) => t('搜尋網頁', '搜索网页', 'Search the web'),
  level: 'read',
  covers: [],
  description:
    '用目前模型自帶的網路搜尋查公開資料，並附上出處。關鍵字限 200 字內，絕不可包含作者作品正文或私人記憶。回答時用 [1]、[2] 對應來源。',
  schema: z.strictObject({
    query: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .describe('簡短的公開搜尋關鍵字，不超過 200 字，不可放作品正文或記憶'),
  }),
  run: async ({ query }, ctx): Promise<ToolOutcome> => {
    const nowIso = new Date(ctx.now).toISOString();
    let res: Awaited<ReturnType<typeof ctx.ai.webSearch>>;
    try {
      res = await ctx.ai.webSearch(ctx.provider.provider, ctx.provider.model, query, ctx.left);
    } catch (err) {
      if (err instanceof ProviderError && err.detail === SPEND_LIMIT) {
        throw new ToolError(
          ctx.t(
            '這一輪的 AI 費用上限已到，無法再上網搜尋。',
            '这一轮的 AI 费用上限已到，无法再上网搜索。',
            'The spending limit for this turn has been reached.',
          ),
        );
      }
      throw new ToolError(
        ctx.t(
          '上網搜尋暫時沒有回應，可以稍後再試，或把網頁文字貼給我。',
          '上网搜索暂时没有回应，可以稍后再试，或把网页文字贴给我。',
          'Web search did not respond right now. Try again later, or paste the page text here.',
        ),
      );
    }
    if (!res.supported) {
      throw new ToolError(
        ctx.t(
          '現在用的模型不能上網查。可以換一個能上網的，或者把網頁的文字貼給我。',
          '现在用的模型不能上网查。可以换一个能上网的，或者把网页的文字贴给我。',
          'The current model cannot search the web. Switch to one that can, or paste the page text here.',
        ),
      );
    }
    const sources: BotCardOf<'sources'>['items'] = res.result.sources.map((s, idx) => ({
      n: idx + 1,
      title: s.title,
      url: s.url,
      site: s.site,
      read_at: nowIso,
    }));
    const cards: BotCardOf<'sources'>[] =
      sources.length === 0 ? [] : [{ kind: 'sources', items: sources }];
    return {
      data: {
        summary: res.result.text,
        sources,
      },
      cards,
      detail: query,
    };
  },
});

const webRead = tool({
  name: 'web_read',
  label: (t) => t('讀取網頁', '读取网页', 'Read web page'),
  level: 'read',
  covers: [],
  description:
    '讀取一個公開的 http 或 https 網頁（HTML、純文字或 Markdown），取出標題與正文並記錄出處。只接受公開網址，不讀取本機或內網位址。',
  schema: z.strictObject({
    url: z.string().trim().min(1).max(2000).describe('要讀取的公開 http 或 https 網址'),
  }),
  run: async ({ url }, ctx): Promise<ToolOutcome> => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-web-read-'));
    const dest = path.join(tmpDir, 'page.txt');
    try {
      const downloaded = await safeDownload(url, dest, {
        maxBytes: WEB_READ_MAX_BYTES,
        maxRedirects: 5,
        connectTimeoutMs: 10_000,
        idleTimeoutMs: 15_000,
        totalTimeoutMs: 25_000,
        allowedContentTypes: WEB_READ_ALLOWED_TYPES,
        ...ctx.webDownload,
      });
      const raw = fs.readFileSync(dest, 'utf8');
      const site = new URL(downloaded.finalUrl).hostname;
      const { title, text } = extractWebPage(raw, downloaded.contentType, site);
      const read_at = new Date(ctx.now).toISOString();
      const source = { n: 1, title, url: downloaded.finalUrl, site, read_at };
      return {
        data: { title, url: downloaded.finalUrl, site, read_at, text },
        cards: [{ kind: 'sources', items: [source] }],
        detail: title || site,
      };
    } catch (err) {
      if (err instanceof DownloadError) {
        if (err.code === 'blocked_address' || err.code === 'url_rejected') {
          throw new ToolError(
            ctx.t(
              '這個網址不能讀取（只接受公開的 http／https 網頁，不讀取本機或內網位址）。',
              '这个网址不能读取（只接受公开的 http／https 网页，不读取本机或内网地址）。',
              'This URL cannot be read (only public http/https pages are allowed; local and private addresses are blocked).',
            ),
          );
        }
        if (err.code === 'payload_too_large') {
          throw new ToolError(
            ctx.t(
              '這個網頁太大（超過 1 MB），沒有讀取。可以把需要的段落貼給我。',
              '这个网页太大（超过 1 MB），没有读取。可以把需要的段落贴给我。',
              'This page is over 1 MB and was not read. Paste the relevant passage instead.',
            ),
          );
        }
        if (err.code === 'unsupported_media_type') {
          throw new ToolError(
            ctx.t(
              '這個網址不是文字或網頁格式，沒有讀取。',
              '这个网址不是文字或网页格式，没有读取。',
              'This URL is not an HTML or plain-text page.',
            ),
          );
        }
        throw new ToolError(
          ctx.t(
            `網頁讀取失敗（${err.message}），可以把文字貼給我。`,
            `网页读取失败（${err.message}），可以把文字贴给我。`,
            `Could not read the page (${err.message}). You can paste the text instead.`,
          ),
        );
      }
      throw err;
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  },
});

export const WEB_TOOLS = [webSearch, webRead] as const;
