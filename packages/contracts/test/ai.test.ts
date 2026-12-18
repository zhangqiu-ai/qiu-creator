import { describe, expect, it } from 'vitest';
import {
  AI_DEFAULT_MODELS,
  AI_IMAGE_ASPECT_RATIOS,
  AI_PRICE_TABLE,
  AiFailureCodeSchema,
  AiImageRequestSchema,
  AiImageResultSchema,
  AiJobRecordSchema,
  ListAiJobsResponseSchema,
  AiProviderSchema,
  AiProviderStatusSchema,
  aiConsentNotice,
  aiNoticeTemplate,
  adaptToPlatform,
  BackupFailureReasonSchema,
  CoverCropSchema,
  coverRatio,
  defaultWechatMasterCrops,
  isWechatMasterCover,
  ListBackupsResponseSchema,
  PLATFORM_COVER_RATIOS,
  WECHAT_MAIN_COVER_RATIO,
  withDefaultWechatMasterCrops,
  costUsd,
  CreateAiJobRequestSchema,
  SendConversationMessageRequestSchema,
  ExtractPublishDataResultSchema,
  ExtractPublishDataRequestSchema,
  MemoryItemSchema,
  MemoryRuleSchema,
  MemoryStateSchema,
  MemoryUnmetSchema,
  PlatformSuggestionsRequestSchema,
  PlatformSuggestionsResultSchema,
  RewriteRequestSchema,
  RewriteResultSchema,
  estimateTokens,
  SetAiKeyRequestSchema,
  classifyModelKind,
  suggestNewApiBaseUrl,
  type AiModelKind,
} from '../src/index.js';

describe('AI contracts', () => {
  it('covers each supported provider, with video on Gemini only', () => {
    expect(AiProviderSchema.options).toEqual(['gemini', 'anthropic', 'openai', 'new-api']);
    expect(AI_DEFAULT_MODELS.gemini.video).not.toBeNull();
    expect(AI_DEFAULT_MODELS.anthropic.video).toBeNull();
    expect(AI_DEFAULT_MODELS.openai.video).toBeNull();
    expect(AI_DEFAULT_MODELS['new-api']).toEqual({ text: 'gpt-4o-mini', video: null });
    for (const p of ['gemini', 'anthropic', 'openai'] as const) {
      expect(AI_PRICE_TABLE[AI_DEFAULT_MODELS[p].text], p).toBeDefined();
    }
  });

  it('names the receiving company in each notice', () => {
    expect(aiConsentNotice('gemini')).toContain('Google');
    expect(aiConsentNotice('anthropic')).toContain('Anthropic');
    expect(aiConsentNotice('openai')).toContain('OpenAI');
    expect(aiConsentNotice('new-api')).toContain('中轉站');
  });

  it('estimates CJK at ~1 token per character and other text at ~4 characters per token', () => {
    expect(estimateTokens('京都秋天')).toBe(4);
    expect(estimateTokens('abcdefgh')).toBe(2);
    expect(estimateTokens('京都 trip')).toBe(2 + 2);
    expect(estimateTokens('')).toBe(0);
  });

  it('prices per million tokens', () => {
    expect(costUsd({ input_per_mtok: 4, output_per_mtok: 20 }, 1_000_000, 500_000)).toBe(14);
  });

  it('validates keys and job input', () => {
    expect(SetAiKeyRequestSchema.safeParse({ api_key: 'short' }).success).toBe(false);
    expect(SetAiKeyRequestSchema.safeParse({ api_key: 'sk-has space-123' }).success).toBe(false);
    expect(SetAiKeyRequestSchema.safeParse({ api_key: 'sk-ok-1234567890' }).success).toBe(true);
    const job = CreateAiJobRequestSchema.parse({
      provider: 'gemini',
      action: 'rewrite',
      input: { prompt: 'x' },
    });
    expect(job.input.max_output_tokens).toBe(2048);
    expect(
      CreateAiJobRequestSchema.safeParse({
        provider: 'local',
        action: 'rewrite',
        input: { prompt: 'x' },
      }).success,
    ).toBe(false);
  });
});

