// 電腦玩家：替目前行動的角色一次決定一道指令（只透過 executeCommand 下指令），畫面才能一步一步播放。
// 遵守迷霧：只用該方真正的視角（realPerspectiveOf）看得見的敵人與所知地圖決策，看不見的敵人不會當目標、不會算進技能範圍；
// 看不見敵人時往最後看見的位置、再不然往對方部署區推進。視角一律用該方真正的視野，開發用的迷霧開關（全圖可見）不影響電腦。
// 貪婪決策，每一步依序：買裝備（含合成）→ 戰場技能 → 打到最多敵人的主動技 → 普攻血最少的敵人 → 移動（搶奪戰先顧旗子）。
// 不預測對手、不保留能量；瞬移、傳送與「我的回合」不會用。模擬結果要當成相對比較來看。

import { attackBlockReason, executeCommand, type Command, type TurnContext } from './commands';
import { basicAttackRange } from './combat';
import { distance, eq, neighbors, posKey, type Pos } from './grid';
import { computeReachable, pathTo, stepCost } from './movement';
import { safeZone, inSafeZone } from './modes/annihilation';
import { flagShownTo } from './modes/ctf';
import type { GameState } from './state';
import { aliveUnits, carriedFlag, unitById } from './state';
import { effectiveStats, isAlive, isPlayerUnit, movePoints, type PlayerId, type Unit, type UnitStats } from './unit';
import { skillDef, type ActiveSkillDef } from './skills/defs';
import { castBlockReason } from './skills/skillSystem';
import { affectedTiles, affectedUnits, targetTileError } from './skills/targeting';
import { seesPos, seesUnit, type Perspective } from './knowledge';
import { realPerspectiveOf } from './vision';
import { healAmountFor, healTargets, fieldSkillBlockReason } from './fieldSkills';
import { consumedSlots, purchaseError, shopBlockReason } from './economy';
import { allItems, itemDef, type ItemDef } from './items';

/** 一個回合內最多下幾次指令，避免技能效果異常時無限循環 */
const MAX_ACTIONS = 12;
/** 一個回合最多移動幾段：靠近一次，出手後還有點數再補一次 */
const MAX_MOVES = 2;

/** 電腦一方跨回合的記憶：最後一次看見各名敵人的位置 */
export interface AiMemory {
  lastSeen: Map<string, Pos>;
}

export function createAiMemory(): AiMemory {
  return { lastSeen: new Map() };
}

/** 一名角色這個回合做過的事 */
export interface AiTurn {
  unitId: string;
  actions: number;
  moves: number;
  /** 這回合放過的技能（每種只放一次，放完效果不如預期也不會一直重放） */
  triedSkills: Set<string>;
  /** 下過卻失敗的指令，不再重下 */
  failed: Set<string>;
}

export function beginAiTurn(unitId: string): AiTurn {
  return { unitId, actions: 0, moves: 0, triedSkills: new Set(), failed: new Set() };
}

/** 決策時看到的局面 */
interface View {
  unit: Unit & { owner: PlayerId };
  owner: PlayerId;
  perspective: Perspective;
  /** 看得見的存活敵方角色 */
  foes: Unit[];
}

function dist(state: GameState, a: Pos, b: Pos): number {
  return distance(a, b, state.config.rangeMetric);
}

/** 看得見的敵人記下位置；記得的位置現在看得見卻不在那裡，就忘掉 */
function observe(v: View, memory: AiMemory): void {
  for (const [id, pos] of memory.lastSeen) {
    if (seesPos(v.perspective, pos)) memory.lastSeen.delete(id);
  }
  for (const foe of v.foes) memory.lastSeen.set(foe.id, { ...foe.pos });
}

// ── 裝備 ──────────────────────────────────────────

/** 裝備對這名角色的價值：主要攻擊類型的攻擊力最值錢，其次生命、防禦、速度與能量 */
function itemValue(item: ItemDef, stats: UnitStats): number {
  const m = item.modifiers ?? {};
  const atk = stats.pAtk >= stats.mAtk ? (m.pAtk ?? 0) : (m.mAtk ?? 0);
  return (
    atk * 1.5 +
    (m.maxHp ?? 0) * 0.4 +
    ((m.pDef ?? 0) + (m.mDef ?? 0)) * 0.8 +
    (m.speed ?? 0) * 6 +
    (item.maxEnergy ?? 0) * 2 +
    (item.energyRegen ?? 0) * 8 +
    (item.passiveId ? 60 : 0)
  );
}

