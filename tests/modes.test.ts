import { describe, expect, it } from 'vitest';
import { executeCommand, type TurnContext } from '../src/core/commands';
import { resolveDamage } from '../src/core/combat';
import { annihilationMode, safeZone, shrinkRings } from '../src/core/modes/annihilation';
import { ctfMode, flagShownTo } from '../src/core/modes/ctf';
import { computeReachable } from '../src/core/movement';
import { createSkillInstance, skillDef } from '../src/core/skills/defs';
import { registerPassives } from '../src/core/skills/passives';
import { skillCost } from '../src/core/skills/skillSystem';
import { carriedFlag, createGameState, type Flag, type GameState } from '../src/core/state';
import { endUnitTurn, startNextRound } from '../src/core/turnOrder';
import { effectiveStats, isAlive, movePoints, type Unit } from '../src/core/unit';
import { canSeeUnit, registerVisionMemory } from '../src/core/vision';
import { makeMap, makeUnit } from './helpers';

const ROWS = ['.......', '.......', '.......', '.......', '.......'];

/** 搶奪戰測試地圖的旗座：藍方（部署區在 x＝0）在 x＝2，紅方（x＝6）在 x＝4；A 點在北、B 點在南 */
const BASES = { A: [{ x: 2, y: 0 }, { x: 2, y: 4 }], B: [{ x: 4, y: 0 }, { x: 4, y: 4 }] };

