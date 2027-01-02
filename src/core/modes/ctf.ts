// 搶奪攻防戰：每方在自己那半邊的 A、B 兩個旗座各有一支自己的旗（地圖的 flagBases，雙方都知道位置），
// 奪下對方任一支旗、搬回己方部署區即獲勝。走進／被推進／傳送到旗子所在格就自動撿起（一次只能搬一支）：
// 對方的旗在哪都能撿；自己的旗只有掉在旗座外時才撿得起，搬回旗座就歸位。
// 搬運懲罰：速度 carrierSpeedPenalty、每步 +carrierStepExtraCost、技能能量 ×carrierEnergyCostMult
// （分別接在 effectiveStats、stepCost、skillCost）；懲罰只管得到走路，所以用位移技能移動時旗子掉在出發的格子。
// 不能自己放下旗子；搬運者陣亡時旗子掉在原地。
// 搬著自己的旗時位置公開給對手（vision.revealedTo），免得旗主一直拿著不歸位、讓對方永遠搶不到。
// 角色陣亡後經過 respawnRounds 輪（含陣亡那輪），於該輪結束時回到己方部署區，第一個回合行動前可改選位置。
// 旗子被拿走不提示任何一方：各方只記得最後一次看見每支旗落在哪（Flag.seenAt）。

import type { GameMode } from './mode';
import { eliminationVictory } from './mode';
import type { Flag, GameState } from '../state';
import { carriedFlag, unitAt, unitById } from '../state';
import type { Pos } from '../grid';
import { eq, posKey } from '../grid';
import type { PlayerId, Unit } from '../unit';
import { effectiveStats, isAlive, isPlayerUnit } from '../unit';
import { resetTurnShields } from '../combat';
import { canStandOn, nearestStandable } from '../terrain/terrain';
import { realTeamVision } from '../vision';
import { revivalBlocked } from '../skills/passives';

const PLAYERS: readonly PlayerId[] = ['A', 'B'];

export function inDeployZone(state: GameState, side: PlayerId, pos: Pos): boolean {
  return state.map.deployZones[side].some((p) => eq(p, pos));
}

/** 旗子在自己的旗座上 */
function flagAtBase(flag: Flag): boolean {
  return !flag.carrierId && eq(flag.pos, flag.base);
}

/**
 * 旗子的撿起與歸位：站在地上旗子那格的角色（手上沒旗）撿起它，自己的旗在旗座上時不動；
 * 搬著自己的旗站上旗座就放回去
 */
function updateFlags(state: GameState): void {
  for (const flag of state.flags) {
    const carrier = flag.carrierId ? unitById(state, flag.carrierId) : undefined;
    if (carrier) {
      if (carrier.owner === flag.owner && eq(carrier.pos, flag.base)) {
        flag.carrierId = undefined;
        flag.pos = { ...flag.base };
      }
      continue;
    }
    const u = unitAt(state, flag.pos);
    if (!u || !isPlayerUnit(u) || carriedFlag(state, u)) continue;
    if (u.owner === flag.owner && flagAtBase(flag)) continue;
    flag.carrierId = u.id;
  }
}

/** 以雙方的真實視野更新旗子記憶：看得見地上的旗子就記下，看到記憶中的位置已空就清掉 */
function updateSeenFlags(state: GameState): void {
  for (const side of PLAYERS) {
    const vision = realTeamVision(state, side);
    for (const flag of state.flags) {
      const seen = flag.seenAt[side];
      if (!flag.carrierId && vision.has(posKey(flag.pos))) flag.seenAt[side] = { ...flag.pos };
      else if (seen && vision.has(posKey(seen))) flag.seenAt[side] = null;
    }
  }
}

/** 搶奪戰復活：全滿回到開局位置最近的己方部署區空格；部署區全滿就等下一輪結束再試 */
function respawn(state: GameState, unit: Unit & { owner: PlayerId }): void {
  const pos = nearestStandable(state, unit, unit.spawnPos, (p) => inDeployZone(state, unit.owner, p));
  if (!pos) return;
  unit.deadUntilRound = undefined;
  // 陣亡時身上的狀態不帶回場上（直接清掉，不執行結束效果）
  unit.statuses = [];
  unit.drownCount = 0;
  unit.pos = pos;
  const stats = effectiveStats(unit, state);
  unit.hp = stats.maxHp;
  unit.syncedMaxHp = stats.maxHp;
  unit.energy = stats.maxEnergy;
  resetTurnShields(state, unit);
  unit.canRelocate = true;
  state.events.emit('unitRevived', { unit }, state);
}

/** 復活後改選位置：須是己方部署區內可站的空格；不耗移動點、不算移動 */
export function relocateError(state: GameState, unit: Unit & { owner: PlayerId }, pos: Pos): string | null {
  if (!unit.canRelocate) return '只有剛復活、還沒移動或行動的角色能改選位置';
  if (!inDeployZone(state, unit.owner, pos)) return '只能擺在己方部署區';
  if (!canStandOn(state, pos, unit)) return '該格無法站立';
  return null;
}

