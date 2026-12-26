import { describe, expect, it } from 'vitest';
import { executeCommand, type TurnContext } from '../src/core/commands';
import { resolveDamage } from '../src/core/combat';
import type { Pos } from '../src/core/grid';
import { annihilationMode, safeZone, shrinkRings } from '../src/core/modes/annihilation';
import { ctfMode, objectiveShownTo } from '../src/core/modes/ctf';
import { computeReachable } from '../src/core/movement';
import { createSkillInstance, skillDef } from '../src/core/skills/defs';
import { registerPassives } from '../src/core/skills/passives';
import { skillCost } from '../src/core/skills/skillSystem';
import { createGameState, type GameState } from '../src/core/state';
import { endUnitTurn, startNextRound } from '../src/core/turnOrder';
import { effectiveStats, isAlive, movePoints, type Unit } from '../src/core/unit';
import { registerVisionMemory } from '../src/core/vision';
import { makeMap, makeUnit } from './helpers';

const ROWS = ['.......', '.......', '.......', '.......', '.......'];

function setup(modeId: GameState['modeId'], units: Unit[], opts: { spawns?: Pos[]; rows?: string[] } = {}): GameState {
  const map = makeMap(opts.rows ?? ROWS);
  map.objectiveSpawns = opts.spawns;
  const state = createGameState(map, units, { modeId });
  registerPassives(state);
  registerVisionMemory(state);
  (modeId === 'ctf' ? ctfMode : annihilationMode).register(state);
  startNextRound(state);
  return state;
}

/** 讓本輪剩下的人都結束回合，直到下一輪開始 */
function finishRound(state: GameState): void {
  const round = state.round;
  while (state.round === round) endUnitTurn(state);
}

const kill = (state: GameState, target: Unit, source?: Unit) =>
  resolveDamage(state, { source, target, kind: 'true', amount: 9999 });

const freshTurn = (u: Unit, state: GameState): TurnContext => ({ movePointsLeft: movePoints(u, state) });

describe('殲滅戰縮圈', () => {
  it('第 shrinkStartRound 輪結束時縮第一圈，之後每 shrinkInterval 輪再縮一圈，最多留下中央', () => {
    const state = setup('annihilation', [makeUnit('A', { x: 3, y: 2 }), makeUnit('B', { x: 4, y: 2 })]);
    state.config.shrinkStartRound = 15;
    state.config.shrinkInterval = 3;
    expect([15, 16, 18, 19, 22, 99].map((r) => shrinkRings(state, r))).toEqual([0, 1, 1, 2, 2, 2]);
    expect(safeZone(state, 15)).toBeNull();
    expect(safeZone(state, 16)).toEqual({ x0: 1, y0: 1, x1: 5, y1: 3 });
  });

  it('新安全區先顯示一整輪：縮圈後的下一次輪末，圈外角色才扣真實傷害（無視護盾），圈內不受影響', () => {
    const edge = makeUnit('A', { x: 0, y: 0 }, { maxHp: 1000 });
    const inside = makeUnit('A', { x: 3, y: 2 }, { maxHp: 1000 });
    const foe = makeUnit('B', { x: 6, y: 4 }, { maxHp: 1000 });
    const state = setup('annihilation', [edge, inside, foe]);
    state.config.shrinkStartRound = 1;
    state.config.shrinkInterval = 5;
    finishRound(state); // 第 1 輪結束：縮第一圈，還不扣血
    expect([edge.hp, foe.hp]).toEqual([1000, 1000]);
    finishRound(state); // 第 2 輪結束：圈外扣血
    expect(edge.hp).toBe(1000 - state.config.outsideZoneDamage);
    expect(foe.hp).toBe(1000 - state.config.outsideZoneDamage);
    expect(inside.hp).toBe(1000);
  });

  it('對方全員陣亡獲勝；雙方同時全滅為平手', () => {
    const a = makeUnit('A', { x: 0, y: 0 });
    const b = makeUnit('B', { x: 6, y: 0 });
    const state = setup('annihilation', [a, b]);
    expect(annihilationMode.checkVictory(state)).toBeNull();
    kill(state, b);
    expect(annihilationMode.checkVictory(state)?.winner).toBe('A');
    kill(state, a);
    expect(annihilationMode.checkVictory(state)?.winner).toBe('draw');
  });
});

