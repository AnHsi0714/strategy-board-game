// 搶奪攻防戰：將目標物搬回己方部署區即獲勝。
// 目標物開局在地圖的 objectiveSpawns 中隨機擇一（雙方都知道），走進／被推進／傳送到該格的角色自動撿起。
// 搬運懲罰：速度 carrierSpeedPenalty、每步 +carrierStepExtraCost、技能能量 ×carrierEnergyCostMult
// （分別接在 effectiveStats、stepCost、skillCost）；除死亡外不可放棄目標，搬運者陣亡時目標掉在原地。
// 角色陣亡後經過 respawnRounds 輪（含陣亡那輪），於該輪結束時回到己方部署區，第一個回合行動前可改選位置。
// 目標被奪走不對另一方提示：各方只記得最後一次看見目標物的位置（Objective.seenAt）。

import type { GameMode } from './mode';
import { eliminationVictory } from './mode';
import type { GameState } from '../state';
import { carriesObjective, unitAt, unitById } from '../state';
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

/** 地上的目標物有人站上去就撿起（陣亡掉落的那格之後才有人走進去） */
function tryPickUp(state: GameState): void {
  const obj = state.objective;
  if (!obj || obj.carrierId) return;
  const u = unitAt(state, obj.pos);
  if (u && isPlayerUnit(u)) obj.carrierId = u.id;
}

/** 以雙方的真實視野更新目標物記憶：看得見地上的目標就記下，看到記憶中的位置已空就清掉 */
function updateSeenObjective(state: GameState): void {
  const obj = state.objective;
  if (!obj) return;
  for (const side of PLAYERS) {
    const vision = realTeamVision(state, side);
    if (!obj.carrierId && vision.has(posKey(obj.pos))) obj.seenAt[side] = { ...obj.pos };
    else if (obj.seenAt[side] && vision.has(posKey(obj.seenAt[side]))) obj.seenAt[side] = null;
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
  tryPickUp(state);
  return null;
}

export const ctfMode: GameMode = {
  id: 'ctf',

  register(state: GameState): void {
    const spawns = state.map.objectiveSpawns ?? [];
    if (spawns.length === 0) throw new Error('搶奪攻防戰的地圖必須設定 objectiveSpawns');
    const pos = state.rng.pick(spawns);
    state.objective = { pos: { ...pos }, seenAt: { A: { ...pos }, B: { ...pos } } };

    for (const ev of ['tileEntered', 'unitMoved', 'unitPushed', 'unitRevived'] as const) {
      state.events.on(ev, (_e, s) => tryPickUp(s));
    }

    state.events.on('unitKilled', ({ unit, killer }, s) => {
      if (!isPlayerUnit(unit)) return;
      const obj = s.objective;
      if (obj && carriesObjective(s, unit)) {
        obj.carrierId = undefined;
        obj.pos = { ...unit.pos };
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

    const remember = (_e: unknown, s: GameState) => updateSeenObjective(s);
    for (const ev of ['roundStart', 'roundEnd', 'unitTurnStart', 'unitTurnEnd', 'unitMoved', 'unitPushed', 'unitRelocated', 'unitKilled', 'unitRevived', 'tileChanged', 'skillCast'] as const) {
      state.events.on(ev, remember);
    }
    updateSeenObjective(state);
  },

  checkVictory(state: GameState) {
    const obj = state.objective;
    const carrier = obj?.carrierId ? unitById(state, obj.carrierId) : undefined;
    if (carrier && isAlive(carrier) && isPlayerUnit(carrier) && inDeployZone(state, carrier.owner, carrier.pos)) {
      return { winner: carrier.owner, reason: '目標物已搬回己方陣地' };
    }
    // 還有人等著復活就不算全滅
    return eliminationVictory(state, (side) =>
      state.units.some((u) => u.owner === side && !isAlive(u) && (u.deadUntilRound !== undefined || u.pendingRevive !== undefined)),
    );
  },
};

/** 地上目標物在該玩家眼中的位置：看得見那格就照實，看不見就用記憶（被拿走也不會知道） */
export function objectiveShownTo(state: GameState, viewer: PlayerId | null): Pos | null {
  const obj = state.objective;
  if (!obj) return null;
  if (!viewer) return obj.carrierId ? null : obj.pos;
  const vision = realTeamVision(state, viewer);
  if (!obj.carrierId && vision.has(posKey(obj.pos))) return obj.pos;
  const seen = obj.seenAt[viewer];
  return seen && !vision.has(posKey(seen)) ? seen : null;
}

/** 目前的搬運者；是否該讓某方知道由呼叫端依視野判斷 */
export function objectiveCarrier(state: GameState): Unit | undefined {
  const id = state.objective?.carrierId;
  return id ? unitById(state, id) : undefined;
}
