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
import { spawnUnit } from '../src/core/setup';
import { unitLook } from '../src/render/unitArt';
import { makeState, makeUnit } from './helpers';

const OPEN = Array<string>(9).fill('.........');

function mazoul(owner: PlayerId, pos: Pos): Unit {
  const tpl = unitsJson.find((u) => u.id === 'mazoul');
  if (!tpl) throw new Error('缺少瑪咒');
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

/** 生命 1000、無防禦的慢速敵人 */
const foeAt = (pos: Pos, overrides = {}) => makeUnit('B', pos, { speed: 20, maxHp: 1000, pDef: 0, mDef: 0, ...overrides });

function start(units: Unit[], leaders: GameState['leaders'] = {}): GameState {
  const state = makeState(OPEN, units);
  state.leaders = leaders;
  registerPassives(state);
  startNextRound(state);
  return state;
}

function run(state: GameState, cmd: Command) {
  return executeCommand(state, cmd, { movePointsLeft: 9 });
}

/** 結束回合直到再次輪到該單位 */
function nextTurnOf(state: GameState, unit: Unit): void {
  do endUnitTurn(state);
  while (state.turnQueue.currentUnitId() !== unit.id);
}

const cast = (state: GameState, unit: Unit, skillId: string, target: Pos | string) =>
  run(state, { kind: 'skill', unitId: unit.id, skillId, target });
const has = (unit: Unit, statusId: string) => unit.statuses.some((s) => s.id === statusId);
const marks = (unit: Unit) => unit.statuses.find((s) => s.id === 'soulMark')?.stacks ?? (has(unit, 'soulMark') ? 1 : 0);
const mark = (state: GameState, unit: Unit, times: number) => {
  for (let i = 0; i < times; i++) applyEffect(state, { type: 'status', statusId: 'soulMark', duration: -1 }, { unit });
};
const skillIds = (unit: Unit) => unit.skills.map((s) => s.skillId);

describe('瑪咒：靈魂印記', () => {
  it('主動技命中後才上印記；最多 3 層，每層受到的真實傷害 +5%，不影響物理傷害', () => {
    const hero = mazoul('A', { x: 0, y: 0 });
    const foe = foeAt({ x: 2, y: 0 });
    const state = start([hero, foe]);
    expect(cast(state, hero, 'soulBind', foe.id).ok).toBe(true);
    expect(marks(foe)).toBe(1);
    expect(has(foe, 'silence')).toBe(false);

    mark(state, foe, 3);
    expect(marks(foe)).toBe(3);
    resolveDamage(state, { target: foe, kind: 'true', amount: 100 });
    expect(foe.hp).toBe(1000 - 115);
    resolveDamage(state, { target: foe, kind: 'physical', amount: 100 });
    expect(foe.hp).toBe(1000 - 115 - 100);
  });
});

describe('瑪咒：靈咒束縛', () => {
  it('定身；目標已有印記時再沉默', () => {
    const hero = mazoul('A', { x: 0, y: 0 });
    const foe = foeAt({ x: 2, y: 0 });
    const state = start([hero, foe]);
    mark(state, foe, 1);
    cast(state, hero, 'soulBind', foe.id);
    expect(has(foe, 'root')).toBe(true);
    expect(has(foe, 'silence')).toBe(true);
  });
});

describe('瑪咒：魂灼', () => {
  it('造成 層數 × 50 真傷（吃印記加成）並清除印記，之後被動再補上 1 層', () => {
    const hero = mazoul('A', { x: 0, y: 0 });
    const foe = foeAt({ x: 2, y: 0 });
    const state = start([hero, foe]);
    mark(state, foe, 3);
    expect(cast(state, hero, 'soulBurn', foe.id).ok).toBe(true);
    expect(foe.hp).toBe(1000 - 173); // 150 × 1.15，四捨五入
    expect(marks(foe)).toBe(1);
  });

  it('沒有印記時不造成傷害', () => {
    const hero = mazoul('A', { x: 0, y: 0 });
    const foe = foeAt({ x: 2, y: 0 });
    const state = start([hero, foe]);
    cast(state, hero, 'soulBurn', foe.id);
    expect(foe.hp).toBe(1000);
  });
});

describe('瑪咒：狂化變形', () => {
  it('化為靈獸 3 回合：近戰、生命 +250、速度 +6、換技能、停用印記；到期換回，祭司技能照常冷卻', () => {
    const hero = mazoul('A', { x: 0, y: 0 });
    const foe = foeAt({ x: 1, y: 0 });
    const state = start([hero, foe]);
    cast(state, hero, 'soulBind', foe.id);
    nextTurnOf(state, hero);
    expect(hero.energy).toBe(100);
    expect(cast(state, hero, 'berserkShift', hero.pos).ok).toBe(true);
    expect(skillIds(hero)).toEqual(['beastBite', 'stampede', 'berserkShift']);
    const stats = effectiveStats(hero, state);
    expect([stats.atkRange, stats.maxHp, stats.speed, hero.hp]).toEqual([1, 1450, 40, 1450]);
    expect(cast(state, hero, 'soulBind', foe.id).error).toBe('單位未持有此技能');

    nextTurnOf(state, hero);
    const before = marks(foe);
    expect(cast(state, hero, 'beastBite', foe.id).ok).toBe(true);
    expect(marks(foe)).toBe(before);

    nextTurnOf(state, hero);
    expect(has(hero, 'beastForm')).toBe(true);
    nextTurnOf(state, hero);
    expect(has(hero, 'beastForm')).toBe(false);
    expect(skillIds(hero)).toEqual(['soulBind', 'soulBurn', 'berserkShift']);
    expect(hero.skills[0].cd).toBe(0);
    expect(effectiveStats(hero, state).maxHp).toBe(1200);
    expect(hero.hp).toBe(1200);
  });

  it('靈獸型態期間畫面換成靈獸造型，到期換回祭司', () => {
    const hero = spawnUnit('mazoul', 'A', { x: 0, y: 0 });
    const state = start([hero, foeAt({ x: 5, y: 0 })]);
    expect(unitLook(hero)).toBe('mazoul');
    hero.energy = 100;
    cast(state, hero, 'berserkShift', hero.pos);
    expect(unitLook(hero)).toBe('mazoulBeast');
    for (let i = 0; i < 3; i++) nextTurnOf(state, hero);
    expect(has(hero, 'beastForm')).toBe(false);
    expect(unitLook(hero)).toBe('mazoul');
  });

  it('靈獸撕咬與普攻都回復造成傷害的 30%', () => {
    const hero = mazoul('A', { x: 0, y: 0 });
    const foe = foeAt({ x: 1, y: 0 }, { maxHp: 3000 });
    const state = start([hero, foe]);
    cast(state, hero, 'berserkShift', hero.pos);
    nextTurnOf(state, hero);
    hero.hp = 1000;
    cast(state, hero, 'beastBite', foe.id);
    expect(hero.hp).toBe(1000 + 38);
    nextTurnOf(state, hero);
    hero.hp = 1000;
    run(state, { kind: 'attack', unitId: hero.id, targetId: foe.id });
    expect(hero.hp).toBe(1000 + Math.round((40 + 180) * 0.3));
  });

  it('踐踏狂襲：突進到目標旁，100 物傷＋50 魔傷，緩速到對方下一個回合結束', () => {
    const hero = mazoul('A', { x: 0, y: 0 });
    const foe = foeAt({ x: 2, y: 0 });
    const state = start([hero, foe]);
    cast(state, hero, 'berserkShift', hero.pos);
    nextTurnOf(state, hero);
    hero.energy = 100;
    expect(cast(state, hero, 'stampede', foe.id).ok).toBe(true);
    expect(hero.pos).toEqual({ x: 1, y: 0 });
    expect(foe.hp).toBe(1000 - 150);
    expect(effectiveStats(foe, state).speed).toBe(10);
    nextTurnOf(state, hero);
    expect(effectiveStats(foe, state).speed).toBe(20);
  });
});

describe('瑪咒：隊長效果', () => {
  it('所有敵人受到的真實傷害 +10%；任何種族的友軍主動技命中都施加印記', () => {
    const hero = mazoul('A', { x: 0, y: 0 });
    const ally = createUnit({
      owner: 'A',
      name: '法師',
      races: ['human'],
      base: { maxHp: 100, pAtk: 0, mAtk: 20, pDef: 0, mDef: 0, speed: 10, atkRange: 3, vision: 5, maxEnergy: 100 },
      pos: { x: 0, y: 4 },
      skills: [createSkillInstance('fireball')],
    });
    const foe = foeAt({ x: 2, y: 4 });
    const state = start([hero, ally, foe], { A: hero.id });
    resolveDamage(state, { target: foe, kind: 'true', amount: 100 });
    expect(foe.hp).toBe(1000 - 110);
    expect(cast(state, ally, 'fireball', foe.id).ok).toBe(true);
    expect(marks(foe)).toBe(1);
  });
});
