// 主動技流程：目標選擇 → 驗證（距離/視野/能量/CD/次數）→ 消耗 → 效果依序執行。
// 技能定義為資料驅動（skills.json）。

import skillsJson from '../../data/skills.json';
import type { Pos } from '../grid';
import { distance } from '../grid';
import type { GameState } from '../state';
import { unitById } from '../state';
import type { Unit } from '../unit';
import { type EffectDef, applyEffect } from './effects';
import { canSee } from '../vision';

export interface TargetingDef {
  type: 'self' | 'unit' | 'tile' | 'area';
  range: number;
  shape?: 'point' | 'diamond' | 'line' | 'cross';
  radius?: number;
  needsVision: boolean;
}

export interface SkillDef {
  id: string;
  name: string;
  kind: 'active' | 'passive';
  isUltimate?: boolean;
  cost: number; // 能量消耗
  cd: number;
  charges?: number; // 使用次數上限（可選）
  targeting: TargetingDef;
  effects: EffectDef[];
  // trigger?: TriggerDef — 被動技，見 passives.ts
}

const registry = new Map<string, SkillDef>((skillsJson as SkillDef[]).map((s) => [s.id, s]));

export function skillDef(id: string): SkillDef {
  const def = registry.get(id);
  if (!def) throw new Error(`未定義的技能：${id}`);
  return def;
}

export function castSkill(
  state: GameState,
  caster: Unit,
  skillId: string,
  target: Pos | string,
): { ok: boolean; error?: string } {
  const instance = caster.skills.find((s) => s.skillId === skillId);
  if (!instance) return { ok: false, error: '單位未持有此技能' };
  const def = skillDef(skillId);

  if (def.kind !== 'active') return { ok: false, error: '被動技不可主動施放' };
  if (instance.cd > 0) return { ok: false, error: 'CD 未轉好' };
  if (instance.chargesLeft !== undefined && instance.chargesLeft <= 0) {
    return { ok: false, error: '次數已用盡' };
  }
  if (caster.energy < def.cost) return { ok: false, error: '能量不足' };
  // TODO(3.8 搶奪戰): 搬運目標時能量消耗 ×carrierEnergyCostMult

  // 解析目標
  const targetUnit = typeof target === 'string' ? unitById(state, target) : undefined;
  const targetPos: Pos | undefined = typeof target === 'string' ? targetUnit?.pos : target;
  if (!targetPos) return { ok: false, error: '目標無效' };

  if (def.targeting.type !== 'self') {
    if (distance(caster.pos, targetPos, state.config.rangeMetric) > def.targeting.range) {
      return { ok: false, error: '超出施放距離' };
    }
    if (def.targeting.needsVision && !canSee(state, caster.owner, targetPos)) {
      return { ok: false, error: '看不見目標' };
    }
  }
  // TODO(M7): area 形狀（diamond/line/cross + radius）展開多目標

  // 消耗
  caster.energy -= def.cost;
  instance.cd = def.cd;
  if (instance.chargesLeft !== undefined) instance.chargesLeft -= 1;

  for (const effect of def.effects) {
    applyEffect(state, effect, caster, {
      unit: def.targeting.type === 'self' ? caster : targetUnit,
      pos: targetPos,
    });
  }
  state.events.emit('skillCast', { caster, skillId, target }, state);
  return { ok: true };
}
