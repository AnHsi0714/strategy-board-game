import { describe, expect, it } from 'vitest';
import { posKey } from '../src/core/grid';
import { executeCommand } from '../src/core/commands';
import { startNextRound } from '../src/core/turnOrder';
import { registerVisionMemory, teamVision, updateExplored, visibleTiles } from '../src/core/vision';
import { computeReachable } from '../src/core/movement';
import { effectiveWindAt } from '../src/core/terrain/wind';
import { transformTerrain } from '../src/core/terrain/terrain';
import type { Pos } from '../src/core/grid';
import { describeTile } from '../src/ui/hud';
import { makeState, makeUnit } from './helpers';

const seen = (set: Set<string>, x: number, y: number) => set.has(posKey({ x, y }));

describe('M6 shadowcasting 視野', () => {
  it('障礙物本身可見，但擋住正後方', () => {
    const u = makeUnit('A', { x: 0, y: 1 }, { vision: 6 });
    const state = makeState(['.......', '..#....', '.......'], [u]);
    const v = visibleTiles(state, u);
    expect(seen(v, 2, 1)).toBe(true);
    expect(seen(v, 3, 1)).toBe(false);
    expect(seen(v, 5, 1)).toBe(false);
    expect(seen(v, 2, 0)).toBe(true);
    expect(seen(v, 1, 2)).toBe(true);
  });

  it('霧格同樣擋住後方，後方的盲區隨距離擴大', () => {
    const u = makeUnit('A', { x: 0, y: 2 }, { vision: 6 });
    const state = makeState(['.......', '.......', '.f.....', '.......', '.......'], [u]);
    const v = visibleTiles(state, u);
    expect(seen(v, 1, 2)).toBe(true);
    expect(seen(v, 2, 2)).toBe(false);
    expect(seen(v, 4, 2)).toBe(false);
    expect(seen(v, 5, 3)).toBe(false); // 遠處的扇形盲區比靠近霧的地方寬
    expect(seen(v, 2, 3)).toBe(true);
  });

  it('霧疊在水上：照樣擋住後方視線，底下仍是水，不適水的角色走不進去；格子資訊同時寫出水與霧', () => {
    const u = makeUnit('A', { x: 0, y: 0 }, { vision: 6 });
    const state = makeState(['.F...'], [u]);
    const v = visibleTiles(state, u);
    expect(seen(v, 1, 0)).toBe(true);
    expect(seen(v, 2, 0)).toBe(false);
    expect(computeReachable(state, u).has('1,0')).toBe(false);
    const info = describeTile(state, { x: 1, y: 0 });
    expect(info).toContain('水');
    expect(info).toContain('有霧');
  });

  it('水上的霧在水結冰後還在', () => {
    const u = makeUnit('A', { x: 0, y: 0 }, { vision: 6 });
    const state = makeState(['.F...'], [u]);
    expect(transformTerrain(state, { x: 1, y: 0 }, 'freeze')).toBe(true);
    expect(state.map.tiles[0][1]).toMatchObject({ terrainId: 'ice', fog: true });
    expect(seen(visibleTiles(state, u), 2, 0)).toBe(false);
  });

  it('視野半徑採曼哈頓距離（菱形）', () => {
    const u = makeUnit('A', { x: 3, y: 3 }, { vision: 2 });
    const state = makeState(Array(7).fill('.......'), [u]);
    const v = visibleTiles(state, u);
    expect(seen(v, 5, 3)).toBe(true);
    expect(seen(v, 4, 4)).toBe(true);
    expect(seen(v, 5, 4)).toBe(false);
    expect(v.size).toBe(13);
  });

  it('視野 0 只看得到自己所站的格子', () => {
    const u = makeUnit('A', { x: 1, y: 0 }, { vision: 0 });
    const state = makeState(['...'], [u]);
    expect([...visibleTiles(state, u)]).toEqual([posKey({ x: 1, y: 0 })]);
  });

  it('隊伍視野為我方存活單位的聯集，不含敵方視野', () => {
    const a1 = makeUnit('A', { x: 0, y: 0 }, { vision: 1 });
    const a2 = makeUnit('A', { x: 6, y: 0 }, { vision: 1 });
    const b = makeUnit('B', { x: 3, y: 0 }, { vision: 1 });
    const state = makeState(['.......'], [a1, a2, b]);
    state.config.debugFullVision = false;
    const v = teamVision(state, 'A');
    expect(seen(v, 1, 0)).toBe(true);
    expect(seen(v, 5, 0)).toBe(true);
    expect(seen(v, 3, 0)).toBe(false);
  });
});

