// 特性與效果共用的條件判定。

import { distance } from '../grid';
import type { GameState } from '../state';
import { tileAt } from '../state';
import type { Unit } from '../unit';
import { effectiveStats, hasShield } from '../unit';
import type { ConditionDef } from './defs';
import { isStealthed } from './traits';

/** 條件全部成立才算成立；holder 為條件的主體，other 為另一方 */
export function conditionMet(state: GameState, c: ConditionDef | undefined, holder: Unit, other?: Unit): boolean {
  if (!c) return true;
  if (c.hpBelowPct !== undefined && (holder.hp / effectiveStats(holder, state).maxHp) * 100 >= c.hpBelowPct) return false;
  if (c.onTerrain && !c.onTerrain.includes(tileAt(state, holder.pos).terrainId)) return false;
  if (c.stealthed !== undefined && isStealthed(holder) !== c.stealthed) return false;
  if (c.hasStatus !== undefined && !holder.statuses.some((s) => s.id === c.hasStatus)) return false;
  if (c.lacksStatus !== undefined && holder.statuses.some((s) => s.id === c.lacksStatus)) return false;
  if (c.otherShielded !== undefined && (!other || hasShield(other) !== c.otherShielded)) return false;
  if (c.minDistance !== undefined) {
    if (!other || distance(holder.pos, other.pos, state.config.rangeMetric) < c.minDistance) return false;
  }
  return true;
}
