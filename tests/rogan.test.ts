import { describe, expect, it } from 'vitest';
import unitsJson from '../src/data/units.json';
import { executeCommand, type Command, type TurnContext } from '../src/core/commands';
import type { Dir, Pos } from '../src/core/grid';
import { ALL_DIRS, DIR_VECTORS, add } from '../src/core/grid';
import type { GameState } from '../src/core/state';
import { endUnitTurn, startNextRound } from '../src/core/turnOrder';
import { createUnit, effectiveStats, type PlayerId, type Unit } from '../src/core/unit';
import { createSkillInstance, type LeaderEffectDef } from '../src/core/skills/defs';
import { applyEffect } from '../src/core/skills/effects';
import { registerPassives } from '../src/core/skills/passives';
import { raceCombosOf } from '../src/core/skills/traits';
import { makeState, makeUnit } from './helpers';

const OPEN = Array<string>(9).fill('.........');

function rogan(owner: PlayerId, pos: Pos): Unit {
  const tpl = unitsJson.find((u) => u.id === 'rogan');
  if (!tpl) throw new Error('缺少羅剛');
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

/** 生命 1000、無防禦的慢速敵人 */
const foeAt = (pos: Pos, overrides = {}) => makeUnit('B', pos, { speed: 20, maxHp: 1000, pDef: 0, mDef: 0, ...overrides });

function start(units: Unit[], rows = OPEN, leaders: GameState['leaders'] = {}): GameState {
  const state = makeState(rows, units);
  state.leaders = leaders;
  registerPassives(state);
  startNextRound(state);
  return state;
}

const freshCtx = (): TurnContext => ({ movePointsLeft: 9, hasActed: false });
const run = (state: GameState, cmd: Command, ctx = freshCtx()) => executeCommand(state, cmd, ctx);
const cast = (state: GameState, unit: Unit, skillId: string, target: Pos | string, ctx = freshCtx()) =>
  run(state, { kind: 'skill', unitId: unit.id, skillId, target }, ctx);
const attack = (state: GameState, unit: Unit, target: Unit) =>
  run(state, { kind: 'attack', unitId: unit.id, targetId: target.id });
const has = (unit: Unit, statusId: string) => unit.statuses.some((s) => s.id === statusId);
const skillIds = (unit: Unit) => unit.skills.map((s) => s.skillId);
const cdOf = (unit: Unit, skillId: string) => [...unit.skills, ...unit.stashedSkills].find((s) => s.skillId === skillId)?.cd;

function nextTurnOf(state: GameState, unit: Unit): void {
  do endUnitTurn(state);
  while (state.turnQueue.currentUnitId() !== unit.id);
}

describe('羅剛：種族', () => {
  it('同時屬於人類與機械族，兩邊都計入陣容', () => {
    const hero = rogan('A', { x: 0, y: 0 });
    const state = start([hero, makeUnit('A', { x: 0, y: 1 }), makeUnit('A', { x: 0, y: 2 }), foeAt({ x: 8, y: 8 })]);
    expect(state.raceCounts.A).toEqual({ human: 3, machine: 1 });
    expect(raceCombosOf(state, hero).map((c) => c.name)).toEqual(['同袍 I']);
  });
});

describe('羅剛：狂熱基因', () => {
  it('自身視野內每名看得見的敵人物攻 +2、魔攻 +1；視野外與隱身的不算', () => {
    const hero = rogan('A', { x: 0, y: 0 });
    const near = foeAt({ x: 2, y: 0 });
    const far = foeAt({ x: 8, y: 8 });
    const state = start([hero, near, far]);
    expect(effectiveStats(hero, state)).toMatchObject({ pAtk: 9, mAtk: 2 });

    far.pos = { x: 0, y: 3 };
    expect(effectiveStats(hero, state)).toMatchObject({ pAtk: 11, mAtk: 3 });

    applyEffect(state, { type: 'status', statusId: 'vanished', duration: 2 }, { unit: far });
    expect(effectiveStats(hero, state)).toMatchObject({ pAtk: 9, mAtk: 2 });
  });
});

describe('羅剛：精密分析', () => {
  it('首次看見敵人時分析出 2 個不同的弱點方位；視野外的敵人進入視野後才分析', () => {
    const hero = rogan('A', { x: 0, y: 0 });
    const near = foeAt({ x: 2, y: 0 });
    const far = foeAt({ x: 5, y: 4 });
    const state = start([hero, near, far]);
    const dirs = hero.weakPoints[near.id];
    expect(dirs).toHaveLength(2);
    expect(new Set(dirs).size).toBe(2);
    expect(hero.weakPoints[far.id]).toBeUndefined();

    expect(run(state, { kind: 'move', unitId: hero.id, path: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 2 }, { x: 3, y: 2 }] }).ok).toBe(true);
    expect(hero.weakPoints[far.id]).toHaveLength(2);
    // 已分析過的不會重抽
    expect(hero.weakPoints[near.id]).toEqual(dirs);
  });

  it('站在弱點方位普攻額外造成 4 物理傷害，站在其他方位則沒有', () => {
    const foe = foeAt({ x: 4, y: 4 });
    const hit = (side: Dir) => {
      const hero = rogan('A', add(foe.pos, DIR_VECTORS[side]));
      const target = foeAt({ x: 4, y: 4 });
      const state = start([hero, target]);
      const weak = hero.weakPoints[target.id];
      const from = (d: Dir) => ({ x: 4 + DIR_VECTORS[d].x * 2, y: 4 + DIR_VECTORS[d].y * 2 });
      return { state, hero, target, weak, from };
    };
    const probe = hit('N');
    const weakSide = probe.weak[0];
    const plainSide = ALL_DIRS.find((d) => !probe.weak.includes(d));
    if (!plainSide) throw new Error('應有非弱點方位');

    // 物攻 7＋2（視野內 1 名敵人），魔攻 1＋1
    probe.hero.pos = probe.from(weakSide);
    expect(attack(probe.state, probe.hero, probe.target).ok).toBe(true);
    expect(probe.target.hp).toBe(1000 - 9 - 2 - 4);

    const other = hit('N');
    other.hero.weakPoints[other.target.id] = probe.weak;
    other.hero.pos = other.from(plainSide);
    expect(attack(other.state, other.hero, other.target).ok).toBe(true);
    expect(other.target.hp).toBe(1000 - 9 - 2);
  });
});

