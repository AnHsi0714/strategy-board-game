// 某隊伍「所知」的地圖：看得見的格子是真實狀態，看不見的是記憶快照（開局就記得整張原始地圖，之後的變化要看見才更新）。
// 尋路、移動成本、風級顯示等「讓玩家規劃」的計算都以此為準，避免透露迷霧中的地形變化與單位；
// 實際移動與輪末結算仍使用真實狀態（撞上看不見的敵人、或看不見時才出現的障礙時才會停下）。

import type { Pos } from './grid';
import { posKey } from './grid';
import type { GameState, TileState } from './state';
import { tileAt } from './state';
import { isStealthed } from './skills/traits';
import type { PlayerId, Unit } from './unit';

export interface Perspective {
  owner: PlayerId;
  /** 目前看得見的格子 */
  visible: Set<string>;
  /** 連隱身單位都看得見的格子（偵查區域） */
  trueSight: Set<string>;
  /** 管道裡看不見的格子：格子本身可能看得到，但裡面的敵方單位看不見 */
  concealed: Set<string>;
  /** 探索過的格子最後一次看見時的快照 */
  memory: Map<string, TileState>;
  /** 不論視野都看得到的敵方單位 id（搶奪戰中搬著自己旗子的敵人） */
  revealed: Set<string>;
}

/** 記憶中的格子；開局就記下整張地圖，查不到代表座標超出地圖或記憶沒有初始化 */
export function rememberedTile(memory: Map<string, TileState>, key: string): TileState {
  const tile = memory.get(key);
  if (!tile) throw new Error(`地形記憶裡沒有這一格：${key}`);
  return tile;
}

/** 以某視角取得格子狀態；perspective 為 null 時是全知（真實狀態） */
export function knownTile(state: GameState, pos: Pos, perspective: Perspective | null): TileState {
  if (!perspective) return tileAt(state, pos);
  const key = posKey(pos);
  if (perspective.visible.has(key)) return tileAt(state, pos);
  return rememberedTile(perspective.memory, key);
}

/** 該視角是否看得見此格（全知時一律看得見） */
export function seesPos(perspective: Perspective | null, pos: Pos): boolean {
  return !perspective || perspective.visible.has(posKey(pos));
}

/** 該視角是否看得見此單位：所在格可見、不在看不見的管道裡，且不是隱身中的敵人 */
export function seesUnit(perspective: Perspective | null, unit: Unit): boolean {
  if (!perspective || unit.owner === perspective.owner || perspective.revealed.has(unit.id)) return true;
  if (perspective.concealed.has(posKey(unit.pos))) return false;
  return seesPos(perspective, unit.pos) && (!isStealthed(unit) || perspective.trueSight.has(posKey(unit.pos)));
}
