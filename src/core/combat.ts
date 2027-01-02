// 戰鬥結算管線（計畫書 3.4、5）：
//   攻擊值 →（beforeDamage 事件：被動/狀態修正）→ 護盾抵扣 → 扣血
//   →（afterDamage / unitKilled 事件）
// 所有修正走事件層，不在此檔寫死。真實傷害無視護盾直接扣血。

import type { DamageKind } from './events';
import type { Pos } from './grid';
import type { GameState, TileState } from './state';
import { tileAt } from './state';
import type { Unit } from './unit';
import { effectiveStats, isAlive } from './unit';
import { breakTerrain, isBreakable, isHitBased } from './terrain/terrain';

export interface DamageInput {
  source?: Unit;
  target: Unit;
  kind: DamageKind;
  amount: number;
  /** 由被動或狀態觸發（如灼燒），非直接攻擊 */
  indirect?: boolean;
}

export interface DamageResult {
  shieldAbsorbed: number;
  hpDamage: number;
  killed: boolean;
  cancelled: boolean;
}

/** 每回合開始：護盾池重置為防禦值（物防→物盾、魔防→魔盾） */
export function resetTurnShields(state: GameState, unit: Unit): void {
  const stats = effectiveStats(unit, state);
  unit.pShield = stats.pDef;
  unit.mShield = stats.mDef;
}

export function resolveDamage(state: GameState, input: DamageInput): DamageResult {
  const ev = {
    source: input.source,
    target: input.target,
    kind: input.kind,
    amount: input.amount,
    cancelled: false,
    indirect: input.indirect,
  };
  state.events.emit('beforeDamage', ev, state);
  if (ev.cancelled) {
    return { shieldAbsorbed: 0, hpDamage: 0, killed: false, cancelled: true };
  }

  const target = ev.target;
  let remaining = Math.max(0, ev.amount);
  let shieldAbsorbed = 0;

  if (ev.kind === 'physical') {
    const absorbed = Math.min(target.pShield, remaining);
    target.pShield -= absorbed;
    shieldAbsorbed += absorbed;
    remaining -= absorbed;
  } else if (ev.kind === 'magic') {
    const absorbed = Math.min(target.mShield, remaining);
    target.mShield -= absorbed;
    shieldAbsorbed += absorbed;
    remaining -= absorbed;
  }
  // true damage：無視護盾直接扣血

  const hpDamage = Math.min(target.hp, remaining);
  target.hp -= hpDamage;
  // 在 afterDamage 之前判定：監聽者若已處決目標（executeUnit），陣亡事件已由它發出
  const killedByHit = !isAlive(target);

  state.events.emit(
    'afterDamage',
    { source: ev.source, target, kind: ev.kind, hpDamage, shieldAbsorbed, indirect: ev.indirect },
    state,
  );

  const killed = !isAlive(target);
  if (killedByHit) {
    state.turnQueue.remove(target.id);
    state.events.emit('unitKilled', { unit: target, killer: ev.source }, state);
  }
  return { shieldAbsorbed, hpDamage, killed, cancelled: false };
}

/** 不經傷害流程直接陣亡（處決） */
export function executeUnit(state: GameState, target: Unit, killer?: Unit): void {
  if (!isAlive(target)) return;
  target.hp = 0;
  state.turnQueue.remove(target.id);
  state.events.emit('unitExecuted', { unit: target, killer }, state);
  state.events.emit('unitKilled', { unit: target, killer }, state);
}

/** 普攻射程：不受高度影響；無法攻擊的單位維持 0 */
export function basicAttackRange(state: GameState, attacker: Unit): number {
  return effectiveStats(attacker, state).atkRange;
}

/** 普攻：同時造成物理與魔法兩段傷害，各等於對應攻擊值 */
export function basicAttack(state: GameState, attacker: Unit, target: Unit): DamageResult[] {
  const before = { attacker, target, cancelled: false };
  state.events.emit('beforeBasicAttack', before, state);
  if (before.cancelled) {
    state.events.emit('basicAttackBlocked', { attacker, target }, state);
    return [];
  }
  const stats = effectiveStats(attacker, state);
  const results: DamageResult[] = [];
  results.push(resolveDamage(state, { source: attacker, target, kind: 'physical', amount: stats.pAtk }));
  if (isAlive(target)) {
    results.push(resolveDamage(state, { source: attacker, target, kind: 'magic', amount: stats.mAtk }));
  }
  const damage = results.reduce((sum, r) => sum + r.hpDamage + r.shieldAbsorbed, 0);
  state.events.emit('basicAttacked', { attacker, target, damage }, state);
  return results;
}

// ── 障礙物破壞（計畫書 3.7、M4） ─────────────────────

export interface ObstacleHitResult {
  amount: number;
  hpLeft: number;
  destroyed: boolean;
}

/** 一次普攻對這格可破壞地形扣多少：次數制扣 1 下，否則物攻＋魔攻全額（障礙物沒有護盾） */
export function obstacleHitAmount(state: GameState, attacker: Unit, tile: TileState): number {
  if (isHitBased(tile)) return 1;
  const stats = effectiveStats(attacker, state);
  return Math.max(0, stats.pAtk) + Math.max(0, stats.mAtk);
}

/**
 * 攻擊障礙物：扣掉 obstacleHitAmount（次數制扣 1 下，否則物攻＋魔攻全額）。
 * 生命歸零 → 該格轉為打破後的地形（岩石變碎石、鐵柵欄變水泥走道），發出 tileChanged。
 * 距離、能量等合法性由 commands 層檢查。
 */
export function attackObstacle(state: GameState, attacker: Unit, pos: Pos): ObstacleHitResult | null {
  const tile = tileAt(state, pos);
  if (!isBreakable(tile) || tile.obstacleHp === undefined) return null;
  const amount = obstacleHitAmount(state, attacker, tile);
  tile.obstacleHp = Math.max(0, tile.obstacleHp - amount);
  const destroyed = tile.obstacleHp <= 0;
  if (destroyed) breakTerrain(tile);
  state.events.emit(
    'obstacleDamaged',
    { source: attacker, pos: { ...pos }, amount, hpLeft: tile.obstacleHp ?? 0, destroyed },
    state,
  );
  if (destroyed) state.events.emit('tileChanged', { pos: { ...pos } }, state);
  return { amount, hpLeft: tile.obstacleHp ?? 0, destroyed };
}
