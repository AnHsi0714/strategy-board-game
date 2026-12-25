import { describe, expect, it } from 'vitest';
import { basicAttack, resetTurnShields, resolveDamage } from '../src/core/combat';
import { makeState, makeUnit } from './helpers';

const ROWS = ['.....', '.....', '.....'];

describe('combat 護盾池結算', () => {
  it('物理傷害先扣物盾，溢出扣血；魔盾不受影響', () => {
    const target = makeUnit('B', { x: 2, y: 1 });
    const state = makeState(ROWS, [target]);
    resetTurnShields(state, target); // pShield=15, mShield=8

    const result = resolveDamage(state, { target, kind: 'physical', amount: 20 });
    expect(result.shieldAbsorbed).toBe(15);
    expect(result.hpDamage).toBe(5);
    expect(target.hp).toBe(95);
    expect(target.pShield).toBe(0);
    expect(target.mShield).toBe(8);
  });

  it('魔法傷害只扣魔盾', () => {
    const target = makeUnit('B', { x: 2, y: 1 });
    const state = makeState(ROWS, [target]);
    resetTurnShields(state, target);

    const result = resolveDamage(state, { target, kind: 'magic', amount: 5 });
    expect(result.shieldAbsorbed).toBe(5);
    expect(result.hpDamage).toBe(0);
    expect(target.hp).toBe(100);
    expect(target.mShield).toBe(3);
    expect(target.pShield).toBe(15);
  });

  it('真實傷害無視護盾直接扣血', () => {
    const target = makeUnit('B', { x: 2, y: 1 });
    const state = makeState(ROWS, [target]);
    resetTurnShields(state, target);

    const result = resolveDamage(state, { target, kind: 'true', amount: 12 });
    expect(result.shieldAbsorbed).toBe(0);
    expect(result.hpDamage).toBe(12);
    expect(target.pShield).toBe(15);
    expect(target.mShield).toBe(8);
  });

  it('beforeDamage 事件可修改傷害量與攔截', () => {
    const target = makeUnit('B', { x: 2, y: 1 });
    const state = makeState(ROWS, [target]);
    state.events.on('beforeDamage', (ev) => {
      ev.amount -= 10; // 模擬減傷被動
    });
    const result = resolveDamage(state, { target, kind: 'true', amount: 15 });
    expect(result.hpDamage).toBe(5);

    state.events.on('beforeDamage', (ev) => {
      ev.cancelled = true; // 模擬無敵狀態
    });
    const blocked = resolveDamage(state, { target, kind: 'true', amount: 99 });
    expect(blocked.cancelled).toBe(true);
    expect(target.hp).toBe(95);
  });

  it('致死傷害觸發 unitKilled 並從順序佇列移除', () => {
    const attacker = makeUnit('A', { x: 1, y: 1 });
    const target = makeUnit('B', { x: 2, y: 1 }, { maxHp: 10, pDef: 0, mDef: 0 });
    target.hp = 10;
    const state = makeState(ROWS, [attacker, target]);
    let killedId: string | null = null;
    state.events.on('unitKilled', (ev) => {
      killedId = ev.unit.id;
    });

    const result = resolveDamage(state, { source: attacker, target, kind: 'true', amount: 50 });
    expect(result.killed).toBe(true);
    expect(target.hp).toBe(0);
    expect(killedId).toBe(target.id);
  });

  it('普攻同時造成物理與魔法兩段傷害', () => {
    const attacker = makeUnit('A', { x: 1, y: 1 }); // pAtk 20, mAtk 10
    const target = makeUnit('B', { x: 2, y: 1 });
    const state = makeState(ROWS, [attacker, target]);
    resetTurnShields(state, target); // 15 / 8

    basicAttack(state, attacker, target);
    // 物理 20：物盾抵 15、血 −5；魔法 10：魔盾抵 8、血 −2
    expect(target.hp).toBe(93);
    expect(target.pShield).toBe(0);
    expect(target.mShield).toBe(0);
  });
});
