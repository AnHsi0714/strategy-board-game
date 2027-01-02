// 地形基底：由 terrains.json 載入定義，提供進入成本／阻擋查詢。
// 風、水、雪的動態行為分別在 wind.ts / water.ts / snow.ts。

import terrainsJson from '../../data/terrains.json';
import type { GameState, MapData, TileState } from '../state';
import { tileAt, unitAt } from '../state';
import type { Dir, Pos } from '../grid';
import { DIR_VECTORS, add, inBounds, manhattan, oppositeDir } from '../grid';
import type { Unit } from '../unit';
import { effectiveStats, isAlive, isPlayerUnit } from '../unit';
import { windPushDir } from './wind';
import { settleDrowning } from './water';
import { changeSnowLevel, registerSnowGrowth, registerSnowTrampling } from './snow';

export interface TerrainDef {
  id: string;
  name: string;
  /** 進入此格的基礎移動成本（未含風／水流方向修正） */
  moveCost: number;
  blocksMove: boolean;
  /** 視野遮蔽：障礙物、管道為不透明體（霧另記在 TileState.fog，計畫書 3.7） */
  blocksVision: boolean;
  /** 可被攻擊破壞的地形（岩石）的初始生命；地圖檔的 obstacleHp 可覆寫岩石的 */
  hp?: number;
  /**
   * 次數制（取代 hp，鐵柵欄）：要打幾下才破，每次普攻不管攻擊力多高都只扣 1 下，
   * 剩幾下記在格子的 obstacleHp
   */
  hits?: number;
  /** 可被攻擊破壞的地形打破後變成的地形；沒設定＝打不壞 */
  breaksTo?: string;
  /**
   * 不可通行地形本身的高度（層，岩石 1、磚牆 2）：可以用瞬移類落在頂上，站在上面算高這麼多層，
   * 站得和頂端一樣高也能越過它看到後方。地下地圖頂到天花板時封死（見 sealsToCeiling）；沒設定＝無限高。
   */
  topHeight?: number;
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

/** 可以被普攻打壞的地形（岩石、鐵柵欄） */
export function isBreakable(tile: TileState): boolean {
  return terrainDef(tile.terrainId).breaksTo !== undefined;
}

/** 次數制的可破壞地形：每次普攻扣 1 下，不看攻擊力 */
export function isHitBased(tile: TileState): boolean {
  return terrainDef(tile.terrainId).hits !== undefined;
}

/** 可破壞地形的生命上限（次數制是總共幾下；岩石可由地圖檔覆寫）；打不壞的地形回傳 undefined */
export function obstacleMaxHp(map: MapData, tile: TileState): number | undefined {
  if (!isBreakable(tile)) return undefined;
  const def = terrainDef(tile.terrainId);
  return def.hits ?? (tile.terrainId === 'obstacle' ? map.obstacleHp : undefined) ?? def.hp;
}

/** 可破壞地形被打壞：換成 breaksTo 的地形，清掉生命 */
export function breakTerrain(tile: TileState): void {
  const to = terrainDef(tile.terrainId).breaksTo;
  if (to === undefined) throw new Error(`地形 ${tile.terrainId} 打不壞`);
  tile.terrainId = to;
  delete tile.obstacleHp;
}

export function allTerrains(): TerrainDef[] {
  return [...registry.values()];
}

/**
 * 單位進入某格的基礎成本；Infinity = 不可通行。
 * 障礙物被打爆後已轉為碎石（combat.attackObstacle），此處不需另判 hp。
 * 非適水性不能自行走進水格，那條規則在 movement.stepCost（看的是移動者，不是地形本身）。
 */
export function isPipe(tile: TileState): boolean {
  return terrainDef(tile.terrainId).tags?.includes('pipe') === true;
}

const DIRS: Dir[] = ['N', 'E', 'S', 'W'];

/**
 * 管道格的開口方向，只能從開口進出、順著管子走：
 * 接到兩根以上管道（直管中段、彎管、三通）＝只通往相鄰管道；
 * 只接一根＝管尾，與相鄰管道相對的一端是管口；單獨一格＝東西向直管。
 * nb 傳入方向回傳相鄰格（界外為 undefined），尋路與美術共用，管子畫的方向就是能走的方向。
 */
export function pipeOpenings(nb: (dir: Dir) => TileState | undefined): Dir[] {
  const links = DIRS.filter((d) => {
    const t = nb(d);
    return t !== undefined && isPipe(t);
  });
  if (links.length >= 2) return links;
  if (links.length === 1) return [links[0], oppositeDir(links[0])];
  return ['E', 'W'];
}

/** 地圖上某格管道的開口方向（看真實地圖：管子的走向畫在畫面上，本來就是公開的） */
export function pipeOpeningsAt(state: GameState, pos: Pos): Dir[] {
  return pipeOpenings((d) => {
    const q = add(pos, DIR_VECTORS[d]);
    return inBounds(q, state.map.width, state.map.height) ? tileAt(state, q) : undefined;
  });
}

/** 水域（水、汙水）：落水、水流、適水性規則都看這個，不看地形 id */
export function isWater(tile: TileState): boolean {
  return terrainDef(tile.terrainId).tags?.includes('water') === true;
}

export function terrainEntryCost(tile: TileState): number {
  const def = terrainDef(tile.terrainId);
  if (def.blocksMove) return Infinity;
  return def.moveCost;
}

/**
 * 該格是否遮蔽視線（障礙物與霧共用同一套演算法，計畫書 3.7）；比觀看者高 2 層以上的格子也會。
 * 有高度的阻擋地形（岩石、磚牆）：觀看者站得和它的頂端一樣高或更高就看得過去，頂到天花板的除外；霧、管道不論高度都擋。
 * piercing：觀看者無視地形遮蔽，只剩牆壁類（wall 標籤的地形、堡壘城牆）擋得住
 */
export function blocksVision(state: GameState, pos: Pos, viewerHeight = 0, piercing = false): boolean {
  const tile = tileAt(state, pos);
  const def = terrainDef(tile.terrainId);
  const seenOver = def.topHeight !== undefined && !sealsToCeiling(state, tile) && viewerHeight >= tileHeight(tile) + def.topHeight;
  const blocks = tile.fog === true || (def.blocksVision && !seenOver) || tileHeight(tile) >= viewerHeight + 2;
  if (!piercing) return blocks;
  return blocks && (def.tags?.includes('wall') === true || tile.fortress?.wall === true);
}

// ── 高度 ──────────────────────────────────────────

export function tileHeight(tile: TileState): number {
  return tile.height ?? 0;
}

/**
 * 不可通行地形是否從地面封到頂：沒有高度的，或地下地圖裡頂端碰到天花板的（地下水道的磚牆）。
 * 封死的地形不能落在上面，站得再高也看不過去；同一種地形在戶外地圖就只是一道有高度的牆。
 */
export function sealsToCeiling(state: GameState, tile: TileState): boolean {
  const def = terrainDef(tile.terrainId);
  if (!def.blocksMove) return false;
  if (def.topHeight === undefined) return true;
  const ceiling = state.map.ceiling;
  return ceiling !== undefined && tileHeight(tile) + def.topHeight >= ceiling;
}

/** 站在此格時所在的高度：站在岩石、牆頂上要再加它的高度 */
export function standHeight(tile: TileState): number {
  const def = terrainDef(tile.terrainId);
  return tileHeight(tile) + (def.blocksMove ? (def.topHeight ?? 0) : 0);
}

/**
 * 高度規則下能否從 from 走（或被推）進 to：敵方城牆一律不能進入；
 * 每步最多往上 1 層，但己方堡壘的格子有城門，不受高度限制
 */
export function heightPassable(from: TileState, to: TileState, unit: Unit): boolean {
  if (to.fortress?.owner === unit.owner) return true;
  if (to.fortress?.wall) return false;
  return tileHeight(to) - standHeight(from) <= 1;
}

/** 往上爬每層多耗 1 移動點，往下不加成本 */
export function climbCost(from: TileState, to: TileState): number {
  return Math.max(0, tileHeight(to) - standHeight(from));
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

// ── 輪末地形結算與強制位移（M5） ──────────────────────

/**
 * 該格能否被「推入」：在界內、可通行、不是敵方城牆、沒有其他存活單位。
 * 敵方堡壘內部可以站：瞬移、跳躍不檢查爬升，所以能直接落進去；
 * 給 from（推動、拉動的上一格）時另外檢查爬升限制，走路或被推只能從缺口進入
 */
export function canStandOn(state: GameState, pos: Pos, unit: Unit, from?: Pos): boolean {
  if (!inBounds(pos, state.map.width, state.map.height)) return false;
  const tile = tileAt(state, pos);
  if (!isFinite(terrainEntryCost(tile))) return false;
  if (tile.fortress?.wall && tile.fortress.owner !== unit.owner) return false;
  if (from && !heightPassable(tileAt(state, from), tile, unit)) return false;
  const occupant = unitAt(state, pos);
  return !occupant || occupant.id === unit.id;
}

/**
 * 瞬移類（瞬移、傳送、瞬移技能）能否落在此格：不受爬升與城牆限制，沒封死的地方都能落，
 * 包括高地、岩石或牆頂上、敵方城牆；地下地圖裡頂到天花板的牆不行。水照常可以落（之後照落水規則）。
 */
export function canLandOn(state: GameState, pos: Pos, unit: Unit): boolean {
  if (!inBounds(pos, state.map.width, state.map.height)) return false;
  if (sealsToCeiling(state, tileAt(state, pos))) return false;
  const occupant = unitAt(state, pos);
  return !occupant || occupant.id === unit.id;
}

/** 離 from 最近、單位站得上去（且符合 allow）的格子（含 from 本身）；同距離依由上而下、由左而右 */
export function nearestStandable(state: GameState, unit: Unit, from: Pos, allow: (p: Pos) => boolean = () => true): Pos | null {
  let best: Pos | null = null;
  let bestD = Infinity;
  for (let y = 0; y < state.map.height; y++) {
    for (let x = 0; x < state.map.width; x++) {
      const p = { x, y };
      const d = manhattan(p, from);
      if (d < bestD && canStandOn(state, p, unit) && allow(p)) {
        best = p;
        bestD = d;
      }
    }
  }
  return best;
}

/** 推動一格；目標不可站立則不動。成功時發出 tileEntered（可觸發能量站、踩雪）與 unitPushed */
export function pushUnit(state: GameState, unit: Unit, dir: Dir, cause: 'wind' | 'flow'): boolean {
  const to = add(unit.pos, DIR_VECTORS[dir]);
  if (!canStandOn(state, to, unit, unit.pos)) return false;
  const from = { ...unit.pos };
  unit.pos = to;
  state.events.emit('tileEntered', { unit, pos: { ...to } }, state);
  state.events.emit('unitPushed', { unit, from, to: { ...to }, cause }, state);
  return true;
}

/** 輪末強制位移方向（每輪至多一次）：水中有流向 → 順流；否則位於強風(3–4) → 順風 */
function forcedPush(state: GameState, unit: Unit): { dir: Dir; cause: 'wind' | 'flow' } | null {
  const tile = tileAt(state, unit.pos);
  if (isWater(tile) && tile.flow) return { dir: tile.flow.dir, cause: 'flow' };
  const windDir = windPushDir(state, unit.pos);
  return windDir ? { dir: windDir, cause: 'wind' } : null;
}

/**
 * 整輪結束時結算所有存活單位所站的地形：先落水，再強制位移。
 * 等所有人都行動完才結算，玩家在自己回合內離開水域或強風就能避開懲罰。
 * 推動方向一律以推動前的站位計算，避免先被推走的人改變後面的人感受到的風級。
 * 被擋住的人會在前方的人移開後重試（連鎖推動），結果才不會因結算先後而不同；
 * 兩人被推向同一格時，依行動順序由先行動者占位。
 */
export function settleRoundEndTerrain(state: GameState, order: string[]): void {
  const rank = (u: Unit) => {
    const i = order.indexOf(u.id);
    return i === -1 ? Number.MAX_SAFE_INTEGER : i;
  };
  // 野怪固守生成點：不落水、不被風或水流推動（仍會擋風）
  const units = state.units.filter((u) => isAlive(u) && isPlayerUnit(u)).sort((a, b) => rank(a) - rank(b));
  for (const u of units) settleDrowning(state, u);

  let pending = units.filter(isAlive).flatMap((unit) => {
    const push = forcedPush(state, unit);
    return push ? [{ unit, push }] : [];
  });
  let progressed = true;
  while (progressed && pending.length > 0) {
    progressed = false;
    const blocked: typeof pending = [];
    for (const p of pending) {
      if (pushUnit(state, p.unit, p.push.dir, p.push.cause)) progressed = true;
      else blocked.push(p);
    }
    pending = blocked;
  }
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
    if (isWater(tile)) {
      tile.terrainId = 'ice';
      changed = true;
    }
  } else if (isBreakable(tile)) {
    breakTerrain(tile);
    changed = true;
  }
  if (changed) state.events.emit('tileChanged', { pos: { ...pos } }, state);
  return changed;
}
