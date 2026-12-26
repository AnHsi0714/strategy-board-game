import { describe, expect, it } from 'vitest';
import unitsJson from '../src/data/units.json';
import { executeCommand, type Command } from '../src/core/commands';
import { resolveDamage } from '../src/core/combat';
import type { Pos } from '../src/core/grid';
import { computeReachable } from '../src/core/movement';
import type { GameState } from '../src/core/state';
import { endUnitTurn, startNextRound } from '../src/core/turnOrder';
import { createUnit, effectiveStats, isAlive, type PlayerId, type Unit } from '../src/core/unit';
import { createSkillInstance, type LeaderEffectDef } from '../src/core/skills/defs';
import { registerPassives } from '../src/core/skills/passives';
import { isStealthed } from '../src/core/skills/traits';
import { canSeeUnit } from '../src/core/vision';
import { makeState, makeUnit } from './helpers';

const OPEN = Array<string>(9).fill('.........');

function spawn(id: string, owner: PlayerId, pos: Pos): Unit {
  const tpl = unitsJson.find((u) => u.id === id);
  if (!tpl) throw new Error(`缺少 ${id}`);
  return createUnit({
    owner,
    pos,
    name: tpl.name,
    races: tpl.races,
    base: tpl.stats,
    skills: tpl.skillIds.map(createSkillInstance),
    passiveIds: tpl.passiveIds,
    initialEnergy: tpl.initialEnergy,
    attackCost: tpl.attackCost,
    energyRegen: tpl.energyRegen,
    leaderEffect: tpl.leaderEffect as LeaderEffectDef,
  });
}
const emperor = (owner: PlayerId, pos: Pos) => spawn('darkEmperor', owner, pos);

/** 生命 1000、無防禦的慢速敵人 */
const foeAt = (pos: Pos, overrides = {}) => makeUnit('B', pos, { speed: 10, maxHp: 1000, pDef: 0, mDef: 0, ...overrides });
const darkAlly = (pos: Pos) => {
  const u = makeUnit('A', pos, { speed: 20 });
  u.races = ['dark'];
  return u;
};

function start(units: Unit[], leaders: GameState['leaders'] = {}): GameState {
  const state = makeState(OPEN, units);
  state.leaders = leaders;
  registerPassives(state);
  startNextRound(state);
  return state;
}

function run(state: GameState, cmd: Command) {
  return executeCommand(state, cmd, { movePointsLeft: 3 });
}

/** 結束回合直到再次輪到該單位 */
function nextTurnOf(state: GameState, unit: Unit): void {
  do endUnitTurn(state);
  while (state.turnQueue.currentUnitId() !== unit.id);
}

/** 把目前這一輪剩下的回合都結束掉 */
function finishRound(state: GameState): void {
  const round = state.round;
  while (state.round === round) endUnitTurn(state);
}

const cast = (state: GameState, unit: Unit, skillId: string) => run(state, { kind: 'skill', unitId: unit.id, skillId, target: unit.pos });
const attack = (state: GameState, from: Unit, to: Unit) => run(state, { kind: 'attack', unitId: from.id, targetId: to.id });
const slay = (state: GameState, source: Unit, target: Unit) => resolveDamage(state, { source, target, kind: 'true', amount: 99999 });
const has = (unit: Unit, statusId: string) => unit.statuses.some((s) => s.id === statusId);

describe('凡黯：能量', () => {
  it('開局 80 能量、每回合回 40（上限 100），普攻消耗 20', () => {
    const hero = emperor('A', { x: 0, y: 0 });
    const foe = foeAt({ x: 1, y: 0 });
    const state = start([hero, foe]);
    expect(hero.energy).toBe(100);
    expect(attack(state, hero, foe).ok).toBe(true);
    expect(hero.energy).toBe(80);
  });
});

