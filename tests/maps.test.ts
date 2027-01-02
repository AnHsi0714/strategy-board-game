import { describe, expect, it } from 'vitest';
import { autoDeployPositions, mapUnavailableReason } from '../src/core/draft';
import { DIR_VECTORS, eq, type Dir } from '../src/core/grid';
import { computeReachable } from '../src/core/movement';
import { createGameState, loadMap, withDeployLayout } from '../src/core/state';
import { isPipe, isWater, pipeOpenings, terrainEntryCost } from '../src/core/terrain/terrain';
import { MAPS } from '../src/data/maps/index';
import { makeMap, makeUnit } from './helpers';

describe('地圖選擇', () => {
  it('搶奪攻防戰只能選雙方各有兩個旗座的地圖', () => {
    const map = makeMap(['....', '....']);
    expect(mapUnavailableReason(map, 'annihilation', 10)).toBeNull();
    expect(mapUnavailableReason(map, 'ctf', 10)).toContain('旗座');
    map.flagBases = { A: [{ x: 1, y: 0 }], B: [{ x: 2, y: 0 }, { x: 2, y: 1 }] };
    expect(mapUnavailableReason(map, 'ctf', 10)).toContain('旗座');
    map.flagBases.A.push({ x: 1, y: 1 });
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

describe('部署區由多個矩形組成', () => {
  // 2V2：同一方佔左上與右下兩個角落
  const map = loadMap({
    name: '四角',
    width: 6,
    height: 6,
    legend: { '.': 'plain' },
    rows: ['......', '......', '......', '......', '......', '......'],
    deployZones: {
      A: [{ x: 0, y: 0, w: 2, h: 1 }, { x: 0, y: 1, w: 1, h: 1 }, { x: 4, y: 5, w: 2, h: 1 }, { x: 5, y: 4, w: 1, h: 1 }],
      B: [{ x: 4, y: 0, w: 2, h: 1 }, { x: 5, y: 1, w: 1, h: 1 }, { x: 0, y: 5, w: 2, h: 1 }, { x: 0, y: 4, w: 1, h: 1 }],
    },
    teamSize: 2,
  });

  it('各矩形的格子合起來就是該方部署區', () => {
    expect(map.deployZones.A).toHaveLength(6);
    expect(map.deployZones.A).toContainEqual({ x: 5, y: 4 });
    expect(map.deployZones.B).toContainEqual({ x: 0, y: 4 });
  });

  it('有其他部署方式時都展開成格子，開局時挑其中一種', () => {
    const raw = {
      name: '兩種部署',
      width: 4,
      height: 4,
      legend: { '.': 'plain' },
      rows: ['....', '....', '....', '....'],
      deployZones: { A: { x: 0, y: 0, w: 1, h: 4 }, B: { x: 3, y: 0, w: 1, h: 4 } },
      altDeployZones: [{ A: [{ x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 3, w: 1, h: 1 }], B: [{ x: 3, y: 0, w: 1, h: 1 }, { x: 3, y: 3, w: 1, h: 1 }] }],
    };
    const loaded = loadMap(raw);
    expect(loaded.deployLayouts).toHaveLength(2);
    expect(loaded.deployZones.A).toHaveLength(4);
    const alt = withDeployLayout(loaded, 1);
    expect(alt.deployZones.A).toEqual([{ x: 0, y: 0 }, { x: 0, y: 3 }]);
    expect(alt.tiles).toBe(loaded.tiles);
    expect(() => withDeployLayout(loaded, 2)).toThrow('沒有第 3 種部署方式');
  });

  it('自動擺位平均分到兩個角落', () => {
    const [p, q] = autoDeployPositions(map, 'A', 2);
    expect(p.y).toBeLessThan(2);
    expect(q.y).toBeGreaterThan(3);
  });
});

// 每一種部署方式都要檢查（每次進地圖隨機挑一種）
const LAYOUTS = MAPS.flatMap((raw) => loadMap(raw).deployLayouts.map((_, i) => [`${raw.name}・部署方式 ${i + 1}`, raw, i] as const));

describe.each(LAYOUTS)('地圖資料：%s', (_name, raw, layout) => {
  const map = withDeployLayout(loadMap(raw), layout);

  it('雙方部署區擺得下出戰人數', () => {
    for (const side of ['A', 'B'] as const) {
      expect(autoDeployPositions(map, side, map.teamSize)).toHaveLength(map.teamSize);
    }
  });

  it('旗座與野怪點在界內、不在部署區；旗座可站立', () => {
    const inZone = (p: { x: number; y: number }) => [...map.deployZones.A, ...map.deployZones.B].some((z) => eq(z, p));
    const bases = [...(map.flagBases?.A ?? []), ...(map.flagBases?.B ?? [])];
    for (const p of [...bases, ...(map.creepSpawns ?? []).map((c) => c.pos)]) {
      expect(p.x >= 0 && p.y >= 0 && p.x < map.width && p.y < map.height).toBe(true);
      expect(inZone(p)).toBe(false);
    }
    for (const p of bases) {
      const tile = map.tiles[p.y][p.x];
      expect(isWater(tile) || !isFinite(terrainEntryCost(tile))).toBe(false);
    }
  });

  it('雙方各有 A、B 兩個旗座，都在自己那一側（離己方部署區比離對方近）', () => {
    expect(map.flagBases?.A).toHaveLength(2);
    expect(map.flagBases?.B).toHaveLength(2);
    const near = (p: { x: number; y: number }, zone: { x: number; y: number }[]) => Math.min(...zone.map((z) => Math.abs(z.x - p.x) + Math.abs(z.y - p.y)));
    for (const [own, enemy] of [['A', 'B'], ['B', 'A']] as const) {
      for (const p of map.flagBases?.[own] ?? []) expect(near(p, map.deployZones[own]), `${own} (${p.x},${p.y})`).toBeLessThan(near(p, map.deployZones[enemy]));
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
