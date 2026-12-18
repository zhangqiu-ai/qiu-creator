import { describe, expect, it } from 'vitest';
import {
  AI_NOTICE_VERSION,
  BotTaskSchema,
  MEMORY_PROMPT_VERSION,
  VERIFIED_MEMORY_MODELS,
  aiConsentNotice,
  isVerifiedMemoryModel,
} from '../src/index.js';
import { botReplies } from '../fixtures/bot.js';

describe('memory v3 contracts (QC-281)', () => {
  it('exports MEMORY_PROMPT_VERSION, VERIFIED_MEMORY_MODELS, and isVerifiedMemoryModel', () => {
    expect(MEMORY_PROMPT_VERSION).toBe(1);
    expect(Array.isArray(VERIFIED_MEMORY_MODELS)).toBe(true);
    expect(isVerifiedMemoryModel('anthropic', 'claude-haiku-5-5')).toBe(false);
  });

  it('accepts both numeric and MemoryUse[] memory_sent plus memory_omitted and memory_unmet on BotTaskSchema', () => {
    const base = botReplies.works;
    const withNumber = BotTaskSchema.parse({ ...base, memory_sent: 3 });
    expect(withNumber.memory_sent).toBe(3);

    const withArray = BotTaskSchema.parse({
      ...base,
      memory_sent: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          revision: '1',
          kind: 'memory',
          title: '不要用感嘆號',
        },
      ],
      memory_omitted: 2,
      memory_unmet: [{ content: '標題最多 18 字', actual: 21, limit: 18 }],
    });
    expect(Array.isArray(withArray.memory_sent)).toBe(true);
    expect(withArray.memory_omitted).toBe(2);
    expect(withArray.memory_unmet).toHaveLength(1);
  });

  it('includes applicable memories and recent conversation in aiConsentNotice without bumping AI_NOTICE_VERSION', () => {
    expect(AI_NOTICE_VERSION).toBe(1);
    expect(aiConsentNotice('gemini')).toContain('以及適用的記憶和近期對話');
    expect(aiConsentNotice('anthropic')).toContain('以及適用的記憶和近期對話');
    expect(aiConsentNotice('openai')).toContain('以及適用的記憶和近期對話');
    expect(aiConsentNotice('new-api')).toContain('以及適用的記憶和近期對話');
  });
});
