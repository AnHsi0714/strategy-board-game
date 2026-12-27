import { describe, expect, it } from 'vitest';
import { executeCommand, type TurnContext } from '../src/core/commands';
import { registerBountyListeners } from '../src/core/economy';
import { createFieldSkillState, registerFieldSkills } from '../src/core/fieldSkills';
import type { Pos } from '../src/core/grid';
import type { GameState } from '../src/core/state';
import { endUnitTurn, startNextRound } from '../src/core/turnOrder';
import { effectiveStats, isAlive, type Unit } from '../src/core/unit';
import { registerPassives } from '../src/core/skills/passives';
import { makeState, makeUnit } from './helpers';

const ROWS = ['.......', '.......', '.......', '.......'];

/** equip：每名角色配備的戰場技能 */
function setup(units: Unit[], equip: [Unit, string][], rows = ROWS): GameState {
  const state = makeState(rows, units);
  for (const [unit, id] of equip) unit.fieldSkill = createFieldSkillState(state.config, id);
  registerBountyListeners(state);
  registerPassives(state);
  registerFieldSkills(state);
  startNextRound(state);
  return state;
}

const freshTurn = (): TurnContext => ({ movePointsLeft: 3 });
const use = (state: GameState, caster: Unit, target: { targetId?: string; pos?: Pos } = {}, ctx = freshTurn()) =>
  executeCommand(state, { kind: 'fieldSkill', unitId: caster.id, ...target }, ctx);

describe('治癒', () => {
  it('配備者周圍 2 格內的友軍回復生命；3 輪內被治癒過的友軍（不論誰施放）減半', () => {
    const a = makeUnit('A', { x: 0, y: 0 }, { speed: 40, maxHp: 1000 });
    const c = makeUnit('A', { x: 1, y: 2 }, { speed: 35, maxHp: 1000 });
    const ally = makeUnit('A', { x: 0, y: 2 }, { speed: 10, maxHp: 1000 });
    const foe = makeUnit('B', { x: 1, y: 0 }, { speed: 20, maxHp: 1000 });
    const state = setup([a, c, ally, foe], [[a, 'heal'], [c, 'heal']]);
    a.hp = c.hp = ally.hp = foe.hp = 500;
    const ctx = freshTurn();
    expect(use(state, a, {}, ctx)).toEqual({ ok: true });
    expect([a.hp, ally.hp, c.hp, foe.hp]).toEqual([800, 800, 500, 500]);
    expect(a.fieldSkill?.cd).toBe(4);

    endUnitTurn(state); // 輪到 c
    expect(use(state, c).ok).toBe(true);
    expect([ally.hp, c.hp, a.hp]).toEqual([950, 800, 800]);
  });

  it('只能在配備者自己的回合發動；用過後要經過 CD（自己的回合數）才能再用', () => {
    const a = makeUnit('A', { x: 0, y: 0 }, { speed: 40 });
    const b = makeUnit('A', { x: 0, y: 2 }, { speed: 20 });
    const state = setup([a, b], [[a, 'heal'], [b, 'heal']]);
    expect(use(state, b).error).toBe('只能在自己的回合發動');
    expect(use(state, a).ok).toBe(true);
    expect(use(state, a).error).toBe('冷卻中（還要 4 回合）');
    for (let turn = 1; turn <= 4; turn++) {
      endUnitTurn(state); // 輪到 b
      endUnitTurn(state); // 下一輪，輪到 a，CD −1
      if (turn < 4) expect(use(state, a).error).toBe(`冷卻中（還要 ${4 - turn} 回合）`);
    }
    expect(use(state, a).ok).toBe(true);
  });
});

describe('能量復原', () => {
  it('指定友軍接下來 3 個回合開始時額外回復能量', () => {
    const a = makeUnit('A', { x: 0, y: 0 }, { speed: 40 });
    const ally = makeUnit('A', { x: 0, y: 2 }, { speed: 30 });
    const state = setup([a, ally], [[a, 'energyRestore']]);
    expect(use(state, a, { targetId: ally.id }).ok).toBe(true);
    const gains: number[] = [];
    for (let i = 0; i < 4; i++) {
      ally.energy = 0;
      endUnitTurn(state); // 輪到 ally
      gains.push(ally.energy);
      endUnitTurn(state);
    }
    expect(gains).toEqual([20, 20, 20, 10]);
  });
});

