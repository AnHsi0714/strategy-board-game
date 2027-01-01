// 戰場技能（計畫書 3.6）：每名角色各配備一種，次數各自計算，沒有 CD 與能量消耗。
// 除「我的回合」外，都由配備的角色在自己的回合發動，不佔該角色的行動；
// 「我的回合」讓本輪還沒行動的配備者在任何輸入等待點插隊行動（含對方的回合）。數值全部在 config。

import fieldSkillsJson from '../data/fieldSkills.json';
import type { GameConfig } from '../data/config';
import type { TurnContext } from './commands';
import { basicAttackRange, executeUnit } from './combat';
import { awardGold } from './economy';
import type { Pos } from './grid';
import { add, distance, eq } from './grid';
import type { GameState } from './state';
import { aliveUnits, tileAt, unitById } from './state';
import type { PlayerId, Unit } from './unit';
import { effectiveStats, isAlive, isPlayerUnit } from './unit';
import { beginUnitTurn } from './turnOrder';
import { applyStatus, healUnit } from './skills/effects';
import { preventingStatus } from './skills/traits';
import { canLandOn, nearestStandable, terrainDef } from './terrain/terrain';
import { canSee, canSeeUnit } from './vision';

const FIELD_SKILL_IDS = ['heal', 'energyRestore', 'teleport', 'blink', 'execute', 'rich', 'interrupt'] as const;
export type FieldSkillId = (typeof FIELD_SKILL_IDS)[number];

/** 發動時要指定什麼：不用指定／友軍／敵人／格子／友軍＋格子（傳送） */
export type FieldSkillTargetKind = 'none' | 'ally' | 'enemy' | 'tile' | 'allyTile';

export interface FieldSkillDef {
  id: FieldSkillId;
  name: string;
  description: string;
  target: FieldSkillTargetKind;
}

/** 角色配備的戰場技能：次數制的記剩餘次數，CD 制的記剩餘冷卻（自己的回合數） */
export interface FieldSkillState {
  id: FieldSkillId;
  /** 次數制才有；CD 制為 undefined */
  charges?: number;
  cd: number;
}

export interface FieldSkillTarget {
  targetId?: string;
  pos?: Pos;
}

const TARGET_KINDS = ['none', 'ally', 'enemy', 'tile', 'allyTile'] as const;

function isFieldSkillId(id: string): id is FieldSkillId {
  return FIELD_SKILL_IDS.some((x) => x === id);
}

function isTargetKind(kind: string): kind is FieldSkillTargetKind {
  return TARGET_KINDS.some((x) => x === kind);
}

const defs = new Map<FieldSkillId, FieldSkillDef>(
  fieldSkillsJson.map((raw) => {
    const { id, target } = raw;
    if (!isFieldSkillId(id)) throw new Error(`fieldSkills.json 有未實作的戰場技能：${id}`);
    if (!isTargetKind(target)) throw new Error(`戰場技能 ${id} 的目標類型無效：${target}`);
    return [id, { id, name: raw.name, description: raw.description, target }];
  }),
);

export function fieldSkillDef(id: string): FieldSkillDef {
  const def = isFieldSkillId(id) ? defs.get(id) : undefined;
  if (!def) throw new Error(`未定義的戰場技能：${id}`);
  return def;
}

export function allFieldSkills(): FieldSkillDef[] {
  return [...defs.values()];
}

export function createFieldSkillState(config: GameConfig, id: string): FieldSkillState {
  const def = fieldSkillDef(id);
  if (fieldSkillCooldown(config, def.id) !== undefined) return { id: def.id, cd: 0 };
  const charges = config.fieldSkillCharges[def.id];
  if (charges === undefined) throw new Error(`戰場技能 ${def.id} 沒有設定 CD 或次數`);
  return { id: def.id, charges, cd: 0 };
}

/** CD 制的冷卻回合數；次數制回傳 undefined */
export function fieldSkillCooldown(config: GameConfig, id: FieldSkillId): number | undefined {
  return config.fieldSkillCooldowns[id];
}