describe('server text as codes (QC-043)', () => {
  const status = {
    provider: 'anthropic',
    name: 'Claude',
    company: 'Anthropic',
    key_configured: true,
    key_updated_at: null,
    text_model: 'claude-opus-5-5',
    video_model: null,
    notice: { version: 1, text: '…' },
    consent: null,
    ready: false,
  };

  it('names a notice template per provider; older services without one still parse', () => {
    expect(aiNoticeTemplate('gemini')).toEqual({
      template: 'cloud_provider',
      params: { name: 'Gemini', company: 'Google' },
    });
    expect(aiNoticeTemplate('new-api').template).toBe('relay');
    expect(AiProviderStatusSchema.parse(status).notice.template).toBeUndefined();
    const withTemplate = {
      ...status,
      notice: { ...status.notice, ...aiNoticeTemplate('anthropic') },
    };
    expect(AiProviderStatusSchema.parse(withTemplate).notice).toMatchObject({
      template: 'cloud_provider',
      params: { name: 'Claude', company: 'Anthropic' },
    });
    expect(() =>
      AiProviderStatusSchema.parse({ ...status, notice: { ...status.notice, template: 'other' } }),
    ).toThrow();
  });

  // QC-278: this is how the installed iPhone app (0.2.0, build 26) reads job lists and
  // conversations, so a new code would leave it without any of them. A new reason goes in
  // `error`, or in `error_detail`, next to a code the apps know.
  it('refuses a whole list over one failure code it does not know', () => {
    const job = (error_code: string) => ({
      id: '11111111-1111-4111-8111-111111111111',
      provider: 'openai',
      model: 'm',
      action: 'conversation',
      status: 'failed',
      work_id: null,
      source_revision: null,
      accepted_revision_id: null,
      attempts: 1,
      max_attempts: 1,
      usage: null,
      cost_usd: null,
      estimate: {
        provider: 'openai',
        model: 'm',
        input_tokens: 1,
        max_output_tokens: 1,
        max_cost_usd: null,
        price: null,
        estimated: true,
      },
      task: null,
      progress: null,
      result: null,
      error_code,
      error: '記憶或內容剛剛更新了，請重新送出。',
      error_detail: null,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
      started_at: null,
      finished_at: null,
    });
    const read = (code: string) =>
      ListAiJobsResponseSchema.safeParse({
        items: [job('timeout'), job(code)],
        total: 2,
        limit: 50,
        offset: 0,
      });
    expect(read('bad_request').error).toBeUndefined();
    const refused = read('context_changed');
    expect(refused.success).toBe(false);
    expect(refused.error?.issues.map((i) => i.path.join('.'))).toEqual(['items.1.error_code']);
  });

  it('adds the credential_changed failure code and backup failure reasons', () => {
    expect(AiFailureCodeSchema.options).toContain('credential_changed');
    expect(BackupFailureReasonSchema.options).toEqual([
      'disk_full',
      'permission_denied',
      'integrity_failed',
      'io_error',
      'unknown',
    ]);
    const list = {
      backups: [],
      retention_per_kind: 14,
      directory: '/tmp/b',
      last_daily_at: null,
      next_daily_at: '2026-11-21T00:00:00.000Z',
      last_error: 'EACCES: permission denied',
    };
    expect(ListBackupsResponseSchema.parse(list).last_error_reason).toBeUndefined();
    expect(
      ListBackupsResponseSchema.parse({ ...list, last_error_reason: 'permission_denied' })
        .last_error_reason,
    ).toBe('permission_denied');
    expect(() =>
      ListBackupsResponseSchema.parse({ ...list, last_error_reason: 'cosmic_rays' }),
    ).toThrow();
  });
});

