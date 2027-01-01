// 效果原子：技能以效果組合的資料描述（skills.json），此檔負責逐一執行。

import type { Pos } from '../grid';
import { DIR_VECTORS, add, distance, eq, manhattan } from '../grid';
import type { GameState } from '../state';
import { aliveUnits, unitAt, unitById } from '../state';
import type { StatusInstance, Unit, UnitStats } from '../unit';
import { effectiveStats, isAlive, playerOwner, syncMaxHp } from '../unit';
import { resolveDamage } from '../combat';
import type { DamageKind } from '../events';
import { canLandOn, canStandOn, transformTerrain } from '../terrain/terrain';
import type { ConditionDef } from './defs';
import { createSkillInstance, isSlowStatus, statusDef } from './defs';
import { traitsOf } from './traits';
import { conditionMet } from './conditions';
import { dominantDir } from './targeting';
import type { BuildFortressDef } from '../fortress';
import { buildFortress, fortify, fortressOf } from '../fortress';

/** 數值公式：固定值＋攻擊力係數＋施放者身上某狀態的每層加值＋目標身上某狀態的每層加值 */
export interface Formula {
  flat: number;
  pAtkScale?: number;
  mAtkScale?: number;
  perStack?: { statusId: string; amount: number };
  perTargetStack?: { statusId: string; amount: number };
  /** 施放者生命上限的係數 */
  maxHpScale?: number;
}

function stacksOf(unit: Unit, statusId: string): number {
  return unit.statuses.filter((s) => s.id === statusId).reduce((sum, s) => sum + (s.stacks ?? 1), 0);
}

/** 公式的計算本身；和技能說明（ui/skillText.ts）共用，顯示的數字才不會和實際結算脫節 */
export function formulaValue(f: Formula, stats: UnitStats | undefined, casterStacks = 0, targetStacks = 0): number {
  let v = f.flat + (f.perTargetStack?.amount ?? 0) * targetStacks + (f.perStack?.amount ?? 0) * casterStacks;
  if (stats) v += (f.pAtkScale ?? 0) * stats.pAtk + (f.mAtkScale ?? 0) * stats.mAtk + (f.maxHpScale ?? 0) * stats.maxHp;
  return Math.round(v);
}

export function evalFormula(f: Formula, caster: Unit | undefined, state: GameState, target?: Unit): number {
  return formulaValue(
    f,
    caster && effectiveStats(caster, state),
    caster && f.perStack ? stacksOf(caster, f.perStack.statusId) : 0,
    target && f.perTargetStack ? stacksOf(target, f.perTargetStack.statusId) : 0,
  );
}

export type EffectDef = {
  /** self＝施放者自身；other＝觸發事件的對方（僅限 triggers）；省略＝技能目標或特性持有者 */
  on?: 'self' | 'other';
  /** 改為作用於原目標周圍此半徑內、與其敵對的所有單位 */
  enemiesWithin?: number;
  /** 改為作用於全場與原目標敵對的所有單位 */
  allEnemies?: boolean;
  /** 以作用對象為主體（施放者為另一方）判定，不成立就跳過此效果 */
  condition?: ConditionDef;
} & (
  /** lifestealPct：施放者回復造成傷害（含被護盾吸收的部分）的百分比 */
  | { type: 'damage'; dmg: DamageKind; amount: Formula; lifestealPct?: number }
  | { type: 'heal'; amount: Formula }
  | { type: 'energy'; amount: Formula }
  | { type: 'shield'; which: 'p' | 'm'; amount: Formula }
  | { type: 'displace'; mode: 'push' | 'pull'; distance: number }
  | { type: 'displace'; mode: 'teleport' } // 施放者移到目標格
  | { type: 'displace'; mode: 'dash' } // 施放者突進到目標單位旁（見 dashDestination）
  | { type: 'displace'; mode: 'leap' } // 施放者跳到目標格；格上仍有單位（如擊退失敗）就落在它旁邊
  | { type: 'breakShields' } // 回合護盾歸零
  | { type: 'removeStatus'; statusId: string } // 移除此狀態的所有層（視同提前結束）
  | { type: 'advanceStage'; statusId: string } // 推進此階段狀態到下一階段（見 StatusDef.stages）
  | { type: 'reduceCd'; skillId: string; amount: number } // 縮短技能的剩餘冷卻（含被型態換下的技能）
  | { type: 'status'; statusId: string; duration: number }
  | { type: 'terrainTransform'; tag: 'heat' | 'freeze' | 'destroy' } // 冰→水、雪降級、毀障礙
  | { type: 'execute'; hpThresholdPct: number }
  | { type: 'cutShields'; pct: number } // 目前的物理與魔法回合護盾各減少此百分比
  | { type: 'fortify'; amount: Formula; duration: number } // 加固施放者自己的堡壘（見 fortress.ts）
  | BuildFortressDef
  | ZoneEffectDef
);

