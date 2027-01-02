// 經濟：金幣獲得一律走 awardGold 發出 goldEarned 事件（記錄來源與輪次），
// 「發大財」倍率、賞金加成等修改全部掛在事件層。
// 金幣為角色個人持有；購買與賣出限自己的回合，站在哪裡都可以。合成裝會消耗身上的材料、只付差額。（計畫書 3.10）

import type { GoldSource } from './events';
import type { GameState } from './state';
import type { Unit } from './unit';
import { clampEnergy, isAlive, isPlayerUnit, syncMaxHp } from './unit';
import { itemDef, type ItemDef } from './items';

export function awardGold(state: GameState, unit: Unit, amount: number, source: GoldSource): void {
  const ev = { unit, amount, source, round: state.round };
  // 監聽者（如發大財）可在事件中修改 amount
  state.events.emit('goldEarned', ev, state);
  unit.gold += ev.amount;
  state.goldLog.push({ unitId: unit.id, amount: ev.amount, source, round: ev.round });
}

/** 擊殺賞金：擊殺敵方角色得 config.killBounty（擊殺野怪的賞金見 creeps.ts） */
export function registerBountyListeners(state: GameState): void {
  state.events.on('unitKilled', ({ unit, killer }, s) => {
    if (killer && isPlayerUnit(killer) && isPlayerUnit(unit) && killer.owner !== unit.owner) {
      awardGold(s, killer, s.config.killBounty, 'kill');
    }
  });
}

/** 此單位目前不能買賣裝備的原因；可以則為 null（不限站在哪裡，自己的回合隨時能買） */
export function shopBlockReason(state: GameState, unit: Unit): string | null {
  if (!isPlayerUnit(unit)) return '野怪不能購買裝備';
  if (!isAlive(unit)) return '已陣亡';
  if (state.turnQueue.currentUnitId() !== unit.id) return '只能在自己的回合買賣裝備';
  return null;
}

/** 購買時會消耗掉的材料：身上有的每種材料各用掉一件（回傳裝備欄的格子索引） */
export function consumedSlots(unit: Unit, item: ItemDef): number[] {
  const used: number[] = [];
  for (const part of item.from ?? []) {
    const slot = unit.items.findIndex((id, i) => id === part && !used.includes(i));
    if (slot >= 0) used.push(slot);
  }
  return used;
}

/** 這名角色買這件裝備實際要付的金幣：總價扣掉身上材料的原價 */
export function purchasePrice(unit: Unit, item: ItemDef): number {
  return item.cost - consumedSlots(unit, item).reduce((sum, slot) => sum + itemDef(unit.items[slot]).cost, 0);
}

/** 不能購買的原因（不含回合、存活等 shopBlockReason 的條件）；可以則為 null */
export function purchaseError(state: GameState, unit: Unit, item: ItemDef): string | null {
  if (unit.items.length - consumedSlots(unit, item).length >= state.config.itemSlots) return '裝備欄已滿';
  if (unit.gold < purchasePrice(unit, item)) return '金幣不足';
  return null;
}

/** 購買裝備（身上有合成材料就消耗掉、只付差額）；成功回傳 null，否則回傳原因 */
export function buyItem(state: GameState, unit: Unit, itemId: string): string | null {
  const blocked = shopBlockReason(state, unit);
  if (blocked) return blocked;
  const item = itemDef(itemId);
  const error = purchaseError(state, unit, item);
  if (error) return error;
  const price = purchasePrice(unit, item);
  const used = consumedSlots(unit, item);
  unit.gold -= price;
  unit.items = unit.items.filter((_, i) => !used.includes(i));
  unit.items.push(item.id);
  syncMaxHp(state, unit);
  return null;
}

/** 賣出第 slot 格的裝備，退還 itemSellRatio 的總價；成功回傳 null，否則回傳原因 */
export function sellItem(state: GameState, unit: Unit, slot: number): string | null {
  const blocked = shopBlockReason(state, unit);
  if (blocked) return blocked;
  const itemId = unit.items[slot];
  if (itemId === undefined) return '該欄位沒有裝備';
  unit.items.splice(slot, 1);
  unit.gold += Math.floor(itemDef(itemId).cost * state.config.itemSellRatio);
  syncMaxHp(state, unit);
  clampEnergy(state, unit);
  return null;
}
