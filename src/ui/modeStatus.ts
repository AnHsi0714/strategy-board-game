// HUD 的模式狀態列：殲滅戰顯示縮圈進度；搶奪戰以隊伍色的旗子圖示列出該玩家知道的每支旗下落，另列己方復活倒數。

import type { Flag, GameState } from '../core/state';
import type { PlayerId } from '../core/unit';
import { isAlive } from '../core/unit';
import { nextShrinkRound, safeZone } from '../core/modes/annihilation';
import { flagCarrier, flagShownTo } from '../core/modes/ctf';
import { eq } from '../core/grid';
import { canSeeUnit } from '../core/vision';
import { TEAM_NAMES } from '../render/unitArt';
import { icon } from './theme';
import { tipAttr } from './tooltip';

interface FlagStatus {
  text: string;
  /** 好好待在旗座上：只畫圖示，不必寫字 */
  atBase?: boolean;
  /** 己方的旗正被敵人搬走 */
  stolen?: boolean;
}

/** 這支旗在 viewer 眼中的狀態：看得見的搬運者照實說，其餘依記憶 */
function flagStatus(state: GameState, flag: Flag, viewer: PlayerId | null): FlagStatus {
  const carrier = flagCarrier(state, flag);
  if (carrier && (viewer === null || carrier.owner === viewer || canSeeUnit(state, viewer, carrier))) {
    if (carrier.owner === flag.owner) return { text: `${carrier.name}搬回中` };
    return viewer !== null && flag.owner === viewer ? { text: `被${carrier.name}奪走`, stolen: true } : { text: `${carrier.name}搬運中` };
  }
  const pos = flagShownTo(state, flag, viewer);
  if (!pos) return { text: '下落不明' };
  return eq(pos, flag.base) ? { text: '在旗座', atBase: true } : { text: `掉在 (${pos.x},${pos.y})` };
}

function flagHtml(flag: Flag, side: string, s: FlagStatus): string {
  const text = s.atBase ? `<span class="sr-only">${s.text}</span>` : s.stolen ? `<b class="warn">${s.text}</b>` : s.text;
  return `<span class="flag" ${tipAttr(`${side}的 ${flag.point} 旗：${s.text}`)}>${icon(flag.owner === 'A' ? 'flagA' : 'flagB')}${flag.point}${text}</span>`;
}

/** viewer：目前看畫面的玩家；null＝全知（除錯全視野或已分出勝負） */
export function modeStatusHtml(state: GameState, viewer: PlayerId | null): string {
  if (state.modeId === 'annihilation') {
    const next = nextShrinkRound(state);
    const zone = safeZone(state);
    const size = zone ? `安全區 ${zone.x1 - zone.x0 + 1}×${zone.y1 - zone.y0 + 1}・` : '';
    const shrink = next === null ? '已縮到最小' : next === state.round ? '<b class="warn">本輪末縮圈</b>' : `第 ${next} 輪末縮圈`;
    return `<span class="sr-only">殲滅戰</span>${size}${shrink}・圈外每輪 −${state.config.outsideZoneDamage}`;
  }

  // 自己的旗列在前面（要守的），沒有視角時依藍、紅方
  const order: PlayerId[] = viewer === 'B' ? ['B', 'A'] : ['A', 'B'];
  const sides = order.map((owner) => {
    const side = viewer === null ? TEAM_NAMES[owner] : owner === viewer ? '我方' : '敵方';
    const flags = state.flags.filter((f) => f.owner === owner).map((f) => flagHtml(f, side, flagStatus(state, f, viewer)));
    return `<span class="flag-side">${side}${flags.join('')}</span>`;
  });
  const waiting = state.units
    .filter((u) => !isAlive(u) && u.deadUntilRound !== undefined && (viewer === null || u.owner === viewer))
    .map((u) => `${u.name}（第 ${u.deadUntilRound} 輪結束）`);
  const limit = state.config.ctfRoundLimit;
  const left = limit - state.round;
  const limitText = left <= 0 ? '<b class="warn">本輪結束還沒分出勝負就平手</b>' : `第 ${limit} 輪結束平手（還有 ${left} 輪）`;
  return `<span class="sr-only">搶奪攻防戰</span><div class="flag-row">${sides.join('')}</div>${limitText}${waiting.length ? `・復活：${waiting.join('、')}` : ''}`;
}