export function relocateUnit(state: GameState, unit: Unit & { owner: PlayerId }, pos: Pos): string | null {
  const error = relocateError(state, unit, pos);
  if (error) return error;
  const from = { ...unit.pos };
  unit.pos = { ...pos };
  state.events.emit('unitRelocated', { unit, from, to: { ...pos } }, state);
  updateFlags(state);
  return null;
}

export const ctfMode: GameMode = {
  id: 'ctf',

  register(state: GameState): void {
    const bases = state.map.flagBases;
    if (!bases || PLAYERS.some((side) => bases[side].length !== 2)) throw new Error('搶奪攻防戰的地圖必須設定 flagBases：每方 A、B 兩個旗座');
    state.flags = PLAYERS.flatMap((owner) =>
      bases[owner].map((base, i): Flag => {
        const point = i === 0 ? 'A' : 'B';
        return { id: `${owner}-${point}`, owner, point, base: { ...base }, pos: { ...base }, seenAt: { A: { ...base }, B: { ...base } } };
      }),
    );

    for (const ev of ['tileEntered', 'unitMoved', 'unitPushed', 'unitRevived'] as const) {
      state.events.on(ev, (_e, s) => updateFlags(s));
    }

    // 用位移技能移動：旗子掉在出發的格子（在踩格之前處理，落點上若有別的旗照樣撿得起來）
    state.events.on('unitDisplaced', ({ unit, from }, s) => {
      const flag = carriedFlag(s, unit);
      if (!flag) return;
      flag.carrierId = undefined;
      flag.pos = { ...from };
    });

    state.events.on('unitKilled', ({ unit, killer }, s) => {
      if (!isPlayerUnit(unit)) return;
      const flag = carriedFlag(s, unit);
      if (flag) {
        flag.carrierId = undefined;
        flag.pos = { ...unit.pos };
      }
      unit.canRelocate = false;
      if (!revivalBlocked(s, unit, killer)) unit.deadUntilRound = s.round + s.config.respawnRounds - 1;
    });
    // 被動先讓它復活了（如亡焰再臨）就不再另外復活
    state.events.on('unitRevived', ({ unit }) => {
      if (isAlive(unit)) unit.deadUntilRound = undefined;
    });
    state.events.on('roundEnd', (_ev, s) => {
      for (const u of s.units) {
        if (isPlayerUnit(u) && !isAlive(u) && u.deadUntilRound !== undefined && u.deadUntilRound <= s.round) respawn(s, u);
      }
    });

    // 改選位置的機會只到第一次移動、行動或回合結束為止
    const closeRelocate = (u: Unit) => {
      u.canRelocate = false;
    };
    state.events.on('unitMoved', ({ unit }) => closeRelocate(unit));
    state.events.on('skillCast', ({ caster }) => caster && closeRelocate(caster));
    state.events.on('beforeBasicAttack', ({ attacker }) => closeRelocate(attacker));
    state.events.on('fieldSkillCast', ({ caster }) => caster && closeRelocate(caster));
    state.events.on('unitTurnEnd', ({ unit }) => closeRelocate(unit));

    const remember = (_e: unknown, s: GameState) => updateSeenFlags(s);
    for (const ev of ['roundStart', 'roundEnd', 'unitTurnStart', 'unitTurnEnd', 'unitMoved', 'unitPushed', 'unitRelocated', 'unitKilled', 'unitRevived', 'tileChanged', 'skillCast'] as const) {
      state.events.on(ev, remember);
    }
    updateSeenFlags(state);
  },

  checkVictory(state: GameState) {
    for (const flag of state.flags) {
      const carrier = flag.carrierId ? unitById(state, flag.carrierId) : undefined;
      if (carrier && isAlive(carrier) && isPlayerUnit(carrier) && carrier.owner !== flag.owner && inDeployZone(state, carrier.owner, carrier.pos)) {
        return { winner: carrier.owner, reason: '奪下對方的旗子搬回己方陣地' };
      }
    }
    // 還有人等著復活就不算全滅
    const elimination = eliminationVictory(state, (side) =>
      state.units.some((u) => u.owner === side && !isAlive(u) && (u.deadUntilRound !== undefined || u.pendingRevive !== undefined)),
    );
    if (elimination) return elimination;
    // 進到上限的下一輪，代表上限那一輪已經結束
    const limit = state.config.ctfRoundLimit;
    return state.round > limit ? { winner: 'draw', reason: `第 ${limit} 輪結束仍未分出勝負` } : null;
  },
};

/** 地上旗子在該玩家眼中的位置：看得見那格就照實，看不見就用記憶（被拿走也不會知道）；null＝不知道在哪 */
export function flagShownTo(state: GameState, flag: Flag, viewer: PlayerId | null): Pos | null {
  if (!viewer) return flag.carrierId ? null : flag.pos;
  const vision = realTeamVision(state, viewer);
  if (!flag.carrierId && vision.has(posKey(flag.pos))) return flag.pos;
  const seen = flag.seenAt[viewer];
  return seen && !vision.has(posKey(seen)) ? seen : null;
}

/** 旗子目前的搬運者；是否該讓某方知道由呼叫端依視野判斷 */
export function flagCarrier(state: GameState, flag: Flag): Unit | undefined {
  return flag.carrierId ? unitById(state, flag.carrierId) : undefined;
}