/** 買下這件淨增加的價值：合成裝要扣掉會被消耗的材料本身的價值 */
function purchaseGain(unit: Unit, item: ItemDef, stats: UnitStats): number {
  return itemValue(item, stats) - consumedSlots(unit, item).reduce((sum, slot) => sum + itemValue(itemDef(unit.items[slot]), stats), 0);
}

function shopCommand(state: GameState, v: View): Command | null {
  const { unit } = v;
  if (shopBlockReason(state, unit)) return null;
  const stats = effectiveStats(unit, state);
  const best = allItems()
    .filter((i) => !unit.items.includes(i.id) && !purchaseError(state, unit, i) && purchaseGain(unit, i, stats) > 0)
    .sort((a, b) => purchaseGain(unit, b, stats) - purchaseGain(unit, a, stats))[0];
  return best ? { kind: 'buyItem', unitId: unit.id, itemId: best.id } : null;
}

// ── 戰場技能 ──────────────────────────────────────

function fieldSkillCommand(state: GameState, v: View): Command | null {
  const { unit } = v;
  const fs = unit.fieldSkill;
  if (!fs || fieldSkillBlockReason(state, unit)) return null;
  const cmd = { kind: 'fieldSkill', unitId: unit.id } as const;
  switch (fs.id) {
    case 'rich':
      return cmd;
    case 'heal': {
      // 至少一名友軍缺的生命比回復量多，才不浪費
      const needy = healTargets(state, unit).filter((u) => effectiveStats(u, state).maxHp - u.hp >= healAmountFor(state, u));
      return needy.length > 0 ? cmd : null;
    }
    case 'energyRestore': {
      const ratio = (u: Unit) => u.energy / Math.max(1, effectiveStats(u, state).maxEnergy);
      const target = aliveUnits(state, v.owner)
        .filter((u) => ratio(u) < 0.5)
        .sort((a, b) => ratio(a) - ratio(b))[0];
      return target ? { ...cmd, targetId: target.id } : null;
    }
    case 'execute': {
      const range = basicAttackRange(state, unit);
      const target = v.foes.find(
        (f) => dist(state, unit.pos, f.pos) <= range && (f.hp / effectiveStats(f, state).maxHp) * 100 < state.config.executeThresholdPct,
      );
      return target ? { ...cmd, targetId: target.id } : null;
    }
    default:
      return null;
  }
}

// ── 主動技 ────────────────────────────────────────

/** 技能所有合法的施放目標（只含看得見的單位與格子） */
function candidateTargets(state: GameState, v: View, def: ActiveSkillDef): (Pos | string)[] {
  const t = def.targeting;
  if (t.type === 'self') return [v.unit.pos];
  if (t.type === 'unit') {
    return aliveUnits(state)
      .filter((u) => u.id !== v.unit.id && seesUnit(v.perspective, u) && !targetTileError(state, v.unit, def, u.pos, v.perspective))
      .map((u) => u.id);
  }
  const out: Pos[] = [];
  for (let y = 0; y < state.map.height; y++)
    for (let x = 0; x < state.map.width; x++) if (!targetTileError(state, v.unit, def, { x, y }, v.perspective)) out.push({ x, y });
  return out;
}

/**
 * 施放分數：打到的敵人數（誤傷友軍扣分）；作用於友軍的技能看幫到幾人；
 * 沒有指定影響對象的自身技能（隱身、變身、建堡壘等）在接戰距離內才放。只算看得見的單位
 */
function skillScore(state: GameState, v: View, def: ActiveSkillDef, target: Pos | string): number {
  const { unit } = v;
  if (typeof target === 'string') {
    const u = unitById(state, target);
    if (!u) return 0;
    const foe = isPlayerUnit(u) && u.owner !== unit.owner;
    if (def.targeting.affects === 'allies') return foe ? 0 : 1;
    return foe ? 1 : 0;
  }
  const affects = def.targeting.affects;
  if (!affects) {
    // 指定位置、只作用於地形的技能（如冰封）不知道何時有用，不放；自身技能（隱身、變身、建堡壘）接戰時才放
    if (def.targeting.type !== 'self') return 0;
    const reach = movePoints(unit, state) + effectiveStats(unit, state).atkRange + 1;
    return v.foes.some((e) => dist(state, unit.pos, e.pos) <= reach) ? 0.5 : 0;
  }
  const hit = affectedUnits(state, unit, def, affectedTiles(state, unit, def, target, v.perspective)).filter((u) => seesUnit(v.perspective, u));
  const foes = hit.filter((u) => isPlayerUnit(u) && u.owner !== unit.owner).length;
  const allies = hit.length - foes;
  if (affects === 'allies') return allies;
  return foes - allies;
}