describe('M6 戰爭迷霧記憶', () => {
  it('開局雙方都記得整張原始地圖，看不見的格子也知道地形', () => {
    const u = makeUnit('A', { x: 0, y: 0 }, { vision: 1 });
    const state = makeState(['....#..~.'], [u]);
    expect(teamVision(state, 'A').has(posKey({ x: 4, y: 0 }))).toBe(false);
    for (const side of ['A', 'B'] as const) {
      expect(state.explored[side].size).toBe(9);
      expect(state.explored[side].get('4,0')?.terrainId).toBe('obstacle');
      expect(state.explored[side].get('7,0')?.terrainId).toBe('water');
    }
  });

  it('移動中看見的地形變化會更新記憶', () => {
    const u = makeUnit('A', { x: 0, y: 0 }, { vision: 1, speed: 40 });
    const state = makeState(['....#.'], [u]);
    registerVisionMemory(state);
    startNextRound(state);
    transformTerrain(state, { x: 4, y: 0 }, 'destroy');
    expect(state.explored.A.get('4,0')?.terrainId).toBe('obstacle');
    const path = [0, 1, 2, 3].map((x) => ({ x, y: 0 }));
    executeCommand(state, { kind: 'move', unitId: u.id, path }, { movePointsLeft: 4 });
    expect(state.explored.A.get('4,0')?.terrainId).toBe('rubble');
  });
});

describe('M6 攻擊與技能需看見目標', () => {
  it('目標被障礙物遮住時無法普攻，看得見才可以', () => {
    const archer = makeUnit('A', { x: 0, y: 1 }, { atkRange: 4 });
    const hidden = makeUnit('B', { x: 3, y: 1 });
    const state = makeState(['....', '..#.', '....'], [archer, hidden]);
    state.config.debugFullVision = false;
    const ctx = () => ({ movePointsLeft: 0 });
    const blocked = executeCommand(state, { kind: 'attack', unitId: archer.id, targetId: hidden.id }, ctx());
    expect(blocked).toEqual({ ok: false, error: '看不見目標' });
    hidden.pos = { x: 1, y: 2 };
    expect(executeCommand(state, { kind: 'attack', unitId: archer.id, targetId: hidden.id }, ctx()).ok).toBe(true);
  });

  it('需視野的技能不能指定看不見的格子', () => {
    const scout = makeUnit('A', { x: 0, y: 1 }, { vision: 5 });
    scout.skills = [{ skillId: 'frostTouch', cd: 0 }];
    const state = makeState(['....', '.#~.', '....'], [scout]);
    state.config.debugFullVision = false;
    const ctx = { movePointsLeft: 0 };
    const res = executeCommand(state, { kind: 'skill', unitId: scout.id, skillId: 'frostTouch', target: { x: 2, y: 1 } }, ctx);
    expect(res).toEqual({ ok: false, error: '看不見目標' });
  });
});

