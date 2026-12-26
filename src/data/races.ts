// 種族與陣容效果：同種族存活數達門檻時，全體該種族單位獲得加成。（計畫書 3.1）
// 只生效達成的最高階；存活數於每輪結束時更新。

import type { TraitDef } from '../core/skills/defs';

export interface RaceComboTier {
  /** 觸發所需同種族單位數 */
  count: number;
  name: string;
  description: string;
  trait: TraitDef;
}

export interface RaceDef {
  id: string;
  name: string;
  /** 適水性種族不會落水 */
  aquatic?: boolean;
  /** 該種族每名成員都有的特性 */
  trait?: TraitDef;
  comboTiers: RaceComboTier[];
}

export const races: RaceDef[] = [
  {
    id: 'human',
    name: '人類',
    comboTiers: [
      { count: 3, name: '同袍 I', description: '物防與魔防 +30', trait: { modifiers: { pDef: 30, mDef: 30 } } },
      { count: 5, name: '同袍 II', description: '物防與魔防 +60', trait: { modifiers: { pDef: 60, mDef: 60 } } },
    ],
  },
  {
    id: 'dark',
    name: '闇黑族',
    comboTiers: [],
  },
  {
    id: 'light',
    name: '光之族',
    trait: {
      triggers: [
        {
          when: 'basicAttack',
          condition: { otherHasStatus: 'lightMark' },
          effects: [{ type: 'damage', dmg: 'magic', amount: { flat: 30 }, on: 'other' }],
        },
      ],
    },
    comboTiers: [],
  },
  {
    id: 'machine',
    name: '機械族',
    comboTiers: [],
  },
  {
    id: 'beast',
    name: '獸族',
    comboTiers: [
      { count: 2, name: '獵群 I', description: '物攻 +40', trait: { modifiers: { pAtk: 40 } } },
      { count: 4, name: '獵群 II', description: '物攻 +80', trait: { modifiers: { pAtk: 80 } } },
    ],
  },
  {
    id: 'merfolk',
    name: '海族',
    aquatic: true,
    comboTiers: [
      {
        count: 2,
        name: '潮汐 I',
        description: '回合開始時額外回復 5 能量',
        trait: { triggers: [{ when: 'turnStart', effects: [{ type: 'energy', amount: { flat: 5 } }] }] },
      },
      {
        count: 4,
        name: '潮汐 II',
        description: '回合開始時額外回復 10 能量',
        trait: { triggers: [{ when: 'turnStart', effects: [{ type: 'energy', amount: { flat: 10 } }] }] },
      },
    ],
  },
];

export function raceDef(id: string): RaceDef | undefined {
  return races.find((r) => r.id === id);
}
