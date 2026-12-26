import { describe, expect, it } from 'vitest';
import { executeCommand, type TurnContext } from '../src/core/commands';
import { registerCreeps } from '../src/core/creeps';
import { registerBountyListeners } from '../src/core/economy';
import type { Pos } from '../src/core/grid';
import type { GameState } from '../src/core/state';
import { endUnitTurn, startNextRound } from '../src/core/turnOrder';
import { effectiveStats, isAlive, type Unit } from '../src/core/unit';
import { registerPassives } from '../src/core/skills/passives';
import { makeState, makeUnit } from './helpers';

// 測試地圖的部署區：A 為最左欄、B 為最右欄
const ROWS = ['.....', '.....', '.....'];

function setup(units: Unit[], creepSpawns: { pos: Pos; creepId: string }[] = [], rows = ROWS): GameState {
  const state = makeState(rows, units);
  state.map.creepSpawns = creepSpawns;
  registerBountyListeners(state);
  registerPassives(state);
  registerCreeps(state);
  startNextRound(state);
  return state;
}

const freshTurn = (): TurnContext => ({ movePointsLeft: 3, hasActed: false });

function creepOf(state: GameState): Unit {
  const creep = state.units.find((u) => u.owner === 'neutral');
  if (!creep) throw new Error('地圖上沒有野怪');
  return creep;
}

/** 結束回合直到進入指定輪 */
function advanceToRound(state: GameState, round: number): void {
  while (state.round < round) endUnitTurn(state);
}

describe('裝備', () => {
  it('屬性加成與附帶的被動都計入最終屬性', () => {
    const a = makeUnit('A', { x: 0, y: 1 });
    const state = setup([a]);
    a.items = ['sword', 'eagleCharm'];
    const stats = effectiveStats(a, state);
    expect(stats.pAtk).toBe(30);
    expect(stats.vision).toBe(5);
  });

  it('自己的回合站在己方部署區可購買，扣金幣且不耗行動', () => {
    const a = makeUnit('A', { x: 0, y: 1 });
    const state = setup([a]);
    a.gold = 200;
    const ctx = freshTurn();
    expect(executeCommand(state, { kind: 'buyItem', unitId: a.id, itemId: 'sword' }, ctx)).toEqual({ ok: true });
    expect(a.gold).toBe(50);
    expect(a.items).toEqual(['sword']);
    expect(ctx.hasActed).toBe(false);
  });

  it('不在己方部署區、不是自己的回合都不能購買', () => {
    const a = makeUnit('A', { x: 1, y: 1 });
    const b = makeUnit('B', { x: 4, y: 1 }, { speed: 20 });
    const state = setup([a, b]);
    a.gold = b.gold = 500;
    expect(executeCommand(state, { kind: 'buyItem', unitId: a.id, itemId: 'sword' }, freshTurn()).error).toBe('須站在己方部署區內才能買賣裝備');
    expect(executeCommand(state, { kind: 'buyItem', unitId: b.id, itemId: 'sword' }, freshTurn()).error).toBe('只能在自己的回合買賣裝備');
    expect(a.items).toEqual([]);
    expect(b.items).toEqual([]);
  });

  it('金幣不足或裝備欄已滿不能購買', () => {
    const a = makeUnit('A', { x: 0, y: 1 });
    const state = setup([a]);
    a.gold = 149;
    expect(executeCommand(state, { kind: 'buyItem', unitId: a.id, itemId: 'sword' }, freshTurn()).error).toBe('金幣不足');
    a.gold = 1000;
    a.items = ['boots', 'boots', 'boots'];
    expect(executeCommand(state, { kind: 'buyItem', unitId: a.id, itemId: 'sword' }, freshTurn()).error).toBe('裝備欄已滿');
    expect(a.gold).toBe(1000);
  });

  it('買生命上限裝備同量補血；半價賣出後空出欄位並截掉超出的生命', () => {
    const a = makeUnit('A', { x: 0, y: 1 });
    const state = setup([a]);
    a.gold = 130;
    executeCommand(state, { kind: 'buyItem', unitId: a.id, itemId: 'heartstone' }, freshTurn());
    expect(a.hp).toBe(130);

    expect(executeCommand(state, { kind: 'sellItem', unitId: a.id, slot: 0 }, freshTurn())).toEqual({ ok: true });
    expect(a.gold).toBe(65);
    expect(a.items).toEqual([]);
    expect(a.hp).toBe(100);
  });
});

