// 特性的事件掛勾：被動技、狀態、種族陣容效果都由此訂閱事件 → 判定條件 → 執行效果。（計畫書 3.5）

import type { GameState } from '../state';
import { aliveUnits, unitById } from '../state';
import type { PlayerId, Unit } from '../unit';
import { isAlive, syncMaxHp } from '../unit';
import type { DamageModDef, StatusDef, TriggerDef } from './defs';
import { skillDef, statusDef } from './defs';
import { conditionMet } from './conditions';
import { applyEffect, endStatus, healUnit } from './effects';
import { refreshRaceCounts, traitsOf } from './traits';
import { clearZonesOf, tickZones } from './zones';
import type { Dir } from '../grid';
import { ALL_DIRS } from '../grid';
import { visibleEnemies } from '../vision';

function runTriggers(state: GameState, when: TriggerDef['when'], holder: Unit, other?: Unit): void {
  for (const { trait, source } of traitsOf(state, holder)) {
    for (const trigger of trait.triggers ?? []) {
      if (trigger.when !== when) continue;
      for (const effect of trigger.effects) {
        if (!isAlive(holder)) return;
        if (!conditionMet(state, trigger.condition, holder, other)) break;
        const unit = effect.on === 'other' ? other : holder;
        applyEffect(state, effect, { caster: source, unit, pos: unit?.pos, indirect: true });
      }
    }
  }
}

function damagePct(state: GameState, role: DamageModDef['role'], kind: string, holder: Unit, other?: Unit): number {
  let pct = 0;
  for (const { trait, stacks } of traitsOf(state, holder)) {
    for (const mod of trait.damageMods ?? []) {
      if (mod.role !== role) continue;
      if (kind === 'true' ? mod.kind !== 'true' : mod.kind && mod.kind !== kind) continue;
      if (conditionMet(state, mod.condition, holder, other)) pct += mod.pct * stacks;
    }
  }
  return pct;
}

/** 有弱點分析特性的單位，對自己視野內還沒分析過的敵人各隨機選出弱點方位 */
function scanWeakPoints(state: GameState): void {
  for (const unit of aliveUnits(state)) {
    const count = traitsOf(state, unit).reduce((max, { trait }) => Math.max(max, trait.analyzesWeakPoints ?? 0), 0);
    if (count <= 0) continue;
    for (const target of visibleEnemies(state, unit)) {
      if (unit.weakPoints[target.id]) continue;
      const pool = [...ALL_DIRS];
      const dirs: Dir[] = [];
      while (dirs.length < count && pool.length > 0) dirs.push(pool.splice(state.rng.int(0, pool.length - 1), 1)[0]);
      unit.weakPoints[target.id] = dirs;
    }
  }
}

/** 倒數屬於此時機的狀態（tick 省略＝整輪結束），到期者結束 */
function tickStatuses(state: GameState, unit: Unit, tick?: StatusDef['tick']): void {
  // 先全部倒數再逐一結束：結束效果新加上的狀態不該在同一時機就被扣掉
  const due = unit.statuses.filter((s) => s.duration > 0 && statusDef(s.id).tick === tick);
  for (const s of due) s.duration -= 1;
  for (const s of due) if (s.duration === 0) endStatus(state, unit, s);
}

function clearDeadLeaders(state: GameState): void {
  for (const owner of ['A', 'B'] satisfies PlayerId[]) {
    const leaderId = state.leaders[owner];
    const leader = leaderId ? unitById(state, leaderId) : undefined;
    if (leader && !isAlive(leader)) {
      delete state.leaders[owner];
      for (const u of aliveUnits(state)) syncMaxHp(state, u);
    }
  }
}