function skillCommand(state: GameState, v: View, turn: AiTurn): Command | null {
  let best: { skillId: string; target: Pos | string; score: number; cost: number } | null = null;
  for (const inst of v.unit.skills) {
    const def = skillDef(inst.skillId);
    if (def.kind !== 'active' || turn.triedSkills.has(def.id) || castBlockReason(state, v.unit, def.id)) continue;
    for (const target of candidateTargets(state, v, def)) {
      const score = skillScore(state, v, def, target);
      if (score <= 0) continue;
      // 同分時先放消耗高的（通常是大招）
      if (!best || score > best.score || (score === best.score && def.cost > best.cost)) {
        best = { skillId: def.id, target, score, cost: def.cost };
      }
    }
  }
  if (!best) return null;
  turn.triedSkills.add(best.skillId);
  return { kind: 'skill', unitId: v.unit.id, skillId: best.skillId, target: best.target };
}

// ── 普攻 ──────────────────────────────────────────

function attackCommands(state: GameState, v: View): Command[] {
  const { unit } = v;
  if (attackBlockReason(unit) || effectiveStats(unit, state).atkRange <= 0) return [];
  const range = basicAttackRange(state, unit);
  return v.foes
    .filter((e) => dist(state, unit.pos, e.pos) <= range)
    .sort((a, b) => a.hp - b.hp)
    .map((t) => ({ kind: 'attack', unitId: unit.id, targetId: t.id }));
}

// ── 移動 ──────────────────────────────────────────

/** 移動目標：站到 tiles 任一格距離 range 以內 */
interface Goal {
  tiles: Pos[];
  range: number;
}

/** 對方部署區（看不見敵人時往那裡推進） */
function enemyBase(state: GameState, owner: PlayerId): Goal {
  return { tiles: state.map.deployZones[owner === 'A' ? 'B' : 'A'], range: 0 };
}

/** 搶奪戰：搬著敵旗就回己方部署區、搬著自己的旗就回旗座；否則去撿掉在外面的己方旗子、搶知道在哪的敵旗 */
function flagGoal(state: GameState, v: View): Goal | null {
  if (state.modeId !== 'ctf') return null;
  const carried = carriedFlag(state, v.unit);
  if (carried) return carried.owner === v.owner ? { tiles: [carried.base], range: 0 } : { tiles: state.map.deployZones[v.owner], range: 0 };
  const targets: Pos[] = [];
  for (const flag of state.flags) {
    const pos = flagShownTo(state, flag, v.owner);
    if (!pos) continue;
    if (flag.owner !== v.owner || !eq(pos, flag.base)) targets.push(pos);
  }
  return targets.length ? { tiles: targets, range: 0 } : null;
}

function moveGoal(state: GameState, v: View, memory: AiMemory): Goal {
  const range = effectiveStats(v.unit, state).atkRange;
  const reach = movePoints(v.unit, state) + range;
  // 搶奪戰中這回合走得到、打得到的敵人先打，否則去搶旗
  const nearFoes = v.foes.filter((f) => dist(state, v.unit.pos, f.pos) <= reach);
  const flags = flagGoal(state, v);
  if (flags && (carriedFlag(state, v.unit) || nearFoes.length === 0)) return flags;
  if (v.foes.length) return { tiles: v.foes.map((f) => f.pos), range };
  const remembered = [...memory.lastSeen.values()];
  if (remembered.length) return { tiles: remembered, range: 0 };
  return enemyBase(state, v.owner);
}

/**
 * 每一格走到目標還要花多少移動點（依所知地圖，繞過障礙與河流）：
 * 從目標範圍內的格子往外展開，走不到目標的格子不收錄
 */
function goalDistances(state: GameState, v: View, goal: Goal): Map<string, number> {
  const out = new Map<string, number>();
  const open: { pos: Pos; cost: number }[] = [];
  for (let y = 0; y < state.map.height; y++) {
    for (let x = 0; x < state.map.width; x++) {
      const p = { x, y };
      if (goal.tiles.some((t) => dist(state, p, t) <= goal.range)) {
        out.set(posKey(p), 0);
        open.push({ pos: p, cost: 0 });
      }
    }
  }
  while (open.length > 0) {
    let min = 0;
    for (let i = 1; i < open.length; i++) if (open[i].cost < open[min].cost) min = i;
    const { pos, cost } = open.splice(min, 1)[0];
    if (cost > (out.get(posKey(pos)) ?? Infinity)) continue;
    for (const { pos: from } of neighbors(pos, state.map.width, state.map.height)) {
      const total = cost + stepCost(state, from, pos, v.unit, v.perspective);
      if (!isFinite(total) || total >= (out.get(posKey(from)) ?? Infinity) - 1e-9) continue;
      out.set(posKey(from), total);
      open.push({ pos: from, cost: total });
    }
  }
  return out;
}

