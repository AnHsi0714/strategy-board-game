// 指令模式：所有玩家操作的唯一入口（未來連線時客戶端只送指令、伺服器執行）。
// 每個指令之間都是「輸入等待點」，戰場技能「我的回合」就在這些時點以指令插入中斷。

import type { Pos } from './grid';
import { distance, eq, inBounds } from './grid';
import type { GameState } from './state';
import { tileAt, unitAt, unitById } from './state';
import type { PlayerId, Unit } from './unit';
import { effectiveStats, isAlive, isPlayerUnit } from './unit';
import { computeReachable, pathTo, stepCost } from './movement';
import type { MoveInterruptReason } from './events';
import { attackObstacle, basicAttack, basicAttackRange } from './combat';
import { attackFortress, fortressAt } from './fortress';
import { endUnitTurn } from './turnOrder';
import { buyItem, sellItem } from './economy';
import { castFieldSkill } from './fieldSkills';
import { castSkill } from './skills/skillSystem';
import { endStatus } from './skills/effects';
import { skillDef, statusDef } from './skills/defs';
import { isStealthed, preventingStatus } from './skills/traits';
import { canSee, canSeeUnit } from './vision';
import { relocateUnit } from './modes/ctf';
import { deployUnit } from './draft';

export type Command =
  | { kind: 'move'; unitId: string; path: Pos[] }
  | { kind: 'attack'; unitId: string; targetId: string }
  | { kind: 'attackTile'; unitId: string; pos: Pos }
  | { kind: 'skill'; unitId: string; skillId: string; target: Pos | string }
  /** 戰場技能：unitId 為配備者；targetId／pos 依技能需要的目標填入（見 FieldSkillDef.target） */
  | { kind: 'fieldSkill'; unitId: string; targetId?: string; pos?: Pos }
  /** 提前結束隱身，不耗行動 */
  | { kind: 'endStealth'; unitId: string }
  /** 買賣裝備：限自己的回合、站在己方部署區內，不耗行動 */
  | { kind: 'buyItem'; unitId: string; itemId: string }
  | { kind: 'sellItem'; unitId: string; slot: number }
  /** 搶奪戰復活後、第一次移動或行動前，在己方部署區改選位置（不耗移動點） */
  | { kind: 'relocate'; unitId: string; pos: Pos }
  /** 開戰前的部署階段：在己方部署區擺放角色（目標格有己方角色時互換） */
  | { kind: 'deploy'; unitId: string; pos: Pos }
  | { kind: 'endTurn'; unitId: string };

export interface CommandResult {
  ok: boolean;
  error?: string;
}

/** 本回合的行動狀態（移動可拆段：走幾步→行動→再走剩餘步數） */
export interface TurnContext {
  movePointsLeft: number;
  hasActed: boolean; // 普攻或主動技擇一
}

/** 不論目標為何，此單位目前無法普攻的原因；可普攻則為 null */
export function attackBlockReason(unit: Unit): string | null {
  const status = preventingStatus(unit, 'attack');
  if (status) return `${status.name}中，無法攻擊`;
  return unit.energy < unit.attackCost ? '能量不足' : null;
}

/** 可下指令的單位：存活的玩家角色（中立野怪不受玩家操控） */
function actingUnit(state: GameState, id: string): (Unit & { owner: PlayerId }) | undefined {
  const u = unitById(state, id);
  return u && isAlive(u) && isPlayerUnit(u) ? u : undefined;
}

