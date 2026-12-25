// 雪與冰：速度修正、雪級成長／踩踏降級。（計畫書 3.7）

import type { GameState } from '../state';
import type { Pos } from '../grid';
import { inBounds } from '../grid';

/**
 * 站立格的速度修正（加在 effectiveStats.speed 上）：
 * 冰 → +iceSpeedBonus（+10 = 多一步，並影響下一輪順序）；
 * 雪 1/2/3 級 → snowSpeedPenalty（−10/−20/−30），0 級（薄霜）無影響。
 */
export function terrainSpeedModifier(state: GameState, pos: Pos): number {
  if (!inBounds(pos, state.map.width, state.map.height)) return 0;
  const tile = state.map.tiles[pos.y][pos.x];
  if (tile.terrainId === 'ice') return state.config.iceSpeedBonus;
  if (tile.terrainId === 'snow') return state.config.snowSpeedPenalty[tile.snowLevel ?? 1] ?? 0;
  return 0;
}

/** 雪級 +delta（夾在 0–3），有變化時發出 tileChanged；回傳是否改變 */
export function changeSnowLevel(state: GameState, pos: Pos, delta: number): boolean {
  const tile = state.map.tiles[pos.y][pos.x];
  if (tile.terrainId !== 'snow') return false;
  const before = tile.snowLevel ?? 1;
  const after = Math.max(0, Math.min(3, before + delta)) as 0 | 1 | 2 | 3;
  if (after === before) return false;
  tile.snowLevel = after;
  tile.snowPasses = 0;
  state.events.emit('tileChanged', { pos: { ...pos } }, state);
  return true;
}

/**
 * 踩踏降級：每被「經過」（進入，含路徑終點與被吹入）config.snowPassDowngrade 次雪降一級；
 * 持續停留不會再次觸發 tileEntered，自然不計。
 */
export function registerSnowTrampling(state: GameState): void {
  state.events.on('tileEntered', ({ pos }, s) => {
    const tile = s.map.tiles[pos.y][pos.x];
    if (tile.terrainId !== 'snow') return;
    tile.snowPasses = (tile.snowPasses ?? 0) + 1;
    if (tile.snowPasses >= s.config.snowPassDowngrade) {
      if (!changeSnowLevel(s, pos, -1)) tile.snowPasses = 0;
    }
  });
}

/** 整輪結束結算：每 config.snowGrowRounds 輪全場雪級 +1（上限 3） */
export function registerSnowGrowth(state: GameState): void {
  state.events.on('roundEnd', ({ round }, s) => {
    if (round % s.config.snowGrowRounds !== 0) return;
    for (let y = 0; y < s.map.height; y++)
      for (let x = 0; x < s.map.width; x++) changeSnowLevel(s, { x, y }, +1);
  });
}