describe('傳送', () => {
  function teleportScene() {
    const a = makeUnit('A', { x: 0, y: 0 }, { speed: 40 });
    const runner = makeUnit('A', { x: 0, y: 3 }, { speed: 35 });
    const anchor = makeUnit('A', { x: 5, y: 1 }, { speed: 10 });
    const foe = makeUnit('B', { x: 6, y: 3 }, { speed: 20 });
    const state = setup([a, runner, anchor, foe], [[a, 'teleport']]);
    state.config.debugFullVision = true;
    return { a, runner, anchor, foe, state };
  }

  it('目的地須在其他隊友附近；發動後經過 3 個角色回合（含發動的回合）才落地', () => {
    const { a, runner, state } = teleportScene();
    expect(use(state, a, { targetId: runner.id, pos: { x: 2, y: 3 } }).error).toBe('目的地須在其他隊友 2 格內');
    expect(use(state, a, { targetId: runner.id, pos: { x: 4, y: 2 } }).ok).toBe(true);
    endUnitTurn(state); // 發動者的回合結束：第 1 個
    endUnitTurn(state); // runner：第 2 個
    expect(runner.pos).toEqual({ x: 0, y: 3 });
    endUnitTurn(state); // foe：第 3 個
    expect(runner.pos).toEqual({ x: 4, y: 2 });
  });

  it('屆時目的地被佔據就落在最近的可站格；被傳送者陣亡則取消', () => {
    const { a, runner, foe, state } = teleportScene();
    use(state, a, { targetId: runner.id, pos: { x: 4, y: 2 } });
    foe.pos = { x: 4, y: 2 };
    for (let i = 0; i < 3; i++) endUnitTurn(state);
    expect(runner.pos).toEqual({ x: 4, y: 1 });

    const scene = teleportScene();
    use(scene.state, scene.a, { targetId: scene.runner.id, pos: { x: 4, y: 2 } });
    scene.runner.hp = 0;
    for (let i = 0; i < 3; i++) endUnitTurn(scene.state);
    expect(scene.runner.pos).toEqual({ x: 0, y: 3 });
  });
});

describe('瞬移', () => {
  it('直線瞬移最多 3 格，最多穿過 2 格障礙物，不能斜向；可以落在岩石頂上', () => {
    const rows = ['.##.#..', '.......', '.###...', '.......'];
    const a = makeUnit('A', { x: 0, y: 0 });
    const state = setup([a], [[a, 'blink']], rows);
    state.config.debugFullVision = true;
    expect(use(state, a, { pos: { x: 1, y: 1 } }).error).toBe('只能朝上下左右直線瞬移');
    expect(use(state, a, { pos: { x: 4, y: 0 } }).error).toBe('超出瞬移距離');
    expect(use(state, a, { pos: { x: 2, y: 0 } }).ok).toBe(true);
    expect(a.pos).toEqual({ x: 2, y: 0 });

    const b = makeUnit('A', { x: 0, y: 2 });
    const state2 = setup([b], [[b, 'blink']], ['.......', '.......', '.###...', '.......']);
    state2.config.blinkRange = 4;
    state2.config.debugFullVision = true;
    expect(use(state2, b, { pos: { x: 4, y: 2 } }).error).toBe('最多穿過 2 格障礙物');
  });

  it('戶外的磚牆可以落在牆頂；地下地圖頂到天花板的磚牆不能落，但可以穿過去', () => {
    const c = makeUnit('A', { x: 0, y: 0 });
    const outdoor = setup([c], [[c, 'blink']], ['.%%....', '.......']);
    outdoor.config.debugFullVision = true;
    expect(use(outdoor, c, { pos: { x: 1, y: 0 } }).ok).toBe(true);

    const d = makeUnit('A', { x: 0, y: 0 });
    const underground = setup([d], [[d, 'blink']], ['.%%....', '.......']);
    underground.config.debugFullVision = true;
    underground.map.ceiling = 2;
    expect(use(underground, d, { pos: { x: 1, y: 0 } }).error).toBe('目標格無法站立');
    expect(use(underground, d, { pos: { x: 3, y: 0 } }).ok).toBe(true);
  });
});