describe('搶奪攻防戰', () => {
  it('地圖沒有目標點時拒絕開局', () => {
    expect(() => setup('ctf', [makeUnit('A', { x: 0, y: 0 }), makeUnit('B', { x: 6, y: 0 })])).toThrow('objectiveSpawns');
  });

  it('走進目標格就撿起：之後速度 −10、每步多 0.5、技能能量 ×1.5（進位）', () => {
    const a = makeUnit('A', { x: 1, y: 2 }, { speed: 40 });
    a.skills = [createSkillInstance('warCry')];
    const b = makeUnit('B', { x: 6, y: 0 });
    const state = setup('ctf', [a, b], { spawns: [{ x: 2, y: 2 }] });
    const def = skillDef('warCry');
    if (def.kind !== 'active') throw new Error('warCry 應為主動技');
    expect(skillCost(state, a, def).energy).toBe(25);

    const ctx = freshTurn(a, state);
    expect(executeCommand(state, { kind: 'move', unitId: a.id, path: [{ x: 1, y: 2 }, { x: 2, y: 2 }] }, ctx)).toEqual({ ok: true });
    expect(state.objective?.carrierId).toBe(a.id);
    expect(effectiveStats(a, state).speed).toBe(30);
    expect(skillCost(state, a, def).energy).toBe(38);
    // 剩 3 點、每步 1.5：只走得了 2 格
    const reach = computeReachable(state, a, 3);
    expect(reach.has('4,2')).toBe(true);
    expect(reach.has('5,2')).toBe(false);
  });

  it('搬運者走進己方部署區即獲勝', () => {
    const a = makeUnit('A', { x: 3, y: 2 }, { speed: 40 });
    const b = makeUnit('B', { x: 6, y: 0 });
    const state = setup('ctf', [a, b], { spawns: [{ x: 2, y: 2 }] });
    executeCommand(state, { kind: 'move', unitId: a.id, path: [{ x: 3, y: 2 }, { x: 2, y: 2 }] }, freshTurn(a, state));
    expect(state.objective?.carrierId).toBe(a.id);
    expect(ctfMode.checkVictory(state)).toBeNull();
    executeCommand(state, { kind: 'move', unitId: a.id, path: [{ x: 2, y: 2 }, { x: 1, y: 2 }, { x: 0, y: 2 }] }, freshTurn(a, state));
    expect(ctfMode.checkVictory(state)).toEqual({ winner: 'A', reason: '目標物已搬回己方陣地' });
  });

  it('搬運者陣亡時目標掉在原地，任一方走進去都能撿起', () => {
    const a = makeUnit('A', { x: 1, y: 2 }, { speed: 40 });
    const b = makeUnit('B', { x: 4, y: 2 }, { speed: 30 });
    const state = setup('ctf', [a, b], { spawns: [{ x: 2, y: 2 }] });
    executeCommand(state, { kind: 'move', unitId: a.id, path: [{ x: 1, y: 2 }, { x: 2, y: 2 }, { x: 3, y: 2 }] }, freshTurn(a, state));
    kill(state, a, b);
    expect(state.objective?.carrierId).toBeUndefined();
    expect(state.objective?.pos).toEqual({ x: 3, y: 2 });
    executeCommand(state, { kind: 'move', unitId: b.id, path: [{ x: 4, y: 2 }, { x: 3, y: 2 }] }, freshTurn(b, state));
    expect(state.objective?.carrierId).toBe(b.id);
  });

  it('陣亡後經過 respawnRounds 輪（含陣亡那輪）於輪末回到己方部署區，全滿復活，行動前可改選位置', () => {
    const a = makeUnit('A', { x: 0, y: 1 }, { speed: 40 });
    const ally = makeUnit('A', { x: 0, y: 0 }, { speed: 35 });
    const b = makeUnit('B', { x: 6, y: 0 }, { speed: 30 });
    const state = setup('ctf', [a, ally, b], { spawns: [{ x: 3, y: 4 }] });
    state.config.respawnRounds = 2;
    kill(state, a, b);
    expect(ctfMode.checkVictory(state)).toBeNull();
    finishRound(state); // 第 1 輪（陣亡那輪）
    expect(isAlive(a)).toBe(false);
    ally.pos = { x: 0, y: 1 }; // 佔住開局位置：改落在最近的部署區空格
    finishRound(state); // 第 2 輪結束時復活
    expect(isAlive(a)).toBe(true);
    expect(a.hp).toBe(100);
    expect(a.pos).toEqual({ x: 0, y: 0 });
    expect(state.turnQueue.currentUnitId()).toBe(a.id);

    const ctx = freshTurn(a, state);
    expect(executeCommand(state, { kind: 'relocate', unitId: a.id, pos: { x: 1, y: 4 } }, ctx).ok).toBe(false);
    expect(executeCommand(state, { kind: 'relocate', unitId: a.id, pos: { x: 0, y: 4 } }, ctx)).toEqual({ ok: true });
    expect(a.pos).toEqual({ x: 0, y: 4 });
    expect(ctx.movePointsLeft).toBe(4);
    executeCommand(state, { kind: 'move', unitId: a.id, path: [{ x: 0, y: 4 }, { x: 1, y: 4 }] }, ctx);
    expect(executeCommand(state, { kind: 'relocate', unitId: a.id, pos: { x: 0, y: 3 } }, ctx).ok).toBe(false);
  });

  it('全員陣亡但還有人等著復活時不算輸', () => {
    const a = makeUnit('A', { x: 0, y: 0 });
    const b = makeUnit('B', { x: 6, y: 0 });
    const state = setup('ctf', [a, b], { spawns: [{ x: 3, y: 2 }] });
    kill(state, a, b);
    expect(ctfMode.checkVictory(state)).toBeNull();
    a.deadUntilRound = undefined; // 視同無法復活
    expect(ctfMode.checkVictory(state)?.winner).toBe('B');
  });

  it('目標在迷霧中被敵人拿走時，另一方仍以為它在原處；看見原處空了才知道', () => {
    const a = makeUnit('A', { x: 0, y: 2 }, { vision: 1 });
    const b = makeUnit('B', { x: 6, y: 1 }, { speed: 20 });
    const state = setup('ctf', [a, b], { spawns: [{ x: 5, y: 2 }] });
    expect(objectiveShownTo(state, 'A')).toEqual({ x: 5, y: 2 });
    executeCommand(state, { kind: 'move', unitId: b.id, path: [{ x: 6, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 2 }] }, freshTurn(b, state));
    expect(state.objective?.carrierId).toBe(b.id);
    expect(objectiveShownTo(state, 'A')).toEqual({ x: 5, y: 2 });
    a.pos = { x: 5, y: 3 };
    state.events.emit('unitTurnEnd', { unit: a }, state);
    expect(objectiveShownTo(state, 'A')).toBeNull();
  });
});
