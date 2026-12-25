import { describe, expect, it } from 'vitest';
import unitsJson from '../src/data/units.json';
import { executeCommand, type Command } from '../src/core/commands';
import { resolveDamage } from '../src/core/combat';
import type { Pos } from '../src/core/grid';
import type { GameState } from '../src/core/state';
import { endUnitTurn, startNextRound } from '../src/core/turnOrder';
import { createUnit, effectiveStats, type PlayerId, type Unit } from '../src/core/unit';
import { createSkillInstance, type LeaderEffectDef } from '../src/core/skills/defs';
import { applyEffect } from '../src/core/skills/effects';
import { registerPassives } from '../src/core/skills/passives';
import { canSee, canSeeUnit } from '../src/core/vision';
import { BASE_STATS, makeState, makeUnit } from './helpers';

const OPEN = Array<string>(9).fill('.........');

function witch(owner: PlayerId, pos: Pos): Unit {
  const tpl = unitsJson.find((u) => u.id === 'nightWitch');
  if (!tpl) throw new Error('缺少夜霜巫師');
  return createUnit({
    owner,
    pos,
    name: tpl.name,
    races: tpl.races,
    base: tpl.stats,
    skills: tpl.skillIds.map(createSkillInstance),
    passiveIds: tpl.passiveIds,
    attackCost: tpl.attackCost,
    energyRegen: tpl.energyRegen,
    leaderEffect: tpl.leaderEffect as LeaderEffectDef,
  });
}

/** 魔防 0 的慢速敵人，魔法傷害直接扣血 */
const foeAt = (pos: Pos, overrides = {}) => makeUnit('B', pos, { speed: 20, mDef: 0, pDef: 0, ...overrides });

function start(units: Unit[], rows = OPEN): GameState {
  const state = makeState(rows, units);
  registerPassives(state);
  startNextRound(state);
  return state;
}

function run(state: GameState, cmd: Command) {
  return executeCommand(state, cmd, { movePointsLeft: 3, hasActed: false });
}

/** 結束回合直到再次輪到該單位 */
function nextTurnOf(state: GameState, unit: Unit): void {
  do endUnitTurn(state);
  while (state.turnQueue.currentUnitId() !== unit.id);
}

const cast = (state: GameState, unit: Unit, skillId: string, target: Pos) =>
  run(state, { kind: 'skill', unitId: unit.id, skillId, target });

describe('夜霜巫師：黑夜降臨', () => {
  it('開場起 10 輪內敵軍視野 −1，我方不受影響', () => {
    const hero = witch('A', { x: 0, y: 0 });
    const ally = makeUnit('A', { x: 0, y: 2 }, { speed: 10 });
    const foe = foeAt({ x: 8, y: 8 });
    const state = start([hero, ally, foe]);
    expect(effectiveStats(foe, state).vision).toBe(BASE_STATS.vision - 1);
    expect(effectiveStats(ally, state).vision).toBe(BASE_STATS.vision);
    expect(effectiveStats(hero, state).vision).toBe(2);
    while (state.round < 10) nextTurnOf(state, hero);
    expect(effectiveStats(foe, state).vision).toBe(BASE_STATS.vision - 1);
    nextTurnOf(state, hero);
    expect(state.round).toBe(11);
    expect(effectiveStats(foe, state).vision).toBe(BASE_STATS.vision);
  });
});