describe('New API model list helpers (QC-054)', () => {
  it('classifies model ids conservatively', () => {
    const cases: [string, AiModelKind][] = [
      ['gpt-4o-mini', 'chat'],
      ['gpt-5.5', 'chat'],
      ['o3-mini', 'chat'],
      ['claude-sonnet-5-5', 'chat'],
      ['gemini-3.8-flash', 'chat'],
      ['deepseek-chat', 'chat'],
      ['qwen-max', 'chat'],
      ['openai/gpt-4o', 'chat'],
      ['gpt-image-2', 'image'],
      ['dall-e-3', 'image'],
      ['flux-1.1-pro', 'image'],
      ['gemini-2.5-flash-image', 'image'],
      ['tts-1', 'unknown'],
      ['whisper-1', 'unknown'],
      ['gpt-4o-mini-tts', 'unknown'],
      ['text-embedding-3-small', 'unknown'],
      ['gpt-4o-realtime-preview', 'unknown'],
      ['omni-moderation-latest', 'unknown'],
      ['my-relay-special', 'unknown'],
      ['o1x', 'unknown'],
    ];
    for (const [id, kind] of cases) expect([id, classifyModelKind(id)]).toEqual([id, kind]);
  });

  it('suggests a Base URL only when /v1 is missing or followed by more', () => {
    expect(suggestNewApiBaseUrl('https://relay.example')).toBe('https://relay.example/v1');
    expect(suggestNewApiBaseUrl(' https://relay.example/ ')).toBe('https://relay.example/v1');
    expect(suggestNewApiBaseUrl('https://relay.example:8443/api')).toBe(
      'https://relay.example:8443/api/v1',
    );
    expect(suggestNewApiBaseUrl('https://relay.example/v1/chat/completions')).toBe(
      'https://relay.example/v1',
    );
    expect(suggestNewApiBaseUrl('https://relay.example/v1')).toBeNull();
    expect(suggestNewApiBaseUrl('https://relay.example/v1/')).toBeNull();
    expect(suggestNewApiBaseUrl('http://relay.example')).toBeNull();
    expect(suggestNewApiBaseUrl('https://user:pw@relay.example')).toBeNull();
    expect(suggestNewApiBaseUrl('https://relay.example?x=1')).toBeNull();
    expect(suggestNewApiBaseUrl('not a url')).toBeNull();
    // Every suggestion passes the strict schema it was made for.
    const parsed = SetAiKeyRequestSchema.parse({
      api_key: 'sk-relay-fake-0123',
      base_url: suggestNewApiBaseUrl('https://relay.example/api'),
    });
    expect(parsed.base_url).toBe('https://relay.example/api/v1');
  });
});

