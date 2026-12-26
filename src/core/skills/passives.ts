// 特性的事件掛勾：被動技、狀態、種族陣容效果都由此訂閱事件 → 判定條件 → 執行效果。（計畫書 3.5）

import type { GameState } from '../state';
import { aliveUnits, unitById } from '../state';
import type { PlayerId, Unit } from '../unit';
import { effectiveStats, isAlive, isPlayerUnit, syncMaxHp } from '../unit';
import type { DamageModDef, StatusDef, TriggerDef } from './defs';
import { skillDef, statusDef } from './defs';
import { conditionMet } from './conditions';
import { applyEffect, endStatus, healUnit } from './effects';
import { isStealthed, refreshRaceCounts, traitsOf } from './traits';
import { clearZonesOf, endTurnZones, tickZones } from './zones';
import { executeUnit, resetTurnShields } from '../combat';
import { nearestStandable } from '../terrain/terrain';
import { castSelfSkillFree } from './skillSystem';
import { registerFortressRules } from '../fortress';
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

/**
 * 同步存在型狀態（StatusDef.presence）：視野標記（TraitDef.marksVisibleEnemies）與區域狀態（ZoneEffectDef.enemyStatus）。
 * 不再成立的直接移除（不執行結束效果），成立而還沒掛上的才施加，免得每次掃描都重發 statusApplied
 */
function syncPresenceStatuses(state: GameState): void {
  const wanted = new Map<Unit, Map<string, Unit>>(); // 對象 → 狀態 → 施加者
  const want = (target: Unit, statusId: string, source: Unit) => {
    const byStatus = wanted.get(target) ?? new Map<string, Unit>();
    if (!byStatus.has(statusId)) byStatus.set(statusId, source);
    wanted.set(target, byStatus);
  };
  for (const unit of aliveUnits(state)) {
    for (const { trait } of traitsOf(state, unit)) {
      if (!trait.marksVisibleEnemies) continue;
      for (const target of visibleEnemies(state, unit)) want(target, trait.marksVisibleEnemies, unit);
    }
  }
  for (const z of state.zones) {
    const caster = unitById(state, z.casterId);
    const statusId = z.def.enemyStatus;
    if (!statusId || !caster || !isAlive(caster)) continue;
    for (const u of aliveUnits(state)) {
      if (u.owner !== z.owner && z.tiles.some((p) => p.x === u.pos.x && p.y === u.pos.y)) want(u, statusId, caster);
    }
  }
  for (const unit of aliveUnits(state)) {
    const byStatus = wanted.get(unit);
    const before = unit.statuses.length;
    unit.statuses = unit.statuses.filter((s) => !statusDef(s.id).presence || byStatus?.has(s.id));
    if (unit.statuses.length !== before) syncMaxHp(state, unit);
    for (const [statusId, source] of byStatus ?? []) {
      if (unit.statuses.some((s) => s.id === statusId)) continue;
      applyEffect(state, { type: 'status', statusId, duration: -1 }, { caster: source, unit, pos: unit.pos, indirect: true });
    }
  }
}

/** source 是否會處決 target（見 TraitDef.executesRace），回傳門檻百分比 */
function executeThreshold(state: GameState, source: Unit, target: Unit): number | undefined {
  for (const { trait } of traitsOf(state, source)) {
    const ex = trait.executesRace;
    if (ex && source.owner !== target.owner && target.races.includes(ex.race)) return ex.hpPct;
  }
  return undefined;
}

/** 被會處決自己的敵人（如光明帝皇之於闇黑族）擊殺的單位無法復活，含搶奪戰的復活 */
export function revivalBlocked(state: GameState, unit: Unit, killer?: Unit): boolean {
  return !!killer && executeThreshold(state, killer, unit) !== undefined;
}

/** 陣亡時若有可用的死後復活被動，排定復活的輪數並用掉一次 */
function scheduleRevive(state: GameState, unit: Unit, killer?: Unit): void {
  if (revivalBlocked(state, unit, killer)) return;
  for (const inst of unit.skills) {
    const def = skillDef(inst.skillId);
    if (def.kind !== 'passive' || !def.reviveOnDeath || inst.chargesLeft === 0) continue;
    if (inst.chargesLeft !== undefined) inst.chargesLeft -= 1;
    unit.pendingRevive = { atRoundEnd: state.round + def.reviveOnDeath.delayRounds - 1, skillId: inst.skillId };
    return;
  }
}