/** 往目標移動，只走比現在更接近的格子；圈外的格子盡量不站 */
function moveCommand(state: GameState, v: View, ctx: TurnContext, memory: AiMemory): Command | null {
  if (ctx.movePointsLeft < 1) return null;
  const goal = moveGoal(state, v, memory);
  const field = goalDistances(state, v, goal);
  const zone = state.modeId === 'annihilation' ? safeZone(state) : null;
  const score = (p: Pos) => {
    const outside = zone && !inSafeZone(zone, p) ? 1000 : 0;
    // 走不到目標（例如被河隔開）時退而求其次，縮短直線距離
    const toGoal = field.get(posKey(p)) ?? 500 + Math.min(...goal.tiles.map((t) => dist(state, p, t)));
    return outside + toGoal;
  };
  const reach = computeReachable(state, v.unit, ctx.movePointsLeft, v.perspective);
  let best: Pos | null = null;
  let bestScore = score(v.unit.pos);
  for (const node of reach.values()) {
    const s = score(node.pos);
    if (s < bestScore - 1e-9) {
      best = node.pos;
      bestScore = s;
    }
  }
  const path = best ? pathTo(reach, best) : null;
  return path ? { kind: 'move', unitId: v.unit.id, path } : null;
}

// ── 一步 ──────────────────────────────────────────

const keyOf = (cmd: Command) => JSON.stringify(cmd);

/** 這一步要下的指令；沒事可做就結束回合 */
function planCommand(state: GameState, ctx: TurnContext, turn: AiTurn, memory: AiMemory, v: View): Command {
  const end: Command = { kind: 'endTurn', unitId: v.unit.id };
  if (turn.actions >= MAX_ACTIONS) return end;
  const fresh = (cmd: Command | null) => (cmd && !turn.failed.has(keyOf(cmd)) ? cmd : null);
  const attack = attackCommands(state, v).find((c) => !turn.failed.has(keyOf(c))) ?? null;
  return (
    fresh(shopCommand(state, v)) ??
    fresh(fieldSkillCommand(state, v)) ??
    fresh(skillCommand(state, v, turn)) ??
    attack ??
    (turn.moves < MAX_MOVES ? fresh(moveCommand(state, v, ctx, memory)) : null) ??
    end
  );
}

/**
 * 替目前行動者決定並執行一道指令；回傳下了什麼指令（結束回合也算一道），
 * 目前行動者不是 turn 指定的角色（已陣亡、被「我的回合」中斷等）則不動作、回傳 null
 */
export function aiStep(state: GameState, ctx: TurnContext, turn: AiTurn, memory: AiMemory): Command | null {
  // 結束回合也失敗（不該發生）時不再重試，免得呼叫端無限循環
  if (turn.actions > MAX_ACTIONS) return null;
  const unit = unitById(state, turn.unitId);
  if (!unit || !isAlive(unit) || !isPlayerUnit(unit) || state.turnQueue.currentUnitId() !== unit.id) return null;
  const perspective = realPerspectiveOf(state, unit.owner);
  const foes = aliveUnits(state).filter((u) => isPlayerUnit(u) && u.owner !== unit.owner && seesUnit(perspective, u));
  const v: View = { unit, owner: unit.owner, perspective, foes };
  observe(v, memory);
  const cmd = planCommand(state, ctx, turn, memory, v);
  turn.actions++;
  if (cmd.kind === 'move') turn.moves++;
  const result = executeCommand(state, cmd, ctx);
  if (!result.ok) turn.failed.add(keyOf(cmd));
  return cmd;
}

/** 替目前行動者一口氣走完整個回合（含結束回合）；自動對戰模擬與測試用 */
export function playAiTurn(state: GameState, ctx: TurnContext, memory: AiMemory = createAiMemory()): void {
  const unitId = state.turnQueue.currentUnitId();
  if (!unitId) return;
  const turn = beginAiTurn(unitId);
  for (;;) {
    const cmd = aiStep(state, ctx, turn, memory);
    if (!cmd || cmd.kind === 'endTurn') return;
  }
}