describe('夜霜巫師：暴風雪', () => {
  it('只能落在看得見的位置', () => {
    const hero = witch('A', { x: 0, y: 4 });
    const state = start([hero, foeAt({ x: 8, y: 8 })]);
    expect(cast(state, hero, 'blizzard', { x: 5, y: 4 }).error).toBe('看不見目標');
    expect(hero.energy).toBe(110);
  });

  it('半徑 4 內的敵人：落下時與之後 2 個回合開始各受 9 點魔傷，第 3 回合開始消散；不傷友軍', () => {
    const hero = witch('A', { x: 0, y: 4 });
    const ally = makeUnit('A', { x: 1, y: 4 }, { speed: 10, mDef: 0 });
    const near = foeAt({ x: 2, y: 4 });
    const edge = foeAt({ x: 6, y: 4 });
    const out = foeAt({ x: 7, y: 4 });
    out.races = ['merfolk']; // 敵方三名人類會觸發同袍（魔防 +3），干擾傷害計算
    const state = start([hero, ally, near, edge, out]);
    expect(cast(state, hero, 'blizzard', { x: 2, y: 4 }).ok).toBe(true);
    expect([near.hp, edge.hp, out.hp, ally.hp]).toEqual([91, 91, 100, 100]);
    expect(effectiveStats(near, state).speed).toBe(5);
    expect(effectiveStats(out, state).speed).toBe(20);
    nextTurnOf(state, hero);
    expect([near.hp, edge.hp, out.hp]).toEqual([82, 82, 100]);
    nextTurnOf(state, hero);
    expect([near.hp, edge.hp]).toEqual([73, 73]);
    nextTurnOf(state, hero);
    expect([near.hp, edge.hp]).toEqual([73, 73]);
    expect(state.zones).toHaveLength(0);
  });

  it('減速持續對方 3 個回合，重複命中時疊加', () => {
    const hero = witch('A', { x: 0, y: 4 });
    const foe = foeAt({ x: 2, y: 4 }, { speed: 40, maxHp: 200 });
    const state = start([hero, foe]);
    cast(state, hero, 'blizzard', { x: 2, y: 4 });
    expect(effectiveStats(foe, state).speed).toBe(25);
    nextTurnOf(state, hero);
    nextTurnOf(state, hero);
    expect(cast(state, hero, 'blizzard', { x: 2, y: 4 }).ok).toBe(true);
    expect(effectiveStats(foe, state).speed).toBe(10);
    for (let i = 0; i < 3; i++) nextTurnOf(state, hero);
    expect(effectiveStats(foe, state).speed).toBe(40);
  });

  it('施放者陣亡後暴風雪消失', () => {
    const hero = witch('A', { x: 0, y: 4 });
    const foe = foeAt({ x: 2, y: 4 });
    const state = start([hero, foe]);
    cast(state, hero, 'blizzard', { x: 2, y: 4 });
    resolveDamage(state, { source: foe, target: hero, kind: 'true', amount: 999 });
    expect(state.zones).toHaveLength(0);
  });
});

describe('夜霜巫師：靈光一閃', () => {
  it('可指定迷霧中的區域：造成 10 點魔傷、取得 2 回合視野並速度 +2', () => {
    const hero = witch('A', { x: 0, y: 0 });
    const foe = foeAt({ x: 6, y: 6 });
    const state = start([hero, foe]);
    expect(canSeeUnit(state, 'A', foe)).toBe(false);
    expect(cast(state, hero, 'insight', { x: 6, y: 6 }).ok).toBe(true);
    expect(foe.hp).toBe(90);
    expect(canSeeUnit(state, 'A', foe)).toBe(true);
    expect(canSee(state, 'A', { x: 8, y: 6 })).toBe(true);
    expect(effectiveStats(hero, state).speed).toBe(36);
    nextTurnOf(state, hero);
    expect(canSeeUnit(state, 'A', foe)).toBe(true);
    expect(effectiveStats(hero, state).speed).toBe(36);
    nextTurnOf(state, hero);
    expect(canSeeUnit(state, 'A', foe)).toBe(false);
    expect(effectiveStats(hero, state).speed).toBe(34);
  });

  it('區域內的隱身敵人也看得見、可以普攻', () => {
    const hero = witch('A', { x: 0, y: 0 });
    const foe = foeAt({ x: 3, y: 0 }, { maxHp: 200 });
    const state = start([hero, foe]);
    applyEffect(state, { type: 'status', statusId: 'vanished', duration: 3 }, { unit: foe });
    expect(canSeeUnit(state, 'A', foe)).toBe(false);
    cast(state, hero, 'insight', { x: 3, y: 0 });
    expect(canSeeUnit(state, 'A', foe)).toBe(true);
    nextTurnOf(state, hero);
    expect(run(state, { kind: 'attack', unitId: hero.id, targetId: foe.id }).ok).toBe(true);
  });
});

