// 移動點數計算與 Dijkstra 尋路。
// 成本函式為 cost(from, to, unit)：依 to 格地形基礎成本，加上該步方向
// 相對於風向／流向的修正（方向性成本，故用 Dijkstra 而非 BFS）。
// 尋路以移動者隊伍「所知」的地圖計算（knowledge.ts）：迷霧中的敵人不擋路也不擋風，
// 沒探索過的格子當作平地、探索過的依記憶，否則移動範圍會洩漏迷霧中的資訊；
// 實際走到時才以真實狀態判定，撞上就停下（見 commands 的 move）。

import type { Pos } from './grid';
import { DIR_VECTORS, add, inBounds, neighbors, oppositeDir, posKey, stepDir } from './grid';
import type { GameState } from './state';
import { carriesObjective, tileAt, unitAt } from './state';
import type { Unit } from './unit';
import { movePoints, playerOwner } from './unit';
import { climbCost, heightPassable, isPipe, isWater, pipeOpenings, terrainEntryCost } from './terrain/terrain';
import { effectiveWindAt, windStepModifier } from './terrain/wind';
import { flowStepModifier, isAquatic } from './terrain/water';
import type { Perspective } from './knowledge';
import { knownTile, seesUnit } from './knowledge';
import { perspectiveOf } from './vision';

/**
 * 單步移動成本；Infinity = 不可走。
 * perspective：移動者隊伍的視角（null／省略＝全知，即實際移動時的真實成本）。
 */
export function stepCost(
  state: GameState,
  from: Pos,
  to: Pos,
  unit: Unit,
  perspective: Perspective | null = null,
): number {
  const toTile = knownTile(state, to, perspective);
  const fromTile = knownTile(state, from, perspective);
  const base = terrainEntryCost(toTile);
  if (!isFinite(base) || !heightPassable(fromTile, toTile, unit)) return Infinity;
  // 非適水性只能靠橋或瞬移類技能越過水域；被推進水裡或冰融化時仍可能身在水中，那時可以往岸上走
  if (isWater(toTile) && !isAquatic(unit)) return Infinity;
  // 佔位規則：有存活單位的格不可進入（看不見的敵人除外）。TODO: 友軍是否可穿越（開放問題）
  const occupant = unitAt(state, to);
  if (occupant && seesUnit(perspective, occupant)) return Infinity;

  const dir = stepDir(from, to);
  if (!dir) return Infinity;
  // 管道只能從開口進出。開口看真實地圖：看得見（或記得）的管道格畫出來的走向本來就是公開的，
  // 用所知地圖算反而會因後方管子在迷霧中而和畫面不一致
  const openings = (p: Pos) =>
    pipeOpenings((d) => {
      const q = add(p, DIR_VECTORS[d]);
      return inBounds(q, state.map.width, state.map.height) ? tileAt(state, q) : undefined;
    });
  if (isPipe(fromTile) && !openings(from).includes(dir)) return Infinity;
  if (isPipe(toTile) && !openings(to).includes(oppositeDir(dir))) return Infinity;
  let cost = base + climbCost(fromTile, toTile);
  cost += windStepModifier(dir, effectiveWindAt(state, to, { ignoreUnitId: unit.id, perspective }));
  // 水流只在水格生效（冰上的流向資料要等融化才有作用）
  if (isWater(toTile)) cost += flowStepModifier(dir, toTile.flow ?? null);
  // 搬運懲罰加在順風、順流減免之後，順風也抵銷不掉
  cost = Math.max(0, cost);
  if (carriesObjective(state, unit)) cost += state.config.carrierStepExtraCost;
  return cost;
}

export interface ReachNode {
  pos: Pos;
  /** 走到此格的累計消耗 */
  cost: number;
  /** 走到此格後剩餘移動點 */
  remaining: number;
  prevKey: string | null;
}

/**
 * Dijkstra 展開可達範圍：回傳 key → ReachNode（含起點，cost 0）。
 * budget 省略時使用單位當前回合的移動點數（speed / 10）。
 * 剩餘不足一步的點數作廢——只有 cost ≤ budget 的格才收錄。
 */
export function computeReachable(
  state: GameState,
  unit: Unit,
  budget: number = movePoints(unit, state),
): Map<string, ReachNode> {
  const perspective = perspectiveOf(state, playerOwner(unit));
  const startKey = posKey(unit.pos);
  const result = new Map<string, ReachNode>();
  result.set(startKey, { pos: { ...unit.pos }, cost: 0, remaining: budget, prevKey: null });

  // 地圖最大 10x10（放大版另計），陣列型優先佇列已足夠
  const frontier: { key: string; cost: number }[] = [{ key: startKey, cost: 0 }];

  while (frontier.length > 0) {
    frontier.sort((a, b) => a.cost - b.cost);
    const { key, cost } = frontier.shift()!;
    const node = result.get(key)!;
    if (cost > node.cost) continue; // 已有更短路徑

    for (const { pos: next } of neighbors(node.pos, state.map.width, state.map.height)) {
      const c = stepCost(state, node.pos, next, unit, perspective);
      if (!isFinite(c)) continue;
      const total = node.cost + c;
      if (total > budget + 1e-9) continue;
      const nextKey = posKey(next);
      const existing = result.get(nextKey);
      if (existing && existing.cost <= total + 1e-9) continue;
      result.set(nextKey, { pos: next, cost: total, remaining: budget - total, prevKey: key });
      frontier.push({ key: nextKey, cost: total });
    }
  }
  return result;
}

/** 由 computeReachable 的結果回溯最短路徑（含起點）；不可達回傳 null */
export function pathTo(reach: Map<string, ReachNode>, target: Pos): Pos[] | null {
  let key: string | null = posKey(target);
  if (!reach.has(key)) return null;
  const path: Pos[] = [];
  while (key !== null) {
    const node: ReachNode = reach.get(key)!;
    path.push(node.pos);
    key = node.prevKey;
  }
  return path.reverse();
}
