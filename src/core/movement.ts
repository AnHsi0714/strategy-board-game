// 移動點數計算與 Dijkstra 尋路。
// 成本函式為 cost(from, to, unit)：依 to 格地形基礎成本，加上該步方向
// 相對於風向／流向的修正（方向性成本，故用 Dijkstra 而非 BFS）。

import type { Pos } from './grid';
import { neighbors, posKey, stepDir } from './grid';
import type { GameState } from './state';
import { unitAt } from './state';
import type { Unit } from './unit';
import { movePoints } from './unit';
import { terrainEntryCost } from './terrain/terrain';
import { effectiveWindAt, windStepModifier } from './terrain/wind';
import { flowStepModifier } from './terrain/water';
import { tileAt } from './state';

/** 單步移動成本；Infinity = 不可走 */
export function stepCost(state: GameState, from: Pos, to: Pos, unit: Unit): number {
  const base = terrainEntryCost(state, to, unit);
  if (!isFinite(base)) return Infinity;
  // 佔位規則：有存活單位的格不可進入。TODO: 友軍是否可穿越（開放問題）
  if (unitAt(state, to)) return Infinity;

  const dir = stepDir(from, to);
  if (!dir) return Infinity;
  let cost = base;
  cost += windStepModifier(dir, effectiveWindAt(state, to, unit.id));
  const toTile = tileAt(state, to);
  // 水流只在水格生效（冰上的流向資料要等融化才有作用）
  if (toTile.terrainId === 'water') cost += flowStepModifier(dir, toTile.flow ?? null);
  return Math.max(0, cost);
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
      const c = stepCost(state, node.pos, next, unit);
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
