import { describe, expect, it } from 'vitest';
import unitsJson from '../src/data/units.json';
import { executeCommand, type Command, type TurnContext } from '../src/core/commands';
import { resolveDamage } from '../src/core/combat';
import { damageFortress, fortressOf, wallAt } from '../src/core/fortress';
import type { Pos } from '../src/core/grid';
import { manhattan } from '../src/core/grid';
import { computeReachable } from '../src/core/movement';
import type { GameState } from '../src/core/state';
import { tileAt } from '../src/core/state';
import { endUnitTurn, startNextRound } from '../src/core/turnOrder';
import { createUnit, effectiveStats, isAlive, type PlayerId, type Unit } from '../src/core/unit';
import { createSkillInstance, type LeaderEffectDef } from '../src/core/skills/defs';
import { applyEffect } from '../src/core/skills/effects';
import { registerPassives } from '../src/core/skills/passives';
import { canSeeUnit } from '../src/core/vision';
import { makeState, makeUnit } from './helpers';

const BIG = Array<string>(13).fill('.............');
const CENTER = { x: 6, y: 6 };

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

/** 比帝皇（速度 17）慢的敵人，生命 1000、無防禦 */
const foeAt = (pos: Pos, overrides = {}) => makeUnit('B', pos, { speed: 10, maxHp: 1000, pDef: 0, mDef: 0, ...overrides });

function start(units: Unit[], rows = BIG, leaders: GameState['leaders'] = {}): GameState {
  const state = makeState(rows, units);
  state.leaders = leaders;
  registerPassives(state);
  startNextRound(state);
  return state;
}

const freshCtx = (): TurnContext => ({ movePointsLeft: 9 });
const run = (state: GameState, cmd: Command, ctx = freshCtx()) => executeCommand(state, cmd, ctx);
const cast = (state: GameState, unit: Unit, skillId: string, target: Pos | string, ctx = freshCtx()) =>
  run(state, { kind: 'skill', unitId: unit.id, skillId, target }, ctx);
const hitWall = (state: GameState, unit: Unit, pos: Pos) => run(state, { kind: 'attackTile', unitId: unit.id, pos });

function nextTurnOf(state: GameState, unit: Unit): void {
  do endUnitTurn(state);
  while (state.turnQueue.currentUnitId() !== unit.id);
}

