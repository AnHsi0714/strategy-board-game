import { describe, expect, it } from 'vitest';
import { playAiTurn } from '../src/core/ai';
import { aiDraftChoice, aiLoadout } from '../src/core/aiDraft';
import { createDraft, currentStep, draftChoose } from '../src/core/draft';
import { createFieldSkillState } from '../src/core/fieldSkills';
import { distance } from '../src/core/grid';
import { ctfMode } from '../src/core/modes/ctf';
import { gameModeOf } from '../src/core/modes/index';
import { Rng } from '../src/core/rng';
import { registerRules, spawnUnit } from '../src/core/setup';
import { registerPassives } from '../src/core/skills/passives';
import { carriedFlag, createGameState, unitById, type GameState } from '../src/core/state';
import { startNextRound } from '../src/core/turnOrder';
import { movePoints, type Unit } from '../src/core/unit';
import { registerVisionMemory } from '../src/core/vision';
import { makeMap, makeState, makeUnit } from './helpers';

/** 開局並讓 me 先行動（速度比其他人高），下完電腦的整個回合 */
function playFirstTurn(rows: string[], me: Unit, others: Unit[]): GameState {
  const state = makeState(rows, [me, ...others]);
  registerVisionMemory(state);
  startNextRound(state);
  if (state.turnQueue.currentUnitId() !== me.id) throw new Error('me 應該先行動');
  playAiTurn(state, { movePointsLeft: movePoints(me, state) });
  return state;
}

