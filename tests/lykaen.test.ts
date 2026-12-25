import { describe, expect, it } from 'vitest';
import unitsJson from '../src/data/units.json';
import { executeCommand, type Command } from '../src/core/commands';
import { resolveDamage } from '../src/core/combat';
import type { Pos } from '../src/core/grid';
import type { GameState } from '../src/core/state';
import { endUnitTurn, startNextRound } from '../src/core/turnOrder';
import { createUnit, type PlayerId, type Unit } from '../src/core/unit';
import { createSkillInstance, type LeaderEffectDef } from '../src/core/skills/defs';
import { applyEffect } from '../src/core/skills/effects';
import { registerPassives } from '../src/core/skills/passives';
import { BASE_STATS, makeState, makeUnit } from './helpers';

const OPEN = Array<string>(9).fill('.........');

function lykaen(owner: PlayerId, pos: Pos): Unit {
  const tpl = unitsJson.find((u) => u.id === 'lykaen');
  if (!tpl) throw new Error('缺少萊卡恩');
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

/** 生命 1000、慢速的敵人 */
const foeAt = (pos: Pos, overrides = {}) => makeUnit('B', pos, { speed: 20, maxHp: 1000, ...overrides });

function start(units: Unit[], rows = OPEN, leaders: GameState['leaders'] = {}): GameState {
  const state = makeState(rows, units);
  state.leaders = leaders;
  registerPassives(state);
  startNextRound(state);
  return state;
}

function run(state: GameState, cmd: Command) {
  return executeCommand(state, cmd, { movePointsLeft: 9, hasActed: false });
}

/** 結束回合直到再次輪到該單位 */
function nextTurnOf(state: GameState, unit: Unit): void {
  do endUnitTurn(state);
  while (state.turnQueue.currentUnitId() !== unit.id);
}

const cast = (state: GameState, unit: Unit, skillId: string, target: Pos | string) =>
  run(state, { kind: 'skill', unitId: unit.id, skillId, target });
const move = (state: GameState, unit: Unit, path: Pos[]) => run(state, { kind: 'move', unitId: unit.id, path });
const has = (unit: Unit, statusId: string) => unit.statuses.some((s) => s.id === statusId);

describe('萊卡恩：能量', () => {
  it('開局 60 能量（上限 100），每回合回 30，大招 100 能量要先存', () => {
    const hero = lykaen('A', { x: 0, y: 0 });
    expect(hero.energy).toBe(60);
    const state = start([hero, foeAt({ x: 1, y: 1 })]);
    expect(hero.energy).toBe(90);
    expect(cast(state, hero, 'soulseverArray', hero.pos).error).toBe('能量不足');
    nextTurnOf(state, hero);
    expect(hero.energy).toBe(100);
    expect(cast(state, hero, 'soulseverArray', hero.pos).ok).toBe(true);
  });
});

describe('萊卡恩：烈魂殘影', () => {
  it('移動後的殘影讓下一次敵方普攻落空，之後冷卻 3 回合', () => {
    const hero = lykaen('A', { x: 0, y: 0 });
    const foe = foeAt({ x: 2, y: 0 }, { atkRange: 2 });
    const state = start([hero, foe]);
    expect(move(state, hero, [{ x: 0, y: 0 }, { x: 1, y: 0 }]).ok).toBe(true);
    expect(has(hero, 'afterimage')).toBe(true);
    const hpBefore = hero.hp;
    expect(run(state, { kind: 'attack', unitId: foe.id, targetId: hero.id }).ok).toBe(true);
    expect(hero.hp).toBe(hpBefore);
    expect(hero.pShield).toBe(200);
    expect(has(hero, 'afterimage')).toBe(false);

    // 冷卻中移動不留殘影，普攻照常命中
    nextTurnOf(state, hero);
    move(state, hero, [{ x: 1, y: 0 }, { x: 1, y: 1 }]);
    expect(has(hero, 'afterimage')).toBe(false);
    nextTurnOf(state, hero);
    nextTurnOf(state, hero);
    expect(has(hero, 'afterimageCooldown')).toBe(false);
    move(state, hero, [{ x: 1, y: 1 }, { x: 1, y: 2 }]);
    expect(has(hero, 'afterimage')).toBe(true);
  });
});

describe('萊卡恩：幽魂斬', () => {
  it('直線 2 格內的敵人受 300 物傷，之後全部護盾歸零（含特殊護盾）；不傷友軍', () => {
    const hero = lykaen('A', { x: 0, y: 0 });
    const ally = makeUnit('A', { x: 1, y: 0 }, { speed: 10 });
    const foe = foeAt({ x: 2, y: 0 });
    const out = foeAt({ x: 3, y: 0 });
    const state = start([hero, ally, foe, out]);
    foe.pShield = 50;
    foe.mShield = 20;
    applyEffect(state, { type: 'status', statusId: 'overloadShield', duration: -1 }, { unit: foe });
    const allyHp = ally.hp;
    expect(cast(state, hero, 'phantomSlash', { x: 2, y: 0 }).ok).toBe(true);
    expect(foe.hp).toBe(1000 - (300 - 3 - 50));
    expect([foe.pShield, foe.mShield]).toEqual([0, 0]);
    expect(has(foe, 'overloadShield')).toBe(false);
    expect(out.hp).toBe(1000);
    expect(ally.hp).toBe(allyHp);
  });
});

describe('萊卡恩：靈焰破襲', () => {
  it('突進到目標身旁，造成 250 物傷＋100 魔傷並暈眩對方 1 回合', () => {
    const hero = lykaen('A', { x: 0, y: 0 });
    const foe = foeAt({ x: 2, y: 0 }, { pDef: 0, mDef: 0 });
    const state = start([hero, foe]);
    hero.energy = 100;
    expect(cast(state, hero, 'flameRaid', foe.id).ok).toBe(true);
    expect(hero.pos).toEqual({ x: 1, y: 0 });
    expect(foe.hp).toBe(1000 - 250 - 100);
    expect(has(hero, 'afterimage')).toBe(true);

    endUnitTurn(state);
    expect(state.turnQueue.currentUnitId()).toBe(foe.id);
    expect(move(state, foe, [{ x: 2, y: 0 }, { x: 3, y: 0 }]).error).toBe('暈眩中，無法移動');
    expect(run(state, { kind: 'attack', unitId: foe.id, targetId: hero.id }).error).toBe('暈眩中，無法攻擊');
    endUnitTurn(state);
    expect(has(foe, 'stun')).toBe(false);
  });

  it('目標本輪已行動過，暈眩仍會持續到它下一個回合', () => {
    const hero = lykaen('A', { x: 0, y: 0 });
    const foe = foeAt({ x: 2, y: 0 }, { speed: 95 });
    const state = start([hero, foe]);
    endUnitTurn(state);
    hero.energy = 100;
    expect(cast(state, hero, 'flameRaid', foe.id).ok).toBe(true);
    endUnitTurn(state);
    expect(state.turnQueue.currentUnitId()).toBe(foe.id);
    expect(has(foe, 'stun')).toBe(true);
  });

  it('目標身旁都站不了時不能施放', () => {
    const rows = ['.........', '........#', '.........', '.........', '.........', '.........', '.........', '.........', '.........'];
    const hero = lykaen('A', { x: 6, y: 0 });
    const blocker = makeUnit('A', { x: 7, y: 0 }, { speed: 10 });
    const foe = foeAt({ x: 8, y: 0 });
    const state = start([hero, blocker, foe], rows);
    expect(cast(state, hero, 'flameRaid', foe.id).error).toBe('目標旁沒有可站立的位置');
    expect(hero.energy).toBe(90);
  });
});

describe('萊卡恩：斷魂之陣', () => {
  it('2 格內敵人流血，之後對方 2 次回合開始各受 120 真傷', () => {
    const hero = lykaen('A', { x: 0, y: 0 });
    const near = foeAt({ x: 2, y: 0 });
    const far = foeAt({ x: 3, y: 0 });
    const state = start([hero, near, far]);
    hero.energy = 100;
    expect(cast(state, hero, 'soulseverArray', hero.pos).ok).toBe(true);
    expect([near.hp, far.hp]).toEqual([1000, 1000]);
    nextTurnOf(state, hero);
    expect([near.hp, far.hp]).toEqual([880, 1000]);
    nextTurnOf(state, hero);
    expect(near.hp).toBe(760);
    nextTurnOf(state, hero);
    expect(near.hp).toBe(760);
    expect(has(near, 'bleed')).toBe(false);
  });
});

describe('萊卡恩：隊長效果', () => {
  it('闇黑族（含自身）對有護盾的敵人傷害 +15%，其他種族不受影響', () => {
    const hero = lykaen('A', { x: 0, y: 0 });
    const kin = createUnit({ owner: 'A', name: '闇黑兵', races: ['dark'], base: BASE_STATS, pos: { x: 0, y: 2 } });
    const human = makeUnit('A', { x: 0, y: 4 });
    const foe = foeAt({ x: 8, y: 8 });
    const state = start([hero, kin, human, foe], OPEN, { A: hero.id });
    const hit = (source: Unit, shield: number) => {
      foe.hp = 1000;
      foe.pShield = shield;
      foe.mShield = 0;
      resolveDamage(state, { source, target: foe, kind: 'physical', amount: 100 });
      return 1000 - foe.hp;
    };
    expect(hit(kin, 1)).toBe(115 - 1);
    expect(hit(kin, 0)).toBe(100);
    expect(hit(hero, 1)).toBe(115 - 1);
    expect(hit(human, 1)).toBe(100 - 1);
  });
});