/**
 * 在技能影響的格子留下持續區域，以施放者的回合計時：施放的回合算第 1 回合，
 * 之後每次施放者回合開始時倒數，未到期就對區域內的敵人執行 pulse。
 */
export interface ZoneEffectDef {
  type: 'zone';
  name: string;
  duration: number;
  /** 施放方可看見區域內所有格子，包含隱身單位 */
  reveal?: boolean;
  /** 施放者這個回合結束就消失 */
  endsAfterTurn?: boolean;
  pulse?: EffectDef[];
  /** 站在區域內的敵人身上掛著此狀態（施加者＝施放者），離開區域或區域消失就移除 */
  enemyStatus?: string;
}

export interface EffectContext {
  caster?: Unit;
  unit?: Unit;
  pos?: Pos;
  /** 推／拉的中心；省略＝施放者位置 */
  origin?: Pos;
  /** 由被動或狀態觸發，而非直接攻擊 */
  indirect?: boolean;
  /** 技能影響的格子（持續區域用） */
  tiles?: Pos[];
}

/** 沿直線推離／拉近中心，被擋住就停下；整段位移只發一次 unitPushed */
function pushOrPull(state: GameState, unit: Unit, mode: 'push' | 'pull', steps: number, origin: Pos): void {
  const from = { ...unit.pos };
  for (let i = 0; i < steps; i++) {
    const dir = mode === 'push' ? dominantDir(origin, unit.pos) : dominantDir(unit.pos, origin);
    if (!dir) break;
    const to = add(unit.pos, DIR_VECTORS[dir]);
    if (!canStandOn(state, to, unit, unit.pos)) break;
    unit.pos = to;
    state.events.emit('tileEntered', { unit, pos: { ...to } }, state);
  }
  if (unit.pos.x !== from.x || unit.pos.y !== from.y) {
    state.events.emit('unitPushed', { unit, from, to: { ...unit.pos }, cause: 'skill' }, state);
  }
}

/**
 * 突進落點：目標上下左右可站立的格子中離施放者最近者（等距依北東南西）；
 * 施放者已在目標旁則原地不動；四周都站不了回傳 null。
 */
export function dashDestination(state: GameState, caster: Unit, target: Unit): Pos | null {
  const sides = (['N', 'E', 'S', 'W'] as const).map((d) => add(target.pos, DIR_VECTORS[d]));
  if (sides.some((p) => eq(p, caster.pos))) return { ...caster.pos };
  const open = sides.filter((p) => canStandOn(state, p, caster));
  open.sort((a, b) => manhattan(a, caster.pos) - manhattan(b, caster.pos));
  return open[0] ?? null;
}

/** 回復生命（不超過上限），回傳實際回復量 */
export function healUnit(state: GameState, unit: Unit, amount: number): number {
  const healed = Math.min(effectiveStats(unit, state).maxHp - unit.hp, amount);
  if (healed <= 0 || !isAlive(unit)) return 0;
  unit.hp += healed;
  state.events.emit('unitHealed', { unit, amount: healed }, state);
  return healed;
}

/** 依型態狀態換技能；toForm=false 為換回。被換下的技能保留冷卻，換回時沿用 */
function swapSkills(unit: Unit, statusId: string, toForm: boolean): void {
  for (const [from, to] of Object.entries(statusDef(statusId).replacesSkills ?? {})) {
    const forms = [to].flat();
    const [outs, ins] = toForm ? [[from], forms] : [forms, [from]];
    const i = unit.skills.findIndex((s) => outs.includes(s.skillId));
    if (i === -1) continue;
    unit.stashedSkills.push(...unit.skills.filter((s) => outs.includes(s.skillId)));
    unit.skills = unit.skills.filter((s) => !outs.includes(s.skillId));
    const incoming = ins.map((id) => {
      const j = unit.stashedSkills.findIndex((s) => s.skillId === id);
      return j === -1 ? createSkillInstance(id) : unit.stashedSkills.splice(j, 1)[0];
    });
    unit.skills.splice(i, 0, ...incoming);
  }
}

