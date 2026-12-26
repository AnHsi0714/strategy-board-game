// 中立野怪：屬性、反擊、重生、擊殺賞金。配置寫在地圖檔 creepSpawns。（計畫書 3.10）
// 野怪是 owner 為 'neutral' 的 Unit：沿用戰鬥、技能、佔格、擋風與迷霧規則，
// 但不排入行動順序、不提供視野、不受輪末地形推動與落水，也不觸發角色的擊殺類被動。

import creepsJson from '../data/creeps.json';
import { distance } from './grid';
import type { GameState } from './state';
import { aliveUnits } from './state';
import type { Unit, UnitStats } from './unit';
import { createUnit, effectiveStats, isAlive, isPlayerUnit } from './unit';
import { basicAttack, basicAttackRange, resetTurnShields } from './combat';
import { canStandOn } from './terrain/terrain';
import { awardGold } from './economy';

export interface CreepDef {
  id: string;
  name: string;
  maxHp: number;
  pAtk: number;
  mAtk: number;
  pDef: number;
  mDef: number;
  /** 反擊射程；0＝不反擊 */
  atkRange: number;
  /** 擊殺賞金；省略＝config.creepBounty */
  bounty?: number;
  /** 重生間隔（輪）；省略＝config.creepRespawnRounds */
  respawnRounds?: number;
}

const creeps = new Map((creepsJson as CreepDef[]).map((c) => [c.id, c]));

export function creepDef(id: string): CreepDef {
  const def = creeps.get(id);
  if (!def) throw new Error(`未定義的野怪：${id}`);
  return def;
}

function creepStats(def: CreepDef): UnitStats {
  const { maxHp, pAtk, mAtk, pDef, mDef, atkRange } = def;
  return { maxHp, pAtk, mAtk, pDef, mDef, atkRange, speed: 0, vision: 0, maxEnergy: 0 };
}

/**
 * 依地圖 creepSpawns 生成野怪並掛上規則。
 * 須在 registerPassives 之後呼叫：反擊排在攻擊方普攻後的被動（吸血等）之後才結算。
 */
export function registerCreeps(state: GameState): void {
  for (const spawn of state.map.creepSpawns ?? []) {
    const def = creepDef(spawn.creepId);
    const creep = createUnit({
      owner: 'neutral',
      name: def.name,
      races: [],
      classId: def.id,
      base: creepStats(def),
      pos: spawn.pos,
      creep: { defId: def.id },
    });
    state.units.push(creep);
    resetTurnShields(state, creep);
  }

  // 野怪沒有自己的回合，護盾改在每輪開始時重置
  state.events.on('roundStart', (_ev, s) => {
    for (const u of aliveUnits(s, 'neutral')) resetTurnShields(s, u);
  });

  // 被普攻（未落空）且攻擊者在射程內時反擊一次；技能傷害不觸發
  state.events.on('basicAttacked', ({ attacker, target }, s) => {
    if (!target.creep || !isAlive(target) || !isAlive(attacker) || !isPlayerUnit(attacker)) return;
    if (distance(target.pos, attacker.pos, s.config.rangeMetric) > basicAttackRange(s, target, attacker.pos)) return;
    basicAttack(s, target, attacker);
  });

  state.events.on('unitKilled', ({ unit, killer }, s) => {
    if (!unit.creep) return;
    const def = creepDef(unit.creep.defId);
    if (killer && isPlayerUnit(killer)) awardGold(s, killer, def.bounty ?? s.config.creepBounty, 'creep');
    unit.creep.respawnAtRoundEnd = s.round + (def.respawnRounds ?? s.config.creepRespawnRounds);
  });

  state.events.on('roundEnd', (_ev, s) => {
    for (const u of s.units) if (u.creep?.respawnAtRoundEnd !== undefined && u.creep.respawnAtRoundEnd <= s.round) respawn(s, u);
  });
}

/** 在原生成點以全滿狀態重生；生成點被佔據或站不上去就等下一輪結束再試 */
function respawn(state: GameState, creep: Unit): void {
  if (!creep.creep || !canStandOn(state, creep.spawnPos, creep)) return;
  creep.creep.respawnAtRoundEnd = undefined;
  creep.pos = { ...creep.spawnPos };
  creep.statuses = [];
  creep.hp = effectiveStats(creep, state).maxHp;
  resetTurnShields(state, creep);
  state.events.emit('unitRevived', { unit: creep }, state);
}
