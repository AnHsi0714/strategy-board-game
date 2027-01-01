import { describe, expect, it } from 'vitest';
import unitsJson from '../src/data/units.json';
import { races } from '../src/data/races';
import { executeCommand } from '../src/core/commands';
import { resolveDamage } from '../src/core/combat';
import type { Pos } from '../src/core/grid';
import { posKey } from '../src/core/grid';
import type { GameState } from '../src/core/state';
import { tileAt } from '../src/core/state';
import { endUnitTurn, startNextRound } from '../src/core/turnOrder';
import { effectiveStats, type Unit } from '../src/core/unit';
import { settleDrowning } from '../src/core/terrain/water';
import { transformTerrain } from '../src/core/terrain/terrain';
import { perspectiveOf } from '../src/core/vision';
import { createSkillInstance, skillDef, statusDef, type ActiveSkillDef } from '../src/core/skills/defs';
import { applyEffect } from '../src/core/skills/effects';
import { registerPassives } from '../src/core/skills/passives';
import { affectedTiles } from '../src/core/skills/targeting';
import { makeState, makeUnit } from './helpers';

const OPEN = Array<string>(9).fill('.........');
const NO_DEF = { pDef: 0, mDef: 0 };
/** 遊戲數值尺度（生命約 1000）的目標，吃得下技能傷害 */
const SOAK = { maxHp: 1000 };

function setup(rows: string[], units: Unit[]): GameState {
  const state = makeState(rows, units);
  registerPassives(state);
  return state;
}

function give(unit: Unit, ...skillIds: string[]): Unit {
  unit.skills = skillIds.map(createSkillInstance);
  return unit;
}

function cast(state: GameState, unit: Unit, skillId: string, target: Pos | string) {
  return executeCommand(state, { kind: 'skill', unitId: unit.id, skillId, target }, { movePointsLeft: 0 });
}

function active(id: string): ActiveSkillDef {
  const def = skillDef(id);
  if (def.kind !== 'active') throw new Error(`${id} 不是主動技`);
  return def;
}

describe('M7 角色資料', () => {
  it('每個角色有 1 個固定被動與 3 個技能，第 3 個是大招，引用的定義都存在', () => {
    for (const u of unitsJson) {
      expect(u.passiveIds.map((id) => skillDef(id).kind)).toEqual(['passive']);
      expect(u.skillIds.map((id) => !!skillDef(id).isUltimate)).toEqual([false, false, true]);
      for (const id of u.skillIds) {
        const def = skillDef(id);
        if (def.kind !== 'active') continue;
        for (const e of def.effects) if (e.type === 'status') expect(() => statusDef(e.statusId)).not.toThrow();
      }
    }
  });
});

describe('M7 施放條件', () => {
  it('施放後扣能量並進入 CD，經過自己 CD 次回合開始才能再用', () => {
    // 法師較快，每輪都先行動，CD 的計數才不受同速裁決影響
    const mage = give(makeUnit('A', { x: 0, y: 0 }, { speed: 40 }), 'fireball');
    const foe = makeUnit('B', { x: 3, y: 0 }, { maxHp: 500 });
    const state = setup(OPEN, [mage, foe]);
    expect(cast(state, mage, 'fireball', foe.id).ok).toBe(true);
    expect(mage.energy).toBe(70);
    expect(cast(state, mage, 'fireball', foe.id).error).toBe('CD 未轉好');
    startNextRound(state);
    expect(cast(state, mage, 'fireball', foe.id).error).toBe('CD 未轉好');
    endUnitTurn(state);
    endUnitTurn(state);
    expect(cast(state, mage, 'fireball', foe.id).ok).toBe(true);
  });

  it('次數用盡後不可再施放', () => {
    const archer = give(makeUnit('A', { x: 0, y: 0 }), 'arrowRain');
    const state = setup(OPEN, [archer]);
    for (let i = 0; i < 2; i++) {
      archer.energy = 100;
      archer.skills[0].cd = 0;
      expect(cast(state, archer, 'arrowRain', { x: 2, y: 0 }).ok).toBe(true);
    }
    archer.energy = 100;
    archer.skills[0].cd = 0;
    expect(cast(state, archer, 'arrowRain', { x: 2, y: 0 }).error).toBe('次數已用盡');
  });

  it('不合法的目標被拒絕，且不消耗能量、CD 與行動', () => {
    const mage = give(makeUnit('A', { x: 0, y: 0 }), 'fireball', 'tideLeap');
    const ally = makeUnit('A', { x: 1, y: 0 });
    const state = setup(OPEN, [mage, ally]);
    const ctx = { movePointsLeft: 0 };
    const tryCast = (skillId: string, target: Pos | string) =>
      executeCommand(state, { kind: 'skill', unitId: mage.id, skillId, target }, ctx).error;
    expect(tryCast('fireball', ally.id)).toBe('此技能只能指定敵人');
    expect(tryCast('fireball', { x: 2, y: 0 })).toBe('此技能需指定單位目標');
    expect(tryCast('tideLeap', { x: 1, y: 0 })).toBe('目標格無法站立');
    expect(mage.energy).toBe(100);
    expect(mage.skills.every((s) => s.cd === 0)).toBe(true);
  });
});