/** 此角色目前不能發動戰場技能的原因；可以則為 null */
export function fieldSkillBlockReason(state: GameState, caster: Unit): string | null {
  const fs = caster.fieldSkill;
  if (!fs) return '沒有配備戰場技能';
  if (!isAlive(caster)) return '已陣亡';
  if (fs.charges !== undefined && fs.charges <= 0) return '次數已用盡';
  if (fs.cd > 0) return `冷卻中（還要 ${fs.cd} 回合）`;
  if (fs.id === 'interrupt') {
    return state.turnQueue.isWaiting(caster.id) ? null : '只能在本輪還沒行動時發動';
  }
  return state.turnQueue.currentUnitId() === caster.id ? null : '只能在自己的回合發動';
}

const ownAlly = (state: GameState, player: PlayerId, id?: string): Unit | null => {
  const u = id ? unitById(state, id) : undefined;
  return u && isAlive(u) && u.owner === player ? u : null;
};

/** 治癒對某名友軍的回復量：它在 healDiminishRounds 輪內被治癒過（不論誰施放）就減半 */
export function healAmountFor(state: GameState, target: Unit): number {
  const recent = target.lastFieldHealRound !== undefined && state.round - target.lastFieldHealRound < state.config.healDiminishRounds;
  return recent ? Math.floor(state.config.healAllAmount / 2) : state.config.healAllAmount;
}

/** 治癒範圍內的友軍（含施放者自己） */
export function healTargets(state: GameState, caster: Unit): Unit[] {
  return aliveUnits(state, caster.owner).filter((u) => distance(u.pos, caster.pos, state.config.rangeMetric) <= state.config.healRadius);
}

/** 瞬移落點：與施放者同列或同行、距離 1–blinkRange，途中障礙不超過 blinkObstaclePierce 格 */
function blinkError(state: GameState, caster: Unit & { owner: PlayerId }, to: Pos): string | null {
  const dx = Math.sign(to.x - caster.pos.x);
  const dy = Math.sign(to.y - caster.pos.y);
  const dist = Math.abs(to.x - caster.pos.x) + Math.abs(to.y - caster.pos.y);
  if ((dx !== 0 && dy !== 0) || dist === 0) return '只能朝上下左右直線瞬移';
  if (dist > state.config.blinkRange) return '超出瞬移距離';
  let obstacles = 0;
  for (let p = add(caster.pos, { x: dx, y: dy }); !eq(p, to); p = add(p, { x: dx, y: dy })) {
    const tile = tileAt(state, p);
    const enemyWall = tile.fortress?.wall && tile.fortress.owner !== caster.owner;
    if (terrainDef(tile.terrainId).blocksMove || enemyWall) obstacles += 1;
  }
  if (obstacles > state.config.blinkObstaclePierce) return `最多穿過 ${state.config.blinkObstaclePierce} 格障礙物`;
  if (!canSee(state, caster.owner, to)) return '看不見目標';
  if (!canLandOn(state, to, caster)) return '目標格無法站立';
  return null;
}

/** 瞬間移到 to（瞬移、傳送共用）：觸發踩格與「自行移動後」 */
function relocate(state: GameState, unit: Unit, to: Pos): void {
  const from = { ...unit.pos };
  unit.pos = { ...to };
  state.events.emit('unitDisplaced', { unit, from, to: { ...to } }, state);
  state.events.emit('tileEntered', { unit, pos: { ...to } }, state);
  state.events.emit('unitMoved', { unit, from, to: { ...to }, path: [from, { ...to }] }, state);
}

