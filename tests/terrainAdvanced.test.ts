import { describe, expect, it } from 'vitest';
import type { Dir } from '../src/core/grid';
import type { GameState } from '../src/core/state';
import { loadMap, tileAt } from '../src/core/state';
import { computeReachable, stepCost } from '../src/core/movement';
import { effectiveStats, movePoints } from '../src/core/unit';
import { effectiveWindAt, windStepModifier } from '../src/core/terrain/wind';
import { flowStepModifier, isAquatic, settleDrowning } from '../src/core/terrain/water';
import { registerTerrainRules, settleRoundEndTerrain, transformTerrain } from '../src/core/terrain/terrain';
import { endUnitTurn, startNextRound } from '../src/core/turnOrder';
import { applyEffect } from '../src/core/skills/effects';
import { executeCommand } from '../src/core/commands';
import { createUnit } from '../src/core/unit';
import { BASE_STATS, makeState, makeUnit } from './helpers';

function setWind(state: GameState, x0: number, x1: number, y: number, dir: Dir, level: 1 | 2 | 3 | 4) {
  for (let x = x0; x <= x1; x++) state.map.tiles[y][x].wind = { dir, level };
}

describe('M5 風場有效等級', () => {
  it('計畫書範例：4 級風中三人順風排列，第三人感受 3 級', () => {
    const a = makeUnit('A', { x: 1, y: 0 });
    const b = makeUnit('A', { x: 2, y: 0 });
    const c = makeUnit('A', { x: 3, y: 0 });
    const state = makeState(['......'], [a, b, c]);
    setWind(state, 0, 5, 0, 'E', 4);
    expect(effectiveWindAt(state, a.pos)!.level).toBe(4);
    expect(effectiveWindAt(state, b.pos)!.level).toBe(4); // 1 個阻擋 → floor(1/2)=0
    expect(effectiveWindAt(state, c.pos)!.level).toBe(3);
    expect(effectiveWindAt(state, { x: 5, y: 0 })!.level).toBe(3); // 3 個阻擋
  });

  it('障礙物與單位都計為阻擋；回溯到風區邊緣即停止', () => {
    const u = makeUnit('A', { x: 3, y: 0 });
    const state = makeState(['.#....'], [u]);
    setWind(state, 0, 5, 0, 'E', 2);
    expect(effectiveWindAt(state, { x: 4, y: 0 })!.level).toBe(1); // 障礙＋單位
    // 風區從 x=2 才開始：x=1 的障礙不在風區內，不算
    const state2 = makeState(['.#....'], [makeUnit('A', { x: 3, y: 0 })]);
    setWind(state2, 2, 5, 0, 'E', 2);
    expect(effectiveWindAt(state2, { x: 4, y: 0 })!.level).toBe(2);
    expect(effectiveWindAt(state2, { x: 0, y: 0 })).toBeNull();
  });

  it('風向成本修正：弱風 ±0.5、強風 ±1、垂直 0、0 級無影響', () => {
    expect(windStepModifier('E', { dir: 'E', level: 1 })).toBe(-0.5);
    expect(windStepModifier('W', { dir: 'E', level: 2 })).toBe(0.5);
    expect(windStepModifier('E', { dir: 'E', level: 3 })).toBe(-1);
    expect(windStepModifier('W', { dir: 'E', level: 4 })).toBe(1);
    expect(windStepModifier('N', { dir: 'E', level: 4 })).toBe(0);
    expect(windStepModifier('E', { dir: 'E', level: 0 })).toBe(0);
  });

  it('stepCost：強風順風 0、逆風 2；移動者本身不擋自己的風', () => {
    const u = makeUnit('A', { x: 1, y: 0 });
    const state = makeState(['.....'], [u]);
    setWind(state, 0, 4, 0, 'E', 3);
    expect(stepCost(state, { x: 1, y: 0 }, { x: 2, y: 0 }, u)).toBe(0);
    expect(stepCost(state, { x: 1, y: 0 }, { x: 0, y: 0 }, u)).toBe(2);
    // speed 30：順風一路 0 成本可走到底
    const reach = computeReachable(state, u);
    expect(reach.get('4,0')!.cost).toBe(0);
  });

  it('輪末位於強風格被吹一格；弱風不吹；目標不可站立不吹', () => {
    const u = makeUnit('A', { x: 1, y: 0 });
    const state = makeState(['...#'], [u]);
    setWind(state, 0, 3, 0, 'E', 3);
    settleRoundEndTerrain(state, [u.id]);
    expect(u.pos).toEqual({ x: 2, y: 0 });
    settleRoundEndTerrain(state, [u.id]); // 前方是障礙
    expect(u.pos).toEqual({ x: 2, y: 0 });

    const v = makeUnit('A', { x: 0, y: 0 });
    const weak = makeState(['...'], [v]);
    setWind(weak, 0, 2, 0, 'E', 2);
    settleRoundEndTerrain(weak, [v.id]);
    expect(v.pos).toEqual({ x: 0, y: 0 });
  });
});

