import { describe, expect, it } from 'vitest';
import unitsJson from '../src/data/units.json';
import { executeCommand, type Command, type TurnContext } from '../src/core/commands';
import { resolveDamage } from '../src/core/combat';
import type { Pos } from '../src/core/grid';
import { posKey } from '../src/core/grid';
import type { GameState } from '../src/core/state';
import { endUnitTurn, startNextRound } from '../src/core/turnOrder';
import { createUnit, effectiveStats, movePoints, type PlayerId, type Unit } from '../src/core/unit';
import { createSkillInstance, type LeaderEffectDef } from '../src/core/skills/defs';
import { applyEffect } from '../src/core/skills/effects';
import { registerPassives } from '../src/core/skills/passives';
import { canSee, canSeeUnit, perspectiveOf, visibleTiles } from '../src/core/vision';
import { describeTile } from '../src/ui/hud';
import { makeState, makeUnit } from './helpers';

const BIG = Array<string>(13).fill('.............');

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

/** 比艾雷斯（速度 95）慢的敵人，生命 1000、無防禦 */
const foeAt = (pos: Pos, overrides = {}) => makeUnit('B', pos, { speed: 30, maxHp: 1000, pDef: 0, mDef: 0, ...overrides });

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
const hasStatus = (unit: Unit, id: string) => unit.statuses.some((s) => s.id === id);

function nextTurnOf(state: GameState, unit: Unit): void {
  do endUnitTurn(state);
  while (state.turnQueue.currentUnitId() !== unit.id);
}

describe('艾雷斯：黑視通明', () => {
  it('視野穿透霧與高處，但障礙物仍會擋住', () => {
    const rows = [...BIG];
    rows[2] = '...f.........';
    rows[4] = '...#.........';
    const eres = spawn('eres', 'A', { x: 1, y: 2 });
    const normal = makeUnit('A', { x: 1, y: 4 });
    const state = start([eres, normal], rows);
    state.map.tiles[1][3].height = 2;

    const seen = visibleTiles(state, eres);
    expect(seen.has(posKey({ x: 4, y: 2 }))).toBe(true);
    expect(seen.has(posKey({ x: 4, y: 1 }))).toBe(true);
    expect(visibleTiles(state, { ...normal, pos: { x: 1, y: 2 } }).has(posKey({ x: 4, y: 1 }))).toBe(false);
    expect(visibleTiles(state, normal).has(posKey({ x: 4, y: 4 }))).toBe(false);

    eres.pos = { x: 1, y: 4 };
    expect(visibleTiles(state, eres).has(posKey({ x: 4, y: 4 }))).toBe(false);
  });

  it('視野內的敵人被標記、受到的傷害 +10%，離開視野就移除標記', () => {
    const eres = spawn('eres', 'A', { x: 2, y: 2 });
    const foe = foeAt({ x: 4, y: 2 });
    const state = start([eres, foe]);
    expect(hasStatus(foe, 'eresMark')).toBe(true);
    expect(resolveDamage(state, { source: eres, target: foe, kind: 'physical', amount: 100 }).hpDamage).toBe(110);

    const from = { ...foe.pos };
    foe.pos = { x: 12, y: 12 };
    state.events.emit('unitPushed', { unit: foe, from, to: foe.pos, cause: 'skill' }, state);
    expect(hasStatus(foe, 'eresMark')).toBe(false);
  });
});

describe('艾雷斯：靈霧延滯', () => {
  it('3×3 靈霧：霧中敵人移動點數減半，移動後速度 −8 到它下一個回合結束', () => {
    const eres = spawn('eres', 'A', { x: 2, y: 2 });
    const corner = foeAt({ x: 5, y: 3 });
    const outside = foeAt({ x: 6, y: 2 });
    const state = start([eres, corner, outside]);
    expect(cast(state, eres, 'spiritMist', { x: 4, y: 2 }).ok).toBe(true);
    expect(eres.energy).toBe(60);
    expect(hasStatus(corner, 'mistbound')).toBe(true);
    expect(hasStatus(outside, 'mistbound')).toBe(false);

    nextTurnOf(state, corner);
    expect(movePoints(corner, state)).toBe(1.5);
    const moved = run(state, { kind: 'move', unitId: corner.id, path: [{ x: 5, y: 3 }, { x: 5, y: 4 }] }, { movePointsLeft: 1.5 });
    expect(moved.ok).toBe(true);
    expect(hasStatus(corner, 'mistbound')).toBe(false);
    expect(effectiveStats(corner, state).speed).toBe(22);

    nextTurnOf(state, corner);
    expect(effectiveStats(corner, state).speed).toBe(22);
    endUnitTurn(state);
    expect(effectiveStats(corner, state).speed).toBe(30);
  });

  it('查看地形時寫出這格有靈霧、剩餘回合與效果，靈霧外的格子不寫；雙方都看得到', () => {
    const eres = spawn('eres', 'A', { x: 2, y: 2 });
    const foe = foeAt({ x: 5, y: 3 });
    const state = start([eres, foe]);
    cast(state, eres, 'spiritMist', { x: 4, y: 2 });
    const seenByFoe = describeTile(state, { x: 5, y: 3 }, { perspective: perspectiveOf(state, 'B') });
    expect(seenByFoe).toContain('靈霧・剩 2 回合');
    expect(seenByFoe).toContain('移動點數減半');
    expect(seenByFoe).not.toContain('艾雷斯');
    // 地形一行、每個效果各一行，效果疊多了也看得清楚
    expect(seenByFoe.split('\n')).toEqual(['平地　高度 0', expect.stringMatching(/^靈霧・剩 2 回合（.+）$/)]);
    expect(describeTile(state, { x: 5, y: 3 }, { perspective: perspectiveOf(state, 'A') })).toContain('靈霧・剩 2 回合');
    expect(describeTile(state, { x: 6, y: 2 })).not.toContain('靈霧');
  });

  it('靈光一閃的偵查區域只有施放方在地形資訊裡看得到', () => {
    const eres = spawn('eres', 'A', { x: 2, y: 2 });
    const foe = foeAt({ x: 3, y: 2 });
    const state = start([eres, foe]);
    expect(cast(state, eres, 'illuminate', foe.pos).ok).toBe(true);
    expect(describeTile(state, foe.pos, { perspective: perspectiveOf(state, 'A') })).toContain('靈光');
    expect(describeTile(state, foe.pos, { perspective: perspectiveOf(state, 'B') })).not.toContain('靈光');
  });

  it('靈霧持續 2 回合，消失後霧中的敵人恢復正常', () => {
    const eres = spawn('eres', 'A', { x: 2, y: 2 });
    const foe = foeAt({ x: 4, y: 2 });
    const state = start([eres, foe]);
    cast(state, eres, 'spiritMist', foe.pos);
    nextTurnOf(state, eres);
    expect(hasStatus(foe, 'mistbound')).toBe(true);
    nextTurnOf(state, eres);
    expect(state.zones).toHaveLength(0);
    expect(hasStatus(foe, 'mistbound')).toBe(false);
  });
});