describe('M7 範圍形狀', () => {
  it('菱形範圍打中範圍內所有敵人，不傷友軍', () => {
    const archer = give(makeUnit('A', { x: 0, y: 4 }, { vision: 6, pAtk: 200 }), 'arrowRain');
    const ally = makeUnit('A', { x: 4, y: 3 });
    const edge = makeUnit('B', { x: 5, y: 5 }, { ...NO_DEF, ...SOAK });
    const outside = makeUnit('B', { x: 6, y: 5 }, { ...NO_DEF, ...SOAK });
    const state = setup(OPEN, [archer, ally, edge, outside]);
    expect(cast(state, archer, 'arrowRain', { x: 4, y: 4 }).ok).toBe(true);
    expect(edge.hp).toBe(1000 - (100 + 200));
    expect(outside.hp).toBe(1000);
    expect(ally.hp).toBe(100);
  });

  it('直線貫穿所有敵人，被障礙物擋住；斜向不可施放', () => {
    const archer = give(makeUnit('A', { x: 0, y: 0 }, { pAtk: 200 }), 'piercingArrow');
    const foes = [1, 2, 4].map((x) => makeUnit('B', { x, y: 0 }, { ...NO_DEF, ...SOAK }));
    const state = setup(['...#...', '.......'], [archer, ...foes]);
    expect(cast(state, archer, 'piercingArrow', { x: 1, y: 1 }).error).toBe('只能朝上下左右直線施放');
    expect(cast(state, archer, 'piercingArrow', { x: 1, y: 0 }).ok).toBe(true);
    expect(foes.map((f) => f.hp)).toEqual([750, 750, 1000]);
  });

  it('十字範圍不含斜角', () => {
    const mage = give(makeUnit('A', { x: 0, y: 4 }), 'meteor');
    const state = setup(OPEN, [mage]);
    const keys = affectedTiles(state, mage, active('meteor'), { x: 4, y: 4 }).map(posKey);
    expect(keys).toHaveLength(9);
    expect(keys).toContain('4,2');
    expect(keys).not.toContain('5,5');
  });

  it('預覽範圍依記憶中的地形：看不見時被打掉的障礙物，預覽照樣停在那裡（不透露變化）', () => {
    const archer = give(makeUnit('A', { x: 0, y: 0 }, { vision: 1 }), 'piercingArrow');
    const state = setup(['...#...'], [archer]);
    const def = active('piercingArrow');
    expect(affectedTiles(state, archer, def, { x: 1, y: 0 }, perspectiveOf(state, 'A'))).toHaveLength(3);
    transformTerrain(state, { x: 3, y: 0 }, 'destroy');
    expect(affectedTiles(state, archer, def, { x: 1, y: 0 }, perspectiveOf(state, 'A'))).toHaveLength(3);
    expect(affectedTiles(state, archer, def, { x: 1, y: 0 })).toHaveLength(6);
  });

  it('隕石擊碎障礙物並融化冰面', () => {
    const mage = give(makeUnit('A', { x: 0, y: 0 }), 'meteor');
    const state = setup(['..#*.'], [mage]);
    expect(cast(state, mage, 'meteor', { x: 2, y: 0 }).ok).toBe(true);
    expect(tileAt(state, { x: 2, y: 0 }).terrainId).toBe('rubble');
    expect(tileAt(state, { x: 3, y: 0 }).terrainId).toBe('water');
  });
});