/** 需在第一輪開始前、registerVisionMemory 之前呼叫：首輪的護盾才會計入種族陣容加成，開局效果（如視野降低）也不會先被記進地形記憶 */
export function registerPassives(state: GameState): void {
  refreshRaceCounts(state);
  for (const u of aliveUnits(state)) syncMaxHp(state, u);
  for (const u of aliveUnits(state)) runTriggers(state, 'battleStart', u);
  scanWeakPoints(state);
  // 任何可能讓敵人進入視野的時機都重新掃描（同 registerVisionMemory 的時機）
  const scan = (_ev: unknown, s: GameState) => scanWeakPoints(s);
  for (const ev of ['roundStart', 'unitTurnStart', 'unitTurnEnd', 'unitMoved', 'unitPushed', 'tileChanged', 'skillCast', 'beforeBasicAttack'] as const) {
    state.events.on(ev, scan);
  }

  state.events.on('beforeDamage', (ev, s) => {
    if (traitsOf(s, ev.target).some(({ trait }) => trait.invulnerable)) {
      ev.cancelled = true;
      return;
    }
    let pct = damagePct(s, 'taken', ev.kind, ev.target, ev.source);
    // 灼燒等間接傷害不是施放者當下打出的，不吃「造成傷害」加成
    if (ev.source && !ev.indirect) pct += damagePct(s, 'dealt', ev.kind, ev.source, ev.target);
    if (pct !== 0) ev.amount = Math.max(0, Math.round(ev.amount * (1 + pct / 100)));
  });

  state.events.on('lethalDamage', (ev, s) => {
    for (const inst of ev.target.skills) {
      const def = skillDef(inst.skillId);
      if (def.kind !== 'passive' || !def.onLethal || inst.cd > 0) continue;
      ev.prevented = true;
      inst.cd = def.cd ?? 0;
      for (const effect of def.onLethal) {
        applyEffect(s, effect, { caster: ev.target, unit: ev.target, pos: ev.target.pos, indirect: true });
      }
      return;
    }
  });

  state.events.on('basicAttacked', ({ attacker, target, damage }, s) => {
    const pct = traitsOf(s, attacker).reduce((sum, { trait }) => sum + (trait.basicAttackLifestealPct ?? 0), 0);
    if (pct > 0) healUnit(s, attacker, Math.round((damage * pct) / 100));
    runTriggers(s, 'basicAttack', attacker, target);
  });
  state.events.on('skillHit', ({ caster, target }, s) => runTriggers(s, 'skillHit', caster, target));
  state.events.on('unitMoved', ({ unit }, s) => runTriggers(s, 'move', unit));
  state.events.on('beforeBasicAttack', (ev, s) => {
    if (ev.cancelled || ev.attacker.owner === ev.target.owner) return;
    const status = ev.target.statuses.find((st) => statusDef(st.id).blocksBasicAttack);
    if (!status) return;
    ev.cancelled = true;
    ev.target.statuses = ev.target.statuses.filter((st) => st !== status);
    for (const effect of statusDef(status.id).blocksBasicAttack ?? []) {
      applyEffect(s, effect, { caster: ev.target, unit: ev.target, pos: ev.target.pos, indirect: true });
    }
  });
  state.events.on('unitRevived', ({ unit }, s) => runTriggers(s, 'revive', unit));
  state.events.on('beforeTurnStart', ({ unit }, s) => {
    tickStatuses(s, unit, 'turnStart');
    tickZones(s, unit);
  });
  state.events.on('skillCast', ({ caster, skillId }, s) => {
    const def = skillDef(skillId);
    if (def.kind === 'active' && def.freeAction) return;
    if (caster && isAlive(caster)) runTriggers(s, 'skillCast', caster);
  });
  state.events.on('unitTurnStart', ({ unit }, s) => runTriggers(s, 'turnStart', unit));
  state.events.on('unitKilled', ({ unit, killer }, s) => {
    clearZonesOf(s, unit.id);
    if (killer && killer.owner !== unit.owner) runTriggers(s, 'kill', killer, unit);
  });

  state.events.on('barrierBroken', ({ unit, status }, s) => {
    const onBreak = statusDef(status.id).onBreak;
    if (!onBreak || (status.turnsHeld ?? 0) < onBreak.afterTurns) return;
    const caster = status.sourceId ? unitById(s, status.sourceId) : undefined;
    for (const effect of onBreak.effects) applyEffect(s, effect, { caster, unit, pos: unit.pos, indirect: true });
  });

  state.events.on('unitTurnEnd', ({ unit }, s) => {
    for (const st of unit.statuses) if (statusDef(st.id).onBreak) st.turnsHeld = (st.turnsHeld ?? 0) + 1;
    runTriggers(s, 'turnEnd', unit);
    unit.statuses = unit.statuses.filter((st) => !statusDef(st.id).endsAfterTurn);
    tickStatuses(s, unit, 'turnEnd');
    clearDeadLeaders(s);
  });

  // 先觸發再倒數，持續 N 輪的灼燒才會確實燒 N 次；最後才依存活數更新陣容
  state.events.on('roundEnd', (_ev, s) => {
    for (const u of aliveUnits(s)) runTriggers(s, 'roundEnd', u);
    for (const u of aliveUnits(s)) tickStatuses(s, u);
    refreshRaceCounts(s);
    clearDeadLeaders(s);
  });
}
