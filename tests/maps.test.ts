import { describe, expect, it } from 'vitest';
import { autoDeployPositions, mapUnavailableReason } from '../src/core/draft';
import { DIR_VECTORS, eq, type Dir } from '../src/core/grid';
import { computeReachable } from '../src/core/movement';
import { createGameState, loadMap } from '../src/core/state';
import { isPipe, isWater, pipeOpenings, terrainEntryCost } from '../src/core/terrain/terrain';
import { MAPS } from '../src/data/maps/index';
import { makeMap, makeUnit } from './helpers';

describe('地圖選擇', () => {
  it('搶奪攻防戰只能選有目標點的地圖', () => {
    const map = makeMap(['....', '....']);
    expect(mapUnavailableReason(map, 'annihilation', 10)).toBeNull();
    expect(mapUnavailableReason(map, 'ctf', 10)).toContain('目標點');
    map.objectiveSpawns = [{ x: 1, y: 0 }];
    expect(mapUnavailableReason(map, 'ctf', 10)).toBeNull();
  });

  it('角色全場唯一：角色數少於（人數＋ban 數）× 2 的地圖不能選', () => {
    const map = makeMap(['....', '....']);
    map.teamSize = 5;
    map.bansPerSide = 2;
    expect(mapUnavailableReason(map, 'annihilation', 13)).toBe('需要 14 名角色，目前只有 13 名');
    expect(mapUnavailableReason(map, 'annihilation', 14)).toBeNull();
  });
});

describe.each(MAPS.map((raw) => [raw.name, raw] as const))('地圖資料：%s', (_name, raw) => {
  const map = loadMap(raw);

  it('雙方部署區擺得下出戰人數', () => {
    for (const side of ['A', 'B'] as const) {
      expect(autoDeployPositions(map, side, map.teamSize)).toHaveLength(map.teamSize);
    }
  });

  it('目標點與野怪點在界內、不在部署區，目標點可站立', () => {
    const inZone = (p: { x: number; y: number }) => [...map.deployZones.A, ...map.deployZones.B].some((z) => eq(z, p));
    for (const p of [...(map.objectiveSpawns ?? []), ...(map.creepSpawns ?? []).map((c) => c.pos)]) {
      expect(p.x >= 0 && p.y >= 0 && p.x < map.width && p.y < map.height).toBe(true);
      expect(inZone(p)).toBe(false);
    }
    for (const p of map.objectiveSpawns ?? []) {
      const tile = map.tiles[p.y][p.x];
      expect(isWater(tile) || !isFinite(terrainEntryCost(tile))).toBe(false);
    }
  });

  it('每個管口都通到可以走的格子，不會有鑽進去出不來的死管', () => {
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        if (!isPipe(map.tiles[y][x])) continue;
        const at = (d: Dir) => map.tiles[y + DIR_VECTORS[d].y]?.[x + DIR_VECTORS[d].x];
        for (const d of pipeOpenings(at)) {
          const next = at(d);
          expect(next && !isWater(next) && isFinite(terrainEntryCost(next)), `(${x},${y}) 往${d}`).toBe(true);
        }
      }
    }
  });

  it('非適水性角色不必下水、不必打破障礙也走得到對方部署區', () => {
    const [start] = autoDeployPositions(map, 'A', 1);
    const walker = makeUnit('A', start);
    const state = createGameState(map, [walker], { seed: 1 });
    state.config.debugFullVision = true; // 迷霧中沒探索過的格子會當成平地，必須用真實地形尋路
    const reach = computeReachable(state, walker, map.width * map.height * 3);
    expect(map.deployZones.B.some((p) => reach.has(`${p.x},${p.y}`))).toBe(true);
  });
});
