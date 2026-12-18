import { describe, expect, it } from 'vitest';
import type { MemoryRule } from '@qiu-creator/contracts';
import {
  activeRules,
  checkRules,
  parseRules,
  ruleViolationScore,
  stripExemptMarkdown,
} from '../src/memory/rules.js';

/**
 * QC-280 (memory architecture v3, Section 8 & S3): pure rule parsing, scope /
 * platform / recency priority, current-turn override, Markdown exemptions and
 * pre-existing forbidden-term exemption. At least half of the parsing cases are
 * negative examples that must NOT become programmatic rules.
 */

const meta = {
  alias: 'M1',
  scope: 'personal' as const,
  valid_from: '2026-12-01T00:00:00.000Z',
  basis: 'explicit' as const,
};

describe('parseRules: positive cases (Traditional, Simplified, full-width, Chinese numerals, English)', () => {
  const positiveCases: readonly [string, Partial<MemoryRule>[]][] = [
    // Section 8.1 specification table (rows 1–7)
    ['標題不超過 18 個字', [{ kind: 'max', platform: null, field: 'title', value: 18 }]],
    [
      '小紅書標題控制在 18 字以內',
      [{ kind: 'max', platform: 'xiaohongshu', field: 'title', value: 18 }],
    ],
    ['標籤最多 5 個', [{ kind: 'max', platform: null, field: 'tags', value: 5 }]],
    [
      '不要用「家人們」「絕絕子」',
      [{ kind: 'forbid', platform: null, field: null, terms: ['家人們', '絕絕子'], classes: [] }],
    ],
    [
      '標題不要用驚嘆號',
      [{ kind: 'forbid', platform: null, field: 'title', terms: [], classes: ['exclamation'] }],
    ],
    [
      '文章不要用 emoji',
      [{ kind: 'forbid', platform: null, field: 'body', terms: [], classes: ['emoji'] }],
    ],
    [
      '文章結尾加上「我是阿秋」',
      [{ kind: 'ending', platform: null, field: 'body', text: '我是阿秋' }],
    ],

    // Simplified Chinese & full-width digits & Chinese numerals
    ['标题不超过 １８ 个字', [{ kind: 'max', platform: null, field: 'title', value: 18 }]],
    [
      '小红书标题控制在十八字以内',
      [{ kind: 'max', platform: 'xiaohongshu', field: 'title', value: 18 }],
    ],
    [
      '微信公众号摘要上限 80 字',
      [{ kind: 'max', platform: 'wechat_mp', field: 'summary', value: 80 }],
    ],
    ['抖音最多 3 个标签', [{ kind: 'max', platform: 'douyin', field: 'tags', value: 3 }]],
    [
      '视频号短标题限制在 12 字以内',
      [{ kind: 'max', platform: 'wechat_channels', field: 'title', value: 12 }],
    ],
    ['正文不超过一千五百字', [{ kind: 'max', platform: null, field: 'body', value: 1500 }]],
    ['這篇控制在 600 字以內', [{ kind: 'max', platform: null, field: 'body', value: 600 }]],
    ['正文上限 20000 字', [{ kind: 'max', platform: null, field: 'body', value: 20_000 }]],
    ['標題最多 1 字', [{ kind: 'max', platform: null, field: 'title', value: 1 }]],

    // Character classes & multi-clause combinations
    [
      '文章不要用破折號；標題禁用井號標籤。',
      [
        { kind: 'forbid', platform: null, field: 'body', terms: [], classes: ['dash'] },
        { kind: 'forbid', platform: null, field: 'title', terms: [], classes: ['hashtag'] },
      ],
    ],
    [
      '不要在公眾號標題裡使用表情符號和驚嘆號',
      [
        {
          kind: 'forbid',
          platform: 'wechat_mp',
          field: 'title',
          terms: [],
          classes: ['emoji', 'exclamation'],
        },
      ],
    ],
    [
      '文章結尾加上「我是阿秋。歡迎交流；下期見」',
      [{ kind: 'ending', platform: null, field: 'body', text: '我是阿秋。歡迎交流；下期見' }],
    ],
    [
      '不要用「大概」這類詞',
      [{ kind: 'forbid', platform: null, field: null, terms: ['大概'], classes: [] }],
    ],

    // English equivalents
    [
      'Keep Xiaohongshu titles under 18 characters',
      [{ kind: 'max', platform: 'xiaohongshu', field: 'title', value: 18 }],
    ],
    ['At most 5 tags on Douyin', [{ kind: 'max', platform: 'douyin', field: 'tags', value: 5 }]],
    [
      'Do not use "synergy" or "game-changer"',
      [
        {
          kind: 'forbid',
          platform: null,
          field: null,
          terms: ['synergy', 'game-changer'],
          classes: [],
        },
      ],
    ],
    [
      'No emoji in titles',
      [{ kind: 'forbid', platform: null, field: 'title', terms: [], classes: ['emoji'] }],
    ],
    [
      'Always end every article with "Thanks for reading!"',
      [{ kind: 'ending', platform: null, field: 'body', text: 'Thanks for reading!' }],
    ],
  ];

  it.each(positiveCases)('parses %s', (text, expected) => {
    const parsed = parseRules(text, meta);
    expect(parsed).toHaveLength(expected.length);
    expected.forEach((exp, i) => {
      expect(parsed[i]).toMatchObject({
        alias: 'M1',
        scope: 'personal',
        date: '2026-12-01',
        ...exp,
      });
    });
  });
});