describe('M7 位移與斬殺', () => {
  it('盾擊沿直線擊退 2 格，被擋住就停下', () => {
    const warrior = give(makeUnit('A', { x: 0, y: 0 }), 'shieldBash');
    const foe = makeUnit('B', { x: 1, y: 0 }, SOAK);
    const state = setup(['......'], [warrior, foe]);
    cast(state, warrior, 'shieldBash', foe.id);
    expect(foe.pos).toEqual({ x: 3, y: 0 });

    const w2 = give(makeUnit('A', { x: 0, y: 0 }), 'shieldBash');
    const f2 = makeUnit('B', { x: 1, y: 0 }, SOAK);
    const blocked = setup(['...#..'], [w2, f2]);
    cast(blocked, w2, 'shieldBash', f2.id);
    expect(f2.pos).toEqual({ x: 2, y: 0 });
  });

  it('漩渦把同一直線上的敵人都拉向中心，不互相卡住，並使其沉默', () => {
    const scout = give(makeUnit('A', { x: 0, y: 0 }), 'whirlpool');
    const far = give(makeUnit('B', { x: 5, y: 0 }, SOAK), 'fireball');
    const near = makeUnit('B', { x: 4, y: 0 }, SOAK);
    const state = setup(['.......'], [scout, far, near]);
    expect(cast(state, scout, 'whirlpool', { x: 3, y: 0 }).ok).toBe(true);
    expect(near.pos).toEqual({ x: 3, y: 0 });
    expect(far.pos).toEqual({ x: 4, y: 0 });
    expect(cast(state, far, 'fireball', scout.id).error).toBe('沉默中，無法施放技能');
  });

  it('躍浪移到目標格並獲得護盾', () => {
    const scout = give(makeUnit('A', { x: 0, y: 0 }), 'tideLeap');
    const state = setup(['.~~.'], [scout]);
    expect(cast(state, scout, 'tideLeap', { x: 3, y: 0 }).ok).toBe(true);
    expect(scout.pos).toEqual({ x: 3, y: 0 });
    expect(scout.pShield).toBe(80);
  });

  it('裁決：傷害後生命低於 20% 直接斬殺，否則存活', () => {
    const run = (hp: number) => {
      const warrior = give(makeUnit('A', { x: 0, y: 0 }, { pAtk: 200 }), 'judgement'); // 100 + 1.8 × 200 = 460
      const foe = makeUnit('B', { x: 1, y: 0 }, { ...NO_DEF, ...SOAK });
      foe.hp = hp;
      cast(setup(['..'], [warrior, foe]), warrior, 'judgement', foe.id);
      return foe.hp;
    };
    expect(run(659)).toBe(0);
    expect(run(660)).toBe(200);
  });
});

