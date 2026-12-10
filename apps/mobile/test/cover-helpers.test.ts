import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AI_IMAGE_COUNT_OPTIONS,
  AI_IMAGE_STYLE_CHIPS,
  aspectRatioToNumber,
  buildDefaultCoverPrompt,
  coverAspectRatioLabel,
  defaultAspectRatioForPlatform,
  isWechatCoverSafeArea,
  MOBILE_PLATFORM_COVER_RATIOS,
  STUDIO_ASPECT_RATIO_PRESETS,
} from '../src/lib/coverHelpers.ts';

void describe('defaultAspectRatioForPlatform', async () => {
  await it('maps each platform to its expected mobile cover aspect ratio', () => {
    assert.equal(defaultAspectRatioForPlatform('wechat_mp'), '3.35:1');
    assert.equal(defaultAspectRatioForPlatform('xiaohongshu'), '3:4');
    assert.equal(defaultAspectRatioForPlatform('douyin'), '9:16');
    assert.equal(defaultAspectRatioForPlatform('wechat_channels'), '9:16');
    assert.equal(defaultAspectRatioForPlatform(undefined), '1:1');
    assert.equal(MOBILE_PLATFORM_COVER_RATIOS.wechat_mp, '3.35:1');
  });
});

void describe('coverAspectRatioLabel & STUDIO_ASPECT_RATIO_PRESETS', async () => {
  await it('returns readable Traditional Chinese labels for studio and extra ratios', () => {
    assert.equal(coverAspectRatioLabel('3.35:1'), '3.35:1 公眾號封面');
    assert.equal(coverAspectRatioLabel('2.35:1'), '2.35:1 公眾號封面');
    assert.equal(coverAspectRatioLabel('3:4'), '3:4 小紅書');
    assert.equal(coverAspectRatioLabel('16:9'), '16:9 橫圖');
    assert.equal(coverAspectRatioLabel('1:1'), '1:1 方圖');
    assert.equal(coverAspectRatioLabel('9:16'), '9:16 豎圖');
    assert.equal(coverAspectRatioLabel('6:7'), '6:7 視頻號');
  });

  await it('exposes all 5 studio presets with 3.35:1 marked as WeChat dual-window master', () => {
    assert.deepEqual(
      STUDIO_ASPECT_RATIO_PRESETS.map((p) => p.ratio),
      ['3.35:1', '3:4', '16:9', '1:1', '9:16'],
    );
    const wechat = STUDIO_ASPECT_RATIO_PRESETS[0];
    assert.ok(wechat !== undefined);
    assert.equal(wechat.wechatSafeArea, true);
    assert.equal(
      STUDIO_ASPECT_RATIO_PRESETS.slice(1).every((p) => !p.wechatSafeArea),
      true,
    );
  });

  await it('exposes expected style chips and count options', () => {
    assert.deepEqual(AI_IMAGE_STYLE_CHIPS, ['簡約雜誌', '攝影寫實', '扁平插畫', '3D 質感']);
    assert.deepEqual(AI_IMAGE_COUNT_OPTIONS, [1, 2, 4]);
  });
});

void describe('isWechatCoverSafeArea & aspectRatioToNumber', async () => {
  await it('detects when WeChat dual-window cover guidelines apply (3.35:1 and legacy 2.35:1)', () => {
    assert.equal(isWechatCoverSafeArea('3.35:1'), true);
    assert.equal(isWechatCoverSafeArea('2.35:1'), true);
    assert.equal(isWechatCoverSafeArea('1:1', 'wechat_mp'), true);
    assert.equal(isWechatCoverSafeArea('3:4', 'xiaohongshu'), false);
    assert.equal(isWechatCoverSafeArea('9:16', 'douyin'), false);
  });

  await it('computes accurate numeric ratios for layout styles including legacy 2.35:1', () => {
    assert.equal(aspectRatioToNumber('3.35:1'), 3.35);
    assert.equal(aspectRatioToNumber('2.35:1'), 2.35);
    assert.equal(aspectRatioToNumber('3:4'), 0.75);
    assert.equal(aspectRatioToNumber('1:1'), 1);
    assert.ok(Math.abs(aspectRatioToNumber('16:9') - 16 / 9) < 1e-6);
    assert.ok(Math.abs(aspectRatioToNumber('9:16') - 9 / 16) < 1e-6);
  });
});

void describe('buildDefaultCoverPrompt', async () => {
  await it('builds a clean prompt from title, summary, and platform', () => {
    const prompt = buildDefaultCoverPrompt({
      title: '  Mac 創作工作台設計筆記  ',
      summary: '記錄如何用本地優先架構\n串連四個內容平台。',
      platform: 'wechat_mp',
    });
    assert.equal(
      prompt,
      '微信公眾號封面主視覺，主題：《Mac 創作工作台設計筆記》，核心內容：記錄如何用本地優先架構 串連四個內容平台。',
    );
  });

  await it('omits missing parts and returns empty string when both title and summary are blank', () => {
    assert.equal(buildDefaultCoverPrompt({ title: '   ', summary: '\n\t' }), '');
    assert.equal(
      buildDefaultCoverPrompt({ title: '小紅書攝影技巧', platform: 'xiaohongshu' }),
      '小紅書封面主視覺，主題：《小紅書攝影技巧》',
    );
    assert.equal(
      buildDefaultCoverPrompt({ summary: '只有一段摘要文字' }),
      '核心內容：只有一段摘要文字',
    );
  });

  await it('truncates overly long summaries at 120 characters with ellipsis', () => {
    const longSummary = '字'.repeat(150);
    const prompt = buildDefaultCoverPrompt({ summary: longSummary });
    assert.equal(prompt, `核心內容：${'字'.repeat(120)}…`);
  });
});