describe('parseRules: negative cases (>50% counter-examples that stay LLM-only)', () => {
  const negativeCases: readonly string[] = [
    // Section 8.1 specification table (rows 8–11)
    '標題簡短一點',
    '標題盡量不超過 18 字',
    '標題不超過 18 字，除非是教學文',
    '不要用太誇張的說法',

    // Every softening / conditional keyword
    '标题尽量控制在 18 字以内',
    '標題最好不超過 18 個字',
    '標題大概不超過 18 個字',
    '標題可以不超過 18 個字',
    '標題有時不超過 18 個字',
    '標題不超過 18 字，但是長文例外',
    '如果篇幅短，標題不超過 18 字',
    '通常標題不超過 18 個字',
    '標題大約 18 字以內',
    '標題控制在 18 字左右',
    '標題 18 字上下',
    '建议标题不超过 18 字',
    'Preferably keep titles under 18 characters',
    'Try to keep titles under 18 chars',
    'Titles under 18 chars unless it is a tutorial',
    'Usually no emoji in titles',

    // Ambiguous / non-field / per-item / minimum / unquoted prose preferences
    '每段不超過 100 字',
    '每句話不超過 20 個字',
    '小標題不超過 10 字',
    '每個標籤不超過 6 字',
    '標籤不超過 18 字',
    '標題不超過 5 個',
    '標題至少 10 個字',
    '標題寫 18 個字',
    '不要用長句和被動語態',
    '不要寫得像說明書',
    '不要替產品下結論',
    '文章開頭先說結論',
    '語氣輕鬆口語，少用形容詞',
    '我是商業攝影師，工作室在台北',
    '標題不超過 18 個字嗎？',
    '要不要用「絕絕子」？',

    // Bounds violations: 0, >20000, >10 quoted terms, >30-char quoted term, unclosed quote
    '標題不超過 0 字',
    '正文不超過 20001 字',
    '正文不超過 99999 字',
    '不要用「一」「二」「三」「四」「五」「六」「七」「八」「九」「十」「十一」',
    `不要用「${'長'.repeat(31)}」`,
    '不要用「」',
    '不要用「沒有關上的引號',
    '文章結尾加上「」',
    `文章結尾加上「${'尾'.repeat(201)}」`,
    '文章結尾加上「一句」和「兩句」',
  ];

  it.each(negativeCases)('rejects non-rule: %s', (text) => {
    expect(parseRules(text, meta)).toEqual([]);
  });

  it('never parses rules from inferred memories even when wording is strict', () => {
    expect(parseRules('標題不超過 18 個字', { ...meta, basis: 'inferred' })).toEqual([]);
    expect(parseRules('不要用「絕絕子」', { ...meta, basis: 'inferred' })).toEqual([]);
  });
});