describe('斬殺', () => {
  it('攻擊範圍內生命低於 15% 的敵方角色直接陣亡，發動角色整場物攻、魔攻 +100', () => {
    const a = makeUnit('A', { x: 0, y: 0 }, { speed: 40 });
    const foe = makeUnit('B', { x: 1, y: 0 });
    const far = makeUnit('B', { x: 3, y: 0 });
    const state = setup([a, foe, far], [[a, 'execute']]);
    far.hp = 5;
    foe.hp = 15;
    expect(use(state, a, { targetId: far.id }).error).toBe('超出攻擊範圍');
    expect(use(state, a, { targetId: foe.id }).error).toBe('目標生命須低於 15%');
    foe.hp = 14;
    expect(use(state, a, { targetId: foe.id }).ok).toBe(true);
    expect(isAlive(foe)).toBe(false);
    expect(effectiveStats(a, state).pAtk).toBe(20 + 100);
    expect(effectiveStats(a, state).mAtk).toBe(10 + 100);
    expect(a.gold).toBe(state.config.killBounty);
  });
});

describe('發大財', () => {
  it('立即獲得基礎金幣（不加倍），己方全隊本輪賺到的金幣加倍，下一輪恢復', () => {
    const a = makeUnit('A', { x: 0, y: 0 }, { speed: 40, pAtk: 500 });
    const ally = makeUnit('A', { x: 0, y: 2 }, { speed: 30, pAtk: 500 });
    const foe1 = makeUnit('B', { x: 1, y: 0 }, { speed: 10 });
    const foe2 = makeUnit('B', { x: 1, y: 2 }, { speed: 10 });
    const foe3 = makeUnit('B', { x: 6, y: 3 }, { speed: 10 });
    const state = setup([a, ally, foe1, foe2, foe3], [[a, 'rich']]);
    expect(use(state, a).ok).toBe(true);
    expect(a.gold).toBe(state.config.richBaseGold);
    endUnitTurn(state);
    executeCommand(state, { kind: 'attack', unitId: ally.id, targetId: foe2.id }, freshTurn());
    expect(ally.gold).toBe(state.config.killBounty * 2);

    while (state.round < 2) endUnitTurn(state);
    executeCommand(state, { kind: 'attack', unitId: a.id, targetId: foe1.id }, freshTurn());
    expect(a.gold).toBe(state.config.richBaseGold + state.config.killBounty);
  });
});

describe('我的回合', () => {

  it('配備者在對方回合中插隊行動，結束後被中斷者接續原本的回合；已行動過就不能再用', () => {
    const a = makeUnit('A', { x: 0, y: 0 }, { speed: 40 });
    const foe = makeUnit('B', { x: 6, y: 0 }, { speed: 30 });
    const ally = makeUnit('A', { x: 0, y: 2 }, { speed: 20 });
    const state = setup([a, foe, ally], [[a, 'interrupt'], [ally, 'interrupt']]);
    endUnitTurn(state); // 輪到 foe
    foe.energy = 50;
    const foeCtx: TurnContext = { movePointsLeft: 1.5 };

    expect(use(state, a, {}, foeCtx).error).toBe('只能在本輪還沒行動時發動');
    expect(use(state, ally, {}, foeCtx).ok).toBe(true);
    expect(state.turnQueue.currentUnitId()).toBe(ally.id);
    expect(ally.fieldSkill?.charges).toBe(1);

    endUnitTurn(state);
    expect(state.turnQueue.currentUnitId()).toBe(foe.id);
    expect(state.turnQueue.resumeContext()).toEqual(foeCtx);
    expect(foe.energy).toBe(50); // 接續回合不重跑回合開始的回能

    endUnitTurn(state); // ally 已提前行動過，本輪直接結束
    expect(state.round).toBe(2);
    expect(state.turnQueue.resumeContext()).toBeNull();
  });
});
