import { describe, expect, it } from 'vitest';
import {
  arrayMove,
  closestCenter,
  pointerWithin,
  sortShift,
  transformCss,
  translateCss,
  type DropTarget,
} from '../src/renderer/drag.js';

/* QC-124: the App's drag on UI SDK's bindDrag; these are the parts that decide where things go. */

const box = (left: number, top: number, width = 100, height = 40) => ({ left, top, width, height });
const target = (id: string, rect: ReturnType<typeof box>): DropTarget => ({
  id,
  data: { current: null },
  rect,
});

describe('arrayMove', () => {
  it('moves one item and keeps the rest in order', () => {
    expect(arrayMove(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(arrayMove(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c']);
  });
});

describe('collision', () => {
  const targets = [target('a', box(0, 0)), target('b', box(0, 50)), target('c', box(0, 100))];
  it('closestCenter picks the target nearest the dragged box', () => {
    const hit = closestCenter({
      active: { id: 'x', data: { current: null } },
      rect: box(0, 60),
      pointer: { x: 0, y: 0 },
      targets,
    });
    expect(hit?.id).toBe('b');
  });
  it('pointerWithin picks the smallest target under the pointer, or none', () => {
    const inner = target('inner', box(10, 50, 20, 20));
    const at = (x: number, y: number) =>
      pointerWithin({
        active: { id: 'x', data: { current: null } },
        rect: box(0, 0),
        pointer: { x, y },
        targets: [...targets, inner],
      })?.id ?? null;
    expect(at(15, 55)).toBe('inner');
    expect(at(90, 55)).toBe('b');
    expect(at(300, 300)).toBeNull();
  });
});

describe('sortShift: items make room as dnd-kit did', () => {
  const ids = ['a', 'b', 'c', 'd'];
  // A column of 40 px rows with 10 px gaps.
  const rows = new Map(ids.map((id, i) => [id, box(0, i * 50)]));
  it('vertical: dragging a down over c moves b and c up, and a to c’s place', () => {
    expect(sortShift('vertical', ids, rows, 'a', 'c', 'b')).toEqual({ x: 0, y: -50 });
    expect(sortShift('vertical', ids, rows, 'a', 'c', 'c')).toEqual({ x: 0, y: -50 });
    expect(sortShift('vertical', ids, rows, 'a', 'c', 'd')).toEqual({ x: 0, y: 0 });
    expect(sortShift('vertical', ids, rows, 'a', 'c', 'a')).toEqual({ x: 0, y: 100 });
  });
  it('vertical: dragging d up over b moves b and c down', () => {
    expect(sortShift('vertical', ids, rows, 'd', 'b', 'b')).toEqual({ x: 0, y: 50 });
    expect(sortShift('vertical', ids, rows, 'd', 'b', 'c')).toEqual({ x: 0, y: 50 });
    expect(sortShift('vertical', ids, rows, 'd', 'b', 'a')).toEqual({ x: 0, y: 0 });
    expect(sortShift('vertical', ids, rows, 'd', 'b', 'd')).toEqual({ x: 0, y: -100 });
  });
  it('horizontal: tabs of different widths move by the dragged tab’s width', () => {
    const tabs = new Map([
      ['a', box(0, 0, 80)],
      ['b', box(84, 0, 120)],
      ['c', box(208, 0, 60)],
    ]);
    expect(sortShift('horizontal', ['a', 'b', 'c'], tabs, 'a', 'c', 'b')).toEqual({ x: -84, y: 0 });
    expect(sortShift('horizontal', ['a', 'b', 'c'], tabs, 'a', 'c', 'a')).toEqual({ x: 188, y: 0 });
  });
  it('rect: a grid moves each tile to the place it takes in the new order', () => {
    const grid = new Map([
      ['a', box(0, 0)],
      ['b', box(110, 0)],
      ['c', box(0, 50)],
    ]);
    expect(sortShift('rect', ['a', 'b', 'c'], grid, 'a', 'c', 'b')).toEqual({ x: -110, y: 0 });
    expect(sortShift('rect', ['a', 'b', 'c'], grid, 'a', 'c', 'c')).toEqual({ x: 110, y: -50 });
    expect(sortShift('rect', ['a', 'b', 'c'], grid, 'a', 'c', 'a')).toEqual({ x: 0, y: 50 });
  });
  it('nothing moves when the drag is over itself or over something not in the list', () => {
    expect(sortShift('vertical', ids, rows, 'a', 'a', 'b')).toEqual({ x: 0, y: 0 });
    expect(sortShift('vertical', ids, rows, 'a', 'zz', 'b')).toEqual({ x: 0, y: 0 });
  });
});

describe('transform strings', () => {
  it('writes them as dnd-kit did', () => {
    expect(transformCss({ x: 10, y: 20, scaleX: 0.6, scaleY: 0.6 })).toBe(
      'translate3d(10px, 20px, 0) scaleX(0.6) scaleY(0.6)',
    );
    expect(translateCss({ x: 10, y: 20, scaleX: 1, scaleY: 1 })).toBe('translate3d(10px, 20px, 0)');
    expect(transformCss(null)).toBeUndefined();
  });
});
