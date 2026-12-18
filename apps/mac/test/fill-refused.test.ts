import type { CreatorHubClient } from '@qiu-creator/api-client';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { AiProviders } from '../src/renderer/ai-session.js';
import { setLocale } from '../src/renderer/i18n.js';
import { ExtractSession } from '../src/renderer/publish/extract-session.js';
import { FieldAi, FieldOffer, type Fill } from '../src/renderer/publish/Fill.js';
import type { FillRow } from '../src/renderer/publish/fill-model.js';

/** QC-268: a shortened text that lost something is not written; the field says what, and only asks again. */

const ROW: FillRow = {
  platform: 'wechat_mp',
  field: 'summary',
  need: 'over',
  mine: false,
  count: 1526,
  limit: 1000,
  own: null,
  stuck: false,
  gaps: false,
};
const nothing = () => undefined;

function fillWith(error_code: string): Fill {
  const client = {} as CreatorHubClient;
  const idle = new ExtractSession(client, 'w1', new AiProviders(client)).snapshot;
  const failed = {
    platform: ROW.platform,
    field: ROW.field,
    status: 'failed' as const,
    reason: null,
    revision: null,
    error_code,
    candidate: 'AI 的版本',
  };
  return {
    run: { ...idle, phase: 'done', fields: [failed], offers: [failed] },
    platform: ROW.platform,
    running: false,
    off: false,
    rowOf: () => ROW,
    count: 1,
    any: true,
    fixable: true,
    press: nothing,
    memory: { items: [], rules: [], failed: false, loading: false, scopeLabel: () => '' },
    unmetFor: () => [],
    dismissUnmet: nothing,
    open: nothing,
    stop: nothing,
    resume: nothing,
    undoAll: nothing,
    undoOwn: nothing,
    creating: false,
    useOffer: nothing,
    busy: false,
    openSettings: nothing,
    offline: false,
    popover: null,
  };
}

const shown = (code: string): string => {
  const fill = fillWith(code);
  return (
    renderToStaticMarkup(
      createElement(FieldAi, { fill, field: 'summary', workType: 'article', mark: null }),
    ) + renderToStaticMarkup(createElement(FieldOffer, { fill, field: 'summary' }))
  );
};

describe('a field refused for what it lost', () => {
  afterEach(() => {
    setLocale('zh-Hant');
  });

  it.each([
    ['content_lost', 'AI 刪掉了幾段內容，沒有寫入。可以再試一次，或自己刪減。'],
    ['layout_lost', 'AI 把分段接成了一行，沒有寫入。可以再試一次，或自己刪減。'],
  ])('%s says why, with 再試一次 alone', (code, why) => {
    const html = shown(code);
    expect(html).toContain(why);
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain('再試一次');
    expect(html).not.toContain('AI 的版本');
  });

  it('says it in the other languages', () => {
    setLocale('zh-Hans');
    expect(shown('content_lost')).toContain('AI 删掉了几段内容，没有写入。');
    setLocale('en');
    expect(shown('content_lost')).toContain('AI left out whole paragraphs');
  });

  it('a text that is only too long still offers the AI’s try', () => {
    expect(shown('over_limit')).toContain('AI 的版本');
  });
});
