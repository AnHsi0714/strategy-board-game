// 特性與效果共用的條件判定。

import type { Dir, Pos } from '../grid';
import { distance, posKey } from '../grid';
import { visibleTiles } from '../vision';
import type { GameState } from '../state';
import { tileAt } from '../state';
import type { Unit } from '../unit';
import { effectiveStats, hasShield } from '../unit';
import type { ConditionDef } from './defs';
import { statusDef } from './defs';
import { fortressOf } from '../fortress';
import { isStealthed } from './traits';

/**
 * from 位於 target 的哪一側：差距較大的軸向決定方位，正斜對角同時算兩側。
 * 射程大於 1 的單位不必貼身也能站在弱點方位上
 */
export function sidesOf(target: Pos, from: Pos): Dir[] {
  const dx = from.x - target.x;
  const dy = from.y - target.y;
  const out: Dir[] = [];
  if (dy !== 0 && Math.abs(dy) >= Math.abs(dx)) out.push(dy < 0 ? 'N' : 'S');
  if (dx !== 0 && Math.abs(dx) >= Math.abs(dy)) out.push(dx > 0 ? 'E' : 'W');
  return out;
}

/** 條件全部成立才算成立；holder 為條件的主體，other 為另一方 */
export function conditionMet(state: GameState, c: ConditionDef | undefined, holder: Unit, other?: Unit): boolean {
  if (!c) return true;
  if (c.hpBelowPct !== undefined && (holder.hp / effectiveStats(holder, state).maxHp) * 100 >= c.hpBelowPct) return false;
  if (c.onTerrain && !c.onTerrain.includes(tileAt(state, holder.pos).terrainId)) return false;
  if (c.stealthed !== undefined && isStealthed(holder) !== c.stealthed) return false;
  if (c.hasStatus !== undefined && !holder.statuses.some((s) => s.id === c.hasStatus)) return false;
  if (c.lacksStatus !== undefined && holder.statuses.some((s) => s.id === c.lacksStatus)) return false;
  if (c.otherOutOfSight !== undefined) {
    const out = !!other && !visibleTiles(state, holder).has(posKey(other.pos));
    if (out !== c.otherOutOfSight) return false;
  }
  if (c.otherShielded !== undefined && (!other || hasShield(other) !== c.otherShielded)) return false;
  if (c.atWeakPoint !== undefined) {
    const weak = other ? (holder.weakPoints[other.id] ?? []) : [];
    const at = !!other && sidesOf(other.pos, holder.pos).some((d) => weak.includes(d));
    if (at !== c.atWeakPoint) return false;
  }
  if (c.canAdvanceStage !== undefined) {
    const tracker = holder.statuses.find((s) => s.id === c.canAdvanceStage);
    const total = tracker ? (statusDef(tracker.id).stages?.statusIds.length ?? 0) : 0;
    if (!tracker || (tracker.stage ?? 0) >= total) return false;
  }
  if (c.hasFortress !== undefined && !!fortressOf(state, holder) !== c.hasFortress) return false;
  if (c.otherHasStatus !== undefined && !other?.statuses.some((s) => s.id === c.otherHasStatus)) return false;
  if (c.minDistance !== undefined) {
    if (!other || distance(holder.pos, other.pos, state.config.rangeMetric) < c.minDistance) return false;
  }
  return true;
}
