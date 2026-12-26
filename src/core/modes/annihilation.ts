// 殲滅戰：對方全隊陣亡即獲勝。經過 shrinkStartRound 輪後開始縮圈，
// 之後每 shrinkInterval 輪縮一圈，圈外角色每輪扣 outsideZoneDamage。
// 縮圈發生在整輪結束時、扣血之後：新的安全區先顯示一整輪，下一次輪末才開始扣血。

import type { GameMode } from './mode';
import { eliminationVictory } from './mode';
import type { GameState } from '../state';
import { aliveUnits } from '../state';
import type { Pos } from '../grid';
import { isPlayerUnit } from '../unit';
import { resolveDamage } from '../combat';

/** 安全區矩形（含兩端） */
export interface SafeZone {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 該輪進行中已縮了幾圈：第 shrinkStartRound 輪結束時縮第一圈，之後每 shrinkInterval 輪再縮一圈 */
export function shrinkRings(state: GameState, round = state.round): number {
  const { shrinkStartRound: start, shrinkInterval: every } = state.config;
  const rings = round - 1 < start ? 0 : Math.floor((round - 1 - start) / every) + 1;
  // 至少保留中央 1–2 格寬的安全區
  const maxRings = Math.floor((Math.min(state.map.width, state.map.height) - 1) / 2);
  return Math.min(rings, maxRings);
}

/** 該輪的安全區；還沒開始縮圈時為 null（全圖安全） */
export function safeZone(state: GameState, round = state.round): SafeZone | null {
  const r = shrinkRings(state, round);
  if (r === 0) return null;
  return { x0: r, y0: r, x1: state.map.width - 1 - r, y1: state.map.height - 1 - r };
}

export function inSafeZone(zone: SafeZone | null, pos: Pos): boolean {
  return !zone || (pos.x >= zone.x0 && pos.x <= zone.x1 && pos.y >= zone.y0 && pos.y <= zone.y1);
}

/** 下一次縮圈發生在哪一輪結束時；已縮到最小則為 null */
export function nextShrinkRound(state: GameState): number | null {
  const now = shrinkRings(state);
  for (let r = state.round; r < state.round + state.config.shrinkStartRound + state.config.shrinkInterval; r++) {
    if (shrinkRings(state, r + 1) > now) return r;
  }
  return null;
}

export const annihilationMode: GameMode = {
  id: 'annihilation',

  register(state: GameState): void {
    state.events.on('roundEnd', ({ round }, s) => {
      const zone = safeZone(s, round);
      if (!zone) return;
      // 野怪不會移動，不受縮圈影響
      for (const u of aliveUnits(s).filter(isPlayerUnit)) {
        if (inSafeZone(zone, u.pos)) continue;
        resolveDamage(s, { target: u, kind: 'true', amount: s.config.outsideZoneDamage, indirect: true });
      }
    });
  },

  checkVictory(state: GameState) {
    return eliminationVictory(state);
  },
};