describe('羅剛：燃燒自我', () => {
  it('施放即第 1 階段並換成兩個提升鈕；提升不耗行動，同回合再次提升消耗加倍，階段取代不疊加', () => {
    const hero = rogan('A', { x: 0, y: 0 });
    const foe = foeAt({ x: 8, y: 8 });
    const state = start([hero, foe]);
    const ctx = freshCtx();
    expect(cast(state, hero, 'burnSelf', hero.pos, ctx).ok).toBe(true);
    expect(ctx.hasActed).toBe(true);
    expect(hero.energy).toBe(80);
    expect(has(hero, 'burnStage1')).toBe(true);
    expect(effectiveStats(hero, state).pAtk).toBe(7 + 3);
    expect(skillIds(hero)).toEqual(['frenzyGene', 'stokeEnergy', 'stokeHp', 'axeDrop']);

    // 施放算本回合第一次提升，接著提升要 ⚡2
    expect(cast(state, hero, 'stokeEnergy', hero.pos, ctx).ok).toBe(true);
    expect(hero.energy).toBe(78);
    expect(has(hero, 'burnStage1')).toBe(false);
    expect(effectiveStats(hero, state).pAtk).toBe(7 + 5);

    expect(cast(state, hero, 'stokeHp', hero.pos, ctx).ok).toBe(true);
    expect(hero.hp).toBe(165 - 20);
    expect(effectiveStats(hero, state).pAtk).toBe(7 + 7);

    const done = cast(state, hero, 'stokeEnergy', hero.pos, ctx);
    expect(done.ok).toBe(false);
    expect(done.error).toBe('目前不符合施放條件');
  });

  it('新的回合第一次提升恢復原價；生命不夠付時不能用生命提升', () => {
    const hero = rogan('A', { x: 0, y: 0 });
    const state = start([hero, foeAt({ x: 8, y: 8 })]);
    expect(cast(state, hero, 'burnSelf', hero.pos).ok).toBe(true);
    nextTurnOf(state, hero);
    const energy = hero.energy;
    expect(cast(state, hero, 'stokeEnergy', hero.pos).ok).toBe(true);
    expect(hero.energy).toBe(energy - 1);
    expect(has(hero, 'burnStage2')).toBe(true);

    hero.hp = 20;
    const blocked = cast(state, hero, 'stokeHp', hero.pos);
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toBe('生命不足');
  });

  it('三個階段提早走完：燃燒結束、換回技能、燃燒自我冷卻 −2', () => {
    const hero = rogan('A', { x: 0, y: 0 });
    const state = start([hero, foeAt({ x: 8, y: 8 })]);
    const ctx = freshCtx();
    cast(state, hero, 'burnSelf', hero.pos, ctx);
    cast(state, hero, 'stokeEnergy', hero.pos, ctx);
    cast(state, hero, 'stokeEnergy', hero.pos, ctx);
    expect(has(hero, 'burnStage3')).toBe(true);

    nextTurnOf(state, hero);
    expect(cdOf(hero, 'burnSelf')).toBe(5);
    expect(has(hero, 'burnStage3')).toBe(true);
    expect(has(hero, 'burning')).toBe(true);

    endUnitTurn(state);
    expect(has(hero, 'burnStage3')).toBe(false);
    expect(has(hero, 'burning')).toBe(false);
    expect(skillIds(hero)).toEqual(['frenzyGene', 'burnSelf', 'axeDrop']);
    expect(cdOf(hero, 'burnSelf')).toBe(3);
  });
});

