import { describe, expect, it } from 'vitest';
import { executeCommand, type TurnContext } from '../src/core/commands';
import { computeReachable } from '../src/core/movement';
import { posKey } from '../src/core/grid';
import { tileAt } from '../src/core/state';
import { registerTerrainRules, tickStationCooldowns, tryStationCharge } from '../src/core/terrain/terrain';
import { blocksVision, sealsToCeiling } from '../src/core/terrain/terrain';
import { makeState, makeUnit } from './helpers';

const ctx = (): TurnContext => ({ movePointsLeft: 3 });

describe('鐵柵欄', () => {
  it('擋路但不擋視線；打掉後變成水泥走道', () => {
    const u = makeUnit('A', { x: 0, y: 0 }, { pAtk: 100, mAtk: 50 });
    const state = makeState(['.H.'], [u]);
    expect(blocksVision(state, { x: 1, y: 0 })).toBe(false);
    expect(computeReachable(state, u).has('2,0')).toBe(false);
    expect(tileAt(state, { x: 1, y: 0 }).obstacleHp).toBe(300);

    executeCommand(state, { kind: 'attackTile', unitId: u.id, pos: { x: 1, y: 0 } }, ctx());
    expect(tileAt(state, { x: 1, y: 0 }).terrainId).toBe('fence');
    executeCommand(state, { kind: 'attackTile', unitId: u.id, pos: { x: 1, y: 0 } }, ctx());
    const tile = tileAt(state, { x: 1, y: 0 });
    expect(tile.terrainId).toBe('concrete');
    expect(tile.obstacleHp).toBeUndefined();
    expect(computeReachable(state, u).has('2,0')).toBe(true);
  });

  it('不能用瞬移類落在柵欄上', () => {
    const state = makeState(['.H.'], []);
    expect(sealsToCeiling(state, tileAt(state, { x: 1, y: 0 }))).toBe(true);
  });
});

describe('M4 障礙物破壞', () => {
  it('攻擊障礙物扣除物攻＋魔攻，未歸零前仍阻擋', () => {
    const u = makeUnit('A', { x: 0, y: 0 }, { pAtk: 200, mAtk: 100 });
    const state = makeState(['.#.'], [u]);
    const r = executeCommand(state, { kind: 'attackTile', unitId: u.id, pos: { x: 1, y: 0 } }, ctx());
    expect(r.ok).toBe(true);
    expect(tileAt(state, { x: 1, y: 0 }).obstacleHp).toBe(200); // 500 − 300
    expect(tileAt(state, { x: 1, y: 0 }).terrainId).toBe('obstacle');
  });

  it('生命歸零轉為碎石：可通行、不擋視線、發出 tileChanged', () => {
    const u = makeUnit('A', { x: 0, y: 0 }, { pAtk: 400, mAtk: 100 });
    const state = makeState(['.#.'], [u]);
    const changed: string[] = [];
    state.events.on('tileChanged', ({ pos }) => changed.push(posKey(pos)));

    executeCommand(state, { kind: 'attackTile', unitId: u.id, pos: { x: 1, y: 0 } }, ctx());
    const tile = tileAt(state, { x: 1, y: 0 });
    expect(tile.terrainId).toBe('rubble');
    expect(tile.obstacleHp).toBeUndefined();
    expect(changed).toEqual(['1,0']);
    expect(blocksVision(state, { x: 1, y: 0 })).toBe(false);
    expect(computeReachable(state, u).has('2,0')).toBe(true);
  });

  it('超出射程、非障礙物格、能量不足都會被拒絕', () => {
    const u = makeUnit('A', { x: 0, y: 0 });
    const state = makeState(['..#'], [u]);
    expect(executeCommand(state, { kind: 'attackTile', unitId: u.id, pos: { x: 2, y: 0 } }, ctx()).ok).toBe(false);
    expect(executeCommand(state, { kind: 'attackTile', unitId: u.id, pos: { x: 1, y: 0 } }, ctx()).ok).toBe(false);
    u.pos = { x: 1, y: 0 };
    u.attackCost = 20;
    u.energy = 10;
    expect(executeCommand(state, { kind: 'attackTile', unitId: u.id, pos: { x: 2, y: 0 } }, ctx()).ok).toBe(false);
  });
});

describe('M4 能量補充站', () => {
  it('能量未滿時補充並進入冷卻；冷卻中不再補充', () => {
    const u = makeUnit('A', { x: 1, y: 0 });
    u.energy = 50;
    const state = makeState(['.E.'], [u]);
    expect(tryStationCharge(state, u, { x: 1, y: 0 })).toBe(20);
    expect(u.energy).toBe(70);
    expect(tileAt(state, { x: 1, y: 0 }).stationCooldown).toBe(3);
    expect(tryStationCharge(state, u, { x: 1, y: 0 })).toBe(0);
    expect(u.energy).toBe(70);
  });

  it('能量已滿不消耗站點；補充量不超過上限', () => {
    const u = makeUnit('A', { x: 1, y: 0 });
    const state = makeState(['.E.'], [u]);
    expect(tryStationCharge(state, u, { x: 1, y: 0 })).toBe(0);
    expect(tileAt(state, { x: 1, y: 0 }).stationCooldown).toBeUndefined();
    u.energy = 95;
    expect(tryStationCharge(state, u, { x: 1, y: 0 })).toBe(5);
    expect(u.energy).toBe(100);
  });

  it('移動「經過」能量站即觸發（tileEntered）', () => {
    const u = makeUnit('A', { x: 0, y: 0 });
    u.energy = 0;
    const state = makeState(['.E.'], [u]);
    registerTerrainRules(state);
    const path = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }];
    executeCommand(state, { kind: 'move', unitId: u.id, path }, ctx());
    expect(u.pos).toEqual({ x: 2, y: 0 });
    expect(u.energy).toBe(20);
  });

  it('冷卻每整輪 −1，歸零後可再次補充', () => {
    const u = makeUnit('A', { x: 1, y: 0 });
    u.energy = 0;
    const state = makeState(['.E.'], [u]);
    tryStationCharge(state, u, { x: 1, y: 0 });
    for (let i = 0; i < 3; i++) {
      expect(tryStationCharge(state, u, { x: 1, y: 0 })).toBe(0);
      tickStationCooldowns(state);
    }
    expect(tryStationCharge(state, u, { x: 1, y: 0 })).toBe(20);
  });
});