describe('M5 水與落水', () => {
  it('水流成本：順流 0.5、逆流 2、垂直 1；只在水格生效', () => {
    expect(flowStepModifier('S', { dir: 'S' })).toBe(-0.5);
    expect(flowStepModifier('N', { dir: 'S' })).toBe(1);
    expect(flowStepModifier('E', { dir: 'S' })).toBe(0);
    // 非適水性走不進水，流向成本只對適水性有意義
    const u = createUnit({ owner: 'A', name: '泳', races: ['human'], base: BASE_STATS, pos: { x: 0, y: 0 }, passiveIds: ['aquatic'] });
    const state = makeState(['~', '~', '*'], [u]);
    for (let y = 0; y < 3; y++) state.map.tiles[y][0].flow = { dir: 'S' };
    expect(stepCost(state, { x: 0, y: 0 }, { x: 0, y: 1 }, u)).toBe(0.5);
    expect(stepCost(state, { x: 0, y: 1 }, { x: 0, y: 2 }, u)).toBe(1); // 冰上流向不作用
  });

  it('非適水性不能走進水裡，但身在水中時可以走上岸；適水性可以下水', () => {
    const walker = makeUnit('A', { x: 0, y: 0 });
    const state = makeState(['.~~.'], [walker]);
    expect(stepCost(state, { x: 0, y: 0 }, { x: 1, y: 0 }, walker)).toBe(Infinity);
    expect(computeReachable(state, walker, 5).has('3,0')).toBe(false);
    expect(executeCommand(state, { kind: 'move', unitId: walker.id, path: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }, { movePointsLeft: 5, hasActed: false }).ok).toBe(false);
    expect(walker.pos).toEqual({ x: 0, y: 0 });

    walker.pos = { x: 1, y: 0 }; // 例如被推下水
    expect(stepCost(state, { x: 1, y: 0 }, { x: 0, y: 0 }, walker)).toBe(1);
    expect(stepCost(state, { x: 1, y: 0 }, { x: 2, y: 0 }, walker)).toBe(Infinity);

    const swimmer = createUnit({ owner: 'B', name: '泳', races: ['human'], base: BASE_STATS, pos: { x: 3, y: 0 }, passiveIds: ['aquatic'] });
    const pool = makeState(['.~~.'], [swimmer]);
    expect(computeReachable(pool, swimmer, 5).has('0,0')).toBe(true);
  });

  it('非適水性回合結束在水中扣血並累計，達上限直接陣亡', () => {
    const u = makeUnit('A', { x: 0, y: 0 }, { maxHp: 200 });
    const state = makeState(['~.'], [u]);
    settleDrowning(state, u);
    expect(u.hp).toBe(180);
    expect(u.drownCount).toBe(1);
    settleDrowning(state, u);
    expect(u.hp).toBe(160);
    settleDrowning(state, u);
    expect(u.hp).toBe(0);
    expect(u.drownCount).toBe(3);
  });

  it('適水性（海族或 aquatic 被動）不落水；不在水中不結算', () => {
    const fish = createUnit({ owner: 'A', name: '魚', races: ['merfolk'], base: BASE_STATS, pos: { x: 0, y: 0 } });
    const tagged = createUnit({ owner: 'A', name: '泳', races: ['human'], base: BASE_STATS, pos: { x: 0, y: 0 }, passiveIds: ['aquatic'] });
    const dry = makeUnit('A', { x: 1, y: 0 });
    const state = makeState(['~.'], [fish, dry]);
    expect(isAquatic(fish)).toBe(true);
    expect(isAquatic(tagged)).toBe(true);
    expect(settleDrowning(state, fish)).toBe(false);
    expect(settleDrowning(state, dry)).toBe(false);
    expect(fish.hp).toBe(100);
  });

  it('回合結束：先落水，再被水流沖一格（水流優先於風）', () => {
    const u = makeUnit('A', { x: 0, y: 0 });
    const state = makeState(['~', '~'], [u]);
    state.map.tiles[0][0].flow = { dir: 'S' };
    state.map.tiles[0][0].wind = { dir: 'E', level: 4 };
    settleRoundEndTerrain(state, [u.id]);
    expect(u.hp).toBe(80);
    expect(u.pos).toEqual({ x: 0, y: 1 });
  });

  it('地形在整輪結束才結算，不在個人回合結束時', () => {
    const u = makeUnit('A', { x: 0, y: 0 }, { speed: 40 });
    const other = makeUnit('B', { x: 2, y: 0 }, { speed: 20 });
    const state = makeState(['~..'], [u, other]);
    startNextRound(state);
    expect(state.turnQueue.currentUnitId()).toBe(u.id);
    endUnitTurn(state);
    expect(u.drownCount).toBe(0);
    expect(u.hp).toBe(100);
    endUnitTurn(state); // 最後一人結束 → 輪末結算
    expect(u.drownCount).toBe(1);
    expect(u.hp).toBe(80);
    expect(state.round).toBe(2);
  });

  it('輪末前離開水域就不會落水', () => {
    const walker = makeUnit('A', { x: 0, y: 0 }, { speed: 40 });
    const other = makeUnit('B', { x: 2, y: 1 }, { speed: 20 });
    const state = makeState(['~..', '...'], [walker, other]);
    startNextRound(state);
    const ctx = { movePointsLeft: 4, hasActed: false };
    const res = executeCommand(state, { kind: 'move', unitId: walker.id, path: [{ x: 0, y: 0 }, { x: 0, y: 1 }] }, ctx);
    expect(res.ok).toBe(true);
    endUnitTurn(state);
    endUnitTurn(state); // 輪末結算
    expect(walker.drownCount).toBe(0);
    expect(walker.hp).toBe(100);
  });

  it('輪末連鎖推動：前方的人被推走後，後方的人也跟著被推', () => {
    const back = makeUnit('A', { x: 0, y: 0 });
    const front = makeUnit('B', { x: 1, y: 0 });
    const state = makeState(['....'], [back, front]);
    setWind(state, 0, 2, 0, 'E', 4);
    settleRoundEndTerrain(state, [back.id, front.id]); // 後方的人先結算也一樣
    expect(back.pos).toEqual({ x: 1, y: 0 });
    expect(front.pos).toEqual({ x: 2, y: 0 });
  });

  it('輪末依行動順序結算：兩人被推向同一格時由先行動者占位', () => {
    const fast = makeUnit('A', { x: 0, y: 0 }, { speed: 40 });
    const slow = makeUnit('B', { x: 2, y: 0 }, { speed: 20 });
    const state = makeState(['...'], [fast, slow]);
    setWind(state, 0, 0, 0, 'E', 4);
    setWind(state, 2, 2, 0, 'W', 4);
    settleRoundEndTerrain(state, [fast.id, slow.id]);
    expect(fast.pos).toEqual({ x: 1, y: 0 });
    expect(slow.pos).toEqual({ x: 2, y: 0 });
  });
});