/** 推進階段：移除目前的階段狀態，給予下一個 */
function advanceStage(state: GameState, unit: Unit, statusId: string, caster?: Unit): void {
  const tracker = unit.statuses.find((s) => s.id === statusId);
  const stages = statusDef(statusId).stages;
  if (!tracker || !stages) return;
  const next = tracker.stage ?? 0;
  if (next >= stages.statusIds.length) return;
  tracker.stage = next + 1;
  for (const s of unit.statuses.filter((st) => stages.statusIds.includes(st.id))) endStatus(state, unit, s);
  applyStatus(state, unit, stages.statusIds[next], stages.duration, caster);
}

/** 移除狀態並執行其結束效果 */
export function endStatus(state: GameState, unit: Unit, status: StatusInstance): void {
  unit.statuses = unit.statuses.filter((s) => s !== status);
  swapSkills(unit, status.id, false);
  syncMaxHp(state, unit);
  const caster = status.sourceId ? unitById(state, status.sourceId) : undefined;
  for (const effect of statusDef(status.id).onEnd ?? []) {
    applyEffect(state, effect, { caster, unit, pos: unit.pos, indirect: true });
  }
  // 最後一個階段走完而追蹤狀態還沒到期＝提早完成
  for (const tracker of unit.statuses) {
    const stages = statusDef(tracker.id).stages;
    if (!stages || stages.statusIds[stages.statusIds.length - 1] !== status.id) continue;
    endStatus(state, unit, tracker);
    for (const effect of stages.onComplete ?? []) {
      applyEffect(state, effect, { caster: unit, unit, pos: unit.pos, indirect: true });
    }
    return;
  }
}

/** 施放者身上延長緩速的特性加總 */
function slowBonus(state: GameState, caster: Unit | undefined): number {
  return caster ? traitsOf(state, caster).reduce((sum, { trait }) => sum + (trait.slowDurationBonus ?? 0), 0) : 0;
}

export function applyStatus(state: GameState, unit: Unit, statusId: string, duration: number, caster?: Unit): void {
  const def = statusDef(statusId);
  const { stacking } = def;
  if (duration > 0 && isSlowStatus(def)) duration += slowBonus(state, caster);
  let status = unit.statuses.find((s) => s.id === statusId && (!stacking || stacking.shared || s.sourceId === caster?.id));
  if (status) {
    // 不疊加的狀態只刷新成較長的持續時間
    status.duration = status.duration < 0 || duration < 0 ? -1 : Math.max(status.duration, duration);
    status.sourceId = caster?.id;
    if (stacking) status.stacks = Math.min(stacking.max ?? Infinity, (status.stacks ?? 1) + 1);
  } else {
    status = { id: statusId, duration, sourceId: caster?.id };
    unit.statuses.push(status);
    swapSkills(unit, statusId, true);
  }
  syncMaxHp(state, unit);
  state.events.emit('statusApplied', { unit, statusId }, state);
}

