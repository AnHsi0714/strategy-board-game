// 視野（迷霧）：以單位為中心、視野值為半徑的 shadowcasting，
// 障礙物與霧格為不透明體（霧後方自然形成扇形盲區）。
// 玩家總視野 = 其所有存活單位視野的聯集。（計畫書 3.7、5）

import type { Pos } from './grid';
import { distance, inBounds, posKey } from './grid';
import type { GameState } from './state';
import { aliveUnits } from './state';
import type { PlayerId, Unit } from './unit';
import { effectiveStats } from './unit';

/**
 * 單一單位的可見格集合（posKey 集合）。
 * TODO(M6): 換成 recursive shadowcasting（障礙物／霧格遮蔽）。
 * 目前：半徑內全可見（無遮蔽），僅供架構串接與 debug。
 */
export function visibleTiles(state: GameState, unit: Unit): Set<string> {
  const out = new Set<string>();
  const vision = effectiveStats(unit, state).vision;
  const { width, height } = state.map;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p: Pos = { x, y };
      if (inBounds(p, width, height) && distance(unit.pos, p, state.config.rangeMetric) <= vision) {
        out.add(posKey(p));
      }
    }
  }
  return out;
}

/** 玩家總視野：所有存活單位視野的聯集；debugFullVision 開啟時全圖可見 */
export function teamVision(state: GameState, owner: PlayerId): Set<string> {
  const out = new Set<string>();
  if (state.config.debugFullVision) {
    for (let y = 0; y < state.map.height; y++)
      for (let x = 0; x < state.map.width; x++) out.add(posKey({ x, y }));
    return out;
  }
  for (const u of aliveUnits(state, owner)) {
    for (const key of visibleTiles(state, u)) out.add(key);
  }
  return out;
}

// TODO(M6): 已探索地形記憶（戰爭迷霧的「灰色」層）、隱藏敵方單位的渲染判定