describe('WeChat 3.35:1 dual-window master cover contracts', () => {
  it('sets wechat_mp master cover ratio to 3.35:1 while keeping legacy 2.35:1 valid', () => {
    expect(PLATFORM_COVER_RATIOS.wechat_mp).toBe('3.35:1');
    expect(AI_IMAGE_ASPECT_RATIOS).toContain('3.35:1');
    expect(AI_IMAGE_ASPECT_RATIOS).toContain('2.35:1');
    // Main display crop window for wechat_mp remains 2.35:1 (paired with 1:1 crop_square).
    expect(coverRatio('wechat_mp')).toBe(WECHAT_MAIN_COVER_RATIO);
    expect(coverRatio('wechat_mp')).toBe(2.35);
    expect(coverRatio('xiaohongshu')).toBe(0.75);

    const revId = '00000000-0000-4000-8000-000000000010';
    const jobId = '00000000-0000-4000-8000-000000000020';
    const workId = '00000000-0000-4000-8000-000000000030';
    for (const ratio of ['2.35:1', '3.35:1'] as const) {
      expect(
        AiImageRequestSchema.parse({
          provider: 'new-api',
          model: 'gpt-image-1',
          purpose: 'cover',
          aspect_ratio: ratio,
        }).aspect_ratio,
      ).toBe(ratio);
      const result = AiImageResultSchema.parse({
        type: 'image_generation',
        source_revision: revId,
        purpose: 'cover',
        aspect_ratio: ratio,
        candidates: [
          {
            index: 0,
            width: 1536,
            height: ratio === '3.35:1' ? 459 : 654,
            mime: 'image/jpeg',
            bytes: 12345,
            expired: false,
            url: null,
            expires_at: null,
          },
        ],
      });
      expect(result.aspect_ratio).toBe(ratio);
      const job = AiJobRecordSchema.parse({
        id: jobId,
        provider: 'new-api',
        model: 'gpt-image-1',
        action: 'image_generation',
        status: 'succeeded',
        work_id: workId,
        source_revision: revId,
        accepted_revision_id: null,
        attempts: 1,
        max_attempts: 1,
        usage: { input_tokens: 10, output_tokens: 0 },
        cost_usd: null,
        estimate: {
          provider: 'new-api',
          model: 'gpt-image-1',
          input_tokens: 10,
          max_output_tokens: 0,
          image_count: 1,
          max_cost_usd: null,
          price: null,
          estimated: true,
        },
        task: {
          type: 'image_generation',
          purpose: 'cover',
          aspect_ratio: ratio,
          n: 1,
          size: '1536x1024',
          prompt_id: 'builtin-wechat-cover',
          platform: 'wechat_mp',
        },
        progress: null,
        result: { text: '1 image(s)', json: result },
        error_code: null,
        error: null,
        error_detail: null,
        created_at: '2026-12-10T00:00:00.000Z',
        started_at: '2026-12-10T00:00:00.000Z',
        finished_at: '2026-12-10T00:00:01.000Z',
        updated_at: '2026-12-10T00:00:01.000Z',
      });
      expect(job.status).toBe('succeeded');
    }
  });

  it('places left 2.35:1 and right 1:1 crop boxes on ~3.35:1 master images', () => {
    expect(isWechatMasterCover(1536, 459)).toBe(true);
    expect(isWechatMasterCover(3350, 1000)).toBe(true);
    expect(isWechatMasterCover(1536, 654)).toBe(false);
    expect(isWechatMasterCover(1200, 800)).toBe(false);

    const exact = defaultWechatMasterCrops(3350, 1000);
    expect(CoverCropSchema.parse(exact.crop)).toEqual({ x: 0, y: 0, w: 0.7015, h: 1 });
    expect(CoverCropSchema.parse(exact.crop_square)).toEqual({ x: 0.7015, y: 0, w: 0.2985, h: 1 });

    const generated = defaultWechatMasterCrops(1536, 459);
    expect(CoverCropSchema.parse(generated.crop)).toEqual({ x: 0, y: 0, w: 0.7022, h: 1 });
    expect(CoverCropSchema.parse(generated.crop_square)).toEqual({
      x: 0.7012,
      y: 0,
      w: 0.2988,
      h: 1,
    });

    const assetId = '00000000-0000-4000-8000-000000000001';
    expect(withDefaultWechatMasterCrops({ asset_id: assetId }, 1536, 459)).toEqual({
      asset_id: assetId,
      ...generated,
    });
    expect(withDefaultWechatMasterCrops({ asset_id: assetId }, 1200, 800)).toEqual({
      asset_id: assetId,
    });

    const adapted = adaptToPlatform(
      'cover',
      {
        title: '',
        summary: null,
        tags: [],
        cover: { asset_id: assetId },
        coverSize: { width: 1536, height: 459 },
      },
      'wechat_mp',
    );
    expect(adapted.value).toEqual({ asset_id: assetId, ...generated });
  });
});

