// HUD 的模式狀態列：殲滅戰顯示縮圈進度；搶奪戰只顯示該玩家知道的每支旗下落與己方復活倒數。

import type { Flag, GameState } from '../core/state';
import type { PlayerId } from '../core/unit';
import { isAlive } from '../core/unit';
import { nextShrinkRound, safeZone } from '../core/modes/annihilation';
import { flagCarrier, flagShownTo } from '../core/modes/ctf';
import { eq } from '../core/grid';
import { canSeeUnit } from '../core/vision';
import { TEAM_NAMES } from '../render/unitArt';

/** 這支旗在 viewer 眼中的狀態：看得見的搬運者照實說，其餘依記憶 */
function flagStatus(state: GameState, flag: Flag, viewer: PlayerId | null): string {
  const carrier = flagCarrier(state, flag);
  if (carrier && (viewer === null || carrier.owner === viewer || canSeeUnit(state, viewer, carrier))) {
    if (carrier.owner === flag.owner) return `${carrier.name}搬回中`;
    return viewer !== null && flag.owner === viewer ? `<b class="warn">被${carrier.name}奪走</b>` : `${carrier.name}搬運中`;
  }
  const pos = flagShownTo(state, flag, viewer);
  if (!pos) return '下落不明';
  return eq(pos, flag.base) ? '在旗座' : `掉在 (${pos.x},${pos.y})`;
}

/** viewer：目前看畫面的玩家；null＝全知（除錯全視野或已分出勝負） */
export function modeStatusHtml(state: GameState, viewer: PlayerId | null): string {
  if (state.modeId === 'annihilation') {
    const next = nextShrinkRound(state);
    const zone = safeZone(state);
    const head = zone ? `安全區 ${zone.x1 - zone.x0 + 1}×${zone.y1 - zone.y0 + 1}` : '尚未縮圈';
    const tail = next === null ? '已縮到最小' : next === state.round ? '<b class="warn">本輪結束縮圈</b>' : `第 ${next} 輪結束縮圈`;
    return `<span class="mode-name">殲滅戰</span>${head}・${tail}・圈外每輪 −${state.config.outsideZoneDamage}`;
  }

  // 自己的旗列在前面（要守的），沒有視角時依藍、紅方
  const order: PlayerId[] = viewer === 'B' ? ['B', 'A'] : ['A', 'B'];
  const rows = order.map((owner) => {
    const label = viewer === null ? `${TEAM_NAMES[owner]}的旗` : owner === viewer ? '我方的旗' : '敵方的旗';
    const flags = state.flags.filter((f) => f.owner === owner).map((f) => `${f.point} ${flagStatus(state, f, viewer)}`);
    return `${label}：${flags.join('・')}`;
  });
  const waiting = state.units
    .filter((u) => !isAlive(u) && u.deadUntilRound !== undefined && (viewer === null || u.owner === viewer))
    .map((u) => `${u.name}（第 ${u.deadUntilRound} 輪結束）`);
  return `<span class="mode-name">搶奪攻防戰</span>${rows.join('<br>')}${waiting.length ? `<br>復活：${waiting.join('、')}` : ''}`;
}