describe('光明帝皇：光明堡壘', () => {
  it('夷平並抬高範圍內地形（城牆 2、內部 1），敵人被推出，友軍在堡壘內獲得加成', () => {
    const rows = [...BIG];
    rows[6] = '.......#~....';
    const hero = spawn('lightEmperor', 'A', CENTER);
    const ally = makeUnit('A', { x: 6, y: 8 });
    const intruder = foeAt({ x: 5, y: 6 });
    const state = start([hero, ally, intruder], rows);
    const before = effectiveStats(ally, state);

    expect(cast(state, hero, 'lightBastion', hero.pos).ok).toBe(true);
    expect(hero.energy).toBe(90);
    expect(tileAt(state, { x: 7, y: 6 })).toMatchObject({ terrainId: 'plain', height: 1 });
    expect(tileAt(state, { x: 8, y: 6 })).toMatchObject({ terrainId: 'plain', height: 1 });
    expect(tileAt(state, { x: 11, y: 6 })).toMatchObject({ height: 2, fortress: { wall: true } });
    expect(tileAt(state, { x: 12, y: 6 }).height).toBeUndefined();
    expect(manhattan(intruder.pos, CENTER)).toBeGreaterThan(5);

    const after = effectiveStats(ally, state);
    expect(after.atkRange - before.atkRange).toBe(1);
    expect(after.pDef - before.pDef).toBe(30);
    expect(after.mDef - before.mDef).toBe(50);
    // 堡壘特性 +1，加上站在內部（高度 1）的高處視野 +1
    expect(after.vision - before.vision).toBe(2);
  });

  it('敵人走不進堡壘，友軍可以從外面經過城牆進出', () => {
    const hero = spawn('lightEmperor', 'A', CENTER);
    const ally = makeUnit('A', { x: 12, y: 6 }, { speed: 50 });
    const foe = foeAt({ x: 12, y: 5 }, { speed: 50 });
    const state = start([hero, ally, foe]);
    nextTurnOf(state, hero);
    cast(state, hero, 'lightBastion', hero.pos);
    expect(computeReachable(state, foe, 5).has('11,6')).toBe(false);
    expect(computeReachable(state, foe, 5).has('10,5')).toBe(false);
    expect(computeReachable(state, ally, 5).has('11,6')).toBe(true);
    expect(computeReachable(state, ally, 5).has('10,6')).toBe(true);
  });

  it('建造後 2 回合內無敵；之後普攻只扣被打的那格城牆，帝皇回合開始每格回 20', () => {
    const hero = spawn('lightEmperor', 'A', CENTER);
    const foe = foeAt({ x: 12, y: 6 }, { pAtk: 100, mAtk: 50 });
    const state = start([hero, foe]);
    cast(state, hero, 'lightBastion', hero.pos);
    const fortress = fortressOf(state, hero);
    if (!fortress) throw new Error('應建好堡壘');
    const wallHp = (pos: Pos) => wallAt(fortress, pos)?.hp;
    const wall = { x: 11, y: 6 };
    expect(fortress.wallCount).toBe(20);

    endUnitTurn(state);
    expect(hitWall(state, foe, wall).ok).toBe(true);
    expect(wallHp(wall)).toBe(300);

    nextTurnOf(state, foe);
    hitWall(state, foe, wall);
    expect(wallHp(wall)).toBe(300);

    nextTurnOf(state, foe);
    hitWall(state, foe, wall);
    expect(wallHp(wall)).toBe(300 - 150);
    expect(wallHp({ x: 10, y: 5 })).toBe(300);

    nextTurnOf(state, hero);
    expect(wallHp(wall)).toBe(170);
  });

  it('範圍技蓋到的每一格敵方城牆各受一次傷害', () => {
    const hero = spawn('lightEmperor', 'A', CENTER);
    const foe = foeAt({ x: 12, y: 6 }, { pAtk: 50 });
    foe.skills.push(createSkillInstance('arrowRain'));
    const state = start([hero, foe]);
    cast(state, hero, 'lightBastion', hero.pos);
    const fortress = fortressOf(state, hero);
    if (!fortress) throw new Error('應建好堡壘');
    fortress.invulnerableTurns = 0;

    endUnitTurn(state);
    expect(cast(state, foe, 'arrowRain', { x: 11, y: 6 }).ok).toBe(true);
    // 半徑 2 的菱形蓋到 3 格城牆，每格各受 100 + 物攻 50
    for (const p of [{ x: 11, y: 6 }, { x: 10, y: 5 }, { x: 10, y: 7 }]) expect(wallAt(fortress, p)?.hp).toBe(150);
    expect(wallAt(fortress, { x: 9, y: 4 })?.hp).toBe(300);
  });

  it('打破的城牆變成缺口，敵人能從缺口走進內部但站不上城牆；城牆全破才倒塌，可再建，共 2 次', () => {
    const hero = spawn('lightEmperor', 'A', CENTER);
    const foe = foeAt({ x: 12, y: 6 }, { pAtk: 200, mAtk: 100 });
    const state = start([hero, foe]);
    cast(state, hero, 'lightBastion', hero.pos);
    const fortress = fortressOf(state, hero);
    if (!fortress) throw new Error('應建好堡壘');
    fortress.invulnerableTurns = 0;
    expect(cast(state, hero, 'lightBastion', hero.pos).error).toBe('目前不符合施放條件');

    endUnitTurn(state);
    hitWall(state, foe, { x: 11, y: 6 }); // 物理 200 + 魔法 100 剛好打破
    expect(tileAt(state, { x: 11, y: 6 })).toEqual({ terrainId: 'rubble' });
    expect(fortressOf(state, hero)).toBe(fortress);
    expect(fortress.walls).toHaveLength(19);
    const reach = computeReachable(state, foe, 5);
    expect(reach.has('11,6')).toBe(true);
    expect(reach.has('9,6')).toBe(true);
    expect(reach.has('10,5')).toBe(false);

    for (const w of fortress.walls.slice(1)) damageFortress(state, fortress, foe, 'true', 999, w.pos);
    expect(fortressOf(state, hero)).toBe(fortress);
    damageFortress(state, fortress, foe, 'true', 999, fortress.walls[0].pos);
    expect(fortressOf(state, hero)).toBeUndefined();
    expect(tileAt(state, { x: 7, y: 6 })).toEqual({ terrainId: 'plain' });

    nextTurnOf(state, hero);
    hero.energy = 150;
    expect(cast(state, hero, 'lightBastion', hero.pos).ok).toBe(true);
    state.fortresses = [];
    expect(cast(state, hero, 'lightBastion', hero.pos).error).toBe('次數已用盡');
  });

  it('看得見時，瞬移可以直接落在敵方城牆上；從城牆可以往內走下去，但走不上別格城牆', () => {
    const hero = spawn('lightEmperor', 'A', CENTER);
    const scout = spawn('scout', 'B', { x: 12, y: 6 });
    scout.base.speed = 10;
    const state = start([hero, scout]);
    cast(state, hero, 'lightBastion', hero.pos);
    const fortress = fortressOf(state, hero);
    if (!fortress) throw new Error('應建好堡壘');
    fortress.invulnerableTurns = 0;
    endUnitTurn(state);
    // 城牆擋住視線，看不到內部就不能瞬移進去
    expect(cast(state, scout, 'tideLeap', { x: 9, y: 6 }).error).toBe('看不見目標');

    damageFortress(state, fortress, scout, 'true', 999, { x: 11, y: 6 }); // 打出缺口才看得到裡面
    expect(tileAt(state, { x: 10, y: 5 }).fortress?.wall).toBe(true);
    expect(cast(state, scout, 'tideLeap', { x: 10, y: 5 }).ok).toBe(true);
    expect(scout.pos).toEqual({ x: 10, y: 5 });
    const reach = computeReachable(state, scout, 5);
    expect(reach.has('9,5')).toBe(true);
    for (const key of reach.keys()) {
      const [x, y] = key.split(',').map(Number);
      if (key !== '10,5') expect(tileAt(state, { x, y }).fortress?.wall, key).toBeFalsy();
    }
  });
});