describe('電腦玩家', () => {
  it('打得到敵人就普攻，之後結束回合', () => {
    const me = makeUnit('A', { x: 0, y: 0 }, { speed: 40 });
    me.attackCost = 20; // 能量 100：一回合最多普攻 5 次
    const foe = makeUnit('B', { x: 1, y: 0 }, { speed: 10, maxHp: 1000 });
    const state = makeState(['....'], [me, foe]);
    startNextRound(state);
    playAiTurn(state, { movePointsLeft: movePoints(me, state) });
    expect(foe.hp).toBeLessThan(1000);
    expect(me.energy).toBe(0);
    expect(state.turnQueue.currentUnitId()).toBe(foe.id);
  });

  it('打不到時往最近的敵人靠近', () => {
    const me = makeUnit('A', { x: 0, y: 0 }, { speed: 30 });
    const foe = makeUnit('B', { x: 9, y: 0 }, { speed: 10 });
    const state = makeState(['..........'], [me, foe]);
    startNextRound(state);
    playAiTurn(state, { movePointsLeft: movePoints(me, state) });
    expect(distance(me.pos, foe.pos, 'manhattan')).toBe(6);
  });

  it('兩隊都由電腦操作的一場殲滅戰會分出勝負', () => {
    const map = makeMap(Array<string>(8).fill('........'));
    const ids = ['warrior', 'archer', 'darkEmperor', 'mage', 'scout', 'lykaen'];
    const units = ids.map((id, i) => spawnUnit(id, i < 3 ? 'A' : 'B', { x: i < 3 ? 0 : 7, y: (i % 3) * 3 }));
    const state = createGameState(map, units, { seed: 3, modeId: 'annihilation', leaders: { A: units[0].id, B: units[3].id } });
    registerRules(state);
    const mode = gameModeOf('annihilation');
    startNextRound(state);
    let victory = mode.checkVictory(state);
    while (!victory && state.round <= 60) {
      const unit = unitById(state, state.turnQueue.currentUnitId()!)!;
      playAiTurn(state, state.turnQueue.resumeContext() ?? { movePointsLeft: movePoints(unit, state) });
      victory = mode.checkVictory(state);
    }
    expect(victory).not.toBeNull();
  });

  it('不會往迷霧中的敵人走（看不見就不知道它在那裡）', () => {
    const me = makeUnit('A', { x: 0, y: 0 }, { speed: 30, vision: 2 });
    const foe = makeUnit('B', { x: 0, y: 4 }, { speed: 10 });
    playFirstTurn(Array<string>(5).fill('..........'), me, [foe]);
    // 全知的話會往下走向敵人；看不見時往東邊的對方部署區推進
    expect(me.pos).toEqual({ x: 3, y: 0 });
  });

  it('開發者關掉迷霧（全圖可見）時，電腦照樣只看自己真正看得見的', () => {
    const me = makeUnit('A', { x: 0, y: 0 }, { speed: 30, vision: 2 });
    const foe = makeUnit('B', { x: 0, y: 4 }, { speed: 10 });
    const state = makeState(Array<string>(5).fill('..........'), [me, foe]);
    state.config = { ...state.config, debugFullVision: true };
    registerVisionMemory(state);
    startNextRound(state);
    playAiTurn(state, { movePointsLeft: movePoints(me, state) });
    expect(me.pos).toEqual({ x: 3, y: 0 });
  });

  it('看不見敵人時往對方部署區推進', () => {
    const me = makeUnit('A', { x: 0, y: 1 }, { speed: 30, vision: 2 });
    const foe = makeUnit('B', { x: 9, y: 0 }, { speed: 10 });
    playFirstTurn(['..........', '..........', '..........'], me, [foe]);
    expect(me.pos.x).toBe(3);
  });

  it('直線被河隔開時繞路過去，不會卡在河邊', () => {
    const me = makeUnit('A', { x: 0, y: 0 }, { speed: 30, vision: 9 });
    const foe = makeUnit('B', { x: 5, y: 0 }, { speed: 10 });
    playFirstTurn(['..~...', '..~...', '......'], me, [foe]);
    // 只看直線距離會走到河邊 (1,0)；往下繞才接近得了
    expect(me.pos).toEqual({ x: 1, y: 2 });
  });

  it('友軍傷得夠重就發動治癒', () => {
    const me = makeUnit('A', { x: 0, y: 0 }, { speed: 40, vision: 1 });
    const ally = makeUnit('A', { x: 0, y: 1 }, { speed: 10, maxHp: 1000 });
    ally.hp = 500;
    const foe = makeUnit('B', { x: 9, y: 2 }, { speed: 10 });
    const state = makeState(['..........', '..........', '..........'], [me, ally, foe]);
    me.fieldSkill = createFieldSkillState(state.config, 'heal');
    registerVisionMemory(state);
    startNextRound(state);
    playAiTurn(state, { movePointsLeft: movePoints(me, state) });
    expect(ally.hp).toBeGreaterThan(500);
    expect(me.fieldSkill.cd).toBeGreaterThan(0);
  });

  it('站在己方部署區、金幣夠就買對自己最有用的裝備', () => {
    const me = makeUnit('A', { x: 0, y: 0 }, { speed: 40, pAtk: 50, mAtk: 10, vision: 1 });
    me.gold = 200;
    const foe = makeUnit('B', { x: 5, y: 0 }, { speed: 10 });
    playFirstTurn(['......'], me, [foe]);
    expect(me.items).toEqual(['sword']);
    expect(me.gold).toBe(50);
  });

  it('搶奪戰：撿起敵旗後往己方部署區搬', () => {
    const me = makeUnit('A', { x: 5, y: 0 }, { speed: 30 });
    const foe = makeUnit('B', { x: 6, y: 4 }, { speed: 10 });
    const map = makeMap(['.......', '.......', '.......', '.......', '.......']);
    map.flagBases = { A: [{ x: 2, y: 0 }, { x: 2, y: 4 }], B: [{ x: 4, y: 0 }, { x: 4, y: 4 }] };
    const state = createGameState(map, [me, foe], { modeId: 'ctf' });
    registerPassives(state);
    registerVisionMemory(state);
    ctfMode.register(state);
    startNextRound(state);
    playAiTurn(state, { movePointsLeft: movePoints(me, state) });
    expect(carriedFlag(state, me)?.id).toBe('B-A');
    expect(me.pos.x).toBeLessThan(4);
  });

  it('開著迷霧、兩隊都由電腦操作的一場搶奪戰會分出勝負', () => {
    const map = makeMap(Array<string>(7).fill('.......'));
    map.flagBases = { A: [{ x: 2, y: 0 }, { x: 2, y: 6 }], B: [{ x: 4, y: 0 }, { x: 4, y: 6 }] };
    const ids = ['warrior', 'archer', 'mage', 'scout'];
    const units = ids.map((id, i) => spawnUnit(id, i < 2 ? 'A' : 'B', { x: i < 2 ? 0 : 6, y: (i % 2) * 4 + 1 }));
    const state = createGameState(map, units, { seed: 5, modeId: 'ctf', leaders: { A: units[0].id, B: units[2].id } });
    registerRules(state);
    const mode = gameModeOf('ctf');
    startNextRound(state);
    let victory = mode.checkVictory(state);
    while (!victory && state.round <= 60) {
      const unit = unitById(state, state.turnQueue.currentUnitId()!)!;
      playAiTurn(state, state.turnQueue.resumeContext() ?? { movePointsLeft: movePoints(unit, state) });
      victory = mode.checkVictory(state);
    }
    expect(victory).not.toBeNull();
  });
});

describe('電腦選角', () => {
  it('照順序禁用與選角，只挑還沒被拿走的角色；隊長從自己的陣容裡選，戰場技能只配電腦會用的', () => {
    const pool = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const draft = createDraft(pool, 3, 1);
    const rng = new Rng(7);
    while (currentStep(draft)) expect(draftChoose(draft, aiDraftChoice(draft, rng))).toBeNull();
    const all = [...draft.bans.A, ...draft.bans.B, ...draft.picks.A, ...draft.picks.B];
    expect(new Set(all).size).toBe(all.length);
    const loadout = aiLoadout(draft.picks.B, (id) => id === draft.picks.B[1], ['heal', 'blink', 'interrupt', 'rich'], rng);
    expect(loadout.leader).toBe(draft.picks.B[1]);
    expect(Object.keys(loadout.fieldSkills).sort()).toEqual([...draft.picks.B].sort());
    for (const id of Object.values(loadout.fieldSkills)) expect(['heal', 'rich']).toContain(id);
  });
});