describe('金幣獲取', () => {
  it('擊殺敵方角色得擊殺賞金，並記入收入紀錄', () => {
    const a = makeUnit('A', { x: 1, y: 1 }, { pAtk: 500 });
    const b = makeUnit('B', { x: 2, y: 1 }, { speed: 20 });
    const state = setup([a, b]);
    executeCommand(state, { kind: 'attack', unitId: a.id, targetId: b.id }, freshTurn());
    expect(isAlive(b)).toBe(false);
    expect(a.gold).toBe(state.config.killBounty);
    expect(state.goldLog).toEqual([{ unitId: a.id, amount: state.config.killBounty, source: 'kill', round: 1 }]);
  });

  it('goldEarned 監聽者改寫的金額就是實得金額（發大財的掛勾點）', () => {
    const a = makeUnit('A', { x: 1, y: 1 }, { pAtk: 500 });
    const b = makeUnit('B', { x: 2, y: 1 }, { speed: 20 });
    const state = setup([a, b]);
    state.events.on('goldEarned', (ev) => {
      ev.amount *= 2;
    });
    executeCommand(state, { kind: 'attack', unitId: a.id, targetId: b.id }, freshTurn());
    expect(a.gold).toBe(state.config.killBounty * 2);
    expect(state.goldLog[0].amount).toBe(state.config.killBounty * 2);
  });
});

describe('中立野怪', () => {
  it('依地圖生成，不排入行動順序', () => {
    const a = makeUnit('A', { x: 0, y: 1 });
    const state = setup([a], [{ pos: { x: 3, y: 1 }, creepId: 'boar' }]);
    const creep = creepOf(state);
    expect(creep.pos).toEqual({ x: 3, y: 1 });
    expect(state.turnQueue.toArray(state)).toEqual([a.id]);
  });

  it('被射程內的普攻打中會反擊，射程外的攻擊不會', () => {
    const melee = makeUnit('A', { x: 1, y: 1 }, { pDef: 0, mDef: 0 });
    const state = setup([melee], [{ pos: { x: 2, y: 1 }, creepId: 'boar' }]);
    executeCommand(state, { kind: 'attack', unitId: melee.id, targetId: creepOf(state).id }, freshTurn());
    expect(melee.hp).toBe(85);

    const archer = makeUnit('A', { x: 0, y: 1 }, { atkRange: 3 });
    const state2 = setup([archer], [{ pos: { x: 2, y: 1 }, creepId: 'boar' }]);
    executeCommand(state2, { kind: 'attack', unitId: archer.id, targetId: creepOf(state2).id }, freshTurn());
    expect(archer.hp).toBe(100);
    expect(archer.pShield).toBe(15);
  });

  it('被反擊致死時攻擊者的回合直接結束', () => {
    const a = makeUnit('A', { x: 1, y: 1 }, { pDef: 0, mDef: 0 });
    const b = makeUnit('B', { x: 4, y: 1 }, { speed: 20 });
    const state = setup([a, b], [{ pos: { x: 2, y: 1 }, creepId: 'boar' }]);
    a.hp = 10;
    executeCommand(state, { kind: 'attack', unitId: a.id, targetId: creepOf(state).id }, freshTurn());
    expect(isAlive(a)).toBe(false);
    expect(state.turnQueue.currentUnitId()).toBe(b.id);
  });

  it('擊殺野怪得野怪賞金，不觸發擊殺敵人類被動', () => {
    const a = makeUnit('A', { x: 1, y: 1 }, { pAtk: 500 });
    a.passiveIds = ['soulSiphon'];
    const state = setup([a], [{ pos: { x: 2, y: 1 }, creepId: 'boar' }]);
    a.energy = 0;
    executeCommand(state, { kind: 'attack', unitId: a.id, targetId: creepOf(state).id }, freshTurn());
    expect(isAlive(creepOf(state))).toBe(false);
    expect(a.gold).toBe(state.config.creepBounty);
    expect(state.goldLog[0].source).toBe('creep');
    expect(a.energy).toBe(0);
  });

  it('陣亡 N 輪後的整輪結束時在生成點全滿重生；生成點被佔據就延到下一輪', () => {
    const a = makeUnit('A', { x: 1, y: 1 }, { pAtk: 500 });
    const state = setup([a], [{ pos: { x: 2, y: 1 }, creepId: 'boar' }]);
    state.config.creepRespawnRounds = 2;
    const creep = creepOf(state);
    executeCommand(state, { kind: 'attack', unitId: a.id, targetId: creep.id }, freshTurn());

    advanceToRound(state, 3); // 第 2 輪結束：還沒到
    expect(isAlive(creep)).toBe(false);
    a.pos = { x: 2, y: 1 }; // 佔住生成點
    advanceToRound(state, 4); // 第 3 輪結束：該重生但被擋
    expect(isAlive(creep)).toBe(false);
    a.pos = { x: 1, y: 1 };
    advanceToRound(state, 5);
    expect(isAlive(creep)).toBe(true);
    expect(creep.pos).toEqual({ x: 2, y: 1 });
    expect(creep.hp).toBe(80);
  });

  it('站在強風格不會在輪末被吹走', () => {
    const a = makeUnit('A', { x: 0, y: 0 });
    const state = setup([a], [{ pos: { x: 2, y: 1 }, creepId: 'boar' }]);
    for (const tile of state.map.tiles[1]) tile.wind = { dir: 'E', level: 4 };
    advanceToRound(state, 2);
    expect(creepOf(state).pos).toEqual({ x: 2, y: 1 });
  });
});
