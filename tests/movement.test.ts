import { describe, expect, it } from 'vitest';
import { executeCommand } from '../src/core/commands';
import { startNextRound } from '../src/core/turnOrder';
import { computeReachable, pathTo } from '../src/core/movement';
import { moveBreakdown, movePoints } from '../src/core/unit';
import { posKey } from '../src/core/grid';
import { makeState, makeUnit } from './helpers';

describe('movement Dijkstra', () => {
  it('speed 30 = 3.0 移動點，空地曼哈頓 3 步內可達', () => {
    const unit = makeUnit('A', { x: 3, y: 3 }, { speed: 30 });
    const state = makeState(['.......', '.......', '.......', '.......', '.......', '.......', '.......'], [unit]);

    const reach = computeReachable(state, unit);
    expect(reach.has(posKey({ x: 6, y: 3 }))).toBe(true); // 距離 3
    expect(reach.has(posKey({ x: 5, y: 4 }))).toBe(true); // 距離 3
    expect(reach.has(posKey({ x: 3, y: 0 }))).toBe(true); // 距離 3
    expect(reach.has(posKey({ x: 6, y: 4 }))).toBe(false); // 距離 4
    // 剩餘點數正確
    expect(reach.get(posKey({ x: 6, y: 3 }))!.remaining).toBeCloseTo(0);
    expect(reach.get(posKey({ x: 4, y: 3 }))!.remaining).toBeCloseTo(2);
  });

  it('障礙物阻擋並迫使繞路', () => {
    const unit = makeUnit('A', { x: 0, y: 1 }, { speed: 30 });
    const state = makeState(['.....', '.#...', '.....'], [unit]);

    const reach = computeReachable(state, unit);
    expect(reach.has(posKey({ x: 1, y: 1 }))).toBe(false); // 障礙本身不可進
    // (2,1) 直線 2 步被擋，繞路需 4 步 > 3 點 → 不可達
    expect(reach.has(posKey({ x: 2, y: 1 }))).toBe(false);
    // 繞上方 (1,0)→(2,0) 可達
    expect(reach.has(posKey({ x: 2, y: 0 }))).toBe(true);
  });

  it('其他單位佔位的格不可進入', () => {
    const unit = makeUnit('A', { x: 0, y: 0 }, { speed: 20 });
    const blocker = makeUnit('B', { x: 1, y: 0 });
    const state = makeState(['...', '...'], [unit, blocker]);

    const reach = computeReachable(state, unit);
    expect(reach.has(posKey({ x: 1, y: 0 }))).toBe(false);
    expect(reach.has(posKey({ x: 0, y: 1 }))).toBe(true);
  });

  it('pathTo 回溯出連續相鄰的最短路徑', () => {
    const unit = makeUnit('A', { x: 0, y: 0 }, { speed: 40 });
    const state = makeState(['....', '.##.', '....'], [unit]);

    const reach = computeReachable(state, unit);
    const path = pathTo(reach, { x: 3, y: 1 });
    expect(path).not.toBeNull();
    expect(path![0]).toEqual({ x: 0, y: 0 });
    expect(path![path!.length - 1]).toEqual({ x: 3, y: 1 });
    // 每步皆相鄰
    for (let i = 1; i < path!.length; i++) {
      const d = Math.abs(path![i].x - path![i - 1].x) + Math.abs(path![i].y - path![i - 1].y);
      expect(d).toBe(1);
    }
    // 不可達目標回傳 null
    expect(pathTo(reach, { x: 1, y: 1 })).toBeNull();
  });

  it('浮點預算：2.5 點走不了第 3 步（剩餘不足一步作廢）', () => {
    const unit = makeUnit('A', { x: 0, y: 0 });
    const state = makeState(['.....'], [unit]);

    const reach = computeReachable(state, unit, 2.5);
    expect(reach.has(posKey({ x: 2, y: 0 }))).toBe(true);
    expect(reach.get(posKey({ x: 2, y: 0 }))!.remaining).toBeCloseTo(0.5);
    expect(reach.has(posKey({ x: 3, y: 0 }))).toBe(false);
  });
});

describe('移動點算法（HUD 顯示）', () => {
  it('列出每項速度與移動點修正，算出的移動點和實際一致', () => {
    const unit = makeUnit('A', { x: 0, y: 0 }, { speed: 30 });
    const state = makeState(['*..'], [unit]);
    unit.items = ['boots'];
    unit.statuses = [{ id: 'mistbound', duration: 2 }];
    const info = moveBreakdown(unit, state);
    expect(info.speed).toBe(50); // 基礎 30＋疾行靴 10＋冰面 10
    expect(info.factors).toEqual([
      { label: '疾行靴', amount: '+10' },
      { label: '冰面', amount: '+10' },
      { label: '靈霧', amount: '移動點 −50%' },
    ]);
    expect(info.points).toBe(2.5);
    expect(movePoints(unit, state)).toBe(2.5);
  });
});

describe('移動指令依隊伍真正知道的地圖', () => {
  it('開發者關掉迷霧（全圖可見）時，迷霧中的敵人照樣不擋路線規劃，走到撞上才停下', () => {
    const me = makeUnit('A', { x: 0, y: 0 }, { speed: 40, vision: 1 });
    const foe = makeUnit('B', { x: 2, y: 0 }, { speed: 10 });
    const state = makeState(['.....'], [me, foe]);
    state.config = { ...state.config, debugFullVision: true };
    startNextRound(state);
    const path = [0, 1, 2, 3].map((x) => ({ x, y: 0 }));
    const result = executeCommand(state, { kind: 'move', unitId: me.id, path }, { movePointsLeft: movePoints(me, state) });
    expect(result.ok).toBe(true);
    expect(me.pos).toEqual({ x: 1, y: 0 });
  });
});
