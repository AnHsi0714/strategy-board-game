// 風場計算：每格有「基礎」風向與等級（地圖資料），實際感受的「有效等級」
// = 基礎等級 − floor(上風處阻擋數 / 2)，下限 0（0 級視為無風）。
// 阻擋：沿逆風方向逐格回溯，直到離開同向風區；途中障礙物與存活單位各計 1。
// 例：4 級風中三人沿風向排成一列，第三人上風有 2 個阻擋 → 感受 3 級。
// 有效等級為查詢時即時計算（無快取），單位移動後自然「即時重算」。（計畫書 3.7、5）

import type { Dir, Pos } from '../grid';
import { DIR_VECTORS, add, inBounds, oppositeDir } from '../grid';
import type { GameState } from '../state';
import { tileAt, unitAt } from '../state';

export interface WindInfo {
  dir: Dir;
  level: 0 | 1 | 2 | 3 | 4;
}

/** 強風門檻：3–4 級為強風（成本 0／2、回合結束吹動） */
export const STRONG_WIND = 3;

/**
 * 查詢某格的有效風向／風級；該格不在風區回傳 null。
 * ignoreUnitId：計算移動成本時，移動者本身不該擋到自己前方的風。
 */
export function effectiveWindAt(state: GameState, pos: Pos, ignoreUnitId?: string): WindInfo | null {
  const base = tileAt(state, pos).wind;
  if (!base) return null;
  const back = DIR_VECTORS[oppositeDir(base.dir)];
  let blocks = 0;
  let p = add(pos, back);
  while (inBounds(p, state.map.width, state.map.height)) {
    const tile = tileAt(state, p);
    if (!tile.wind || tile.wind.dir !== base.dir) break; // 離開同向風區
    if (tile.terrainId === 'obstacle') blocks += 1;
    const u = unitAt(state, p);
    if (u && u.id !== ignoreUnitId) blocks += 1;
    p = add(p, back);
  }
  const level = Math.max(0, base.level - Math.floor(blocks / 2)) as WindInfo['level'];
  return { dir: base.dir, level };
}

/**
 * 該步的風向移動成本修正（加在基礎成本 1.0 上）：
 * 弱風(1–2)：順風 −0.5（0.5）、逆風 +0.5（1.5）；
 * 強風(3–4)：順風 −1（0）、逆風 +1（2）；垂直 0；0 級無影響。
 */
export function windStepModifier(stepDir: Dir, wind: WindInfo | null): number {
  if (!wind || wind.level <= 0) return 0;
  const mag = wind.level >= STRONG_WIND ? 1 : 0.5;
  if (stepDir === wind.dir) return -mag;
  if (stepDir === oppositeDir(wind.dir)) return mag;
  return 0;
}

/** 回合結束時若位於強風格，回傳應被吹往的方向；否則 null */
export function windPushDir(state: GameState, pos: Pos): Dir | null {
  const w = effectiveWindAt(state, pos);
  return w && w.level >= STRONG_WIND ? w.dir : null;
}
