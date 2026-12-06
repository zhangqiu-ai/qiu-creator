// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { PLATFORM_ART, PLATFORM_IDS, PlatformIcon } from '../src/index.js';
import { CHANNELS_GLYPH } from '../src/channels.js';
import { TIKTOK_PATH, WECHAT_PATH, XIAOHONGSHU_PATH } from '../src/glyphs.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function render(node: React.ReactNode): HTMLElement {
  const el = document.createElement('div');
  const root = createRoot(el);
  act(() => {
    root.render(node);
  });
  return el;
}

const svgFile = (name: string): string =>
  readFileSync(resolve(process.cwd(), `src/svg/${name}.svg`), 'utf8');

describe('PlatformIcon', () => {
  it('draws all four platforms, each with its own colour', () => {
    const colours = new Set<string>();
    for (const id of PLATFORM_IDS) {
      const el = render(<PlatformIcon platform={id} size={16} />);
      const icon = el.querySelector(`[data-platform-icon="${id}"]`);
      expect(icon, id).not.toBeNull();
      expect(icon?.querySelector('svg path')).not.toBeNull();
      colours.add(PLATFORM_ART[id].color);
    }
    expect(colours.size).toBe(4);
  });

  it('is decoration beside a name and an image with an accessible name when alone', () => {
    const beside = render(<PlatformIcon platform="douyin" />).firstElementChild;
    expect(beside?.getAttribute('aria-hidden')).toBe('true');
    expect(beside?.getAttribute('role')).toBeNull();
    const alone = render(<PlatformIcon platform="douyin" label="抖音" />).firstElementChild;
    expect(alone?.getAttribute('role')).toBe('img');
    expect(alone?.getAttribute('aria-label')).toBe('抖音');
    expect(alone?.getAttribute('aria-hidden')).toBeNull();
  });

  it('falls back to a neutral tile for an unknown platform', () => {
    const el = render(<PlatformIcon platform="mastodon" label="?" />);
    const icon = el.querySelector('[data-platform-icon]');
    expect(icon?.getAttribute('data-platform-icon')).toBe('unknown');
    expect(icon?.querySelector('rect')?.getAttribute('fill')).toBe('#8A8F98');
  });

  it('draws a state dot only when asked, with its own mark per state', () => {
    expect(render(<PlatformIcon platform="wechat_mp" />).querySelector('.pi__dot')).toBeNull();
    const ok = render(<PlatformIcon platform="wechat_mp" status="ok" />);
    const warn = render(<PlatformIcon platform="wechat_mp" status="warn" />);
    expect(ok.querySelector('.pi__dot')?.getAttribute('data-status')).toBe('ok');
    expect(warn.querySelector('.pi__dot')?.getAttribute('data-status')).toBe('warn');
    expect(ok.querySelector('.pi__dot path')?.getAttribute('d')).not.toBe(
      warn.querySelector('.pi__dot path')?.getAttribute('d'),
    );
  });

  it('marks none of the four platforms as a stand-in once 視頻號 uses its own glyph (QC-200)', () => {
    for (const id of PLATFORM_IDS) {
      expect(PLATFORM_ART[id].standIn, id).toBe(false);
      const el = render(<PlatformIcon platform={id} />);
      expect(el.querySelector('[data-stand-in]'), id).toBeNull();
    }
  });
});

describe('glyph sources', () => {
  it('keeps the outlines equal to the pinned Simple Icons 16.39.0 and Remix Icon 4.6.0 files', () => {
    const d = (name: string): string | undefined => / d="([^"]+)"/.exec(svgFile(name))?.[1];
    expect(XIAOHONGSHU_PATH).toBe(d('xiaohongshu'));
    expect(WECHAT_PATH).toBe(d('wechat'));
    expect(TIKTOK_PATH).toBe(d('tiktok'));
    expect(CHANNELS_GLYPH.path).toBe(d('wechat-channels'));
  });

  it('keeps the original files byte-for-byte (SHA-256 from the release)', () => {
    const sha = (name: string): string => createHash('sha256').update(svgFile(name)).digest('hex');
    expect(sha('xiaohongshu')).toBe(
      '847cacc807f5c236031a7477381daa67fd829d89f3f80c16a547ff2efe050794',
    );
    expect(sha('wechat')).toBe('74b48b3d315337ce79cb644933b5f975e19996f564fcc4138ed67d45674c43ca');
    expect(sha('tiktok')).toBe('6f54ac8d325faacea8935bdc44cbed60206a6b408641799e5fea1cba7c1a0af7');
    expect(sha('wechat-channels')).toBe(
      'c1a3ec376f8a7fb039cb4a13f1d9caf9eb09e1f26a195bd71ea10462029a0335',
    );
  });
});
