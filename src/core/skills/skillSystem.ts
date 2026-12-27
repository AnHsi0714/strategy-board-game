// 主動技流程：驗證（狀態/CD/次數/能量/目標）→ 消耗 → 效果依序執行。
// 技能定義為資料驅動（skills.json）。

import type { Pos } from '../grid';
import { manhattan } from '../grid';
import type { GameState } from '../state';
import { carriesObjective, tileAt, unitAt, unitById } from '../state';
import { damageFortress, fortressAt } from '../fortress';
import type { Unit } from '../unit';
import { isAlive, playerOwner } from '../unit';
import { canLandOn, canStandOn } from '../terrain/terrain';
import { canSeeUnit, perspectiveOf } from '../vision';
import type { ActiveSkillDef } from './defs';
import { skillDef } from './defs';
import { conditionMet } from './conditions';
import { applyEffect, dashDestination, evalFormula } from './effects';
import { affectedTiles, affectedUnits, affectsUnit, targetTileError } from './targeting';
import { preventingStatus } from './traits';

function teleports(def: ActiveSkillDef): boolean {
  return def.effects.some((e) => e.type === 'displace' && e.mode === 'teleport');
}

function dashes(def: ActiveSkillDef): boolean {
  return def.effects.some((e) => e.type === 'displace' && e.mode === 'dash');
}

function leaps(def: ActiveSkillDef): boolean {
  return def.effects.some((e) => e.type === 'displace' && e.mode === 'leap');
}

/** 施放者目前施放此技能要付的能量與生命 */
export function skillCost(state: GameState, caster: Unit, def: ActiveSkillDef): { energy: number; hp: number } {
  const mult = def.costMult && conditionMet(state, def.costMult.condition, caster) ? def.costMult.mult : 1;
  const energy = def.cost * mult;
  // 搬運懲罰只加在能量上；倍率後的小數無條件進位
  const carried = carriesObjective(state, caster) ? Math.ceil(energy * state.config.carrierEnergyCostMult) : energy;
  return { energy: carried, hp: (def.hpCost ?? 0) * mult };
}

/** 不論目標為何，此技能目前無法施放的原因；可施放則為 null */
export function castBlockReason(state: GameState, caster: Unit, skillId: string): string | null {
  const instance = caster.skills.find((s) => s.skillId === skillId);
  if (!instance) return '單位未持有此技能';
  const def = skillDef(skillId);
  if (def.kind !== 'active') return '被動技不可主動施放';
  const silenced = preventingStatus(caster, 'skill');
  if (silenced) return `${silenced.name}中，無法施放技能`;
  const rooted = teleports(def) || dashes(def) || leaps(def) ? preventingStatus(caster, 'move') : undefined;
  if (rooted) return `${rooted.name}中，無法位移`;
  if (instance.cd > 0) return 'CD 未轉好';
  if (instance.chargesLeft !== undefined && instance.chargesLeft <= 0) return '次數已用盡';
  if (!conditionMet(state, def.requires, caster)) return '目前不符合施放條件';
  const cost = skillCost(state, caster, def);
  if (caster.energy < cost.energy) return '能量不足';
  if (cost.hp > 0 && caster.hp <= cost.hp) return '生命不足';
  return null;
}

