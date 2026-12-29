// 裝備面板：選取單位的裝備欄（可半價賣出）與商店清單（按「商店」展開，裝備效果放在提示框）。
// 只組 HTML；按鈕以 data-buy／data-sell 標記，由 HUD 以事件代理轉成 Command。

import type { GameState } from '../core/state';
import type { Unit } from '../core/unit';
import { shopBlockReason } from '../core/economy';
import { allItems, itemDef, type ItemDef } from '../core/items';
import { skillDef, type StatModifiers } from '../core/skills/defs';
import { creepDef } from '../core/creeps';
import type { Skin } from '../render/skin';
import { tipSource } from './tooltip';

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

/** 野怪的反擊、賞金與重生規則（顯示在角色資訊；野怪沒有裝備欄） */
export function creepInfoHtml(state: GameState, defId: string): string {
  const def = creepDef(defId);
  const bounty = def.bounty ?? state.config.creepBounty;
  const respawn = def.respawnRounds ?? state.config.creepRespawnRounds;
  const counter = def.atkRange > 0 ? `被 ${def.atkRange} 格內的普攻打中時反擊一次` : '不會反擊';
  return `<div class="item-note">中立野怪：不主動攻擊，${counter}。擊殺得 ${bounty} 金幣，陣亡 ${respawn} 輪後在原地重生。</div>`;
}

/** isTurnOwner：選取的單位就是目前行動者（且尚未分出勝負）；shopOpen：商店清單展開 */
export function itemsPanelHtml(state: GameState, unit: Unit, isTurnOwner: boolean, skin: Skin, shopOpen: boolean): string {
  // 野怪沒有裝備欄，也不能買賣；它的說明放在角色資訊
  if (unit.creep) return '';
  const blocked = isTurnOwner ? shopBlockReason(state, unit) : '只能在自己的回合買賣裝備';
  const slots = Array.from({ length: state.config.itemSlots }, (_, i) => {
    const id = unit.items[i];
    if (id === undefined) return '<li class="item-slot empty">空欄位</li>';
    const item = itemDef(id);
    const refund = Math.floor(item.cost * state.config.itemSellRatio);
    const tipId = `tip-slot-${i}`;
    return `
      <li class="item-slot">
        <img class="item-icon" src="${skin.icon('item', id)}" alt="" />
        <span class="item-name" tabindex="0" aria-describedby="${tipId}">${item.name}</span>
        <button type="button" class="item-sell" data-sell="${i}" aria-label="賣出${item.name}，得 ${refund} 金"
          ${blocked ? `aria-disabled="true" aria-describedby="tip-shop-blocked"` : ''}>賣 +${refund}</button>
        ${tipSource(tipId, `<strong>${item.name}</strong><p>${itemEffectText(item)}</p>`)}
      </li>`;
  }).join('');
  const blockedTip = blocked ? tipSource('tip-shop-blocked', `<p class="tip-warn">${blocked}</p>`) : '';
  if (!shopOpen) return `<ul class="item-slots">${slots}</ul>${blockedTip}`;
  const full = unit.items.length >= state.config.itemSlots;
  const shop = blocked
    ? `<div class="item-note">${blocked}</div>`
    : `<div class="icon-grid">${allItems()
        .map((item) => {
          const reason = full ? '裝備欄已滿' : unit.gold < item.cost ? '金幣不足' : '';
          const tipId = `tip-buy-${item.id}`;
          return `
            <button type="button" class="icon-tile item-buy" data-buy="${item.id}" aria-label="買${item.name}，${item.cost} 金"
              aria-describedby="${tipId}"${reason ? ' aria-disabled="true"' : ''}>
              <img src="${skin.icon('item', item.id)}" alt="" /><span class="icon-cost" aria-hidden="true">${item.cost}</span>
            </button>
            ${tipSource(tipId, `<strong>${item.name}</strong><small>${item.cost} 金</small><p>${itemEffectText(item)}</p>${reason ? `<p class="tip-warn">${reason}</p>` : ''}`)}`;
        })
        .join('')}</div>`;
  return `<ul class="item-slots">${slots}</ul>${blockedTip}<div class="item-shop" aria-label="商店">${shop}</div>`;
}