describe('activeRules: conflict resolution and current-turn overrides', () => {
  const rule = (
    content: string,
    alias: string,
    scope: MemoryRule['scope'],
    valid_from: string,
  ): MemoryRule[] => parseRules(content, { alias, scope, valid_from, basis: 'explicit' });

  it('picks narrowest scope (session > work > project > personal), platform-specific over general, then newest valid_from', () => {
    const all = [
      ...rule('標題不超過 25 字', 'M1', 'personal', '2026-12-10T00:00:00.000Z'),
      ...rule('小紅書標題控制在 18 字以內', 'M2', 'personal', '2026-12-01T00:00:00.000Z'),
      ...rule('標題不超過 22 字', 'M3', 'project', '2026-12-02T00:00:00.000Z'),
      ...rule('標題不超過 20 字', 'M4', 'project', '2026-12-09T00:00:00.000Z'),
    ];
    // Project scope beats personal scope; newer project rule (M4: 20) beats older project rule (M3: 22).
    expect(activeRules(all, { platform: 'xiaohongshu', field: 'title' })).toMatchObject([
      { alias: 'M4', kind: 'max', value: 20 },
    ]);

    // Within personal scope, platform-specific (M2: 18, older) beats general (M1: 25, newer) on Xiaohongshu.
    const personalOnly = all.slice(0, 2);
    expect(activeRules(personalOnly, { platform: 'xiaohongshu', field: 'title' })).toMatchObject([
      { alias: 'M2', kind: 'max', value: 18 },
    ]);
    // On WeChat MP, Xiaohongshu rule does not apply, so general personal rule (M1: 25) wins.
    expect(activeRules(personalOnly, { platform: 'wechat_mp', field: 'title' })).toMatchObject([
      { alias: 'M1', kind: 'max', value: 25 },
    ]);

    // Work scope beats project, and session beats work.
    const narrower = [
      ...all,
      ...rule('標題不超過 16 字', 'M5', 'work', '2026-12-01T00:00:00.000Z'),
      ...rule('標題不超過 14 字', 'M6', 'session', '2026-12-01T00:00:00.000Z'),
    ];
    expect(activeRules(narrower, { platform: 'xiaohongshu', field: 'title' })).toMatchObject([
      { alias: 'M6', kind: 'max', value: 14 },
    ]);
  });

  it('accumulates forbid rules across scopes and only applies ending to draft body', () => {
    const all = [
      ...rule('不要用「家人們」', 'M1', 'personal', '2026-12-01T00:00:00.000Z'),
      ...rule('標題不要用驚嘆號', 'M2', 'work', '2026-12-02T00:00:00.000Z'),
      ...rule('文章結尾加上「我是阿秋」', 'M3', 'personal', '2026-12-01T00:00:00.000Z'),
    ];
    expect(
      activeRules(all, { entry: 'fill', platform: 'xiaohongshu', field: 'title' }).map(
        (r) => r.alias,
      ),
    ).toEqual(['M1', 'M2']);
    expect(activeRules(all, { entry: 'rewrite', field: 'body' }).map((r) => r.kind)).toEqual([
      'forbid',
    ]);
    expect(activeRules(all, { entry: 'draft', field: 'body' }).map((r) => r.kind)).toEqual([
      'forbid',
      'ending',
    ]);
  });

  it('lets current-turn target_chars, length phrases or requested terms override memory rules', () => {
    const all = [
      ...rule('標題不超過 18 字', 'M1', 'personal', '2026-12-01T00:00:00.000Z'),
      ...rule('不要用「家人們」「絕絕子」', 'M2', 'personal', '2026-12-01T00:00:00.000Z'),
      ...rule('標題不要用 emoji', 'M3', 'personal', '2026-12-01T00:00:00.000Z'),
    ];
    // Turn specifies length -> max dropped; forbid stays.
    expect(
      activeRules(all, {
        field: 'title',
        requestText: '寫長一點，30 字左右',
      }).map((r) => r.alias),
    ).toEqual(['M2', 'M3']);
    expect(activeRules(all, { field: 'title', targetChars: 30 }).map((r) => r.alias)).toEqual([
      'M2',
      'M3',
    ]);

    // Turn explicitly asks to include one forbidden term and emoji -> only unrequested term stays!
    const overridden = activeRules(all, {
      field: 'title',
      requestText: '這次開頭加上「家人們」，並加一個 emoji',
    });
    expect(overridden).toMatchObject([
      { alias: 'M1', kind: 'max', value: 18 },
      { alias: 'M2', kind: 'forbid', terms: ['絕絕子'], classes: [] },
    ]);

    // Reinforcing the prohibition in the turn must NOT exempt the forbidden term!
    const reinforced = activeRules(all, {
      field: 'title',
      requestText: '記得不要用「家人們」',
    });
    expect(reinforced).toMatchObject([
      { alias: 'M1', kind: 'max', value: 18 },
      { alias: 'M2', kind: 'forbid', terms: ['家人們', '絕絕子'] },
      { alias: 'M3', kind: 'forbid', classes: ['emoji'] },
    ]);
  });
});

