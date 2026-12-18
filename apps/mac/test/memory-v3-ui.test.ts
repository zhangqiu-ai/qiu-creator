import type { MemoryItem, MemoryRule } from '@qiu-creator/contracts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { ModelList } from '../src/renderer/AiChoices.js';
import { setLocale } from '../src/renderer/i18n.js';
import { Sources } from '../src/renderer/memory/ChatMemory.js';
import {
  findRuleConflicts,
  formatMemoryRules,
  isUnmetResolved,
  memoryLimitFor,
} from '../src/renderer/memory/useWorkMemories.js';
import { MemoryUseRow, UnmetNotice } from '../src/renderer/memory/WritingMemory.js';

const ITEM: MemoryItem = {
  id: '00000000-0000-4000-8000-000000000001',
  revision: 1,
  scope: 'personal',
  scope_id: null,
  content: '標題不超過 18 字',
  kind: 'preference',
  basis: 'explicit',
  status: 'active',
  valid_from: '2026-12-01T00:00:00.000Z',
  valid_until: null,
  sources: [],
  rules: [
    {
      alias: 'M1',
      kind: 'max',
      field: 'title',
      value: 18,
      platform: null,
      scope: 'personal',
      date: '2026-12-01',
    },
  ],
};

describe('Memory v3 Mac UI (QC-281)', () => {
  afterEach(() => {
    setLocale('zh-Hant');
  });

  it('renders Sources strip with used + sent + omitted, and muted failure state', () => {
    const both = renderToStaticMarkup(
      createElement(Sources, {
        used: [{ id: ITEM.id, revision: '1', kind: 'memory', title: ITEM.content }],
        sent: [
          {
            id: '00000000-0000-4000-8000-000000000002',
            revision: '1',
            kind: 'memory',
            title: '不要用感嘆號',
          },
        ],
        omitted: 3,
      }),
    );
    expect(both).toContain('用了 1 條記憶 · 另附 1 條供參考');

    const sentOnly = renderToStaticMarkup(createElement(Sources, { sent: 4 }));
    expect(sentOnly).toContain('附上 4 條記憶供參考');

    const failed = renderToStaticMarkup(createElement(Sources, { failed: true }));
    expect(failed).toContain('這次沒能讀取記憶，回答沒有參考');
  });

  it('hides MemoryUseRow when 0 memories or offline, and shows checkbox when applicable', () => {
    const empty = renderToStaticMarkup(
      createElement(MemoryUseRow, {
        items: [],
        failed: false,
        offline: false,
        checked: true,
        onCheckedChange: () => undefined,
        scopeLabel: () => '個人',
      }),
    );
    expect(empty).toBe('');

    const offline = renderToStaticMarkup(
      createElement(MemoryUseRow, {
        items: [ITEM],
        failed: false,
        offline: true,
        checked: true,
        onCheckedChange: () => undefined,
        scopeLabel: () => '個人',
      }),
    );
    expect(offline).toBe('');

    const shown = renderToStaticMarkup(
      createElement(MemoryUseRow, {
        items: [ITEM],
        failed: false,
        offline: false,
        checked: true,
        onCheckedChange: () => undefined,
        scopeLabel: () => '個人',
      }),
    );
    expect(shown).toContain('參考我的記憶');
    expect(shown).toContain('1 條');
    expect(shown).toContain('role="checkbox"');
  });

  it('formats rules, resolves conflicts, and checks unmet resolution', () => {
    expect(formatMemoryRules(ITEM.rules)).toBe('會自動檢查：標題最多 18 字');
    const older: MemoryItem = {
      ...ITEM,
      id: '00000000-0000-4000-8000-000000000009',
      content: '標題不超過 24 字',
      rules: [
        {
          alias: 'M2',
          kind: 'max',
          field: 'title',
          value: 24,
          platform: null,
          scope: 'personal',
          date: '2026-11-01',
        },
      ],
    };
    const conflicts = findRuleConflicts([ITEM, older], () => '個人');
    expect(conflicts.get(older.id)).toContain('標題不超過 18 字');

    const rules: MemoryRule[] = [...(ITEM.rules ?? []), ...(older.rules ?? [])];
    expect(memoryLimitFor(rules, 'title')).toBe(18);

    const unmet = { content: '標題最多 18 字', actual: 21, limit: 18 };
    expect(isUnmetResolved(unmet, 'title', '一二三四五六七八九十一二三四五六七八九十一')).toBe(
      false,
    );
    expect(isUnmetResolved(unmet, 'title', '短標題')).toBe(true);

    const noticeHtml = renderToStaticMarkup(
      createElement(UnmetNotice, {
        unmet,
        field: 'title',
        onFix: () => undefined,
        onDismiss: () => undefined,
      }),
    );
    expect(noticeHtml).toContain('標題 21 字，超過你設定的 18 字');
    expect(noticeHtml).toContain('縮到 18 字');
  });

  it('shows subtle untested memory caption on unverified models in ModelList', () => {
    const html = renderToStaticMarkup(
      createElement(ModelList, {
        models: {
          items: [
            {
              provider: 'anthropic',
              model: 'claude-haiku-5-5',
              kind: 'chat',
              default: true,
              source: 'list',
            },
          ],
          errors: [],
        },
        current: null,
        last: null,
        onPick: () => undefined,
        onOpenServices: null,
      }),
    );
    expect(html).toContain('claude-haiku-5-5');
    expect(html).toContain('尚未驗證記憶效果');
  });
});
