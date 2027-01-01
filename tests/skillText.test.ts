import { describe, expect, it } from 'vitest';
import skills from '../src/data/skills.json';
import { executeCommand } from '../src/core/commands';
import { createSkillInstance, skillDef } from '../src/core/skills/defs';
import { effectiveStats } from '../src/core/unit';
import { registerRules } from '../src/core/setup';
import { startNextRound } from '../src/core/turnOrder';
import { skillDetailLines } from '../src/ui/skillText';
import { BASE_STATS, makeState, makeUnit } from './helpers';

/** 詳細說明列出的傷害總和 */
function listedDamage(lines: string[]): number {
  return lines.reduce((sum, l) => sum + Number(/傷害 (\d+)/.exec(l)?.[1] ?? 0), 0);
}

describe('技能的詳細說明', () => {
  it.each(['shieldBash', 'fireball', 'flameRaid'])('%s：列出的傷害就是實際打在沒有護盾的敵人身上的傷害', (id) => {
    const caster = makeUnit('A', { x: 1, y: 0 }, { speed: 90, pAtk: 130, mAtk: 75 });
    const target = makeUnit('B', { x: 2, y: 0 }, { maxHp: 5000, pDef: 0, mDef: 0 });
    caster.skills = [createSkillInstance(id)];
    // 裝備加成也要算進說明的數字
    caster.items = ['sword', 'staff'];
    const state = makeState(['........'], [caster, target]);
    registerRules(state);
    startNextRound(state);
    const listed = listedDamage(skillDetailLines(skillDef(id), effectiveStats(caster, state)).filter((l) => !l.startsWith('「')));
    expect(executeCommand(state, { kind: 'skill', unitId: caster.id, skillId: id, target: target.id }, { movePointsLeft: 0 })).toEqual({ ok: true });
    expect(listed).toBeGreaterThan(0);
    expect(5000 - target.hp).toBe(listed);
  });

  it('列出代入目前攻擊力的算式，以及依印記層數增加的傷害', () => {
    expect(skillDetailLines(skillDef('shieldBash'), { ...BASE_STATS, pAtk: 250 })).toContain('物理傷害 300（100＋物攻 250×0.8）');
    expect(skillDetailLines(skillDef('soulBurn'), BASE_STATS)).toContain('真實傷害 50×目標的「靈魂印記」層數（3 層共 150）');
  });

  it('每個技能都產生得出詳細說明（只有適水沒有數值可列），沒有漏掉的欄位', () => {
    for (const { id } of skills) {
      const lines = skillDetailLines(skillDef(id), BASE_STATS);
      if (id !== 'aquatic') expect(lines.length, id).toBeGreaterThan(0);
      for (const l of lines) expect(l, id).not.toMatch(/undefined|NaN|^$/);
    }
  });
});
