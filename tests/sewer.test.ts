import { describe, expect, it } from 'vitest';
import { executeCommand, type TurnContext } from '../src/core/commands';
import { posKey } from '../src/core/grid';
import { computeReachable } from '../src/core/movement';
import { tileAt } from '../src/core/state';
import { registerTerrainRules } from '../src/core/terrain/terrain';
import { endUnitTurn, startNextRound } from '../src/core/turnOrder';
import { visibleTiles } from '../src/core/vision';
import { makeState, makeUnit } from './helpers';

const ctx = (): TurnContext => ({ movePointsLeft: 3, hasActed: false });

describe('下水道地形', () => {
  it('汙水比照水：非適水性角色整輪結束時待在汙水裡會落水扣血', () => {
    const u = makeUnit('A', { x: 1, y: 0 });
    const foe = makeUnit('B', { x: 3, y: 0 });
    const state = makeState(['.w..'], [u, foe]);
    registerTerrainRules(state);
    startNextRound(state);
    const round = state.round;
    while (state.round === round) endUnitTurn(state);
    expect(u.drownCount).toBe(1);
    expect(u.hp).toBe(100 - state.config.drownDamage);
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

});