describe('光明帝皇：固若金湯', () => {
  it('需要堡壘；同一回合第 n 次施放給 +100×n，各持續 3 回合', () => {
    const hero = spawn('lightEmperor', 'A', CENTER);
    const foe = foeAt({ x: 12, y: 6 });
    const state = start([hero, foe]);
    expect(cast(state, hero, 'ironclad', hero.pos).error).toBe('目前不符合施放條件');

    const ctx = freshCtx();
    cast(state, hero, 'lightBastion', hero.pos, ctx);
    expect(cast(state, hero, 'ironclad', hero.pos, ctx).ok).toBe(true);
    expect(cast(state, hero, 'ironclad', hero.pos, ctx).ok).toBe(true);
    expect(hero.energy).toBe(150 - 60 - 30 - 30);
    const fortress = fortressOf(state, hero);
    if (!fortress) throw new Error('應建好堡壘');
    const wallShields = (pos: Pos) => {
      const w = wallAt(fortress, pos);
      return [w?.pShield, w?.mShield, w?.hp];
    };
    expect(wallShields({ x: 11, y: 6 })).toEqual([300, 300, 300]);

    // 物理 20、魔法 10 全被該格城牆的護盾吸收，其他格的護盾不受影響
    fortress.invulnerableTurns = 0;
    endUnitTurn(state);
    hitWall(state, foe, { x: 11, y: 6 });
    expect(wallShields({ x: 11, y: 6 })).toEqual([280, 290, 300]);
    expect(wallShields({ x: 10, y: 5 })).toEqual([300, 300, 300]);

    // 下回合開始護盾重置回加固總量；第 3 次回合開始時兩份都到期
    nextTurnOf(state, hero);
    expect(wallShields({ x: 11, y: 6 })).toEqual([300, 300, 300]);
    nextTurnOf(state, hero);
    nextTurnOf(state, hero);
    expect(wallShields({ x: 11, y: 6 })).toEqual([0, 0, 300]);
  });
});