describe('AI filling contracts (QC-266)', () => {
  const field = {
    field: 'title',
    status: 'written',
    reason: null,
    revision: 1,
    error_code: null,
  };

  it('still reads a request and a result from before it', () => {
    expect(
      ExtractPublishDataRequestSchema.safeParse({ platform: 'douyin', provider: 'openai' }).success,
    ).toBe(true);
    const old = {
      type: 'platform_extract',
      platform: 'douyin',
      before_revision: 0,
      fields: [field],
      cover_choice: null,
    };
    expect(ExtractPublishDataResultSchema.parse(old)).toEqual(old);
  });

  it.each([
    ['another with two fields', { fields: ['title', 'tags'], another: true }],
    ['another on a cover', { fields: ['cover'], another: true }],
    ['optimize without a field', { instruction: 'optimize' }],
    ['another and optimize', { fields: ['title'], another: true, instruction: 'optimize' }],
    ['a target length for tags', { fields: ['tags'], instruction: 'shorten', target_chars: 5 }],
    ['only_empty and explicit', { fields: ['title'], only_empty: true, explicit: true }],
    ['platforms without the platform', { platforms: ['wechat_mp'] }],
    ['a platform twice', { platforms: ['douyin', 'douyin'] }],
    [
      'targets with platforms',
      { targets: [{ platform: 'douyin', fields: ['title'] }], platforms: ['douyin'] },
    ],
    ['targets without the platform', { targets: [{ platform: 'wechat_mp', fields: ['title'] }] }],
    ['no platform and no work field', { targets: [] }],
    ['work fields without the revision seen', { targets: [], work_fields: ['title'] }],
    ['a source text outside 縮短', { fields: ['title'], source_text: '一句建議' }],
    [
      'a source text for two platforms',
      {
        platforms: ['douyin', 'wechat_mp'],
        fields: ['title'],
        instruction: 'shorten',
        source_text: '一句建議',
      },
    ],
    ['a source text for tags', { fields: ['tags'], instruction: 'shorten', source_text: '標籤' }],
    ['an upload nobody agreed to', { analyze_video: {} }],
    ['an upload refused', { analyze_video: { upload_confirmed: false } }],
    [
      'the title alone and an analysis',
      { title_only: true, analyze_video: { upload_confirmed: true } },
    ],
  ])('refuses %s', (_name, extra) => {
    expect(
      ExtractPublishDataRequestSchema.safeParse({
        platform: 'douyin',
        provider: 'openai',
        ...extra,
      }).success,
    ).toBe(false);
  });

  it.each([
    [
      'other fields per platform',
      {
        targets: [
          { platform: 'xiaohongshu', fields: ['title'] },
          { platform: 'douyin', fields: ['summary', 'tags'] },
        ],
        only_empty: true,
      },
    ],
    [
      'only the work’s own text',
      {
        targets: [],
        work_fields: ['title', 'description'],
        base_revision: '00000000-0000-4000-8000-000000000001',
      },
    ],
    [
      'one of the work’s fields, improved',
      {
        targets: [],
        work_fields: ['description'],
        base_revision: '00000000-0000-4000-8000-000000000001',
        instruction: 'optimize',
      },
    ],
    [
      'a suggestion shortened into a field',
      {
        fields: ['title'],
        instruction: 'shorten',
        source_text: '一句太長的標題建議',
      },
    ],
    ['an analysis first', { analyze_video: { upload_confirmed: true, resolution: 'low' } }],
  ])('takes %s', (_name, extra) => {
    expect(
      ExtractPublishDataRequestSchema.safeParse({
        platform: 'douyin',
        provider: 'openai',
        ...extra,
      }).error,
    ).toBeUndefined();
  });

  it('allows extract on the body only with platforms', () => {
    const parse = (command: object) =>
      SendConversationMessageRequestSchema.safeParse({
        text: '',
        target: { kind: 'body', scope: 'full' },
        base_revision: '00000000-0000-4000-8000-000000000001',
        idempotency_key: 'a-long-enough-key',
        command,
      }).success;
    expect(parse({ name: 'extract' })).toBe(false);
    expect(parse({ name: 'extract', platforms: ['douyin'], only_empty: true })).toBe(true);
    expect(parse({ name: 'polish', platforms: ['douyin'] })).toBe(false);
  });
});

