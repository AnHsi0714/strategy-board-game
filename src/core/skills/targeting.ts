// 技能目標與影響範圍。施放驗證與 UI 預覽共用同一套計算；
// 預覽傳入玩家視角，只依「所知」的地圖計算，不透露迷霧中的障礙。

import type { Pos } from '../grid';
import { DIR_VECTORS, add, distance, eq, inBounds, manhattan } from '../grid';
import type { Perspective } from '../knowledge';
import { knownTile, seesPos } from '../knowledge';
import type { GameState } from '../state';
import { unitAt } from '../state';
import { terrainDef } from '../terrain/terrain';
import type { Unit } from '../unit';
import type { ActiveSkillDef } from './defs';

/** 兩點間差距較大的軸向（等長時取水平）；同一點回傳 null */
export function dominantDir(from: Pos, to: Pos): 'N' | 'E' | 'S' | 'W' | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === 0) return null;
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? 'E' : 'W';
  return dy > 0 ? 'S' : 'N';
}

/** 該格能否作為施放目標；不行時回傳原因 */
export function targetTileError(
  state: GameState,
  caster: Unit,
  def: ActiveSkillDef,
  pos: Pos,
  perspective: Perspective | null,
): string | null {
  const t = def.targeting;
  if (!inBounds(pos, state.map.width, state.map.height)) return '座標出界';
  if (t.type === 'self') return eq(pos, caster.pos) ? null : '此技能以自身為中心';
  if (t.range !== undefined && distance(caster.pos, pos, state.config.rangeMetric) > t.range) return '超出施放距離';
  if (t.shape === 'line') {
    if (eq(pos, caster.pos) || (pos.x !== caster.pos.x && pos.y !== caster.pos.y)) return '只能朝上下左右直線施放';
  }
  if (t.needsVision && !seesPos(perspective, pos)) return '看不見目標';
  return null;
}

/** 以 center 為目標時影響的所有格子 */
export function affectedTiles(
  state: GameState,
  caster: Unit,
  def: ActiveSkillDef,
  center: Pos,
  perspective: Perspective | null = null,
): Pos[] {
  const { shape, radius = 0, range = 0 } = def.targeting;
  const { width, height } = state.map;
  const out: Pos[] = [];

  if (shape === 'line') {
    const dir = dominantDir(caster.pos, center);
    if (!dir) return out;
    let p = add(caster.pos, DIR_VECTORS[dir]);
    for (let i = 0; i < range && inBounds(p, width, height); i++) {
      out.push(p);
      if (terrainDef(knownTile(state, p, perspective).terrainId).blocksMove) break;
      p = add(p, DIR_VECTORS[dir]);
    }
    return out;
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = { x, y };
      const far = shape === 'square' ? Math.max(Math.abs(x - center.x), Math.abs(y - center.y)) : manhattan(p, center);
      if (far > radius) continue;
      if (shape === 'cross' && x !== center.x && y !== center.y) continue;
      out.push(p);
    }
  }
  return out;
}

/** 陣營是否符合技能的影響對象 */
export function affectsUnit(def: ActiveSkillDef, caster: Unit, unit: Unit): boolean {
  const { affects } = def.targeting;
  if (!affects) return false;
  return affects === 'all' || (affects === 'allies') === (unit.owner === caster.owner);
}

export function affectedUnits(state: GameState, caster: Unit, def: ActiveSkillDef, tiles: Pos[]): Unit[] {
  return tiles.flatMap((p) => {
    const u = unitAt(state, p);
    return u && affectsUnit(def, caster, u) ? [u] : [];
  });
}
