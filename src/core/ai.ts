// 電腦玩家：替目前行動的角色決定並執行整個回合（只透過 executeCommand 下指令）。
// 目前用於自動對戰模擬調平衡，採全知視角、貪婪決策：
//   先放「這一步就打得到最多敵人」的技能，再普攻血最少的敵人，打不到就往最近的敵人移動（避開縮圈外）。
// 不是強 AI：不預測對手、不保留能量、不用戰場技能與裝備，模擬結果要當成相對比較來看。

import { attackBlockReason, executeCommand, type TurnContext } from './commands';
import { basicAttackRange } from './combat';
import { distance, type Pos } from './grid';
import { computeReachable, pathTo } from './movement';
import { safeZone, inSafeZone } from './modes/annihilation';
import type { GameState } from './state';
import { aliveUnits, unitById } from './state';
import { effectiveStats, isAlive, isPlayerUnit, movePoints, type Unit } from './unit';
import { skillDef, type ActiveSkillDef } from './skills/defs';
import { castBlockReason } from './skills/skillSystem';
import { affectedTiles, affectedUnits, targetTileError } from './skills/targeting';

/** 一個回合內最多下幾次指令，避免技能效果異常時無限循環 */
const MAX_ACTIONS = 12;

function enemiesOf(state: GameState, unit: Unit): Unit[] {
  return aliveUnits(state).filter((u) => isPlayerUnit(u) && u.owner !== unit.owner);
}

function dist(state: GameState, a: Pos, b: Pos): number {
  return distance(a, b, state.config.rangeMetric);
}

/** 技能所有合法的施放目標（全知視角） */
function candidateTargets(state: GameState, unit: Unit, def: ActiveSkillDef): (Pos | string)[] {
  const t = def.targeting;
  if (t.type === 'self') return [unit.pos];
  if (t.type === 'unit') {
    return aliveUnits(state)
      .filter((u) => u.id !== unit.id && !targetTileError(state, unit, def, u.pos, null))
      .map((u) => u.id);
  }
  const out: Pos[] = [];
  for (let y = 0; y < state.map.height; y++)
    for (let x = 0; x < state.map.width; x++) if (!targetTileError(state, unit, def, { x, y }, null)) out.push({ x, y });
  return out;
}

/**
 * 施放分數：打到的敵人數（誤傷友軍扣分）；作用於友軍的技能看幫到幾人；
 * 沒有指定影響對象的自身技能（隱身、變身、建堡壘等）在接戰距離內才放
 */
function skillScore(state: GameState, unit: Unit, def: ActiveSkillDef, target: Pos | string): number {
  const center = typeof target === 'string' ? unitById(state, target)?.pos : target;
  if (!center) return 0;
  if (typeof target === 'string') {
    const u = unitById(state, target);
    if (!u) return 0;
    const foe = isPlayerUnit(u) && u.owner !== unit.owner;
    if (def.targeting.affects === 'enemies') return foe ? 1 : 0;
    if (def.targeting.affects === 'allies') return foe ? 0 : 1;
    return foe ? 1 : 0;
  }
  const affects = def.targeting.affects;
  if (!affects) {
    // 指定位置、只作用於地形的技能（如冰封）不知道何時有用，不放；自身技能（隱身、變身、建堡壘）接戰時才放
    if (def.targeting.type !== 'self') return 0;
    const reach = movePoints(unit, state) + effectiveStats(unit, state).atkRange + 1;
    return enemiesOf(state, unit).some((e) => dist(state, unit.pos, e.pos) <= reach) ? 0.5 : 0;
  }
  const hit = affectedUnits(state, unit, def, affectedTiles(state, unit, def, center, null));
  const foes = hit.filter((u) => isPlayerUnit(u) && u.owner !== unit.owner).length;
  const allies = hit.length - foes;
  if (affects === 'allies') return allies;
  return foes - allies;
}

