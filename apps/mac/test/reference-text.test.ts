import { describe, expect, it } from 'vitest';
import { referenceText } from '../src/renderer/reference-text.js';

describe('referenceText', () => {
  it('names what is missing and what is new, pictures by their file name', () => {
    expect(
      referenceText({
        missing: ['assets/2026/a.png', 'https://example.com/x'],
        added: ['mailto:me@example.com'],
      }),
    ).toBe(
      '少了圖片或檔案：a.png；少了連結：https://example.com/x；多了連結：mailto:me@example.com',
    );
  });

  it('names three and counts the rest', () => {
    expect(
      referenceText({ missing: ['a.png', 'b.png', 'c.png', 'd.png', 'e.png'], added: [] }),
    ).toBe('少了圖片或檔案：a.png、b.png、c.png 等 5 個');
  });
});