function setup(modeId: GameState['modeId'], units: Unit[], opts: { bases?: typeof BASES | null; rows?: string[] } = {}): GameState {
  const map = makeMap(opts.rows ?? ROWS);
  map.flagBases = opts.bases === null ? undefined : (opts.bases ?? BASES);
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
  const flag = (state: GameState, id: string): Flag => {
    const f = state.flags.find((x) => x.id === id);
    if (!f) throw new Error(`沒有這支旗：${id}`);
    return f;
  };

  it('地圖沒有旗座時拒絕開局', () => {
    expect(() => setup('ctf', [makeUnit('A', { x: 0, y: 0 }), makeUnit('B', { x: 6, y: 0 })], { bases: null })).toThrow('flagBases');
  });

  it('開局雙方各有 A、B 兩支旗插在自己的旗座上', () => {
    const state = setup('ctf', [makeUnit('A', { x: 0, y: 0 }), makeUnit('B', { x: 6, y: 0 })]);
    expect(state.flags.map((f) => [f.id, f.pos])).toEqual([
      ['A-A', { x: 2, y: 0 }],
      ['A-B', { x: 2, y: 4 }],
      ['B-A', { x: 4, y: 0 }],
      ['B-B', { x: 4, y: 4 }],
    ]);
  });

  it('走進對方旗座就撿起旗子：之後速度 −10、每步多 0.5、技能能量 ×1.5（進位）', () => {
    const a = makeUnit('A', { x: 3, y: 0 }, { speed: 40 });
    a.skills = [createSkillInstance('warCry')];
    const b = makeUnit('B', { x: 6, y: 2 });
    const state = setup('ctf', [a, b]);
    const def = skillDef('warCry');
    if (def.kind !== 'active') throw new Error('warCry 應為主動技');
    expect(skillCost(state, a, def).energy).toBe(25);

    const ctx = freshTurn(a, state);
    expect(executeCommand(state, { kind: 'move', unitId: a.id, path: [{ x: 3, y: 0 }, { x: 4, y: 0 }] }, ctx)).toEqual({ ok: true });
    expect(carriedFlag(state, a)?.id).toBe('B-A');
    expect(effectiveStats(a, state).speed).toBe(30);
    expect(skillCost(state, a, def).energy).toBe(38);
    // 剩 3 點、每步 1.5：只走得了 2 格
    const reach = computeReachable(state, a, 3);
    expect(reach.has('4,2')).toBe(true);
    expect(reach.has('4,3')).toBe(false);
  });

  it('自己的旗插在旗座上時，自己人走過去不會撿起', () => {
    const a = makeUnit('A', { x: 1, y: 0 }, { speed: 40 });
    const state = setup('ctf', [a, makeUnit('B', { x: 6, y: 2 })]);
    executeCommand(state, { kind: 'move', unitId: a.id, path: [{ x: 1, y: 0 }, { x: 2, y: 0 }] }, freshTurn(a, state));
    expect(carriedFlag(state, a)).toBeUndefined();
    expect(flag(state, 'A-A').pos).toEqual({ x: 2, y: 0 });
  });

  it('搬著對方的旗走進己方部署區即獲勝', () => {
    const a = makeUnit('A', { x: 3, y: 0 }, { speed: 50 });
    const state = setup('ctf', [a, makeUnit('B', { x: 6, y: 2 })]);
    executeCommand(state, { kind: 'move', unitId: a.id, path: [{ x: 3, y: 0 }, { x: 4, y: 0 }] }, freshTurn(a, state));
    expect(ctfMode.checkVictory(state)).toBeNull();
    const path = [4, 3, 2, 1, 0].map((x) => ({ x, y: 1 }));
    executeCommand(state, { kind: 'move', unitId: a.id, path: [{ x: 4, y: 0 }, ...path] }, { movePointsLeft: 20 });
    expect(a.pos).toEqual({ x: 0, y: 1 });
    expect(ctfMode.checkVictory(state)).toEqual({ winner: 'A', reason: '奪下對方的旗子搬回己方陣地' });
  });

  it('搬旗者陣亡時旗子掉在原地；旗主撿起自己的旗（同樣有搬運懲罰）搬回旗座就歸位', () => {
    const a = makeUnit('A', { x: 3, y: 0 }, { speed: 40 });
    const b = makeUnit('B', { x: 3, y: 2 }, { speed: 30 });
    const state = setup('ctf', [a, b]);
    executeCommand(state, { kind: 'move', unitId: a.id, path: [{ x: 3, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 1 }] }, freshTurn(a, state));
    kill(state, a, b);
    expect(flag(state, 'B-A').carrierId).toBeUndefined();
    expect(flag(state, 'B-A').pos).toEqual({ x: 4, y: 1 });

    executeCommand(state, { kind: 'move', unitId: b.id, path: [{ x: 3, y: 2 }, { x: 3, y: 1 }, { x: 4, y: 1 }] }, freshTurn(b, state));
    expect(carriedFlag(state, b)?.id).toBe('B-A');
    expect(effectiveStats(b, state).speed).toBe(20);
    executeCommand(state, { kind: 'move', unitId: b.id, path: [{ x: 4, y: 1 }, { x: 4, y: 0 }] }, { movePointsLeft: 5 });
    expect(carriedFlag(state, b)).toBeUndefined();
    expect(flag(state, 'B-A').pos).toEqual({ x: 4, y: 0 });
  });

  it('搬著自己的旗走進己方部署區不算贏', () => {
    const b = makeUnit('B', { x: 5, y: 1 }, { speed: 40 });
    const state = setup('ctf', [makeUnit('A', { x: 0, y: 2 }), b]);
    const f = flag(state, 'B-A');
    f.pos = { x: 5, y: 1 };
    state.events.emit('unitMoved', { unit: b, from: { x: 5, y: 1 }, to: { x: 5, y: 1 }, path: [] }, state);
    expect(carriedFlag(state, b)?.id).toBe('B-A');
    executeCommand(state, { kind: 'move', unitId: b.id, path: [{ x: 5, y: 1 }, { x: 6, y: 1 }] }, freshTurn(b, state));
    expect(ctfMode.checkVictory(state)).toBeNull();
  });

  it('一次只能搬一支旗：手上有旗時走過另一支旗不會撿起', () => {
    const a = makeUnit('A', { x: 3, y: 0 }, { speed: 60 });
    const state = setup('ctf', [a, makeUnit('B', { x: 6, y: 2 })], { bases: { A: BASES.A, B: [{ x: 4, y: 0 }, { x: 4, y: 1 }] } });
    executeCommand(state, { kind: 'move', unitId: a.id, path: [{ x: 3, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 1 }] }, freshTurn(a, state));
    expect(carriedFlag(state, a)?.id).toBe('B-A');
    expect(flag(state, 'B-B').carrierId).toBeUndefined();
  });

  it('用位移技能移動時旗子掉在出發的格子（懲罰只管得到走路）', () => {
    const a = makeUnit('A', { x: 3, y: 0 }, { speed: 40, vision: 4 });
    a.skills = [createSkillInstance('tideLeap')];
    const state = setup('ctf', [a, makeUnit('B', { x: 6, y: 4 })]);
    executeCommand(state, { kind: 'move', unitId: a.id, path: [{ x: 3, y: 0 }, { x: 4, y: 0 }] }, freshTurn(a, state));
    expect(carriedFlag(state, a)?.id).toBe('B-A');
    expect(executeCommand(state, { kind: 'skill', unitId: a.id, skillId: 'tideLeap', target: { x: 2, y: 1 } }, { movePointsLeft: 0 })).toEqual({ ok: true });
    expect(a.pos).toEqual({ x: 2, y: 1 });
    expect(carriedFlag(state, a)).toBeUndefined();
    expect(flag(state, 'B-A').pos).toEqual({ x: 4, y: 0 });
  });

  it('搬著自己的旗時位置公開給對手：迷霧中也看得到，歸位後恢復看不見', () => {
    const a = makeUnit('A', { x: 0, y: 2 }, { vision: 1 });
    const b = makeUnit('B', { x: 5, y: 1 }, { speed: 40 });
    const state = setup('ctf', [a, b]);
    expect(canSeeUnit(state, 'A', b)).toBe(false);
    flag(state, 'B-A').pos = { x: 5, y: 1 };
    state.events.emit('unitMoved', { unit: b, from: { x: 5, y: 1 }, to: { x: 5, y: 1 }, path: [] }, state);
    expect(carriedFlag(state, b)?.id).toBe('B-A');
    expect(canSeeUnit(state, 'A', b)).toBe(true);
    executeCommand(state, { kind: 'move', unitId: b.id, path: [{ x: 5, y: 1 }, { x: 4, y: 1 }, { x: 4, y: 0 }] }, freshTurn(b, state));
    expect(carriedFlag(state, b)).toBeUndefined();
    expect(canSeeUnit(state, 'A', b)).toBe(false);
  });

  it('陣亡後經過 respawnRounds 輪（含陣亡那輪）於輪末回到己方部署區，全滿復活，行動前可改選位置', () => {
    const a = makeUnit('A', { x: 0, y: 1 }, { speed: 40 });
    const ally = makeUnit('A', { x: 0, y: 0 }, { speed: 35 });
    const b = makeUnit('B', { x: 6, y: 0 }, { speed: 30 });
    const state = setup('ctf', [a, ally, b]);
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
    const state = setup('ctf', [a, b]);
    kill(state, a, b);
    expect(ctfMode.checkVictory(state)).toBeNull();
    a.deadUntilRound = undefined; // 視同無法復活
    expect(ctfMode.checkVictory(state)?.winner).toBe('B');
  });

  it('旗子在迷霧中被敵人拿走時，旗主仍以為它在旗座上；看見旗座空了才知道', () => {
    const a = makeUnit('A', { x: 0, y: 2 }, { vision: 1 });
    const b = makeUnit('B', { x: 3, y: 0 }, { speed: 20 });
    const state = setup('ctf', [a, b]);
    const f = flag(state, 'A-A');
    expect(flagShownTo(state, f, 'A')).toEqual({ x: 2, y: 0 });
    executeCommand(state, { kind: 'move', unitId: b.id, path: [{ x: 3, y: 0 }, { x: 2, y: 0 }] }, freshTurn(b, state));
    expect(carriedFlag(state, b)?.id).toBe('A-A');
    expect(flagShownTo(state, f, 'A')).toEqual({ x: 2, y: 0 });
    a.pos = { x: 1, y: 0 };
    state.events.emit('unitTurnEnd', { unit: a }, state);
    expect(flagShownTo(state, f, 'A')).toBeNull();
  });
});

describe('搶奪攻防戰的回合上限', () => {
  it('上限那一輪結束還沒分出勝負就平手', () => {
    const state = setup('ctf', [makeUnit('A', { x: 0, y: 0 }), makeUnit('B', { x: 6, y: 0 })]);
    state.config = { ...state.config, ctfRoundLimit: 2 };
    finishRound(state);
    expect(ctfMode.checkVictory(state)).toBeNull();
    finishRound(state);
    expect(ctfMode.checkVictory(state)).toEqual({ winner: 'draw', reason: '第 2 輪結束仍未分出勝負' });
  });
});