/** 由 caster 發動它配備的戰場技能；成功回傳 null，否則回傳原因。ctx 為目前行動者的回合上下文（「我的回合」暫存用） */
export function castFieldSkill(state: GameState, caster: Unit, target: FieldSkillTarget, ctx: TurnContext): string | null {
  if (!isPlayerUnit(caster)) return '野怪沒有戰場技能';
  const blocked = fieldSkillBlockReason(state, caster);
  const fs = caster.fieldSkill;
  if (blocked || !fs) return blocked ?? '沒有配備戰場技能';
  const player = caster.owner;
  const { config } = state;

  // 先驗證，全部通過才扣次數與生效
  let apply: () => void;
  switch (fs.id) {
    case 'heal': {
      apply = () => {
        // 先算好每個人的量再一起回復，同一次治癒不會因為先後而自己觸發減半
        const heals = healTargets(state, caster).map((u) => ({ u, amount: healAmountFor(state, u) }));
        for (const { u, amount } of heals) {
          healUnit(state, u, amount);
          u.lastFieldHealRound = state.round;
        }
      };
      break;
    }
    case 'energyRestore': {
      const ally = ownAlly(state, player, target.targetId);
      if (!ally) return '請指定一名存活的友軍';
      apply = () => applyStatus(state, ally, 'energyRestore', config.energyRegenBuffRounds, caster);
      break;
    }
    case 'teleport': {
      const unit = ownAlly(state, player, target.targetId);
      const dest = target.pos;
      if (!unit) return '請指定要傳送的友軍';
      if (!dest) return '請指定目的地';
      const anchor = aliveUnits(state, player).some(
        (u) => u !== unit && distance(u.pos, dest, config.rangeMetric) <= config.teleportAllyRadius,
      );
      if (!anchor) return `目的地須在其他隊友 ${config.teleportAllyRadius} 格內`;
      if (!canSee(state, player, dest)) return '看不見目標';
      if (!canLandOn(state, dest, unit)) return '目標格無法站立';
      apply = () => {
        // 發動的這個回合算第 1 個經過的角色回合；屆時被佔據就落在最近的可站格，被傳送者陣亡則取消
        state.scheduler.schedule(config.teleportDelayTurns, (s) => {
          if (!isAlive(unit)) return;
          const to = canLandOn(s, dest, unit) ? dest : nearestStandable(s, unit, dest);
          if (to && !eq(to, unit.pos)) relocate(s, unit, to);
        });
      };
      break;
    }
    case 'blink': {
      const rooted = preventingStatus(caster, 'move');
      if (rooted) return `${rooted.name}中，無法移動`;
      if (!target.pos) return '請指定落點';
      const to = target.pos;
      const error = blinkError(state, caster, to);
      if (error) return error;
      apply = () => relocate(state, caster, to);
      break;
    }
    case 'execute': {
      const foe = target.targetId ? unitById(state, target.targetId) : undefined;
      if (!foe || !isAlive(foe) || !isPlayerUnit(foe) || foe.owner === player) return '請指定一名敵方角色';
      if (!canSeeUnit(state, player, foe)) return '看不見目標';
      if (distance(caster.pos, foe.pos, config.rangeMetric) > basicAttackRange(state, caster)) return '超出攻擊範圍';
      if ((foe.hp / effectiveStats(foe, state).maxHp) * 100 >= config.executeThresholdPct) {
        return `目標生命須低於 ${config.executeThresholdPct}%`;
      }
      apply = () => {
        executeUnit(state, foe, caster);
        // 整場永久，陣亡復活後仍保留
        caster.permanentModifiers.push({ ...config.executeAtkBonus });
      };
      break;
    }
    case 'rich': {
      apply = () => {
        // 基礎金幣不吃本輪加倍，所以先給錢再開啟；同輪多人發動也只加倍一次
        awardGold(state, caster, config.richBaseGold, 'skill');
        state.richRound[player] = state.round;
      };
      break;
    }
    case 'interrupt': {
      apply = () => {
        state.turnQueue.interrupt(caster.id, ctx);
        beginUnitTurn(state, caster);
      };
      break;
    }
  }
  if (fs.charges !== undefined) fs.charges -= 1;
  else fs.cd = fieldSkillCooldown(state.config, fs.id) ?? 0;
  apply();
  state.events.emit('fieldSkillCast', { player, skillId: fs.id, caster }, state);
  return null;
}

/** 掛上持續型效果：發大財的本輪收入加倍、能量復原的回合開始額外回能 */
export function registerFieldSkills(state: GameState): void {
  state.events.on('goldEarned', (ev, s) => {
    if (isPlayerUnit(ev.unit) && s.richRound[ev.unit.owner] === ev.round) ev.amount *= s.config.richMultiplier;
  });
  state.events.on('unitTurnStart', ({ unit }, s) => {
    if (!unit.statuses.some((st) => st.id === 'energyRestore')) return;
    const gain = Math.min(s.config.energyRegenBuffAmount, effectiveStats(unit, s).maxEnergy - unit.energy);
    if (gain <= 0) return;
    unit.energy += gain;
    s.events.emit('energyGained', { unit, amount: gain, source: 'skill' }, s);
  });
}