describe('M5 冰與雪', () => {
  it('站在冰上速度 +10（多一步）；雪 1/2/3 級 −10/−20/−30', () => {
    const u = makeUnit('A', { x: 0, y: 0 }, { speed: 30 });
    const state = makeState(['*s'], [u]);
    expect(effectiveStats(u, state).speed).toBe(40);
    expect(movePoints(u, state)).toBe(4);
    u.pos = { x: 1, y: 0 };
    for (const [lv, sp] of [[0, 30], [1, 20], [2, 10], [3, 0]] as const) {
      state.map.tiles[0][1].snowLevel = lv;
      expect(effectiveStats(u, state).speed).toBe(sp);
    }
  });

  it('冰雪改速影響下一輪排序快照', () => {
    const a = makeUnit('A', { x: 0, y: 0 }, { speed: 30 });
    const b = makeUnit('B', { x: 2, y: 0 }, { speed: 35 });
    const state = makeState(['*.s'], [a, b]);
    startNextRound(state);
    expect(state.turnQueue.toArray(state)).toEqual([a.id, b.id]); // a 40 > b 35−10=25
  });

  it('雪地每被經過 3 次降一級（含移動路徑上的經過）', () => {
    const u = makeUnit('A', { x: 0, y: 0 }, { speed: 90 });
    const state = makeState(['.s.'], [u]);
    registerTerrainRules(state);
    const ctx = { movePointsLeft: 99, hasActed: false };
    const there = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }];
    const back = [...there].reverse();
    executeCommand(state, { kind: 'move', unitId: u.id, path: there }, ctx);
    executeCommand(state, { kind: 'move', unitId: u.id, path: back }, ctx);
    expect(tileAt(state, { x: 1, y: 0 }).snowLevel).toBe(1);
    executeCommand(state, { kind: 'move', unitId: u.id, path: there }, ctx);
    expect(tileAt(state, { x: 1, y: 0 }).snowLevel).toBe(0);
    expect(tileAt(state, { x: 1, y: 0 }).snowPasses).toBe(0);
  });

  it('每 5 輪全場雪級 +1，上限 3', () => {
    const u = makeUnit('A', { x: 0, y: 0 });
    const state = makeState(['.s'], [u]);
    registerTerrainRules(state);
    state.map.tiles[0][1].snowLevel = 2;
    for (let r = 1; r <= 4; r++) state.events.emit('roundEnd', { round: r }, state);
    expect(tileAt(state, { x: 1, y: 0 }).snowLevel).toBe(2);
    state.events.emit('roundEnd', { round: 5 }, state);
    expect(tileAt(state, { x: 1, y: 0 }).snowLevel).toBe(3);
    state.events.emit('roundEnd', { round: 10 }, state);
    expect(tileAt(state, { x: 1, y: 0 }).snowLevel).toBe(3);
  });
});