describe('羅剛：斧首墜地', () => {
  it('跳到敵人格：該敵人受 8 物理＋4 真實、緩速 2 回合並被擊退；4 格內其他敵人受 4 真實', () => {
    const hero = rogan('A', { x: 0, y: 4 });
    const landed = foeAt({ x: 4, y: 4 });
    const near = foeAt({ x: 4, y: 7 });
    const far = foeAt({ x: 8, y: 8 });
    const state = start([hero, landed, near, far]);
    const ctx = freshCtx();
    expect(cast(state, hero, 'axeDrop', landed.pos, ctx).ok).toBe(true);
    expect(ctx.hasActed).toBe(true);
    expect(hero.pos).toEqual({ x: 4, y: 4 });
    expect(landed.pos).toEqual({ x: 5, y: 4 });
    expect(landed.hp).toBe(1000 - 8 - 4);
    expect(landed.statuses.find((s) => s.id === 'sluggish')?.duration).toBe(2);
    expect(near.hp).toBe(1000 - 4);
    expect(far.hp).toBe(1000);
  });

  it('擊退被擋住時落在敵人旁；不能跳到友軍格或障礙上', () => {
    const rows = ['.........', '.........', '.........', '.........', '....#....', '.........', '....#....', '.........', '.........'];
    const hero = rogan('A', { x: 1, y: 5 });
    const ally = makeUnit('A', { x: 3, y: 5 });
    const foe = foeAt({ x: 4, y: 5 });
    const blocker = foeAt({ x: 5, y: 5 });
    const state = start([hero, ally, foe, blocker], rows);
    expect(cast(state, hero, 'axeDrop', ally.pos).error).toBe('只能跳到可站立的空格或敵人所在格');
    expect(cast(state, hero, 'axeDrop', { x: 4, y: 4 }).error).toBe('只能跳到可站立的空格或敵人所在格');

    // 東邊被佔住擊退不動；南北是障礙、西邊是友軍，找不到落點就留在原地
    expect(cast(state, hero, 'axeDrop', foe.pos).ok).toBe(true);
    expect(foe.pos).toEqual({ x: 4, y: 5 });
    expect(hero.pos).toEqual({ x: 1, y: 5 });
    expect(foe.hp).toBe(1000 - 8 - 4);
    expect(blocker.hp).toBe(1000 - 4);
  });

  it('跳到空格也會對 4 格內敵人造成真實傷害', () => {
    const hero = rogan('A', { x: 0, y: 0 });
    const foe = foeAt({ x: 5, y: 3 });
    const state = start([hero, foe]);
    expect(cast(state, hero, 'axeDrop', { x: 2, y: 2 }).ok).toBe(true);
    expect(hero.pos).toEqual({ x: 2, y: 2 });
    expect(foe.hp).toBe(1000 - 4);
  });
});

describe('羅剛：隊長效果', () => {
  it('同種族友軍施放主動技後，到自己下一個回合結束前普攻額外造成 3 真實傷害；不同種族沒有', () => {
    const hero = rogan('A', { x: 0, y: 8 });
    const mage = makeUnit('A', { x: 0, y: 0 }, { speed: 50, atkRange: 4 });
    mage.skills.push(createSkillInstance('fireball'));
    const dark = makeUnit('A', { x: 1, y: 0 }, { speed: 45 });
    dark.races = ['dark'];
    dark.skills.push(createSkillInstance('fireball'));
    const foe = foeAt({ x: 3, y: 0 });
    const state = start([hero, mage, dark, foe], OPEN, { A: hero.id });

    expect(state.turnQueue.currentUnitId()).toBe(mage.id);
    expect(cast(state, mage, 'fireball', foe.id).ok).toBe(true);
    expect(has(mage, 'axeFury')).toBe(true);
    endUnitTurn(state);
    expect(cast(state, dark, 'fireball', foe.id).ok).toBe(true);
    expect(has(dark, 'axeFury')).toBe(false);

    nextTurnOf(state, mage);
    const hp = foe.hp;
    expect(attack(state, mage, foe).ok).toBe(true);
    expect(hp - foe.hp).toBe(20 + 10 + 3);
    endUnitTurn(state);
    expect(has(mage, 'axeFury')).toBe(false);
  });

  it('不耗行動的提升階段不算施放主動技', () => {
    const hero = rogan('A', { x: 0, y: 0 });
    const state = start([hero, foeAt({ x: 8, y: 8 })], OPEN, { A: hero.id });
    cast(state, hero, 'burnSelf', hero.pos);
    nextTurnOf(state, hero);
    nextTurnOf(state, hero);
    expect(has(hero, 'axeFury')).toBe(false);
    expect(cast(state, hero, 'stokeEnergy', hero.pos).ok).toBe(true);
    expect(has(hero, 'axeFury')).toBe(false);
  });
});
