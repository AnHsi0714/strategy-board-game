// 種族與連容效果：同種族達一定數量觸發加成。（計畫書 3.1）
// 具體種族名單與效果內容為開放問題（第 9 節），待角色名單確定後填入。

import type { EffectDef } from '../core/skills/effects';

export interface RaceComboTier {
  /** 觸發所需同種族單位數 */
  count: number;
  name: string;
  /** 以事件層插入的效果（TODO M7：與 passives 共用 TriggerDef） */
  effects: EffectDef[];
}

export interface RaceDef {
  id: string;
  name: string;
  /** 適水性種族可通行水格 */
  aquatic?: boolean;
  comboTiers: RaceComboTier[];
}

export const races: RaceDef[] = [
  { id: 'human', name: '人類', comboTiers: [] },
  { id: 'beast', name: '獸族', comboTiers: [] },
  { id: 'merfolk', name: '海族', aquatic: true, comboTiers: [] },
];

export function raceDef(id: string): RaceDef | undefined {
  return races.find((r) => r.id === id);
}
