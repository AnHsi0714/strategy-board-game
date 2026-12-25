// 效果原子：技能以效果組合的資料描述（skills.json），此檔負責逐一執行。

import type { Pos } from '../grid';
import type { GameState } from '../state';
import type { Unit } from '../unit';
import { effectiveStats } from '../unit';
import { resolveDamage } from '../combat';
import type { DamageKind } from '../events';
import { transformTerrain } from '../terrain/terrain';

/** 數值公式：固定值＋攻擊力係數 */
export interface Formula {
  flat: number;
  pAtkScale?: number;
  mAtkScale?: number;
}

export function evalFormula(f: Formula, caster: Unit | undefined, state: GameState): number {
  let v = f.flat;
  if (caster) {
    const stats = effectiveStats(caster, state);
    v += (f.pAtkScale ?? 0) * stats.pAtk + (f.mAtkScale ?? 0) * stats.mAtk;
  }
  return Math.round(v);
}

export type EffectDef =
  | { type: 'damage'; dmg: DamageKind; amount: Formula }
  | { type: 'heal'; amount: Formula }
  | { type: 'energy'; amount: Formula }
  | { type: 'shield'; which: 'p' | 'm'; amount: Formula }
  | { type: 'displace'; mode: 'push' | 'pull' | 'teleport'; distance: number }
  | { type: 'status'; statusId: string; duration: number }
  | { type: 'terrainTransform'; tag: 'heat' | 'freeze' | 'destroy' } // 冰→水、雪降級、毀障礙
  | { type: 'execute'; hpThresholdPct: number };

export interface EffectTarget {
  unit?: Unit;
  pos?: Pos;
}

/** 依序執行單一效果。未實作的類型丟出錯誤，避免靜默失敗。 */
export function applyEffect(
  state: GameState,
  effect: EffectDef,
  caster: Unit | undefined,
  target: EffectTarget,
): void {
  switch (effect.type) {
    case 'damage': {
      if (!target.unit) return;
      resolveDamage(state, {
        source: caster,
        target: target.unit,
        kind: effect.dmg,
        amount: evalFormula(effect.amount, caster, state),
      });
      return;
    }
    case 'heal': {
      if (!target.unit) return;
      const stats = effectiveStats(target.unit, state);
      // TODO(M9): 治療遞減追蹤（healDiminishRounds 內再次使用 −50%）
      target.unit.hp = Math.min(stats.maxHp, target.unit.hp + evalFormula(effect.amount, caster, state));
      return;
    }
    case 'energy': {
      if (!target.unit) return;
      const stats = effectiveStats(target.unit, state);
      target.unit.energy = Math.min(
        stats.maxEnergy,
        target.unit.energy + evalFormula(effect.amount, caster, state),
      );
      return;
    }
    case 'shield': {
      if (!target.unit) return;
      const amount = evalFormula(effect.amount, caster, state);
      if (effect.which === 'p') target.unit.pShield += amount;
      else target.unit.mShield += amount;
      return;
    }
    case 'status': {
      if (!target.unit) return;
      target.unit.statuses.push({ id: effect.statusId, duration: effect.duration });
      return;
    }
    case 'displace':
      // TODO(M7/M9): 推/拉/位移（瞬移可穿越至多 blinkObstaclePierce 格障礙）
      throw new Error('displace 效果尚未實作');
    case 'terrainTransform': {
      const pos = target.pos ?? target.unit?.pos;
      if (pos) transformTerrain(state, pos, effect.tag);
      return;
    }
    case 'execute':
      // TODO(M9): 斬殺——目標生命低於門檻直接處決＋擊殺者永久攻擊加成（開放問題：是否限本場）
      throw new Error('execute 效果尚未實作');
  }
}