describe('M6 迷霧資訊不外洩', () => {
  it('移動範圍不會在迷霧中的敵人位置留下破洞', () => {
    const mover = makeUnit('A', { x: 0, y: 0 }, { vision: 1, speed: 50 });
    const hidden = makeUnit('B', { x: 3, y: 0 });
    const state = makeState(['......'], [mover, hidden]);
    const reach = computeReachable(state, mover);
    expect(reach.has('3,0')).toBe(true);
    expect(reach.has('5,0')).toBe(true);
  });

  it('看得見的敵人照常擋路', () => {
    const mover = makeUnit('A', { x: 0, y: 0 }, { vision: 4, speed: 50 });
    const enemy = makeUnit('B', { x: 3, y: 0 });
    const state = makeState(['......'], [mover, enemy]);
    expect(computeReachable(state, mover).has('3,0')).toBe(false);
  });

  it('路徑撞上迷霧中的敵人時停在前一格，保留剩餘移動點', () => {
    const mover = makeUnit('A', { x: 0, y: 0 }, { vision: 1, speed: 50 });
    const hidden = makeUnit('B', { x: 3, y: 0 });
    const state = makeState(['......'], [mover, hidden]);
    const interrupted: Pos[] = [];
    state.events.on('moveInterrupted', ({ at, blockedBy }) => {
      interrupted.push(at);
      expect(blockedBy?.id).toBe(hidden.id);
    });
    const ctx = { movePointsLeft: 5 };
    const path = [0, 1, 2, 3, 4, 5].map((x) => ({ x, y: 0 }));
    expect(executeCommand(state, { kind: 'move', unitId: mover.id, path }, ctx).ok).toBe(true);
    expect(mover.pos).toEqual({ x: 2, y: 0 });
    expect(ctx.movePointsLeft).toBe(3);
    expect(interrupted).toEqual([{ x: 2, y: 0 }]);
  });

  it('實際風級只計算看得見的阻擋', () => {
    const a = makeUnit('B', { x: 1, y: 0 });
    const b = makeUnit('B', { x: 2, y: 0 });
    const state = makeState(['......'], [a, b]);
    for (let x = 0; x < 6; x++) state.map.tiles[0][x].wind = { dir: 'E', level: 4 };
    expect(effectiveWindAt(state, { x: 3, y: 0 })!.level).toBe(3); // 全知：兩人擋風
    // 兩人所站的格子在迷霧中（只有記憶），其餘看得見
    const visible = new Set(['0,0', '3,0', '4,0', '5,0']);
    const memory = new Map(['1,0', '2,0'].map((k) => [k, { ...state.map.tiles[0][Number(k[0])] }]));
    expect(effectiveWindAt(state, { x: 3, y: 0 }, { perspective: { owner: 'A', visible, trueSight: new Set(), concealed: new Set(), memory, revealed: new Set() } })!.level).toBe(4);
  });

  it('看不見時發生的地形變化不會更新記憶，重新看見才更新', () => {
    const u = makeUnit('A', { x: 0, y: 0 }, { vision: 2 });
    const state = makeState(['..#....'], [u]);
    updateExplored(state);
    u.pos = { x: 6, y: 0 };
    transformTerrain(state, { x: 2, y: 0 }, 'destroy');
    updateExplored(state);
    expect(state.map.tiles[0][2].terrainId).toBe('rubble');
    expect(state.explored.A.get('2,0')?.terrainId).toBe('obstacle');
    u.pos = { x: 0, y: 0 };
    updateExplored(state);
    expect(state.explored.A.get('2,0')?.terrainId).toBe('rubble');
  });

  it('開局就知道的障礙物照常擋住移動範圍', () => {
    const mover = makeUnit('A', { x: 0, y: 0 }, { vision: 1, speed: 70 });
    const state = makeState(['.....#.'], [mover]);
    updateExplored(state);
    expect(computeReachable(state, mover).has('5,0')).toBe(false);
  });

  it('看不見時才出現的障礙物不會在移動範圍留下破洞，走到才停下', () => {
    const mover = makeUnit('A', { x: 0, y: 0 }, { vision: 1, speed: 70 });
    const state = makeState(['.......'], [mover]);
    updateExplored(state);
    state.map.tiles[0][5] = { terrainId: 'obstacle', obstacleHp: 500 };
    const reach = computeReachable(state, mover);
    expect(reach.has('5,0')).toBe(true);
    expect(reach.has('6,0')).toBe(true);

    const reasons: string[] = [];
    state.events.on('moveInterrupted', ({ reason }) => reasons.push(reason));
    const ctx = { movePointsLeft: 7 };
    const path = [0, 1, 2, 3, 4, 5, 6].map((x) => ({ x, y: 0 }));
    expect(executeCommand(state, { kind: 'move', unitId: mover.id, path }, ctx).ok).toBe(true);
    expect(mover.pos).toEqual({ x: 4, y: 0 });
    expect(ctx.movePointsLeft).toBe(3);
    expect(reasons).toEqual(['terrain']);
  });

  it('移動範圍依記憶中的地形：看不見時被打爆的障礙物仍視為障礙', () => {
    const mover = makeUnit('A', { x: 0, y: 0 }, { vision: 2, speed: 70 });
    const state = makeState(['..#....'], [mover]);
    updateExplored(state);
    mover.pos = { x: 6, y: 0 };
    transformTerrain(state, { x: 2, y: 0 }, 'destroy');
    updateExplored(state);
    const reach = computeReachable(state, mover);
    expect(reach.has('3,0')).toBe(true);
    expect(reach.has('2,0')).toBe(false);
    expect(reach.has('1,0')).toBe(false);
  });
});
