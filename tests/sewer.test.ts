import { describe, expect, it } from 'vitest';
import { executeCommand, type TurnContext } from '../src/core/commands';
import { posKey } from '../src/core/grid';
import { computeReachable, stepCost } from '../src/core/movement';
import { tileAt } from '../src/core/state';
import { registerTerrainRules } from '../src/core/terrain/terrain';
import { endUnitTurn, startNextRound } from '../src/core/turnOrder';
import { canSeeUnit, visibleTiles } from '../src/core/vision';
import { makeState, makeUnit } from './helpers';

const ctx = (): TurnContext => ({ movePointsLeft: 3 });

describe('下水道地形', () => {
  it('汙水比照水：非適水性角色整輪結束時待在汙水裡會落水扣血', () => {
    const u = makeUnit('A', { x: 1, y: 0 }, { maxHp: 1000 });
    const foe = makeUnit('B', { x: 3, y: 0 });
    const state = makeState(['.w..'], [u, foe]);
    registerTerrainRules(state);
    startNextRound(state);
    const round = state.round;
    while (state.round === round) endUnitTurn(state);
    expect(u.drownCount).toBe(1);
    expect(u.hp).toBe(1000 - state.config.drownDamage);
  });

  it('獨木橋可以走、不會落水', () => {
    const u = makeUnit('A', { x: 1, y: 0 });
    const foe = makeUnit('B', { x: 3, y: 0 });
    const state = makeState(['.=..'], [u, foe]);
    registerTerrainRules(state);
    startNextRound(state);
    const round = state.round;
    while (state.round === round) endUnitTurn(state);
    expect([u.drownCount, u.hp]).toEqual([0, 100]);
  });

  it('非適水性走不進汙水，要過渠只能走獨木橋', () => {
    const u = makeUnit('A', { x: 0, y: 0 });
    const state = makeState(['.w.', '.=.'], [u]);
    const reach = computeReachable(state, u, 4);
    expect(reach.has(posKey({ x: 1, y: 0 }))).toBe(false);
    expect(reach.get(posKey({ x: 2, y: 0 }))?.prevKey).toBe(posKey({ x: 2, y: 1 })); // 繞橋過去
  });

  it('磚牆擋路、擋視線，而且打不壞', () => {
    const u = makeUnit('A', { x: 0, y: 0 });
    const state = makeState(['.%..'], [u]);
    expect(computeReachable(state, u).has(posKey({ x: 1, y: 0 }))).toBe(false);
    expect(visibleTiles(state, u).has(posKey({ x: 2, y: 0 }))).toBe(false);
    expect(executeCommand(state, { kind: 'attackTile', unitId: u.id, pos: { x: 1, y: 0 } }, ctx()).ok).toBe(false);
    expect(tileAt(state, { x: 1, y: 0 }).terrainId).toBe('brickWall');
  });

  it('管道可以鑽進去走，但擋住後方視線（管道格本身看得到）', () => {
    const u = makeUnit('A', { x: 0, y: 0 });
    const state = makeState(['.PP..'], [u]);
    expect(computeReachable(state, u).has(posKey({ x: 3, y: 0 }))).toBe(true);
    const seen = visibleTiles(state, u);
    expect(seen.has(posKey({ x: 1, y: 0 }))).toBe(true);
    expect(seen.has(posKey({ x: 3, y: 0 }))).toBe(false);
  });

  it('管道只能從管口進出、順著管子走，不能從側面鑽進或鑽出', () => {
    // 東西向直管 (1..3,0)，管口朝西、朝東
    const u = makeUnit('A', { x: 0, y: 1 });
    const state = makeState(['.PPP.', '.....'], [u]);
    expect(stepCost(state, { x: 1, y: 1 }, { x: 1, y: 0 }, u)).toBe(Infinity); // 從下方側面進不去
    expect(computeReachable(state, u, 2).get(posKey({ x: 1, y: 0 }))?.prevKey).toBe(posKey({ x: 0, y: 0 })); // 要繞到西口
    const inside = makeUnit('A', { x: 2, y: 0 });
    const s2 = makeState(['.PPP.', '.....'], [inside]);
    expect(stepCost(s2, { x: 2, y: 0 }, { x: 2, y: 1 }, inside)).toBe(Infinity); // 不能從中段鑽出
    expect(computeReachable(s2, inside, 2).has(posKey({ x: 4, y: 0 }))).toBe(true); // 從東口出去
  });

  it('彎管只通往相連的兩端', () => {
    // (1,0) 往東接 (2,0)，再往南轉到 (2,1)、(2,2)：管口在 (1,0) 西側與 (2,2) 南側
    const u = makeUnit('A', { x: 0, y: 0 });
    const state = makeState(['.PP.', '..P.', '..P.', '....'], [u]);
    const reach = computeReachable(state, u, 6);
    expect(reach.get(posKey({ x: 2, y: 3 }))?.prevKey).toBe(posKey({ x: 2, y: 2 })); // 穿過整根管子出南口
    expect(stepCost(state, { x: 3, y: 0 }, { x: 2, y: 0 }, u)).toBe(Infinity); // 彎頭東側沒有開口
    expect(stepCost(state, { x: 2, y: 1 }, { x: 3, y: 1 }, u)).toBe(Infinity);
  });

  it('站在管道裡左右被管壁擋住：只看得到管子前後，看出管口後是朝外的扇形', () => {
    const rows = ['.......', '.......', '.PPP...', '.......', '.......'];
    const viewer = makeUnit('A', { x: 2, y: 2 }, { vision: 4 });
    const seen = visibleTiles(makeState(rows, [viewer]), viewer);
    for (const p of ['1,2', '3,2', '0,2', '4,2', '5,2', '6,2', '4,1', '5,3']) expect(seen.has(p), p).toBe(true);
    for (const p of ['2,1', '2,3', '2,0', '1,1', '3,3']) expect(seen.has(p), p).toBe(false);
  });

  it('管道裡的敵人只有同在管子裡、或站在管口正外面的人看得見', () => {
    const rows = ['.......', '.......', '.PPP...', '.......', '.......'];
    const hidden = makeUnit('B', { x: 3, y: 2 });
    const outside = makeUnit('A', { x: 3, y: 0 }, { vision: 6 });
    let state = makeState(rows, [hidden, outside]);
    expect(visibleTiles(state, outside).has('3,2')).toBe(true); // 管道格本身看得到
    expect(canSeeUnit(state, 'A', hidden)).toBe(false);

    const atMouth = makeUnit('A', { x: 4, y: 2 });
    state = makeState(rows, [hidden, atMouth]);
    expect(canSeeUnit(state, 'A', hidden)).toBe(true);

    const inPipe = makeUnit('A', { x: 1, y: 2 });
    state = makeState(rows, [hidden, inPipe]);
    expect(canSeeUnit(state, 'A', hidden)).toBe(true);
  });
});