describe('光明帝皇：神光照耀', () => {
  it('全圖可見（含隱身）直到此回合結束，所有敵人獲得光明標記；光之族普攻被標記者額外 30 魔傷', () => {
    const hero = spawn('lightEmperor', 'A', { x: 0, y: 0 });
    const lightAlly = makeUnit('A', { x: 11, y: 11 }, { speed: 15 });
    lightAlly.races = ['light'];
    const human = makeUnit('A', { x: 12, y: 10 }, { speed: 14 });
    const hidden = foeAt({ x: 12, y: 12 }, { speed: 5 });
    const other = foeAt({ x: 12, y: 11 }, { speed: 5 });
    const state = start([hero, lightAlly, human, hidden, other]);
    applyEffect(state, { type: 'status', statusId: 'vanished', duration: 3 }, { unit: hidden });
    expect(canSeeUnit(state, 'A', hidden)).toBe(false);

    expect(cast(state, hero, 'divineGaze', hero.pos).ok).toBe(true);
    expect(canSeeUnit(state, 'A', hidden)).toBe(true);
    expect(hidden.statuses.some((s) => s.id === 'lightMark')).toBe(true);
    expect(other.statuses.find((s) => s.id === 'lightMark')?.duration).toBe(6);

    endUnitTurn(state);
    expect(canSeeUnit(state, 'A', hidden)).toBe(false);

    const hp = other.hp;
    run(state, { kind: 'attack', unitId: lightAlly.id, targetId: other.id });
    expect(hp - other.hp).toBe(20 + 10 + 30);
    endUnitTurn(state);
    const hp2 = other.hp;
    run(state, { kind: 'attack', unitId: human.id, targetId: other.id });
    expect(hp2 - other.hp).toBe(20 + 10);
  });
});

describe('光明帝皇：光之制裁', () => {
  it('對闇黑族造成傷害後生命 ≤ 15% 直接處決；其他種族不會', () => {
    const hero = spawn('lightEmperor', 'A', { x: 0, y: 0 });
    const dark = foeAt({ x: 2, y: 0 }, { maxHp: 100 });
    dark.races = ['dark'];
    const human = foeAt({ x: 0, y: 2 }, { maxHp: 100 });
    const state = start([hero, dark, human]);
    resolveDamage(state, { source: hero, target: dark, kind: 'true', amount: 84 });
    expect(dark.hp).toBe(16);
    resolveDamage(state, { source: hero, target: dark, kind: 'true', amount: 1 });
    expect(isAlive(dark)).toBe(false);

    resolveDamage(state, { source: hero, target: human, kind: 'true', amount: 95 });
    expect(human.hp).toBe(5);
  });

  it('被光明帝皇擊殺的闇黑族無法復活（凡黯的亡焰再臨不會發動）', () => {
    const hero = spawn('lightEmperor', 'A', { x: 0, y: 0 });
    const emperor = spawn('darkEmperor', 'B', { x: 2, y: 0 });
    const kin = foeAt({ x: 12, y: 12 });
    kin.races = ['dark'];
    const state = start([hero, emperor, kin]);
    resolveDamage(state, { source: hero, target: emperor, kind: 'true', amount: 99999 });
    expect(isAlive(emperor)).toBe(false);
    expect(emperor.pendingRevive).toBeUndefined();
  });
});

describe('光明帝皇：隊長效果', () => {
  it('光之族友軍物防與魔防 +80，其他種族沒有', () => {
    const hero = spawn('lightEmperor', 'A', { x: 0, y: 0 });
    const lightAlly = makeUnit('A', { x: 0, y: 1 });
    lightAlly.races = ['light'];
    const human = makeUnit('A', { x: 0, y: 2 });
    const state = start([hero, lightAlly, human, foeAt({ x: 12, y: 12 })], BIG, { A: hero.id });
    expect(effectiveStats(lightAlly, state)).toMatchObject({ pDef: 15 + 80, mDef: 8 + 80 });
    expect(effectiveStats(human, state)).toMatchObject({ pDef: 15, mDef: 8 });
    expect(effectiveStats(hero, state)).toMatchObject({ pDef: 80, mDef: 70 });
  });
});
