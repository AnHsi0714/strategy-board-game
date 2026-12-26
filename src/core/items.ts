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
}

const items = new Map((itemsJson as ItemDef[]).map((i) => [i.id, i]));

export function itemDef(id: string): ItemDef {
  const def = items.get(id);
  if (!def) throw new Error(`未定義的裝備：${id}`);
  return def;
}

export function allItems(): ItemDef[] {
  return [...items.values()];
}