describe('Memory v3 S3 writing contracts (QC-280)', () => {
  const id = '00000000-0000-4000-8000-000000000001';

  it('accepts optional memory_mode on writing requests and memory marks on writing results', () => {
    expect(
      RewriteRequestSchema.parse({ provider: 'openai', mode: 'draft', memory_mode: 'off' })
        .memory_mode,
    ).toBe('off');
    expect(
      RewriteRequestSchema.parse({ provider: 'openai', mode: 'continue', memory_mode: 'normal' })
        .memory_mode,
    ).toBe('normal');
    expect(
      RewriteRequestSchema.safeParse({
        provider: 'openai',
        mode: 'polish',
        memory_mode: 'read_only',
      }).success,
    ).toBe(false);
    expect(
      PlatformSuggestionsRequestSchema.parse({ provider: 'openai', memory_mode: 'off' })
        .memory_mode,
    ).toBe('off');
    expect(
      ExtractPublishDataRequestSchema.parse({
        platform: 'xiaohongshu',
        provider: 'openai',
        memory_mode: 'off',
      }).memory_mode,
    ).toBe('off');

    const sent = [{ id, revision: '1', kind: 'memory' as const, title: '標題不超過 18 字' }];
    const unmet = [MemoryUnmetSchema.parse({ content: '標題最多 18 字', actual: 21, limit: 18 })];

    expect(
      RewriteResultSchema.parse({
        type: 'rewrite',
        source_revision: id,
        text: '改寫後',
        range: { start: 0, end: 3 },
        full_markdown: '改寫後',
        memory_sent: sent,
        memory_unmet: unmet,
        memory_omitted: 2,
      }).memory_omitted,
    ).toBe(2);

    expect(
      PlatformSuggestionsResultSchema.parse({
        type: 'platform_suggestions',
        platforms: [
          {
            platform: 'xiaohongshu',
            titles: [
              {
                text: '這是一個超過十八個字的小紅書標題候選範例',
                warnings: [],
                memory_unmet: unmet,
              },
            ],
          },
        ],
        memory_sent: sent,
        memory_unmet: unmet,
        memory_omitted: 0,
      }).memory_sent,
    ).toEqual(sent);

    expect(
      ExtractPublishDataResultSchema.parse({
        type: 'platform_extract',
        platform: 'xiaohongshu',
        before_revision: 0,
        fields: [
          {
            field: 'title',
            status: 'written',
            reason: null,
            revision: 1,
            error_code: null,
            memory_unmet: unmet,
          },
        ],
        cover_choice: null,
        memory_sent: sent,
        memory_unmet: unmet,
        memory_omitted: 1,
      }).fields[0]?.memory_unmet,
    ).toEqual(unmet);
  });

  it('validates MemoryRuleSchema, MemoryItemSchema.rules and MemoryStateSchema.failed', () => {
    const rule = MemoryRuleSchema.parse({
      alias: 'M1',
      platform: 'xiaohongshu',
      field: 'title',
      scope: 'personal',
      date: '2026-12-01',
      kind: 'max',
      value: 18,
    });
    const item = MemoryItemSchema.parse({
      id,
      revision: 1,
      scope: 'personal',
      scope_id: null,
      content: '小紅書標題控制在 18 字以內',
      kind: 'constraint',
      basis: 'explicit',
      status: 'active',
      valid_from: '2026-12-01T00:00:00.000Z',
      valid_until: null,
      sources: [],
      rules: [rule],
    });
    expect(item.rules).toEqual([rule]);
    expect(
      MemoryStateSchema.parse({
        items: [item],
        views: [],
        policies: [],
        pending: 0,
        failed: 2,
        background: false,
        backfill: false,
        quarantined: false,
        usage: { runs: 0, elapsed_ms: 0, cost: 0 },
      }).failed,
    ).toBe(2);
  });
});