/** 執行單一效果。已陣亡的單位不受影響（前一個效果可能已將其擊殺）。 */
export function applyEffect(state: GameState, effect: EffectDef, ctx: EffectContext): void {
  const { caster, unit } = ctx;

  if (effect.type === 'terrainTransform') {
    if (ctx.pos) transformTerrain(state, ctx.pos, effect.tag);
    return;
  }
  if (effect.type === 'zone') {
    if (caster && ctx.tiles) {
      const slowing = effect.enemyStatus !== undefined && isSlowStatus(statusDef(effect.enemyStatus));
      const turnsLeft = effect.duration + (slowing ? slowBonus(state, caster) : 0);
      state.zones.push({ casterId: caster.id, owner: playerOwner(caster), tiles: ctx.tiles.map((p) => ({ ...p })), turnsLeft, def: effect });
    }
    return;
  }
  if (effect.type === 'displace' && (effect.mode === 'teleport' || effect.mode === 'leap')) {
    if (!caster || !ctx.pos) return;
    // 瞬移落在高度有限的地方都行（高地、岩石頂、城牆）；跳躍照一般站立規則
    const landable = effect.mode === 'teleport' ? canLandOn(state, ctx.pos, caster) : canStandOn(state, ctx.pos, caster);
    let to: Pos | null = landable ? ctx.pos : null;
    const occupant = unitAt(state, ctx.pos);
    if (!to && effect.mode === 'leap' && occupant && occupant !== caster) to = dashDestination(state, caster, occupant);
    if (!to || eq(to, caster.pos)) return;
    const from = { ...caster.pos };
    caster.pos = { ...to };
    state.events.emit('unitDisplaced', { unit: caster, from, to: { ...caster.pos } }, state);
    state.events.emit('tileEntered', { unit: caster, pos: { ...caster.pos } }, state);
    state.events.emit('unitMoved', { unit: caster, from, to: { ...caster.pos }, path: [from, { ...caster.pos }] }, state);
    return;
  }

  if (!unit || !isAlive(unit)) return;
  const { enemiesWithin, allEnemies } = effect;
  if (enemiesWithin !== undefined || allEnemies) {
    const targets = aliveUnits(state).filter(
      (u) =>
        u.owner !== unit.owner &&
        (allEnemies || distance(unit.pos, u.pos, state.config.rangeMetric) <= (enemiesWithin ?? 0)),
    );
    const single = { ...effect, enemiesWithin: undefined, allEnemies: undefined };
    for (const u of targets) applyEffect(state, single, { ...ctx, unit: u, pos: u.pos });
    return;
  }
  // 展開成多個對象後才判定條件，條件才會以每個實際作用對象為主體
  if (effect.condition && !conditionMet(state, effect.condition, unit, caster)) return;
  switch (effect.type) {
    case 'damage': {
      const result = resolveDamage(state, {
        source: caster,
        target: unit,
        kind: effect.dmg,
        amount: evalFormula(effect.amount, caster, state, unit),
        indirect: ctx.indirect,
      });
      if (caster && effect.lifestealPct) {
        healUnit(state, caster, Math.round(((result.hpDamage + result.shieldAbsorbed) * effect.lifestealPct) / 100));
      }
      return;
    }
    case 'heal':
      healUnit(state, unit, evalFormula(effect.amount, caster, state, unit));
      return;
    case 'removeStatus':
      for (const s of unit.statuses.filter((st) => st.id === effect.statusId)) endStatus(state, unit, s);
      return;
    case 'advanceStage':
      advanceStage(state, unit, effect.statusId, caster);
      return;
    case 'reduceCd':
      for (const s of [...unit.skills, ...unit.stashedSkills]) {
        if (s.skillId === effect.skillId) s.cd = Math.max(0, s.cd - effect.amount);
      }
      return;
    case 'energy': {
      const missing = effectiveStats(unit, state).maxEnergy - unit.energy;
      const amount = Math.min(missing, evalFormula(effect.amount, caster, state));
      if (amount <= 0) return;
      unit.energy += amount;
      state.events.emit('energyGained', { unit, amount, source: 'skill' }, state);
      return;
    }
    case 'shield': {
      const amount = evalFormula(effect.amount, caster, state);
      if (effect.which === 'p') unit.pShield += amount;
      else unit.mShield += amount;
      state.events.emit('shieldGained', { unit, which: effect.which, amount }, state);
      return;
    }
    case 'status':
      applyStatus(state, unit, effect.statusId, effect.duration, caster);
      return;
    case 'cutShields':
      unit.pShield = Math.round(unit.pShield * (1 - effect.pct / 100));
      unit.mShield = Math.round(unit.mShield * (1 - effect.pct / 100));
      return;
    case 'buildFortress':
      buildFortress(state, unit, effect);
      return;
    case 'fortify': {
      const fortress = fortressOf(state, unit);
      if (fortress) fortify(fortress, evalFormula(effect.amount, caster, state), effect.duration);
      return;
    }
    case 'displace': {
      if (effect.mode !== 'dash') {
        pushOrPull(state, unit, effect.mode, effect.distance, ctx.origin ?? caster?.pos ?? unit.pos);
        return;
      }
      if (!caster) return;
      const to = dashDestination(state, caster, unit);
      if (!to || eq(to, caster.pos)) return;
      const from = { ...caster.pos };
      caster.pos = to;
      state.events.emit('unitDisplaced', { unit: caster, from, to: { ...to } }, state);
      state.events.emit('tileEntered', { unit: caster, pos: { ...to } }, state);
      state.events.emit('unitMoved', { unit: caster, from, to: { ...to }, path: [from, { ...to }] }, state);
      return;
    }
    case 'breakShields': {
      unit.pShield = 0;
      unit.mShield = 0;
      return;
    }
    case 'execute':
      if ((unit.hp / effectiveStats(unit, state).maxHp) * 100 < effect.hpThresholdPct) {
        resolveDamage(state, { source: caster, target: unit, kind: 'true', amount: unit.hp, indirect: ctx.indirect });
      }
      return;
  }
}
