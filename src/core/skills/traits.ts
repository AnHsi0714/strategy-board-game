// 彙整單位目前擁有的特性：永久加成 → 裝備 → 固定被動 → 技能 → 種族陣容 → 隊長光環 → 狀態。
// 每次即時查詢而不逐單位訂閱事件，陣亡、復活、狀態到期都不必另外維護訂閱。

import { raceDef, type RaceComboTier } from '../../data/races';
import type { GameState } from '../state';
import { aliveUnits, tileAt, unitById } from '../state';
import { fortressById } from '../fortress';
import { itemDef } from '../items';
import type { PlayerId, Unit } from '../unit';
import type { StatusDef, TraitDef } from './defs';
import { skillDef, statusDef } from './defs';

export interface ActiveTrait {
  trait: TraitDef;
  /** 效果的施放者：被動為持有者本人；狀態為施加者（擊殺歸屬） */
  source: Unit | undefined;
  /** 層數：屬性修正依此倍增 */
  stacks: number;
  /** 顯示用名稱（HUD 列出加成來源） */
  label: string;
}

/** 目前生效的種族陣容階級：每個種族各取達成的最高階 */
export function raceCombosOf(state: GameState, unit: Unit): RaceComboTier[] {
  const owner = unit.owner;
  if (owner === 'neutral') return [];
  return unit.races.flatMap((race) => {
    const count = state.raceCounts[owner][race] ?? 0;
    const top = raceDef(race)
      ?.comboTiers.filter((t) => t.count <= count)
      .sort((a, b) => b.count - a.count)[0];
    return top ? [top] : [];
  });
}

/** 兩個單位是否有共同種族 */
export function shareRace(a: Unit, b: Unit): boolean {
  return a.races.some((r) => b.races.includes(r));
}

export function traitsOf(state: GameState, unit: Unit): ActiveTrait[] {
  const out: ActiveTrait[] = [];
  for (const modifiers of unit.permanentModifiers) out.push({ trait: { modifiers }, source: unit, stacks: 1, label: '永久加成' });
  for (const id of unit.items) {
    const item = itemDef(id);
    if (item.modifiers) out.push({ trait: { modifiers: item.modifiers }, source: unit, stacks: 1, label: item.name });
    if (item.passiveId) out.push({ trait: skillDef(item.passiveId), source: unit, stacks: 1, label: item.name });
  }
  for (const id of [...unit.passiveIds, ...unit.skills.map((s) => s.skillId)]) {
    const def = skillDef(id);
    out.push({ trait: def, source: unit, stacks: 1, label: def.name });
  }
  for (const race of unit.races) {
    const def = raceDef(race);
    if (def?.trait) out.push({ trait: def.trait, source: unit, stacks: 1, label: def.name });
  }
  for (const combo of raceCombosOf(state, unit)) out.push({ trait: combo.trait, source: unit, stacks: 1, label: combo.name });
  const tag = tileAt(state, unit.pos).fortress;
  const fortress = tag?.owner === unit.owner ? fortressById(state, tag.id) : undefined;
  if (fortress) out.push({ trait: fortress.allies, source: unitById(state, fortress.casterId), stacks: 1, label: fortress.name });
  // 隊長光環只作用於雙方角色，中立野怪不吃敵方隊長的減益
  for (const leaderId of unit.owner !== 'neutral' ? Object.values(state.leaders) : []) {
    const leader = unitById(state, leaderId);
    const effect = leader?.leaderEffect;
    if (!leader || !effect || (!effect.allRaces && !shareRace(leader, unit))) continue;
    if (leader.id === unit.id && !effect.includeSelf) continue;
    const trait = leader.owner === unit.owner ? effect.allies : effect.enemies;
    if (trait) out.push({ trait, source: leader, stacks: 1, label: `${leader.name}的隊長效果` });
  }
  for (const s of unit.statuses) {
    const def = statusDef(s.id);
    out.push({ trait: def, source: s.sourceId ? unitById(state, s.sourceId) : undefined, stacks: s.stacks ?? 1, label: def.name });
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
    for (const u of aliveUnits(state, owner)) for (const r of u.races) counts[r] = (counts[r] ?? 0) + 1;
  }
}