describe('M7 狀態', () => {
  it('灼燒每輪結束扣血、持續 2 輪，且擊殺歸屬施放者', () => {
    const mage = give(makeUnit('A', { x: 0, y: 0 }, { mAtk: 100 }), 'fireball');
    const foe = makeUnit('B', { x: 3, y: 0 }, { ...NO_DEF, maxHp: 2000 });
    const state = setup(OPEN, [mage, foe]);
    startNextRound(state);
    cast(state, mage, 'fireball', foe.id); // 100 + 100
    const hps: number[] = [];
    for (let round = 0; round < 3; round++) {
      endUnitTurn(state);
      endUnitTurn(state);
      hps.push(foe.hp);
    }
    expect(hps).toEqual([1750, 1700, 1700]);

    const killers: (string | undefined)[] = [];
    state.events.on('unitKilled', ({ killer }) => killers.push(killer?.id));
    foe.statuses = [{ id: 'burn', duration: 1, sourceId: mage.id }];
    foe.hp = 50;
    endUnitTurn(state);
    endUnitTurn(state);
    expect(killers).toEqual([mage.id]);
    expect(state.turnQueue.toArray(state)).toEqual([mage.id]);
  });

  it('同一狀態不疊加，只刷新持續時間', () => {
    const u = makeUnit('A', { x: 0, y: 0 });
    const state = setup(['.'], [u]);
    applyEffect(state, { type: 'status', statusId: 'slow', duration: 2 }, { unit: u });
    applyEffect(state, { type: 'status', statusId: 'slow', duration: 1 }, { unit: u });
    expect(u.statuses).toHaveLength(1);
    expect(u.statuses[0].duration).toBe(2);
    expect(effectiveStats(u, state).speed).toBe(20);
  });

  it('定身者不能移動，也不能用位移技；行動完一回合即解除，無論受控時是否已行動', () => {
    for (const foeSpeed of [20, 40]) {
      const mage = give(makeUnit('A', { x: 0, y: 0 }, { speed: 30 }), 'frostNova');
      const foe = give(makeUnit('B', { x: 1, y: 0 }, { speed: foeSpeed, maxHp: 300 }), 'tideLeap');
      const state = setup(['.....'], [mage, foe]);
      startNextRound(state);
      while (state.turnQueue.currentUnitId() !== mage.id) endUnitTurn(state);
      cast(state, mage, 'frostNova', mage.pos);
      do endUnitTurn(state);
      while (state.turnQueue.currentUnitId() !== foe.id);

      const move = () =>
        executeCommand(
          state,
          { kind: 'move', unitId: foe.id, path: [{ x: 1, y: 0 }, { x: 2, y: 0 }] },
          { movePointsLeft: 3 },
        );
      expect(move().error).toBe('定身中，無法移動');
      expect(cast(state, foe, 'tideLeap', { x: 3, y: 0 }).error).toBe('定身中，無法位移');
      do endUnitTurn(state);
      while (state.turnQueue.currentUnitId() !== foe.id);
      expect(move().ok).toBe(true);
    }
  });

  it('戰吼提升範圍內友軍的攻擊與護盾，敵人不受益', () => {
    const warrior = give(makeUnit('A', { x: 0, y: 0 }), 'warCry');
    const ally = makeUnit('A', { x: 2, y: 0 });
    const foe = makeUnit('B', { x: 1, y: 0 });
    const state = setup(['....'], [warrior, ally, foe]);
    cast(state, warrior, 'warCry', warrior.pos);
    expect([warrior, ally, foe].map((u) => effectiveStats(u, state).pAtk)).toEqual([100, 100, 20]);
    expect([warrior, ally, foe].map((u) => u.pShield)).toEqual([100, 100, 0]);
  });
});