export function executeCommand(state: GameState, cmd: Command, ctx: TurnContext): CommandResult {
  switch (cmd.kind) {
    case 'move': {
      const unit = actingUnit(state, cmd.unitId);
      if (!unit) return { ok: false, error: '單位不存在或已陣亡' };
      const rooted = preventingStatus(unit, 'move');
      if (rooted) return { ok: false, error: `${rooted.name}中，無法移動` };
      if (cmd.path.length < 2) return { ok: false, error: '路徑無效' };
      if (!eq(cmd.path[0], unit.pos)) return { ok: false, error: '路徑起點不符' };

      const reach = computeReachable(state, unit, ctx.movePointsLeft);
      const target = cmd.path[cmd.path.length - 1];
      const valid = pathTo(reach, target);
      if (!valid) return { ok: false, error: '目標不可達' };

      // 路徑是依隊伍所知的地圖規劃的：逐步以真實狀態前進並扣真實成本，
      // 撞上迷霧中的敵人、未知的障礙，或移動點不夠付下一步，就停在目前這格（剩餘移動點保留）
      const from = { ...unit.pos };
      const walked: Pos[] = [from];
      let spent = 0;
      let interruption: { reason: MoveInterruptReason; blockedBy?: Unit } | null = null;
      for (const step of valid.slice(1)) {
        const occupant = unitAt(state, step);
        if (occupant) {
          interruption = { reason: 'unit', blockedBy: occupant };
          break;
        }
        const cost = stepCost(state, unit.pos, step, unit);
        if (!isFinite(cost)) {
          interruption = { reason: 'terrain' };
          break;
        }
        if (spent + cost > ctx.movePointsLeft + 1e-9) {
          interruption = { reason: 'exhausted' };
          break;
        }
        spent += cost;
        unit.pos = { ...step };
        walked.push(step);
        state.events.emit('tileEntered', { unit, pos: step }, state);
      }
      ctx.movePointsLeft -= spent;
      if (walked.length > 1) state.events.emit('unitMoved', { unit, from, to: unit.pos, path: walked }, state);
      if (interruption) state.events.emit('moveInterrupted', { unit, at: { ...unit.pos }, ...interruption }, state);
      // TODO(M5): 移動後風場即時重算（本實作為查詢時計算，無快取則免）
      return { ok: true };
    }

    case 'attack': {
      const unit = actingUnit(state, cmd.unitId);
      const target = unitById(state, cmd.targetId);
      if (!unit) return { ok: false, error: '單位不存在或已陣亡' };
      if (!target || !isAlive(target)) return { ok: false, error: '目標不存在或已陣亡' };
      if (ctx.hasActed) return { ok: false, error: '本回合已行動' };
      const blocked = attackBlockReason(unit);
      if (blocked) return { ok: false, error: blocked };
      if (effectiveStats(unit, state).atkRange <= 0) return { ok: false, error: '此單位無法攻擊' };
      if (distance(unit.pos, target.pos, state.config.rangeMetric) > basicAttackRange(state, unit, target.pos)) {
        return { ok: false, error: '超出攻擊範圍' };
      }
      if (!canSeeUnit(state, unit.owner, target)) return { ok: false, error: '看不見目標' };
      unit.energy -= unit.attackCost;
      basicAttack(state, unit, target);
      ctx.hasActed = true;
      // 可能被野怪反擊致死，輪到死者會卡住流程
      if (!isAlive(unit)) endUnitTurn(state);
      return { ok: true };
    }

    case 'attackTile': {
      const unit = actingUnit(state, cmd.unitId);
      if (!unit) return { ok: false, error: '單位不存在或已陣亡' };
      if (ctx.hasActed) return { ok: false, error: '本回合已行動' };
      const blocked = attackBlockReason(unit);
      if (blocked) return { ok: false, error: blocked };
      if (!inBounds(cmd.pos, state.map.width, state.map.height)) return { ok: false, error: '座標出界' };
      const tile = tileAt(state, cmd.pos);
      const fortress = tile.fortress?.wall ? fortressAt(state, cmd.pos) : undefined;
      if (fortress?.owner === unit.owner) return { ok: false, error: '不能攻擊己方堡壘' };
      if (tile.terrainId !== 'obstacle' && !fortress) return { ok: false, error: '該格不是障礙物或城牆' };
      if (effectiveStats(unit, state).atkRange <= 0) return { ok: false, error: '此單位無法攻擊' };
      if (distance(unit.pos, cmd.pos, state.config.rangeMetric) > basicAttackRange(state, unit, cmd.pos)) {
        return { ok: false, error: '超出攻擊範圍' };
      }
      if (!canSee(state, unit.owner, cmd.pos)) return { ok: false, error: '看不見目標' };
      unit.energy -= unit.attackCost;
      if (fortress) attackFortress(state, unit, fortress, cmd.pos);
      else attackObstacle(state, unit, cmd.pos);
      ctx.hasActed = true;
      return { ok: true };
    }

    case 'skill': {
      const unit = actingUnit(state, cmd.unitId);
      if (!unit) return { ok: false, error: '單位不存在或已陣亡' };
      // 先確認持有再查定義：不存在的技能 id 應回報錯誤而不是丟例外
      const def = unit.skills.some((s) => s.skillId === cmd.skillId) ? skillDef(cmd.skillId) : undefined;
      const free = def?.kind === 'active' && !!def.freeAction;
      if (ctx.hasActed && !free) return { ok: false, error: '本回合已行動' };
      const result = castSkill(state, unit, cmd.skillId, cmd.target);
      if (result.ok && !free) ctx.hasActed = true;
      // 技能效果可能作用於自己而致死，輪到死者會卡住流程
      if (!isAlive(unit)) endUnitTurn(state);
      return result;
    }

    case 'fieldSkill': {
      const unit = actingUnit(state, cmd.unitId);
      if (!unit) return { ok: false, error: '單位不存在或已陣亡' };
      const error = castFieldSkill(state, unit, { targetId: cmd.targetId, pos: cmd.pos }, ctx);
      return error ? { ok: false, error } : { ok: true };
    }

    case 'endStealth': {
      const unit = actingUnit(state, cmd.unitId);
      if (!unit) return { ok: false, error: '單位不存在或已陣亡' };
      if (!isStealthed(unit)) return { ok: false, error: '目前沒有隱身' };
      for (const s of unit.statuses.filter((st) => statusDef(st.id).stealth)) endStatus(state, unit, s);
      return { ok: true };
    }

    case 'buyItem':
    case 'sellItem': {
      const unit = actingUnit(state, cmd.unitId);
      if (!unit) return { ok: false, error: '單位不存在或已陣亡' };
      const error = cmd.kind === 'buyItem' ? buyItem(state, unit, cmd.itemId) : sellItem(state, unit, cmd.slot);
      return error ? { ok: false, error } : { ok: true };
    }

    case 'relocate': {
      const unit = actingUnit(state, cmd.unitId);
      if (!unit) return { ok: false, error: '單位不存在或已陣亡' };
      if (!inBounds(cmd.pos, state.map.width, state.map.height)) return { ok: false, error: '座標出界' };
      const error = relocateUnit(state, unit, cmd.pos);
      return error ? { ok: false, error } : { ok: true };
    }

    case 'deploy': {
      if (!inBounds(cmd.pos, state.map.width, state.map.height)) return { ok: false, error: '座標出界' };
      const error = deployUnit(state, cmd.unitId, cmd.pos);
      return error ? { ok: false, error } : { ok: true };
    }

    case 'endTurn': {
      endUnitTurn(state);
      return { ok: true };
    }
  }
}