describe('凡黯：暗影潛行', () => {
  it('隱身中受到傷害（範圍技、持續傷害，連被護盾吸收也算）就現形；自己普攻不會現形', () => {
    const hero = emperor('A', { x: 0, y: 0 });
    const foe = foeAt({ x: 1, y: 0 });
    const state = start([hero, foe]);
    cast(state, hero, 'shadowProwl');
    expect(attack(state, hero, foe).ok).toBe(true);
    expect(isStealthed(hero)).toBe(true);

    resolveDamage(state, { source: foe, target: hero, kind: 'physical', amount: 10 }); // 全被物盾吸收
    expect(hero.hp).toBe(hero.base.maxHp);
    expect(isStealthed(hero)).toBe(false);
    expect(canSeeUnit(state, 'B', hero)).toBe(true);
  });

  it('隱身時敵方看不見也不能指定，且移動範圍不會透露位置', () => {
    const hero = emperor('A', { x: 0, y: 0 });
    const foe = foeAt({ x: 1, y: 0 });
    foe.skills = [createSkillInstance('fireball')];
    const state = start([hero, foe]);
    expect(cast(state, hero, 'shadowProwl').ok).toBe(true);
    expect(hero.energy).toBe(70);
    expect(canSeeUnit(state, 'B', hero)).toBe(false);
    expect(canSeeUnit(state, 'A', hero)).toBe(true);
    endUnitTurn(state);
    expect(attack(state, foe, hero).error).toBe('看不見目標');
    expect(run(state, { kind: 'skill', unitId: foe.id, skillId: 'fireball', target: hero.id }).error).toBe('看不見目標');
    expect(computeReachable(state, foe).has('0,0')).toBe(true);
    run(state, { kind: 'move', unitId: foe.id, path: [foe.pos, hero.pos] });
    expect(foe.pos).toEqual({ x: 1, y: 0 });
  });

  it('持續 2 回合（施放的回合算第 1 回合）；可提前結束，沒有隱身時不能結束', () => {
    const hero = emperor('A', { x: 0, y: 0 });
    const state = start([hero, foeAt({ x: 8, y: 8 })]);
    expect(run(state, { kind: 'endStealth', unitId: hero.id }).ok).toBe(false);
    cast(state, hero, 'shadowProwl');
    nextTurnOf(state, hero);
    expect(isStealthed(hero)).toBe(true);
    expect(run(state, { kind: 'endStealth', unitId: hero.id }).ok).toBe(true);
    expect(isStealthed(hero)).toBe(false);

    hero.skills.forEach((s) => (s.cd = 0));
    cast(state, hero, 'shadowProwl');
    nextTurnOf(state, hero);
    nextTurnOf(state, hero);
    expect(isStealthed(hero)).toBe(false);
  });

  it('隱身中普攻額外造成 100 真實傷害，並沉默目標到它下一個回合結束', () => {
    const hero = emperor('A', { x: 0, y: 0 });
    const foe = foeAt({ x: 1, y: 0 });
    foe.skills = [createSkillInstance('fireball')];
    const state = start([hero, foe]);
    cast(state, hero, 'shadowProwl');
    nextTurnOf(state, hero);
    expect(attack(state, hero, foe).ok).toBe(true);
    expect(foe.hp).toBe(1000 - 160 - 100);
    expect(has(foe, 'silence')).toBe(true);

    endUnitTurn(state);
    expect(run(state, { kind: 'skill', unitId: foe.id, skillId: 'fireball', target: hero.id }).ok).toBe(false);
    endUnitTurn(state);
    expect(has(foe, 'silence')).toBe(false);
  });
});

describe('凡黯：靜噬回旋', () => {
  it('周圍 1 格敵人受 75 物理＋50 魔法，剩餘護盾削減 20%，物防魔防 −20% 持續 2 回合', () => {
    const hero = emperor('A', { x: 4, y: 4 });
    const near = foeAt({ x: 4, y: 5 }, { pDef: 50, mDef: 50 });
    const far = foeAt({ x: 4, y: 6 });
    const state = start([hero, near, far]);
    near.pShield = 300;
    near.mShield = 300;
    expect(cast(state, hero, 'silentReap').ok).toBe(true);
    expect(near.hp).toBe(1000);
    expect([near.pShield, near.mShield]).toEqual([180, 200]);
    expect(effectiveStats(near, state)).toMatchObject({ pDef: 40, mDef: 40 });
    expect(far.hp).toBe(1000);

    nextTurnOf(state, near);
    expect([near.pShield, near.mShield]).toEqual([40, 40]);
    nextTurnOf(state, near);
    expect(effectiveStats(near, state).pDef).toBe(40);
    endUnitTurn(state);
    expect(effectiveStats(near, state).pDef).toBe(50);
  });
});

