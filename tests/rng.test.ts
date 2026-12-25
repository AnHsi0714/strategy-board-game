import { describe, expect, it } from 'vitest';
import { Rng } from '../src/core/rng';

describe('rng', () => {
  it('相同種子產生相同序列（測試可重現）', () => {
    const a = new Rng(123);
    const b = new Rng(123);
    for (let i = 0; i < 20; i++) expect(a.next()).toBe(b.next());
  });

  it('不同種子產生不同序列', () => {
    const a = new Rng(1);
    const b = new Rng(2);
    const seqA = Array.from({ length: 5 }, () => a.next());
    const seqB = Array.from({ length: 5 }, () => b.next());
    expect(seqA).not.toEqual(seqB);
  });

  it('int 落在閉區間內', () => {
    const rng = new Rng(7);
    for (let i = 0; i < 100; i++) {
      const v = rng.int(2, 5);
      expect(v).toBeGreaterThanOrEqual(2);
      expect(v).toBeLessThanOrEqual(5);
      expect(Number.isInteger(v)).toBe(true);
    }
  });
});
