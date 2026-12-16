import type { ExtractPublishDataResult } from '@qiu-creator/contracts';
import { describe, expect, it } from 'vitest';
import { extractedLine, targetLabel } from '../src/conversation/conversation-prompts.js';

/** QC-268: a status line calls a platform's field what the app does there. */
describe('the name of a platform’s text field in a reply', () => {
  it('is 摘要 on 公眾號 only', () => {
    const label = (platform: 'wechat_mp' | 'douyin' | 'wechat_channels') =>
      targetLabel({ kind: 'variant', platform, field: 'summary' }, 'zh-Hant');
    expect(label('wechat_mp')).toMatch(/摘要$/);
    expect(label('douyin')).toMatch(/描述$/);
    expect(label('wechat_channels')).toMatch(/描述$/);
  });

  it('also when a fill names its platform once for every field', () => {
    const line = (platform: 'wechat_mp' | 'douyin') =>
      extractedLine(
        {
          type: 'publish_data',
          platform,
          fields: [
            { field: 'summary', status: 'written', reason: null, revision: 2, error_code: null },
          ],
        } as unknown as ExtractPublishDataResult,
        'zh-Hant',
      );
    expect(line('wechat_mp')).toContain('摘要');
    expect(line('douyin')).toContain('描述');
  });
});