export function castSkill(
  state: GameState,
  caster: Unit,
  skillId: string,
  target: Pos | string,
): { ok: boolean; error?: string } {
  const blocked = castBlockReason(state, caster, skillId);
  if (blocked) return { ok: false, error: blocked };
  const def = skillDef(skillId);
  const instance = caster.skills.find((s) => s.skillId === skillId);
  if (def.kind !== 'active' || !instance) return { ok: false, error: '技能無法施放' };

  const owner = playerOwner(caster);
  const targetUnit = typeof target === 'string' ? unitById(state, target) : undefined;
  let center: Pos | undefined = typeof target === 'string' ? targetUnit?.pos : target;
  if (def.targeting.type === 'self') center = caster.pos;
  if (!center) return { ok: false, error: '目標無效' };
  center = { ...center };

  const tileError = targetTileError(state, caster, def, center, perspectiveOf(state, owner));
  if (tileError) return { ok: false, error: tileError };
  if (def.targeting.type === 'unit') {
    if (!targetUnit || !isAlive(targetUnit)) return { ok: false, error: '此技能需指定單位目標' };
    if (def.targeting.needsVision && !canSeeUnit(state, owner, targetUnit)) return { ok: false, error: '看不見目標' };
    if (!affectsUnit(def, caster, targetUnit)) {
      return { ok: false, error: `此技能只能指定${def.targeting.affects === 'allies' ? '友軍' : '敵人'}` };
    }
  }
  if (teleports(def) && !canLandOn(state, center, caster)) return { ok: false, error: '目標格無法站立' };
  if (leaps(def) && !canStandOn(state, center, caster)) {
    const occupant = unitAt(state, center);
    if (!occupant || occupant.owner === caster.owner || !canSeeUnit(state, owner, occupant)) {
      return { ok: false, error: '只能跳到可站立的空格或敵人所在格' };
    }
  }
  if (dashes(def) && targetUnit && !dashDestination(state, caster, targetUnit)) return { ok: false, error: '目標旁沒有可站立的位置' };

  const cost = skillCost(state, caster, def);
  caster.energy -= cost.energy;
  caster.hp -= cost.hp;
  instance.cd = def.cd;
  if (instance.chargesLeft !== undefined) instance.chargesLeft -= 1;
  resolveSkill(state, caster, def, target, center);
  return { ok: true };
}

/** 以自身為中心的技能，不經驗證、不付消耗也不進冷卻直接結算（例如復活時附帶施放） */
export function castSelfSkillFree(state: GameState, caster: Unit, skillId: string): void {
  const def = skillDef(skillId);
  if (def.kind !== 'active' || def.targeting.type !== 'self') throw new Error(`${skillId} 不是以自身為中心的主動技`);
  resolveSkill(state, caster, def, { ...caster.pos }, { ...caster.pos });
}

function resolveSkill(state: GameState, caster: Unit, def: ActiveSkillDef, target: Pos | string, center: Pos): void {
  const skillId = def.id;
  const tiles = affectedTiles(state, caster, def, center);
  const units = affectedUnits(state, caster, def, tiles);
  // 範圍技以落點為中心推拉，其餘以施放者為準
  const origin = def.targeting.type === 'area' && def.targeting.shape !== 'line' ? center : { ...caster.pos };

  for (const effect of def.effects) {
    if (effect.on === 'self') {
      applyEffect(state, effect, { caster, unit: caster, pos: caster.pos, origin });
    } else if (effect.type === 'zone') {
      applyEffect(state, effect, { caster, pos: center, origin, tiles });
    } else if (effect.type === 'terrainTransform') {
      for (const pos of tiles) applyEffect(state, effect, { caster, pos, origin });
    } else if (effect.type === 'displace' && (effect.mode === 'teleport' || effect.mode === 'leap')) {
      applyEffect(state, effect, { caster, pos: center, origin });
    } else {
      const ordered = [...units];
      if (effect.type === 'displace') {
        // 推要從最外圍、拉要從最內圈開始，同一直線上的單位才不會互相卡住
        const sign = effect.mode === 'push' ? -1 : 1;
        ordered.sort((a, b) => sign * (manhattan(a.pos, origin) - manhattan(b.pos, origin)));
      }
      for (const unit of ordered) applyEffect(state, effect, { caster, unit, pos: unit.pos, origin });
    }
  }
  // 範圍蓋到的每一格敵方城牆各吃一次這個技能的傷害效果
  for (const p of tiles) {
    const f = fortressAt(state, p);
    if (!f || f.owner === caster.owner || !tileAt(state, p).fortress?.wall) continue;
    for (const e of def.effects) {
      if (e.type !== 'damage' || e.on === 'self' || e.enemiesWithin !== undefined || e.allEnemies) continue;
      damageFortress(state, f, caster, e.dmg, evalFormula(e.amount, caster, state), p);
    }
  }
  for (const unit of units) {
    if (unit.owner !== caster.owner && isAlive(unit)) state.events.emit('skillHit', { caster, target: unit, skillId }, state);
  }
  state.events.emit('skillCast', { caster, skillId, target, tiles }, state);
}
