import { describe, expect, it } from 'vitest';
import unitsJson from '../src/data/units.json';
import { executeCommand, type Command } from '../src/core/commands';
import { resolveDamage } from '../src/core/combat';
import type { Pos } from '../src/core/grid';
import { computeReachable } from '../src/core/movement';
import type { GameState } from '../src/core/state';
import { endUnitTurn, startNextRound } from '../src/core/turnOrder';
import { createUnit, effectiveStats, type PlayerId, type Unit } from '../src/core/unit';
import { createSkillInstance, type LeaderEffectDef } from '../src/core/skills/defs';
import { registerPassives } from '../src/core/skills/passives';
import { isStealthed } from '../src/core/skills/traits';
import { canSeeUnit } from '../src/core/vision';
import { makeState, makeUnit } from './helpers';

const OPEN = Array<string>(9).fill('.........');

function emperor(owner: PlayerId, pos: Pos): Unit {
  const tpl = unitsJson.find((u) => u.id === 'darkEmperor');
  if (!tpl) throw new Error('缺少闇黑大帝');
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

function start(units: Unit[], leaders: GameState['leaders'] = {}): GameState {
  const state = makeState(OPEN, units);
  state.leaders = leaders;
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

const vanish = (state: GameState, unit: Unit) => run(state, { kind: 'skill', unitId: unit.id, skillId: 'vanish', target: unit.pos });
const attack = (state: GameState, from: Unit, to: Unit) => run(state, { kind: 'attack', unitId: from.id, targetId: to.id });
const slay = (state: GameState, source: Unit, target: Unit) => resolveDamage(state, { source, target, kind: 'true', amount: 999 });

describe('闇黑大帝：能量', () => {
  it('普攻消耗 20 能量、每回合回復 20，能量不足時不能普攻', () => {
    const hero = emperor('A', { x: 0, y: 0 });
    const foe = makeUnit('B', { x: 1, y: 0 }, { speed: 10 });
    const state = start([hero, foe]);
    expect(attack(state, hero, foe).ok).toBe(true);
    expect(hero.energy).toBe(80);
    nextTurnOf(state, hero);
    expect(hero.energy).toBe(100);
    hero.energy = 19;
    expect(attack(state, hero, foe).error).toBe('能量不足');
    expect(hero.energy).toBe(19);
  });
});

describe('闇黑大帝：闇黑恐懼', () => {
  it('每個敵人分開計數，第 5 次普攻爆開，恐懼持續對方 2 個回合', () => {
    const hero = emperor('A', { x: 1, y: 0 });
    const foe = makeUnit('B', { x: 2, y: 0 }, { speed: 10 });
    const other = makeUnit('B', { x: 0, y: 0 }, { speed: 9 });
    const state = start([hero, foe, other]);
    attack(state, hero, other);
    for (let i = 0; i < 4; i++) {
      hero.energy = 100;
      attack(state, hero, foe);
    }
    expect(foe.statuses.map((s) => s.id)).toEqual(['darkMark']);
    hero.energy = 100;
    attack(state, hero, foe);
    expect(foe.statuses.map((s) => s.id)).toEqual(['fear']);
    expect(other.statuses.map((s) => s.id)).toEqual(['darkMark']);

    endUnitTurn(state);
    expect(attack(state, foe, hero).error).toBe('恐懼中，無法攻擊');
    expect(run(state, { kind: 'move', unitId: foe.id, path: [foe.pos, { x: 2, y: 1 }] }).ok).toBe(true);
    foe.pos = { x: 2, y: 0 };
    nextTurnOf(state, foe);
    expect(attack(state, foe, hero).ok).toBe(false);
    nextTurnOf(state, foe);
    expect(attack(state, foe, hero).ok).toBe(true);
  });
});

describe('闇黑大帝：銷聲匿跡', () => {
  it('隱身時敵方看不見也不能指定，且移動範圍不會透露位置', () => {
    const hero = emperor('A', { x: 0, y: 0 });
    const foe = give(makeUnit('B', { x: 1, y: 0 }, { speed: 10 }), 'fireball');
    const state = start([hero, foe]);
    expect(vanish(state, hero).ok).toBe(true);
    expect(hero.energy).toBe(40);
    expect(canSeeUnit(state, 'B', hero)).toBe(false);
    expect(canSeeUnit(state, 'A', hero)).toBe(true);
    endUnitTurn(state);
    expect(attack(state, foe, hero).error).toBe('看不見目標');
    expect(run(state, { kind: 'skill', unitId: foe.id, skillId: 'fireball', target: hero.id }).error).toBe('看不見目標');
    expect(computeReachable(state, foe).has('0,0')).toBe(true);
    run(state, { kind: 'move', unitId: foe.id, path: [foe.pos, hero.pos] });
    expect(foe.pos).toEqual({ x: 1, y: 0 });
  });

  it('隱身 3 回合各回 3 血，到期當回合與後 2 回合物攻 +10', () => {
    const hero = emperor('A', { x: 0, y: 0 });
    const foe = makeUnit('B', { x: 8, y: 8 }, { speed: 10 });
    const state = start([hero, foe]);
    hero.hp = 100;
    vanish(state, hero);
    nextTurnOf(state, hero);
    nextTurnOf(state, hero);
    expect(isStealthed(hero)).toBe(true);
    expect(effectiveStats(hero, state).pAtk).toBe(4);
    nextTurnOf(state, hero);
    expect(isStealthed(hero)).toBe(false);
    expect(hero.hp).toBe(109);
    for (const pAtk of [14, 14, 14, 4]) {
      expect(effectiveStats(hero, state).pAtk).toBe(pAtk);
      nextTurnOf(state, hero);
    }
  });

  it('可提前結束並立刻得到加成；沒有隱身時不能結束', () => {
    const hero = emperor('A', { x: 0, y: 0 });
    const state = start([hero, makeUnit('B', { x: 8, y: 8 }, { speed: 10 })]);
    expect(run(state, { kind: 'endStealth', unitId: hero.id }).ok).toBe(false);
    vanish(state, hero);
    expect(run(state, { kind: 'endStealth', unitId: hero.id }).ok).toBe(true);
    expect(isStealthed(hero)).toBe(false);
    expect(effectiveStats(hero, state).pAtk).toBe(14);
  });
});

describe('闇黑大帝：死而復生與至尊帝王', () => {
  it('抵免致死傷害，血量不變、隱身、第 1 回合無敵，CD 13', () => {
    const hero = emperor('A', { x: 0, y: 0 });
    const foe = makeUnit('B', { x: 1, y: 0 }, { speed: 10, pAtk: 50, mAtk: 50 });
    const state = start([hero, foe]);
    hero.hp = 5;
    endUnitTurn(state);
    expect(attack(state, foe, hero).ok).toBe(true); // 物理段致死被抵免，魔法段遇上無敵
    expect(hero.hp).toBe(5);
    expect([hero.pShield, hero.mShield]).toEqual([17, 13]);
    expect(isStealthed(hero)).toBe(true);
    expect(hero.skills.find((s) => s.skillId === 'rebirth')?.cd).toBe(13);
    slay(state, foe, hero);
    expect(hero.hp).toBe(5);
    nextTurnOf(state, hero); // 無敵結束，CD 中擋不住第二次
    slay(state, foe, hero);
    expect(hero.hp).toBe(0);
  });

  it('解除隱身時先造成傷害再套用三技能；第二次復活吃到前次加成', () => {
    const hero = emperor('A', { x: 0, y: 0 });
    const near = makeUnit('B', { x: 3, y: 0 }, { speed: 10, pDef: 0, maxHp: 200 });
    const far = makeUnit('B', { x: 4, y: 0 }, { speed: 9, pDef: 0 });
    const state = start([hero, near, far]);
    hero.hp = 5;
    slay(state, near, hero);
    run(state, { kind: 'endStealth', unitId: hero.id });
    expect(near.hp).toBe(192);
    expect(far.hp).toBe(100);
    expect(effectiveStats(hero, state)).toMatchObject({ pAtk: 10, pDef: 15, mDef: 3, maxHp: 197 });
    expect(hero.hp).toBe(15);

    hero.skills.forEach((s) => (s.cd = 0));
    hero.statuses = hero.statuses.filter((s) => s.id !== 'invincible');
    slay(state, near, hero);
    run(state, { kind: 'endStealth', unitId: hero.id });
    expect(near.hp).toBe(178);
    expect(effectiveStats(hero, state)).toMatchObject({ pAtk: 16, pDef: 23, maxHp: 207 });
  });

  it('隱身自然到期的那回合，護盾以復活後的防禦重置', () => {
    const hero = emperor('A', { x: 0, y: 0 });
    const state = start([hero, makeUnit('B', { x: 8, y: 8 }, { speed: 10 })]);
    slay(state, state.units[1], hero);
    for (let i = 0; i < 3; i++) nextTurnOf(state, hero);
    expect(isStealthed(hero)).toBe(false);
    expect([hero.pShield, hero.mShield]).toEqual([15, 3]);
  });
});

describe('闇黑大帝：隊長效果', () => {
  it('只影響同種族的其他單位，隊長陣亡的回合結束後消失', () => {
    const leader = emperor('A', { x: 0, y: 0 });
    const ally = emperor('A', { x: 0, y: 2 });
    const foe = emperor('B', { x: 8, y: 8 });
    const human = makeUnit('A', { x: 4, y: 4 }, { pAtk: 20 });
    const state = start([leader, ally, foe, human], { A: leader.id });
    const patk = (u: Unit) => effectiveStats(u, state).pAtk;
    expect([leader, ally, foe, human].map(patk)).toEqual([4, 8, 1, 20]);
    expect(effectiveStats(ally, state).pDef).toBe(11);
    expect(ally.hp).toBe(195);

    leader.skills = [];
    slay(state, foe, leader);
    expect(patk(ally)).toBe(8);
    endUnitTurn(state);
    expect([ally, foe].map(patk)).toEqual([4, 4]);
    expect(ally.hp).toBe(187);
  });
});

function give(unit: Unit, ...skillIds: string[]): Unit {
  unit.skills = skillIds.map(createSkillInstance);
  return unit;
}