/** 執行排定的復活；屆時已沒有其他指定種族的友軍存活就作廢 */
function revive(state: GameState, unit: Unit): void {
  const pending = unit.pendingRevive;
  unit.pendingRevive = undefined;
  const def = pending ? skillDef(pending.skillId) : undefined;
  const rule = def?.kind === 'passive' ? def.reviveOnDeath : undefined;
  if (!rule) return;
  const kin = aliveUnits(state, unit.owner).some((u) => u.races.includes(rule.requiresAliveRace));
  const pos = nearestStandable(state, unit, unit.spawnPos);
  if (!kin || !pos) return;
  // 陣亡時身上的狀態不帶回場上（直接清掉，不執行結束效果）
  unit.statuses = [];
  unit.pos = pos;
  const stats = effectiveStats(unit, state);
  unit.hp = Math.max(1, Math.round((stats.maxHp * rule.hpPct) / 100));
  unit.syncedMaxHp = stats.maxHp;
  unit.energy = Math.round((stats.maxEnergy * rule.energyPct) / 100);
  resetTurnShields(state, unit);
  state.events.emit('unitRevived', { unit }, state);
  if (rule.castSkill) castSelfSkillFree(state, unit, rule.castSkill);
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
  registerFortressRules(state);
  for (const u of aliveUnits(state)) syncMaxHp(state, u);
  for (const u of aliveUnits(state)) runTriggers(state, 'battleStart', u);

  // 隱身者受到傷害（含被護盾吸收的部分）就現形；自己普攻、施放技能不會現形
  state.events.on('afterDamage', ({ target, hpDamage, shieldAbsorbed }, s) => {
    if (hpDamage + shieldAbsorbed <= 0 || !isStealthed(target)) return;
    for (const st of target.statuses.filter((x) => statusDef(x.id).stealth)) endStatus(s, target, st);
  });

  state.events.on('beforeDamage', (ev, s) => {
    let pct = damagePct(s, 'taken', ev.kind, ev.target, ev.source);
    // 灼燒等間接傷害不是施放者當下打出的，不吃「造成傷害」加成
    if (ev.source && !ev.indirect) pct += damagePct(s, 'dealt', ev.kind, ev.source, ev.target);
    if (pct !== 0) ev.amount = Math.max(0, Math.round(ev.amount * (1 + pct / 100)));
  });

  state.events.on('afterDamage', ({ source, target, hpDamage, shieldAbsorbed }, s) => {
    if (!source || !isAlive(target) || hpDamage + shieldAbsorbed <= 0) return;
    const pct = executeThreshold(s, source, target);
    if (pct !== undefined && (target.hp / effectiveStats(target, s).maxHp) * 100 <= pct) executeUnit(s, target, source);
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
    if (def.kind === 'active' && def.noCastTrigger) return;
    if (caster && isAlive(caster)) runTriggers(s, 'skillCast', caster);
  });
  state.events.on('unitTurnStart', ({ unit }, s) => runTriggers(s, 'turnStart', unit));
  state.events.on('unitKilled', ({ unit, killer }, s) => {
    clearZonesOf(s, unit.id);
    // 擊殺與敵人陣亡類被動只認角色，打野不觸發
    if (!isPlayerUnit(unit)) return;
    if (killer && isPlayerUnit(killer) && killer.owner !== unit.owner) runTriggers(s, 'kill', killer, unit);
    for (const u of aliveUnits(s)) if (isPlayerUnit(u) && u.owner !== unit.owner) runTriggers(s, 'enemyDied', u, unit);
    scheduleRevive(s, unit, killer);
  });

  state.events.on('unitTurnEnd', ({ unit }, s) => {
    runTriggers(s, 'turnEnd', unit);
    endTurnZones(s, unit);
    unit.statuses = unit.statuses.filter((st) => !statusDef(st.id).endsAfterTurn);
    tickStatuses(s, unit, 'turnEnd');
    clearDeadLeaders(s);
  });

  // 先觸發再倒數，持續 N 輪的灼燒才會確實燒 N 次；最後才依存活數更新陣容
  state.events.on('roundEnd', (_ev, s) => {
    for (const u of aliveUnits(s)) runTriggers(s, 'roundEnd', u);
    for (const u of aliveUnits(s)) tickStatuses(s, u);
    for (const u of s.units) if (u.pendingRevive && u.pendingRevive.atRoundEnd <= s.round) revive(s, u);
    refreshRaceCounts(s);
    clearDeadLeaders(s);
  });

  // 任何可能讓敵人進入視野的時機都重新掃描（同 registerVisionMemory 的時機）。
  // 最後才註冊：移動後先跑「移動後」觸發，離開靈霧的單位才會先吃到靈霧的移動後效果再被移除狀態
  const scan = (_ev: unknown, s: GameState) => {
    scanWeakPoints(s);
    syncPresenceStatuses(s);
  };
  scan(undefined, state);
  for (const ev of ['roundStart', 'beforeTurnStart', 'unitTurnStart', 'unitTurnEnd', 'unitMoved', 'unitPushed', 'unitRelocated', 'tileChanged', 'skillCast', 'beforeBasicAttack', 'unitKilled', 'unitRevived'] as const) {
    state.events.on(ev, scan);
  }
}