describe('M5 地形轉換與地圖載入', () => {
  it('熱：冰→水（保留流向）、雪降級；凍：水→冰；毀：障礙→碎石', () => {
    const state = makeState(['*s~#'], [makeUnit('A', { x: 0, y: 0 })]);
    state.map.tiles[0][0].flow = { dir: 'S' };
    expect(transformTerrain(state, { x: 0, y: 0 }, 'heat')).toBe(true);
    expect(tileAt(state, { x: 0, y: 0 })).toMatchObject({ terrainId: 'water', flow: { dir: 'S' } });
    transformTerrain(state, { x: 1, y: 0 }, 'heat');
    expect(tileAt(state, { x: 1, y: 0 }).snowLevel).toBe(0);
    transformTerrain(state, { x: 2, y: 0 }, 'freeze');
    expect(tileAt(state, { x: 2, y: 0 }).terrainId).toBe('ice');
    transformTerrain(state, { x: 3, y: 0 }, 'destroy');
    expect(tileAt(state, { x: 3, y: 0 }).terrainId).toBe('rubble');
  });

  it('terrainTransform 效果原子作用在目標格', () => {
    const target = makeUnit('B', { x: 0, y: 0 });
    const state = makeState(['*.'], [target]);
    applyEffect(state, { type: 'terrainTransform', tag: 'heat' }, { unit: target, pos: target.pos });
    expect(tileAt(state, { x: 0, y: 0 }).terrainId).toBe('water');
  });

  it('loadMap 展開風區、水流與雪級矩形；雪地預設 1 級', () => {
    const map = loadMap({
      name: '測試地圖',
      width: 3,
      height: 2,
      legend: { '.': 'plain', '~': 'water', s: 'snow' },
      rows: ['.~s', '.~s'],
      deployZones: { A: { x: 0, y: 0, w: 1, h: 2 }, B: { x: 2, y: 0, w: 1, h: 2 } },
      winds: [{ x: 0, y: 0, w: 3, h: 1, dir: 'E', level: 4 }],
      flows: [{ x: 1, y: 0, w: 1, h: 2, dir: 'S' }],
      snowLevels: [{ x: 2, y: 1, w: 1, h: 1, level: 3 }],
    });
    expect(map.tiles[0][2].wind).toEqual({ dir: 'E', level: 4 });
    expect(map.tiles[1][0].wind).toBeUndefined();
    expect(map.tiles[1][1].flow).toEqual({ dir: 'S' });
    expect(map.tiles[0][2].snowLevel).toBe(1);
    expect(map.tiles[1][2].snowLevel).toBe(3);
  });
});