describe('checkRules: Markdown exemptions, pre-existing term exemption and safe summaries', () => {
  it('exempts fenced/inline code, blockquotes, image paths and link URLs while checking link labels', () => {
    const rules = [
      ...parseRules('不要用「絕絕子」', meta),
      ...parseRules('文章不要用 emoji；文章不要用驚嘆號；文章不要用破折號；文章不要用井號標籤', {
        ...meta,
        alias: 'M2',
      }),
    ];
    const active = activeRules(rules, { entry: 'rewrite', field: 'body' });
    const markdownWithExemptOnly = [
      '## 第一節',
      '',
      '這是一段完全合規的正文內容，還提到了 C# 程式語言。',
      '',
      '> 讀者留言說：「絕絕子！🔥 —— #神仙好物」',
      '',
      '行內程式碼 `const x = "絕絕子! 🔥 -- #tag";` 也不檢查。',
      '',
      '```ts',
      'console.log("絕絕子！🔥 —— #hashtag");',
      '```',
      '',
      '![絕絕子圖片](assets/絕絕子--1!.png)',
      '',
      '請參考[官方指南](https://example.com/絕絕子--guide!#top)與 https://example.com/絕絕子! 。',
    ].join('\n');

    expect(stripExemptMarkdown(markdownWithExemptOnly)).not.toContain('絕絕子');
    expect(checkRules(active, markdownWithExemptOnly, { field: 'body' })).toEqual([]);

    // Adding forbidden items into real prose (including visible link text) IS caught.
    const withProseViolation = `${markdownWithExemptOnly}\n\n點看[絕絕子清單](https://example.com)！🔥 —— #必看`;
    const violations = checkRules(active, withProseViolation, { field: 'body' });
    expect(violations.map((v) => v.unmet.content)).toEqual([
      '正文不使用指定禁用詞',
      '正文不使用emoji',
      '正文不使用驚嘆號',
      '正文不使用破折號',
      '正文不使用話題標籤',
    ]);
    // Unmet summaries NEVER leak raw memory text ("絕絕子").
    expect(JSON.stringify(violations.map((v) => v.unmet))).not.toContain('絕絕子');
  });

  it('flags forbidden terms/classes on rewrites only when their count increased over beforeText', () => {
    const rules = activeRules(
      [
        ...parseRules('不要用「家人們」「絕絕子」', { ...meta, alias: 'M1' }),
        ...parseRules('文章不要用驚嘆號', { ...meta, alias: 'M2' }),
      ],
      { entry: 'rewrite', field: 'body' },
    );
    const beforeText = '家人們早安！今天天氣真好。';
    // Keeping the single existing "家人們" (even in Simplified "家人们") and single "！" is allowed.
    expect(checkRules(rules, '家人们早安！今天阳光很好。', { field: 'body', beforeText })).toEqual(
      [],
    );

    // Increasing "家人們" from 1 to 2 or adding "絕絕子" or adding a second "！" triggers violation.
    const worse = checkRules(rules, '家人們早安！家人們快看！！', { field: 'body', beforeText });
    expect(worse).toHaveLength(2);
    expect(ruleViolationScore(worse)).toBe(2);
  });
});
