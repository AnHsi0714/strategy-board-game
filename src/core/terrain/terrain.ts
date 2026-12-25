// 地形基底：由 terrains.json 載入定義，提供進入成本／阻擋查詢。
// 風、水、雪的動態行為分別在 wind.ts / water.ts / snow.ts。

import terrainsJson from '../../data/terrains.json';
import type { GameState } from '../state';
import { tileAt, unitAt } from '../state';
import type { Dir, Pos } from '../grid';
import { DIR_VECTORS, add, inBounds } from '../grid';
import type { Unit } from '../unit';
import { effectiveStats, isAlive } from '../unit';
import { windPushDir } from './wind';
import { settleDrowning } from './water';
import { changeSnowLevel, registerSnowGrowth, registerSnowTrampling } from './snow';

export interface TerrainDef {
  id: string;
  name: string;
  /** 進入此格的基礎移動成本（未含風／水流方向修正） */
  moveCost: number;
  blocksMove: boolean;
  /** 視野遮蔽：障礙物與霧格為不透明體（計畫書 3.7） */
  blocksVision: boolean;
  /** 障礙物可被攻擊破壞時的初始生命 */
  hp?: number;
  tags?: string[];
}

const registry = new Map<string, TerrainDef>(
  (terrainsJson as TerrainDef[]).map((t) => [t.id, t]),
);

export function terrainDef(id: string): TerrainDef {
  const def = registry.get(id);
  if (!def) throw new Error(`未定義的地形：${id}`);
  return def;
}

export function allTerrains(): TerrainDef[] {
  return [...registry.values()];
}

/**
 * 單位進入某格的基礎成本；Infinity = 不可通行。
 * 障礙物被打爆後已轉為碎石（combat.attackObstacle），此處不需另判 hp。
 * 水格人人可進入（計畫書第 5 節），非適水性的懲罰在回合結束結算（water.settleDrowning）。
 */
export function terrainEntryCost(state: GameState, pos: Pos, _unit: Unit): number {
  const def = terrainDef(tileAt(state, pos).terrainId);
  if (def.blocksMove) return Infinity;
  return def.moveCost;
}

/** 該格是否遮蔽視線（障礙物與霧共用同一套演算法，計畫書 3.7） */
export function blocksVision(state: GameState, pos: Pos): boolean {
  return terrainDef(tileAt(state, pos).terrainId).blocksVision;
}

// ── 能量補充站（計畫書 3.7、M4） ──────────────────────

/**
 * 單位「經過或停留」能量站時嘗試補充：站已充能且單位能量未滿 → 補 stationEnergyGain，
 * 該站進入 stationRechargeRounds 輪冷卻。能量已滿則不消耗站點。
 * 回傳實際補充量（0 = 未觸發）。
 */
export function tryStationCharge(state: GameState, unit: Unit, pos: Pos): number {
  const tile = tileAt(state, pos);
  if (tile.terrainId !== 'station') return 0;
  if ((tile.stationCooldown ?? 0) > 0) return 0;
  const max = effectiveStats(unit, state).maxEnergy;
  const gain = Math.min(state.config.stationEnergyGain, max - unit.energy);
  if (gain <= 0) return 0;
  unit.energy += gain;
  tile.stationCooldown = state.config.stationRechargeRounds;
  state.events.emit('energyGained', { unit, amount: gain, source: 'station' }, state);
  return gain;
}

/** 整輪結束：所有能量站冷卻 −1 */
export function tickStationCooldowns(state: GameState): void {
  for (const row of state.map.tiles) {
    for (const tile of row) {
      if (tile.stationCooldown !== undefined && tile.stationCooldown > 0) tile.stationCooldown -= 1;
    }
  }
}

/** 掛上地形規則：能量站（M4）、雪的踩踏降級與整輪成長（M5） */
export function registerTerrainRules(state: GameState): void {
  registerSnowTrampling(state);
  registerSnowGrowth(state);
  state.events.on('tileEntered', ({ unit, pos }, s) => {
    if (isAlive(unit)) tryStationCharge(s, unit, pos);
  });
  state.events.on('unitTurnStart', ({ unit }, s) => {
    tryStationCharge(s, unit, unit.pos);
  });
  state.events.on('roundEnd', (_ev, s) => tickStationCooldowns(s));
}

// ── 回合結束結算與強制位移（M5） ──────────────────────

/** 該格能否被「推入」：在界內、可通行、沒有其他存活單位 */
export function canStandOn(state: GameState, pos: Pos, unit: Unit): boolean {
  if (!inBounds(pos, state.map.width, state.map.height)) return false;
  if (!isFinite(terrainEntryCost(state, pos, unit))) return false;
  const occupant = unitAt(state, pos);
  return !occupant || occupant.id === unit.id;
}

/** 推動一格；目標不可站立則不動。成功時發出 tileEntered（可觸發能量站、踩雪）與 unitPushed */
export function pushUnit(state: GameState, unit: Unit, dir: Dir, cause: 'wind' | 'flow'): boolean {
  const to = add(unit.pos, DIR_VECTORS[dir]);
  if (!canStandOn(state, to, unit)) return false;
  const from = { ...unit.pos };
  unit.pos = to;
  state.events.emit('tileEntered', { unit, pos: { ...to } }, state);
  state.events.emit('unitPushed', { unit, from, to: { ...to }, cause }, state);
  return true;
}

/**
 * 單人回合結束時結算自身所站地形（計畫書 3.2）：
 *   1. 落水：非適水性停在水中 → 扣血＋累計（可能陣亡）
 *   2. 強制位移（每回合至多一次）：水中有流向 → 順流推一格；否則位於強風(3–4) → 順風推一格
 */
export function settleTurnEndTerrain(state: GameState, unit: Unit): void {
  if (!isAlive(unit)) return;
  settleDrowning(state, unit);
  if (!isAlive(unit)) return;
  const tile = tileAt(state, unit.pos);
  if (tile.terrainId === 'water' && tile.flow) {
    pushUnit(state, unit, tile.flow.dir, 'flow');
    return;
  }
  const windDir = windPushDir(state, unit.pos);
  if (windDir) pushUnit(state, unit, windDir, 'wind');
}

/**
 * 地形轉換（技能效果 terrainTransform）：
 *   heat    — 冰融化成水（保留地圖給的流向）、雪降一級
 *   freeze  — 水結成冰
 *   destroy — 障礙物直接變碎石
 * 回傳是否有改變。
 */
export function transformTerrain(state: GameState, pos: Pos, tag: 'heat' | 'freeze' | 'destroy'): boolean {
  if (!inBounds(pos, state.map.width, state.map.height)) return false;
  const tile = tileAt(state, pos);
  let changed = false;
  if (tag === 'heat') {
    if (tile.terrainId === 'ice') {
      tile.terrainId = 'water';
      changed = true;
    } else if (tile.terrainId === 'snow') {
      return changeSnowLevel(state, pos, -1);
    }
  } else if (tag === 'freeze') {
    if (tile.terrainId === 'water') {
      tile.terrainId = 'ice';
      changed = true;
    }
  } else if (tile.terrainId === 'obstacle') {
    tile.terrainId = 'rubble';
    delete tile.obstacleHp;
    changed = true;
  }
  if (changed) state.events.emit('tileChanged', { pos: { ...pos } }, state);
  return changed;
}
