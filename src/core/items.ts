// 裝備的資料型別與註冊表。只依賴 JSON 與型別，traits 等核心模組引用時不會產生循環。

import itemsJson from '../data/items.json';
import type { StatModifiers } from './skills/defs';

export interface ItemDef {
  id: string;
  name: string;
  cost: number;
  /** 固定屬性加成 */
  modifiers?: StatModifiers;
  /** 附帶的被動技（skills.json 的被動 id） */
  passiveId?: string;
  /** 能量上限加成（屬性加成不含能量上限，另外記） */
  maxEnergy?: number;
  /** 每回合開始額外回復的能量 */
  energyRegen?: number;
  /**
   * 合成材料（其他裝備的 id）：身上有的材料在購買時消耗掉、價格扣掉材料的原價，只付差額；
   * 沒有的材料照樣算在 cost 裡。cost 是整件的總價
   */
  from?: string[];
}

const items = new Map((itemsJson as ItemDef[]).map((i) => [i.id, i]));
for (const item of items.values()) {
  for (const part of item.from ?? []) {
    if (!items.has(part)) throw new Error(`裝備 ${item.id} 的合成材料不存在：${part}`);
    if (part === item.id) throw new Error(`裝備 ${item.id} 不能用自己合成`);
  }
  const parts = (item.from ?? []).reduce((sum, id) => sum + (items.get(id)?.cost ?? 0), 0);
  if (parts > item.cost) throw new Error(`裝備 ${item.id} 的總價 ${item.cost} 比材料加總 ${parts} 還便宜`);
}

export function itemDef(id: string): ItemDef {
  const def = items.get(id);
  if (!def) throw new Error(`未定義的裝備：${id}`);
  return def;
}

export function allItems(): ItemDef[] {
  return [...items.values()];
}