describe('凡黯：無聲獵者', () => {
  it('敵人在自身視野外陣亡：獲得 30 能量並回復 10% 生命；在視野內陣亡則沒有', () => {
    const hero = emperor('A', { x: 0, y: 0 });
    const ally = makeUnit('A', { x: 8, y: 7 });
    const farFoe = foeAt({ x: 8, y: 8 });
    const nearFoe = foeAt({ x: 1, y: 0 });
    const state = start([hero, ally, farFoe, nearFoe]);
    hero.energy = 50;
    hero.hp = 1000;
    slay(state, ally, farFoe);
    expect(hero.energy).toBe(80);
    expect(hero.hp).toBe(1120);

    slay(state, ally, nearFoe);
    expect(hero.energy).toBe(80);
  });
});

describe('凡黯：亡焰再臨', () => {
  it('陣亡 2 輪後若有其他闇黑族友軍存活，在開局位置復活（50% 生命與能量）並免費施放靜噬回旋', () => {
    const hero = emperor('A', { x: 0, y: 0 });
    const kin = darkAlly({ x: 8, y: 0 });
    const foe = foeAt({ x: 1, y: 0 });
    const state = start([hero, kin, foe]);
    hero.pos = { x: 4, y: 4 };
    slay(state, foe, hero);
    finishRound(state);
    expect(isAlive(hero)).toBe(false);
    finishRound(state);

    expect(isAlive(hero)).toBe(true);
    expect(hero.pos).toEqual({ x: 0, y: 0 });
    expect(hero.hp).toBe(600);
    // 復活後馬上輪到它（速度最快）：50 能量＋回合回復 40
    expect(state.turnQueue.currentUnitId()).toBe(hero.id);
    expect(hero.energy).toBe(90);
    expect(foe.hp).toBe(1000 - 125);
    expect(hero.skills.find((s) => s.skillId === 'silentReap')?.cd).toBe(0);

    // 每場只有一次
    slay(state, foe, hero);
    finishRound(state);
    finishRound(state);
    expect(isAlive(hero)).toBe(false);
  });

  it('到時沒有其他闇黑族友軍存活就不會復活；開局位置被佔時落在最近的空格', () => {
    const hero = emperor('A', { x: 0, y: 0 });
    const kin = darkAlly({ x: 8, y: 0 });
    const foe = foeAt({ x: 5, y: 5 });
    const state = start([hero, kin, foe]);
    slay(state, foe, hero);
    slay(state, foe, kin);
    finishRound(state);
    finishRound(state);
    expect(isAlive(hero)).toBe(false);

    const hero2 = emperor('A', { x: 0, y: 0 });
    const kin2 = darkAlly({ x: 8, y: 0 });
    const foe2 = foeAt({ x: 5, y: 5 });
    const state2 = start([hero2, kin2, foe2]);
    hero2.pos = { x: 3, y: 3 };
    slay(state2, foe2, hero2);
    foe2.pos = { x: 0, y: 0 };
    finishRound(state2);
    finishRound(state2);
    expect(isAlive(hero2)).toBe(true);
    expect(hero2.pos).toEqual({ x: 1, y: 0 });
  });
});

describe('凡黯：隊長效果《沉默軍團》', () => {
  it('闇黑族友軍（含自身）物攻與魔攻 +10%、開局能量 +15；其他種族沒有', () => {
    const hero = emperor('A', { x: 0, y: 0 });
    const kin = darkAlly({ x: 0, y: 2 });
    const human = makeUnit('A', { x: 0, y: 4 });
    kin.energy = 50;
    human.energy = 50;
    const state = start([hero, kin, human, foeAt({ x: 8, y: 8 })], { A: hero.id });
    expect(effectiveStats(hero, state).pAtk).toBe(176);
    expect(effectiveStats(kin, state)).toMatchObject({ pAtk: 22, mAtk: 11 });
    expect(effectiveStats(human, state)).toMatchObject({ pAtk: 20, mAtk: 10 });
    expect(kin.energy).toBe(65);
    expect(human.energy).toBe(50);
  });
});