describe('艾雷斯：靈光一閃', () => {
  it('照亮任意位置（迷霧中也行）半徑 2 的區域 2 回合（含障礙後方與隱身單位），自身速度 +6 兩回合', () => {
    const rows = [...BIG];
    rows[10] = '.........#...';
    const eres = spawn('eres', 'A', { x: 2, y: 2 });
    const hidden = foeAt({ x: 10, y: 10 });
    const state = start([eres, hidden], rows);
    applyEffect(state, { type: 'status', statusId: 'vanished', duration: 2 }, { caster: hidden, unit: hidden });
    expect(canSee(state, 'A', hidden.pos)).toBe(false);

    expect(cast(state, eres, 'illuminate', { x: 10, y: 10 }).ok).toBe(true);
    expect(canSeeUnit(state, 'A', hidden)).toBe(true);
    expect(canSee(state, 'A', { x: 12, y: 10 })).toBe(true);
    expect(canSee(state, 'A', { x: 12, y: 11 })).toBe(false);
    expect(effectiveStats(eres, state).speed).toBe(44);
    nextTurnOf(state, eres);
    expect(effectiveStats(eres, state).speed).toBe(44);
    nextTurnOf(state, eres);
    expect(effectiveStats(eres, state).speed).toBe(38);
    expect(state.zones).toHaveLength(0);
  });

  it('先照亮遠處、移動，再對照亮的地方放靈霧', () => {
    const eres = spawn('eres', 'A', { x: 0, y: 0 });
    const foe = foeAt({ x: 11, y: 11 });
    const state = start([eres, foe]);
    const ctx = freshCtx();
    expect(cast(state, eres, 'spiritMist', foe.pos, ctx).error).toBe('看不見目標');
    expect(cast(state, eres, 'illuminate', foe.pos, ctx).ok).toBe(true);
    expect(run(state, { kind: 'move', unitId: eres.id, path: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }, ctx).ok).toBe(true);
    expect(cast(state, eres, 'spiritMist', foe.pos, ctx).ok).toBe(true);
  });
});

describe('艾雷斯：幻視引爆', () => {
  it('只對被標記的敵人造成 150 真實傷害，並全圖可見到回合結束', () => {
    const eres = spawn('eres', 'A', { x: 2, y: 2 });
    const marked = foeAt({ x: 4, y: 2 });
    const far = foeAt({ x: 12, y: 12 });
    const state = start([eres, marked, far]);
    eres.energy = 100;

    expect(cast(state, eres, 'visionBurst', eres.pos).ok).toBe(true);
    expect(marked.hp).toBe(850);
    expect(far.hp).toBe(1000);
    expect(canSeeUnit(state, 'A', far)).toBe(true);
    endUnitTurn(state);
    expect(canSeeUnit(state, 'A', far)).toBe(false);
  });
});

describe('艾雷斯：隊長《預兆壓制》', () => {
  it('所有友軍視野 +1；友軍施加的緩速與靈霧多持續 1 回合', () => {
    const eres = spawn('eres', 'A', { x: 2, y: 2 });
    const ally = makeUnit('A', { x: 2, y: 6 });
    const foe = foeAt({ x: 4, y: 2 });
    const state = start([eres, ally, foe], BIG, { A: eres.id });
    expect(effectiveStats(ally, state).vision).toBe(5);
    expect(effectiveStats(eres, state).vision).toBe(5);

    applyEffect(state, { type: 'status', statusId: 'sluggish', duration: 1 }, { caster: ally, unit: foe });
    expect(foe.statuses.find((s) => s.id === 'sluggish')?.duration).toBe(2);

    cast(state, eres, 'spiritMist', foe.pos);
    expect(state.zones[0].turnsLeft).toBe(3);
    nextTurnOf(state, foe);
    run(state, { kind: 'move', unitId: foe.id, path: [{ x: 4, y: 2 }, { x: 4, y: 3 }] });
    expect(foe.statuses.find((s) => s.id === 'mistDrag')?.duration).toBe(3);
  });
});
