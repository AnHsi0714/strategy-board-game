import { describe, expect, it } from 'vitest';
import { chebyshev, inBounds, manhattan, neighbors, oppositeDir, posKey, parseKey, stepDir } from '../src/core/grid';

describe('grid', () => {
  it('曼哈頓距離（菱形）', () => {
    expect(manhattan({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(7);
    expect(manhattan({ x: 2, y: 2 }, { x: 2, y: 2 })).toBe(0);
  });

  it('柴比雪夫距離（方形）', () => {
    expect(chebyshev({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(4);
    expect(chebyshev({ x: 0, y: 0 }, { x: -2, y: 1 })).toBe(2);
  });

  it('posKey 與 parseKey 互逆', () => {
    expect(parseKey(posKey({ x: 5, y: 9 }))).toEqual({ x: 5, y: 9 });
  });

  it('角落只有兩個鄰格', () => {
    expect(neighbors({ x: 0, y: 0 }, 10, 10)).toHaveLength(2);
    expect(neighbors({ x: 5, y: 5 }, 10, 10)).toHaveLength(4);
  });

  it('inBounds 邊界判定', () => {
    expect(inBounds({ x: 0, y: 0 }, 10, 10)).toBe(true);
    expect(inBounds({ x: 9, y: 9 }, 10, 10)).toBe(true);
    expect(inBounds({ x: 10, y: 9 }, 10, 10)).toBe(false);
    expect(inBounds({ x: -1, y: 0 }, 10, 10)).toBe(false);
  });

  it('stepDir 與 oppositeDir', () => {
    expect(stepDir({ x: 3, y: 3 }, { x: 3, y: 2 })).toBe('N');
    expect(stepDir({ x: 3, y: 3 }, { x: 4, y: 3 })).toBe('E');
    expect(stepDir({ x: 3, y: 3 }, { x: 5, y: 3 })).toBeNull();
    expect(oppositeDir('N')).toBe('S');
  });
});
