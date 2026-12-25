// 彙整單位目前擁有的特性：固定被動 → 技能 → 種族陣容 → 隊長光環 → 狀態。
// 每次即時查詢而不逐單位訂閱事件，陣亡、復活、狀態到期都不必另外維護訂閱。

import { raceDef, type RaceComboTier } from '../../data/races';
import type { GameState } from '../state';
import { aliveUnits, unitById } from '../state';
import type { PlayerId, Unit } from '../unit';
import type { StatusDef, TraitDef } from './defs';
import { skillDef, statusDef } from './defs';

export interface ActiveTrait {
  trait: TraitDef;
  /** 效果的施放者：被動為持有者本人；狀態為施加者（擊殺歸屬） */
  source: Unit | undefined;
  /** 層數：屬性修正依此倍增 */
  stacks: number;
}

/** 目前生效的種族陣容階級（只取達成的最高階）；無則 undefined */
export function raceComboOf(state: GameState, unit: Unit): RaceComboTier | undefined {
  const count = state.raceCounts[unit.owner][unit.race] ?? 0;
  return raceDef(unit.race)
    ?.comboTiers.filter((t) => t.count <= count)
    .sort((a, b) => b.count - a.count)[0];
}

export function traitsOf(state: GameState, unit: Unit): ActiveTrait[] {
  const out: ActiveTrait[] = [];
  for (const id of [...unit.passiveIds, ...unit.skills.map((s) => s.skillId)]) {
    out.push({ trait: skillDef(id), source: unit, stacks: 1 });
  }
  const combo = raceComboOf(state, unit);
  if (combo) out.push({ trait: combo.trait, source: unit, stacks: 1 });
  for (const leaderId of Object.values(state.leaders)) {
    const leader = unitById(state, leaderId);
    const effect = leader?.leaderEffect;
    if (!leader || !effect || (!effect.allRaces && leader.race !== unit.race)) continue;
    if (leader.id === unit.id && !effect.includeSelf) continue;
    const trait = leader.owner === unit.owner ? effect.allies : effect.enemies;
    if (trait) out.push({ trait, source: leader, stacks: 1 });
  }
  for (const s of unit.statuses) {
    out.push({ trait: statusDef(s.id), source: s.sourceId ? unitById(state, s.sourceId) : undefined, stacks: s.stacks ?? 1 });
  }
  return out;
}

/** 若單位被某個狀態禁止該行為，回傳該狀態 */
export function preventingStatus(unit: Unit, action: 'move' | 'attack' | 'skill'): StatusDef | undefined {
  return unit.statuses.map((s) => statusDef(s.id)).find((d) => d.prevents?.includes(action));
}

export function isStealthed(unit: Unit): boolean {
  return unit.statuses.some((s) => statusDef(s.id).stealth);
}

/** 重新統計雙方各種族的存活數 */
export function refreshRaceCounts(state: GameState): void {
  state.raceCounts = { A: {}, B: {} };
  for (const owner of ['A', 'B'] satisfies PlayerId[]) {
    const counts = state.raceCounts[owner];
    for (const u of aliveUnits(state, owner)) counts[u.race] = (counts[u.race] ?? 0) + 1;
  }
}
