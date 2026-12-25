// 戰鬥結算管線（計畫書 3.4、5）：
//   攻擊值 →（beforeDamage 事件：被動/狀態修正）→ 護盾抵扣 → 扣血
//   →（afterDamage / unitKilled 事件）
// 所有修正走事件層，不在此檔寫死。真實傷害無視護盾直接扣血。

import type { DamageKind } from './events';
import type { Pos } from './grid';
import type { GameState } from './state';
import { tileAt } from './state';
import type { StatusInstance, Unit } from './unit';
import { barrierTotal, effectiveStats, isAlive } from './unit';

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

  const barrier = ev.kind === 'true' ? 0 : barrierTotal(target);
  const shield = barrier + (ev.kind === 'physical' ? target.pShield : ev.kind === 'magic' ? target.mShield : 0);
  if (remaining > 0 && remaining - shield >= target.hp) {
    const lethal = { source: ev.source, target, prevented: false };
    state.events.emit('lethalDamage', lethal, state);
    if (lethal.prevented) return { shieldAbsorbed: 0, hpDamage: 0, killed: false, cancelled: true };
  }

  // 特殊護盾先扣（先獲得的先扣），打光的直接移除
  const broken: StatusInstance[] = [];
  if (barrier > 0) {
    for (const s of target.statuses) {
      if (!s.barrier || remaining <= 0) continue;
      const absorbed = Math.min(s.barrier, remaining);
      s.barrier -= absorbed;
      shieldAbsorbed += absorbed;
      remaining -= absorbed;
      if (s.barrier === 0) broken.push(s);
    }
    target.statuses = target.statuses.filter((s) => s.barrier !== 0);
  }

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

  state.events.emit(
    'afterDamage',
    { source: ev.source, target, kind: ev.kind, hpDamage, shieldAbsorbed, indirect: ev.indirect },
    state,
  );

  const killed = !isAlive(target);
  if (killed) {
    state.turnQueue.remove(target.id);
    state.events.emit('unitKilled', { unit: target, killer: ev.source }, state);
  }
  for (const status of broken) state.events.emit('barrierBroken', { unit: target, status }, state);
  return { shieldAbsorbed, hpDamage, killed, cancelled: false };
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

/**
 * 攻擊障礙物：障礙物沒有護盾，物攻＋魔攻全額扣除其生命。
 * 生命歸零 → 該格轉為碎石（可通行、不擋視線），發出 tileChanged。
 * 距離／是否已行動等合法性由 commands 層檢查。
 */
export function attackObstacle(state: GameState, attacker: Unit, pos: Pos): ObstacleHitResult | null {
  const tile = tileAt(state, pos);
  if (tile.terrainId !== 'obstacle' || tile.obstacleHp === undefined) return null;
  const stats = effectiveStats(attacker, state);
  const amount = Math.max(0, stats.pAtk) + Math.max(0, stats.mAtk);
  tile.obstacleHp = Math.max(0, tile.obstacleHp - amount);
  const destroyed = tile.obstacleHp <= 0;
  if (destroyed) {
    tile.terrainId = 'rubble';
    delete tile.obstacleHp;
  }
  state.events.emit(
    'obstacleDamaged',
    { source: attacker, pos: { ...pos }, amount, hpLeft: tile.obstacleHp ?? 0, destroyed },
    state,
  );
  if (destroyed) state.events.emit('tileChanged', { pos: { ...pos } }, state);
  return { amount, hpLeft: tile.obstacleHp ?? 0, destroyed };
}
