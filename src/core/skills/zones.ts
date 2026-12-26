// 持續區域（暴風雪、偵查視野…）：留在地圖上數回合，以施放者自己的回合計時。

import type { Pos } from '../grid';
import { eq } from '../grid';
import type { GameState } from '../state';
import { aliveUnits } from '../state';
import type { PlayerId, Unit } from '../unit';
import { isAlive } from '../unit';
import type { ZoneEffectDef } from './effects';
import { applyEffect } from './effects';

export interface Zone {
  casterId: string;
  owner: PlayerId;
  tiles: Pos[];
  /** 剩餘回合（含目前這回合） */
  turnsLeft: number;
  def: ZoneEffectDef;
}

/** 施放者回合開始：區域倒數，到期移除，其餘對區域內的敵人執行 pulse */
export function tickZones(state: GameState, caster: Unit): void {
  const own = state.zones.filter((z) => z.casterId === caster.id);
  for (const z of own) z.turnsLeft -= 1;
  state.zones = state.zones.filter((z) => z.turnsLeft > 0);
  for (const z of own) {
    if (z.turnsLeft <= 0) continue;
    const inside = aliveUnits(state).filter((u) => u.owner !== z.owner && z.tiles.some((p) => eq(p, u.pos)));
    for (const unit of inside) {
      for (const effect of z.def.pulse ?? []) {
        if (!isAlive(unit)) break;
        applyEffect(state, effect, { caster, unit, pos: unit.pos, indirect: true });
      }
    }
  }
}

/** 施放者回合結束：移除只持續到這回合結束的區域 */
export function endTurnZones(state: GameState, caster: Unit): void {
  state.zones = state.zones.filter((z) => z.casterId !== caster.id || !z.def.endsAfterTurn);
}

/** 施放者陣亡後沒有回合可以倒數，區域隨之消失 */
export function clearZonesOf(state: GameState, casterId: string): void {
  state.zones = state.zones.filter((z) => z.casterId !== casterId);
}
