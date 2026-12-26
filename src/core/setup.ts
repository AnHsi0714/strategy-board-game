// 開局的共用組裝：依角色模板建立單位、掛上所有規則。
// 正式遊戲（main.ts）與自動對戰模擬（scripts/simulate.ts）走同一套，模擬結果才代表實際規則。

import unitsJson from '../data/units.json';
import type { Pos } from './grid';
import type { GameState } from './state';
import { createUnit, type PlayerId, type Unit, type UnitStats } from './unit';
import { createSkillInstance, type LeaderEffectDef } from './skills/defs';
import { registerBountyListeners } from './economy';
import { registerTerrainRules } from './terrain/terrain';
import { registerPassives } from './skills/passives';
import { registerCreeps } from './creeps';
import { registerFieldSkills } from './fieldSkills';
import { registerVisionMemory } from './vision';
import { gameModeOf } from './modes/index';

export interface UnitTemplate {
  id: string;
  name: string;
  races: string[];
  stats: UnitStats;
  skillIds: string[];
  passiveIds: string[];
  initialEnergy?: number;
  attackCost?: number;
  energyRegen?: number;
  taunt?: number;
  leaderEffect?: LeaderEffectDef;
}

export const UNIT_TEMPLATES = unitsJson as UnitTemplate[];

export function spawnUnit(templateId: string, owner: PlayerId, pos: Pos): Unit {
  const tpl = UNIT_TEMPLATES.find((t) => t.id === templateId);
  if (!tpl) throw new Error(`未定義的單位模板：${templateId}`);
  return createUnit({
    owner,
    name: tpl.name,
    races: tpl.races,
    classId: tpl.id,
    // 複製一份：模板是共用的，單位的基礎數值之後可能被個別修改
    base: { ...tpl.stats },
    pos,
    skills: tpl.skillIds.map(createSkillInstance),
    passiveIds: tpl.passiveIds,
    initialEnergy: tpl.initialEnergy,
    attackCost: tpl.attackCost,
    energyRegen: tpl.energyRegen,
    taunt: tpl.taunt,
    leaderEffect: tpl.leaderEffect,
  });
}

/** 掛上所有規則。要在部署完成後才呼叫：開局觸發、地形記憶與野怪都以部署後的位置為準 */
export function registerRules(state: GameState): void {
  registerBountyListeners(state);
  registerTerrainRules(state);
  registerPassives(state);
  registerCreeps(state);
  registerFieldSkills(state);
  registerVisionMemory(state);
  gameModeOf(state.modeId).register(state);
}
