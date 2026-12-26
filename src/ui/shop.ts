// 裝備面板：選取單位的裝備欄（可半價賣出）與商店清單。
// 只組 HTML；按鈕以 data-buy／data-sell 標記，由 HUD 以事件代理轉成 Command。

import type { GameState } from '../core/state';
import type { Unit } from '../core/unit';
import { shopBlockReason } from '../core/economy';
import { allItems, itemDef, type ItemDef } from '../core/items';
import { skillDef, type StatModifiers } from '../core/skills/defs';
import { creepDef } from '../core/creeps';

const STAT_NAMES: Record<keyof StatModifiers, string> = {
  maxHp: '生命',
  pAtk: '物攻',
  mAtk: '魔攻',
  pDef: '物防',
  mDef: '魔防',
  speed: '速度',
  atkRange: '射程',
  vision: '視野',
};

function itemEffectText(item: ItemDef): string {
  const parts = (Object.entries(item.modifiers ?? {}) as [keyof StatModifiers, number][]).map(
    ([k, v]) => `${STAT_NAMES[k]} ${v > 0 ? '+' : ''}${v}`,
  );
  if (item.passiveId) {
    const passive = skillDef(item.passiveId);
    parts.push(`${passive.name}：${passive.description}`);
  }
  return parts.join('，');
}

/** 野怪沒有裝備，改顯示反擊與賞金規則 */
function creepInfoHtml(state: GameState, defId: string): string {
  const def = creepDef(defId);
  const bounty = def.bounty ?? state.config.creepBounty;
  const respawn = def.respawnRounds ?? state.config.creepRespawnRounds;
  const counter = def.atkRange > 0 ? `被 ${def.atkRange} 格內的普攻打中時反擊一次` : '不會反擊';
  return `<div class="item-note">中立野怪：不主動攻擊，${counter}。擊殺得 ${bounty} 金幣，陣亡 ${respawn} 輪後在原地重生。</div>`;
}

/** isTurnOwner：選取的單位就是目前行動者（且尚未分出勝負） */
export function itemsPanelHtml(state: GameState, unit: Unit, isTurnOwner: boolean): string {
  if (unit.creep) return creepInfoHtml(state, unit.creep.defId);
  const blocked = isTurnOwner ? shopBlockReason(state, unit) : '只能在自己的回合買賣裝備';
  const slots = Array.from({ length: state.config.itemSlots }, (_, i) => {
    const id = unit.items[i];
    if (id === undefined) return '<div class="item-slot empty">空欄位</div>';
    const item = itemDef(id);
    const refund = Math.floor(item.cost * state.config.itemSellRatio);
    return `
      <div class="item-slot" title="${itemEffectText(item)}">
        <span class="item-name">${item.name}</span>
        <button class="item-sell" data-sell="${i}" ${blocked ? 'disabled' : ''}>賣出 +${refund}</button>
      </div>`;
  }).join('');
  const full = unit.items.length >= state.config.itemSlots;
  const shop = blocked
    ? `<div class="item-note">${blocked}</div>`
    : allItems()
        .map((item) => {
          const reason = full ? '裝備欄已滿' : unit.gold < item.cost ? '金幣不足' : '';
          return `
            <button class="item-buy" data-buy="${item.id}" ${reason ? 'disabled' : ''} title="${reason}">
              <span class="item-name">${item.name}</span><span class="item-cost">${item.cost} 金</span>
              <span class="item-desc">${itemEffectText(item)}</span>
            </button>`;
        })
        .join('');
  return `<div class="item-slots">${slots}</div><div class="item-shop">${shop}</div>`;
}
