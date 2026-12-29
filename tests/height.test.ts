import { describe, expect, it } from 'vitest';
import { executeCommand } from '../src/core/commands';
import { computeReachable } from '../src/core/movement';
import type { GameState } from '../src/core/state';
import { applyEffect } from '../src/core/skills/effects';
import { visibleTiles } from '../src/core/vision';
import { describeTile } from '../src/ui/hud';
import { makeState, makeUnit } from './helpers';

const OPEN = Array<string>(5).fill('.......');

function setHeight(state: GameState, x: number, y: number, h: 0 | 1 | 2): void {
  state.map.tiles[y][x].height = h;
}

describe('高度：移動', () => {
  it('往上一層多耗 1 移動點，一次爬 2 層走不上去；往下不加成本', () => {
    const unit = makeUnit('A', { x: 0, y: 0 }, { speed: 90 });
    const state = makeState(OPEN, [unit]);
    setHeight(state, 1, 0, 1);
    setHeight(state, 2, 0, 2);
    setHeight(state, 0, 1, 2);
    const reach = computeReachable(state, unit);
    expect(reach.get('1,0')?.cost).toBe(2);
    expect(reach.get('2,0')?.cost).toBe(4);
    expect(reach.get('3,0')?.cost).toBe(5);
    // (0,1) 四周都是高度 0，爬不上去
    expect(reach.has('0,1')).toBe(false);
  });

  it('被推往高出 2 層的格子視同撞牆', () => {
    const pusher = makeUnit('A', { x: 0, y: 0 });
    const target = makeUnit('B', { x: 1, y: 0 });
    const state = makeState(OPEN, [pusher, target]);
    setHeight(state, 2, 0, 2);
    applyEffect(state, { type: 'displace', mode: 'push', distance: 2 }, { caster: pusher, unit: target, origin: pusher.pos });
    expect(target.pos).toEqual({ x: 1, y: 0 });

    setHeight(state, 1, 0, 1);
    applyEffect(state, { type: 'displace', mode: 'push', distance: 2 }, { caster: pusher, unit: target, origin: pusher.pos });
    expect(target.pos).toEqual({ x: 3, y: 0 });
  });
});

describe('高度：視線與射程', () => {
  it('比觀看者高 2 層以上的格子擋住後方；站在高 1 的格子就看得過去', () => {
    const viewer = makeUnit('A', { x: 0, y: 2 }, { vision: 6 });
    const state = makeState(OPEN, [viewer]);
    setHeight(state, 2, 2, 2);
    let seen = visibleTiles(state, viewer);
    expect(seen.has('2,2')).toBe(true);
    expect(seen.has('4,2')).toBe(false);

    setHeight(state, 0, 2, 1);
    seen = visibleTiles(state, viewer);
    expect(seen.has('4,2')).toBe(true);
  });

  it('高度不影響普攻射程', () => {
    const high = makeUnit('A', { x: 0, y: 0 });
    const low = makeUnit('B', { x: 2, y: 0 });
    const state = makeState(OPEN, [high, low]);
    setHeight(state, 0, 0, 1);
    const ctx = () => ({ movePointsLeft: 0 });
    expect(executeCommand(state, { kind: 'attack', unitId: high.id, targetId: low.id }, ctx()).error).toBe('超出攻擊範圍');
  });

  it('站在高處每高 1 層視野 +1', () => {
    const viewer = makeUnit('A', { x: 0, y: 2 }, { vision: 3 });
    const state = makeState(OPEN, [viewer]);
    expect(visibleTiles(state, viewer).has('4,2')).toBe(false);
    setHeight(state, 0, 2, 1);
    expect(visibleTiles(state, viewer).has('4,2')).toBe(true);
    expect(visibleTiles(state, viewer).has('5,2')).toBe(false);
    setHeight(state, 0, 2, 2);
    expect(visibleTiles(state, viewer).has('5,2')).toBe(true);
  });

  it('站得和岩石頂一樣高就能越過岩石看到後方；霧照樣擋', () => {
    const viewer = makeUnit('A', { x: 0, y: 2 }, { vision: 5 });
    const state = makeState(['.......', '.......', '.#.f...', '.......', '.......'], [viewer]);
    let seen = visibleTiles(state, viewer);
    expect(seen.has('2,2')).toBe(false);

    setHeight(state, 0, 2, 1);
    seen = visibleTiles(state, viewer);
    expect(seen.has('2,2')).toBe(true);
    expect(seen.has('3,2')).toBe(true); // 霧格本身看得到
    expect(seen.has('4,2')).toBe(false); // 霧後方仍被擋

    // 岩石也在高 1 的格子上時，站高 1 一樣看不過去
    setHeight(state, 1, 2, 1);
    expect(visibleTiles(state, viewer).has('2,2')).toBe(false);
  });

  it('磚牆高 2 層：戶外站在高 2 就看得過去；地下地圖頂到天花板，站得再高也看不過去', () => {
    const viewer = makeUnit('A', { x: 0, y: 2 }, { vision: 5 });
    const state = makeState(['.....', '.....', '.%...', '.....', '.....'], [viewer]);
    setHeight(state, 0, 2, 1);
    expect(visibleTiles(state, viewer).has('2,2')).toBe(false);
    setHeight(state, 0, 2, 2);
    expect(visibleTiles(state, viewer).has('2,2')).toBe(true);
    state.map.ceiling = 2;
    expect(visibleTiles(state, viewer).has('2,2')).toBe(false);
  });

  it('站在岩石頂上算高 1 層：視野 +1，也看得過其他岩石', () => {
    const viewer = makeUnit('A', { x: 0, y: 2 }, { vision: 3 });
    const state = makeState(['.......', '.......', '#.#....', '.......', '.......'], [viewer]);
    const seen = visibleTiles(state, viewer);
    expect(seen.has('4,2')).toBe(true);
    expect(seen.has('5,2')).toBe(false);
  });
});

describe('高度：格子資訊', () => {
  it('指向格子時一律顯示高度，平地也顯示 0', () => {
    const state = makeState(OPEN, []);
    setHeight(state, 1, 0, 2);
    expect(describeTile(state, { x: 0, y: 0 })).toContain('高度 0');
    expect(describeTile(state, { x: 1, y: 0 })).toContain('高度 2');
  });

  it('岩石、磚牆顯示頂端的高度；地下地圖頂到天花板的磚牆與鐵柵欄越不過，顯示 ∞', () => {
    const state = makeState(['#%H..'], []);
    expect(describeTile(state, { x: 0, y: 0 })).toContain('高度 1');
    expect(describeTile(state, { x: 1, y: 0 })).toContain('高度 2');
    expect(describeTile(state, { x: 2, y: 0 })).toContain('高度 ∞');
    state.map.ceiling = 2;
    expect(describeTile(state, { x: 1, y: 0 })).toContain('高度 ∞');
  });
});
