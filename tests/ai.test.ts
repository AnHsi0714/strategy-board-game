import { describe, expect, it } from 'vitest';
import { playAiTurn } from '../src/core/ai';
import { distance } from '../src/core/grid';
import { gameModeOf } from '../src/core/modes/index';
import { registerRules, spawnUnit } from '../src/core/setup';
import { createGameState, unitById } from '../src/core/state';
import { startNextRound } from '../src/core/turnOrder';
import { movePoints } from '../src/core/unit';
import { makeMap, makeState, makeUnit } from './helpers';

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
});
