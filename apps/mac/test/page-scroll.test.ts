import { describe, expect, it } from 'vitest';
import { isScrolled } from '../src/renderer/PageScroll.js';

/* QC-122: the line at a fixed header's foot shows once content is under the header. */

describe('isScrolled', () => {
  it('is false at the top, true once content has moved under the header', () => {
    expect(isScrolled(0)).toBe(false);
    // Sub-pixel scroll positions (zoom, trackpads) at the top still count as the top.
    expect(isScrolled(0.4)).toBe(false);
    expect(isScrolled(1)).toBe(true);
    expect(isScrolled(2400)).toBe(true);
  });
});
