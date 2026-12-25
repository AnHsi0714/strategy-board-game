import { describe, expect, it } from 'vitest';
import { posKey } from '../src/core/grid';
import { executeCommand } from '../src/core/commands';
import { startNextRound } from '../src/core/turnOrder';
import { registerVisionMemory, teamVision, updateExplored, visibleTiles } from '../src/core/vision';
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
  it('看過的格子離開視野後仍記得', () => {
    const u = makeUnit('A', { x: 0, y: 0 }, { vision: 2 });
    const state = makeState(['.........'], [u]);
    state.config.debugFullVision = false;
    updateExplored(state);
    u.pos = { x: 6, y: 0 };
    updateExplored(state);
    expect(state.explored.A.has(posKey({ x: 1, y: 0 }))).toBe(true);
    expect(teamVision(state, 'A').has(posKey({ x: 1, y: 0 }))).toBe(false);
    expect(state.explored.A.has(posKey({ x: 3, y: 0 }))).toBe(false);
    expect(state.explored.B.size).toBe(0);
  });

  it('移動時自動更新探索記憶', () => {
    const u = makeUnit('A', { x: 0, y: 0 }, { vision: 1, speed: 40 });
    const state = makeState(['......'], [u]);
    registerVisionMemory(state);
    startNextRound(state);
    expect(state.explored.A.has(posKey({ x: 3, y: 0 }))).toBe(false);
    const path = [0, 1, 2].map((x) => ({ x, y: 0 }));
    executeCommand(state, { kind: 'move', unitId: u.id, path }, { movePointsLeft: 4, hasActed: false });
    expect(state.explored.A.has(posKey({ x: 3, y: 0 }))).toBe(true);
  });
});

describe('M6 攻擊與技能需看見目標', () => {
  it('目標被障礙物遮住時無法普攻，看得見才可以', () => {
    const archer = makeUnit('A', { x: 0, y: 1 }, { atkRange: 4 });
    const hidden = makeUnit('B', { x: 3, y: 1 });
    const state = makeState(['....', '..#.', '....'], [archer, hidden]);
    state.config.debugFullVision = false;
    const ctx = () => ({ movePointsLeft: 0, hasActed: false });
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
    const ctx = { movePointsLeft: 0, hasActed: false };
    const res = executeCommand(state, { kind: 'skill', unitId: scout.id, skillId: 'frostTouch', target: { x: 2, y: 1 } }, ctx);
    expect(res).toEqual({ ok: false, error: '看不見目標' });
  });
});