describe('M7 被動', () => {
  it('堅毅：生命低於一半才減傷，真實傷害不受影響', () => {
    const u = makeUnit('A', { x: 0, y: 0 });
    u.passiveIds = ['ironWill'];
    const state = setup(['.'], [u]);
    const hit = (kind: 'physical' | 'true') => resolveDamage(state, { target: u, kind, amount: 10 }).hpDamage;
    u.hp = 50;
    expect(hit('physical')).toBe(10);
    expect(hit('physical')).toBe(8);
    expect(hit('true')).toBe(10);
  });

  it('堅毅不能抵銷累計落水的直接陣亡', () => {
    const u = makeUnit('A', { x: 0, y: 0 });
    u.passiveIds = ['ironWill'];
    u.hp = 40;
    u.drownCount = 2;
    const state = setup(['~'], [u]);
    settleDrowning(state, u);
    expect(u.hp).toBe(0);
  });

  it('遠射：距離 3 格以上普攻傷害 +20%', () => {
    const run = (x: number) => {
      const archer = makeUnit('A', { x: 0, y: 0 }, { atkRange: 4, mAtk: 0 });
      archer.passiveIds = ['longShot'];
      const foe = makeUnit('B', { x, y: 0 }, NO_DEF);
      const state = setup(['.....'], [archer, foe]);
      executeCommand(state, { kind: 'attack', unitId: archer.id, targetId: foe.id }, { movePointsLeft: 0 });
      return 100 - foe.hp;
    };
    expect(run(2)).toBe(20);
    expect(run(3)).toBe(24);
  });

  it('奧術汲取：擊殺敵人回復能量', () => {
    const mage = makeUnit('A', { x: 0, y: 0 });
    mage.passiveIds = ['soulSiphon'];
    mage.energy = 10;
    const foe = makeUnit('B', { x: 1, y: 0 });
    const state = setup(['..'], [mage, foe]);
    resolveDamage(state, { source: mage, target: foe, kind: 'true', amount: 999 });
    expect(mage.energy).toBe(40);
  });

  it('潮行：回合開始站在水中才回血', () => {
    const wet = makeUnit('A', { x: 0, y: 0 }, { speed: 40, ...SOAK });
    const dry = makeUnit('A', { x: 1, y: 0 }, SOAK);
    for (const u of [wet, dry]) {
      u.passiveIds = ['tidewalker'];
      u.hp = 500;
    }
    const state = setup(['~.'], [wet, dry]);
    startNextRound(state);
    endUnitTurn(state);
    expect([wet.hp, dry.hp]).toEqual([600, 500]);
  });

  it('鷹眼提升視野，但不超過上限 6', () => {
    const u = give(makeUnit('A', { x: 0, y: 0 }, { vision: 5 }), 'eagleEye');
    const state = setup(['.'], [u]);
    expect(effectiveStats(u, state).vision).toBe(6);
    u.base.vision = 6;
    expect(effectiveStats(u, state).vision).toBe(6);
  });
});

describe('M7 種族陣容', () => {
  it('同族達門檻才有加成、只算同隊；陣亡後到輪末才失效', () => {
    const humans = [0, 1, 2].map((x) => makeUnit('A', { x, y: 0 }));
    const foes = [4, 5].map((x) => makeUnit('B', { x, y: 0 }));
    const state = setup(['......'], [...humans, ...foes]);
    const pDef = (u: Unit) => effectiveStats(u, state).pDef;
    expect(pDef(humans[0])).toBe(45);
    expect(pDef(foes[0])).toBe(15);

    startNextRound(state);
    expect(humans[0].pShield).toBe(45); // 首輪護盾即計入
    resolveDamage(state, { source: foes[0], target: humans[2], kind: 'true', amount: 999 });
    expect(pDef(humans[0])).toBe(45);
    while (state.round === 1) endUnitTurn(state);
    expect(pDef(humans[0])).toBe(15);
  });

  it('達到更高階時只取最高階', () => {
    const units = Array.from({ length: 5 }, (_, x) => makeUnit('A', { x, y: 0 }));
    const state = setup(['.....'], units);
    const top = races.find((r) => r.id === 'human')?.comboTiers[1];
    expect(effectiveStats(units[0], state).pDef).toBe(15 + (top?.trait.modifiers?.pDef ?? NaN));
  });
});

describe('M7 回合流程', () => {
  it('在自己回合開始時因狀態陣亡，直接輪到下一個單位', () => {
    const doomed = makeUnit('A', { x: 0, y: 0 }, { speed: 40 });
    const next = makeUnit('B', { x: 1, y: 0 });
    const state = setup(['..'], [doomed, next]);
    state.events.on('unitTurnStart', ({ unit }, s) => {
      if (unit.id === doomed.id) resolveDamage(s, { target: unit, kind: 'true', amount: 999 });
    });
    startNextRound(state);
    expect(state.turnQueue.currentUnitId()).toBe(next.id);
  });
});
