// HUD 的模式狀態列：殲滅戰顯示縮圈進度；搶奪戰只顯示該玩家知道的目標物下落與己方復活倒數。

import type { GameState } from '../core/state';
import type { PlayerId } from '../core/unit';
import { isAlive } from '../core/unit';
import { nextShrinkRound, safeZone } from '../core/modes/annihilation';
import { objectiveCarrier, objectiveShownTo } from '../core/modes/ctf';
import { canSeeUnit } from '../core/vision';

/** viewer：目前看畫面的玩家；null＝全知（除錯全視野或已分出勝負） */
export function modeStatusHtml(state: GameState, viewer: PlayerId | null): string {
  if (state.modeId === 'annihilation') {
    const next = nextShrinkRound(state);
    const zone = safeZone(state);
    const head = zone ? `安全區 ${zone.x1 - zone.x0 + 1}×${zone.y1 - zone.y0 + 1}` : '尚未縮圈';
    const tail = next === null ? '已縮到最小' : next === state.round ? '<b class="warn">本輪結束縮圈</b>' : `第 ${next} 輪結束縮圈`;
    return `<span class="mode-name">殲滅戰</span>${head}・${tail}・圈外每輪 −${state.config.outsideZoneDamage}`;
  }

  const carrier = objectiveCarrier(state);
  let where: string;
  if (carrier && (viewer === null || carrier.owner === viewer || canSeeUnit(state, viewer, carrier))) {
    where = viewer === null || carrier.owner === viewer ? `${carrier.name}搬運中` : `<b class="warn">被${carrier.name}奪走</b>`;
  } else {
    const pos = objectiveShownTo(state, viewer);
    where = pos ? `在 (${pos.x},${pos.y})` : '下落不明';
  }
  const waiting = state.units
    .filter((u) => !isAlive(u) && u.deadUntilRound !== undefined && (viewer === null || u.owner === viewer))
    .map((u) => `${u.name}（第 ${u.deadUntilRound} 輪結束）`);
  return `<span class="mode-name">搶奪攻防戰</span>目標物：${where}${waiting.length ? `<br>復活：${waiting.join('、')}` : ''}`;
}
