import { describe, expect, it } from 'vitest';
import { gridStep } from '../src/renderer/drawer-grid.js';

/* QC-124: the asset drawer's tiles, two to a row, on UI SDK's roving focus. */

describe('gridStep', () => {
  const keys = ['a', 'b', 'c', 'd', 'e'];
  it('← → move by one, ↑ ↓ by a row, and stop at the ends', () => {
    expect(gridStep(keys, 'b', 'ArrowRight', 2)).toBe('c');
    expect(gridStep(keys, 'b', 'ArrowLeft', 2)).toBe('a');
    expect(gridStep(keys, 'a', 'ArrowDown', 2)).toBe('c');
    expect(gridStep(keys, 'd', 'ArrowUp', 2)).toBe('b');
    expect(gridStep(keys, 'a', 'ArrowLeft', 2)).toBe('a');
    expect(gridStep(keys, 'd', 'ArrowDown', 2)).toBe('e');
  });
  it('Home and End go to the first and last tile; other keys are left alone', () => {
    expect(gridStep(keys, 'c', 'Home', 2)).toBe('a');
    expect(gridStep(keys, 'c', 'End', 2)).toBe('e');
    expect(gridStep(keys, 'c', 'Enter', 2)).toBeUndefined();
    expect(gridStep(keys, 'zz', 'ArrowRight', 2)).toBeUndefined();
  });
});