/** 放一個分數最高的技能；回傳是否放成功 */
function tryBestSkill(state: GameState, unit: Unit, ctx: TurnContext, tried: Set<string>): boolean {
  let best: { skillId: string; target: Pos | string; score: number; cost: number } | null = null;
  for (const inst of unit.skills) {
    const def = skillDef(inst.skillId);
    if (def.kind !== 'active' || tried.has(def.id) || castBlockReason(state, unit, def.id)) continue;
    for (const target of candidateTargets(state, unit, def)) {
      const score = skillScore(state, unit, def, target);
      if (score <= 0) continue;
      // 同分時先放消耗高的（通常是大招）
      if (!best || score > best.score || (score === best.score && def.cost > best.cost)) {
        best = { skillId: def.id, target, score, cost: def.cost };
      }
    }
  }
  if (!best) return false;
  tried.add(best.skillId);
  return executeCommand(state, { kind: 'skill', unitId: unit.id, skillId: best.skillId, target: best.target }, ctx).ok;
}

/** 普攻射程內血最少的敵人；回傳是否攻擊成功 */
function tryAttack(state: GameState, unit: Unit, ctx: TurnContext): boolean {
  if (attackBlockReason(unit)) return false;
  const targets = enemiesOf(state, unit)
    .filter((e) => dist(state, unit.pos, e.pos) <= basicAttackRange(state, unit, e.pos))
    .sort((a, b) => a.hp - b.hp);
  for (const t of targets) {
    if (executeCommand(state, { kind: 'attack', unitId: unit.id, targetId: t.id }, ctx).ok) return true;
  }
  return false;
}

/** 往最近的敵人靠近：優先站到打得到敵人的格子，其次縮短距離；圈外的格子盡量不站 */
function tryApproach(state: GameState, unit: Unit, ctx: TurnContext): boolean {
  const foes = enemiesOf(state, unit);
  if (foes.length === 0 || ctx.movePointsLeft < 1) return false;
  const reach = computeReachable(state, unit, ctx.movePointsLeft);
  const zone = state.modeId === 'annihilation' ? safeZone(state) : null;
  const range = effectiveStats(unit, state).atkRange;
  const score = (p: Pos) => {
    const nearest = Math.min(...foes.map((f) => dist(state, p, f.pos)));
    const outside = zone && !inSafeZone(zone, p) ? 100 : 0;
    // 已經進入射程就不必再貼近，距離取射程內最遠，遠程角色才不會白白靠過去
    return outside + (nearest <= range ? 0 : nearest - range);
  };
  let best: Pos | null = null;
  let bestScore = score(unit.pos);
  for (const node of reach.values()) {
    const s = score(node.pos);
    if (s < bestScore) {
      best = node.pos;
      bestScore = s;
    }
  }
  if (!best) return false;
  const path = pathTo(reach, best);
  if (!path) return false;
  return executeCommand(state, { kind: 'move', unitId: unit.id, path }, ctx).ok;
}

/** 替目前行動者走完整個回合（含結束回合） */
export function playAiTurn(state: GameState, ctx: TurnContext): void {
  const unitId = state.turnQueue.currentUnitId();
  const unit = unitId ? unitById(state, unitId) : undefined;
  if (!unit) return;
  const tried = new Set<string>();
  let moved = 0;
  for (let i = 0; i < MAX_ACTIONS; i++) {
    if (!isAlive(unit) || state.turnQueue.currentUnitId() !== unit.id) return;
    if (tryBestSkill(state, unit, ctx, tried)) continue;
    if (tryAttack(state, unit, ctx)) continue;
    // 移動最多兩段：靠近一次，出手後還有點數再補一次
    if (moved < 2 && tryApproach(state, unit, ctx)) {
      moved++;
      continue;
    }
    break;
  }
  if (isAlive(unit) && state.turnQueue.currentUnitId() === unit.id) {
    executeCommand(state, { kind: 'endTurn', unitId: unit.id }, ctx);
  }
}