describe('夜霜巫師：黑暗超載', () => {
  const WALLED = ['.........', '.........', '.........', '.........', '.#.......', '.........', '.........', '.........', '.........'];

  /** 連續 3 個回合各施放一次主動技（落點遠離敵人） */
  function chargeUp(state: GameState, hero: Unit): void {
    for (let i = 0; i < 3; i++) {
      if (i > 0) nextTurnOf(state, hero);
      expect(cast(state, hero, 'insight', { x: 0, y: 8 }).ok).toBe(true);
    }
  }

  it('每 3 次主動技獲得一層護盾，存在直到被打破；撐過 3 個回合後被打破，對 4 格內敵人造成 6 點真傷（無視牆壁）', () => {
    const hero = witch('A', { x: 0, y: 4 });
    const near = foeAt({ x: 3, y: 4 }, { speed: 10 });
    const far = foeAt({ x: 5, y: 4 }, { speed: 10 });
    const state = start([hero, near, far], WALLED);
    chargeUp(state, hero);
    expect(hero.statuses.filter((s) => s.id === 'overloadShield')).toHaveLength(1);
    expect(hero.statuses.some((s) => s.id === 'darkCharge')).toBe(false);
    for (let i = 0; i < 5; i++) nextTurnOf(state, hero);
    expect(hero.statuses.some((s) => s.id === 'overloadShield')).toBe(true);
    expect(near.hp).toBe(100);
    resolveDamage(state, { source: near, target: hero, kind: 'magic', amount: 3 });
    expect(hero.statuses.some((s) => s.id === 'overloadShield')).toBe(false);
    expect([near.hp, far.hp]).toEqual([94, 100]);
  });

  it('護盾比回合護盾先扣、物理魔法都擋；未撐過 3 個回合就被打破不會爆炸', () => {
    const hero = witch('A', { x: 0, y: 4 });
    const foe = foeAt({ x: 3, y: 4 }, { speed: 10 });
    const state = start([hero, foe]);
    chargeUp(state, hero);
    nextTurnOf(state, hero);
    resolveDamage(state, { source: foe, target: hero, kind: 'magic', amount: 2 });
    expect(hero.mShield).toBe(3);
    resolveDamage(state, { source: foe, target: hero, kind: 'physical', amount: 5 });
    expect(hero.statuses.some((s) => s.id === 'overloadShield')).toBe(false);
    expect(hero.pShield).toBe(6 - 4);
    expect(hero.hp).toBe(204);
    expect(foe.hp).toBe(100);
  });

  it('最多同時 3 層', () => {
    const hero = witch('A', { x: 0, y: 4 });
    const state = start([hero, foeAt({ x: 8, y: 8 })]);
    for (let i = 0; i < 4; i++) {
      chargeUp(state, hero);
      nextTurnOf(state, hero);
    }
    expect(hero.statuses.filter((s) => s.id === 'overloadShield')).toHaveLength(3);
  });
});

describe('夜霜巫師：隊長效果', () => {
  it('同種族隊友速度 +15，自身與其他種族不受影響', () => {
    const hero = witch('A', { x: 0, y: 0 });
    const kin = createUnit({ owner: 'A', name: '闇黑兵', races: ['dark'], base: { ...BASE_STATS, speed: 20 }, pos: { x: 0, y: 2 } });
    const human = makeUnit('A', { x: 0, y: 4 }, { speed: 20 });
    const state = makeState(OPEN, [hero, kin, human, foeAt({ x: 8, y: 8 })]);
    state.leaders = { A: hero.id };
    registerPassives(state);
    startNextRound(state);
    expect(effectiveStats(kin, state).speed).toBe(35);
    expect(effectiveStats(human, state).speed).toBe(20);
    expect(effectiveStats(hero, state).speed).toBe(34);
  });
});
