import { describe, expect, it } from 'vitest';
import { endUnitTurn, startNextRound } from '../src/core/turnOrder';
import { resolveDamage } from '../src/core/combat';
import { makeState, makeUnit } from './helpers';

const ROWS = ['......', '......', '......'];

describe('turnOrder 速度序位', () => {
  it('輪開始依速度由高到低排序', () => {
    const slow = makeUnit('A', { x: 0, y: 0 }, { speed: 20 }, '慢');
    const fast = makeUnit('B', { x: 5, y: 0 }, { speed: 40 }, '快');
    const mid = makeUnit('A', { x: 0, y: 2 }, { speed: 30 }, '中');
    const state = makeState(ROWS, [slow, fast, mid]);

    startNextRound(state);
    expect(state.round).toBe(1);
    expect(state.turnQueue.toArray(state)).toEqual([fast.id, mid.id, slow.id]);
  });

  it('速度個位數作為同速裁決', () => {
    const a = makeUnit('A', { x: 0, y: 0 }, { speed: 31 }, '甲');
    const b = makeUnit('B', { x: 5, y: 0 }, { speed: 33 }, '乙');
    const state = makeState(ROWS, [a, b]);

    startNextRound(state);
    expect(state.turnQueue.toArray(state)).toEqual([b.id, a.id]);
  });

  it('endUnitTurn 前進佇列；佇列耗盡自動開下一輪', () => {
    const fast = makeUnit('A', { x: 0, y: 0 }, { speed: 40 }, '快');
    const slow = makeUnit('B', { x: 5, y: 0 }, { speed: 20 }, '慢');
    const state = makeState(ROWS, [fast, slow]);

    startNextRound(state);
    expect(state.turnQueue.currentUnitId()).toBe(fast.id);
    endUnitTurn(state);
    expect(state.turnQueue.currentUnitId()).toBe(slow.id);
    endUnitTurn(state); // 佇列耗盡 → 第 2 輪
    expect(state.round).toBe(2);
    expect(state.turnQueue.currentUnitId()).toBe(fast.id);
  });

  it('回合開始重置護盾並回復能量', () => {
    const u = makeUnit('A', { x: 0, y: 0 }); // pDef 15, mDef 8
    u.energy = 50;
    const state = makeState(ROWS, [u]);

    startNextRound(state);
    expect(u.pShield).toBe(15);
    expect(u.mShield).toBe(8);
    expect(u.energy).toBe(60); // +energyRegenPerTurn(10)
  });

  it('陣亡單位自本輪剩餘順序移除', () => {
    const fast = makeUnit('A', { x: 0, y: 0 }, { speed: 40 }, '快');
    const victim = makeUnit('B', { x: 5, y: 0 }, { speed: 20, maxHp: 10, pDef: 0, mDef: 0 }, '弱');
    victim.hp = 10;
    const state = makeState(ROWS, [fast, victim]);

    startNextRound(state);
    resolveDamage(state, { source: fast, target: victim, kind: 'true', amount: 99 });
    expect(state.turnQueue.toArray(state)).toEqual([fast.id]);
    endUnitTurn(state); // 直接進入第 2 輪，且陣亡者不再入列
    expect(state.round).toBe(2);
    expect(state.turnQueue.toArray(state)).toEqual([fast.id]);
  });

  it('輪內速度改變時，尚未行動者即時重排', () => {
    const a = makeUnit('A', { x: 0, y: 0 }, { speed: 40 }, '甲');
    const b = makeUnit('B', { x: 5, y: 0 }, { speed: 30 }, '乙');
    const c = makeUnit('A', { x: 0, y: 2 }, { speed: 25 }, '丙');
    const state = makeState(ROWS, [a, b, c]);

    startNextRound(state);
    expect(state.turnQueue.toArray(state)).toEqual([a.id, b.id, c.id]);
    state.map.tiles[2][0].terrainId = 'ice'; // 丙腳下結冰：25 → 35，超過乙的 30
    expect(state.turnQueue.toArray(state)).toEqual([a.id, c.id, b.id]);
    endUnitTurn(state);
    expect(state.turnQueue.currentUnitId()).toBe(c.id);
  });
});

describe('同速裁決', () => {
  it('兩方同速時單數輪藍方先、偶數輪紅方先；同一方的同速角色維持原本順序', () => {
    const a1 = makeUnit('A', { x: 0, y: 0 }, { speed: 30 }, '藍一');
    const a2 = makeUnit('A', { x: 0, y: 2 }, { speed: 30 }, '藍二');
    const b1 = makeUnit('B', { x: 5, y: 0 }, { speed: 30 }, '紅一');
    // 紅方的角色排在單位清單前面，也不影響單數輪藍方先
    const state = makeState(ROWS, [b1, a1, a2]);

    startNextRound(state);
    expect(state.turnQueue.toArray(state)).toEqual([a1.id, a2.id, b1.id]);
    while (state.round === 1) endUnitTurn(state);
    expect(state.turnQueue.toArray(state)).toEqual([b1.id, a1.id, a2.id]);
    while (state.round === 2) endUnitTurn(state);
    expect(state.turnQueue.toArray(state)).toEqual([a1.id, a2.id, b1.id]);
  });
});
