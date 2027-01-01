// 商店頁面：全螢幕視窗，左邊是目前行動角色的金幣、屬性與裝備欄（可半價賣出），右邊是商品卡（效果、價格、買了之後屬性怎麼變）。
// 另有 HUD 用的裝備欄與野怪說明。買賣的規則在 core/economy.ts，這裡只把點擊轉成回呼。

import type { GameState } from '../core/state';
import { type Unit, effectiveStats } from '../core/unit';
import { shopBlockReason } from '../core/economy';
import { allItems, itemDef, type ItemDef } from '../core/items';
import { skillDef } from '../core/skills/defs';
import { creepDef } from '../core/creeps';
import type { Skin } from '../render/skin';
import { TEAM_NAMES, unitPortrait } from '../render/unitArt';
import { modifiersText, STAT_KEYS, statName } from './skillText';
import { tipSource } from './tooltip';

function itemEffectText(item: ItemDef): string {
  const parts = item.modifiers ? [modifiersText(item.modifiers)] : [];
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

/** HUD 的裝備欄：只顯示，買賣都在商店頁面 */
export function itemsPanelHtml(state: GameState, unit: Unit, skin: Skin): string {
  // 野怪沒有裝備欄；它的說明放在角色資訊
  if (unit.creep) return '';
  const slots = Array.from({ length: state.config.itemSlots }, (_, i) => {
    const id = unit.items[i];
    if (id === undefined) return '<li class="item-slot empty">空欄位</li>';
    const item = itemDef(id);
    const tipId = `tip-slot-${i}`;
    return `
      <li class="item-slot">
        <img class="item-icon" src="${skin.icon('item', id)}" alt="" />
        <span class="item-name" tabindex="0" aria-describedby="${tipId}">${item.name}</span>
        ${tipSource(tipId, `<strong>${item.name}</strong><p>${itemEffectText(item)}</p>`)}
      </li>`;
  }).join('');
  return `<ul class="item-slots">${slots}</ul>`;
}

/** 買了之後會改變的屬性，例如「物攻 160 → 276」；用實際的屬性計算，百分比加成與上限都算進去 */
function statChanges(state: GameState, unit: Unit, item: ItemDef): string {
  const before = effectiveStats(unit, state);
  const after = effectiveStats({ ...unit, items: [...unit.items, item.id] }, state);
  return STAT_KEYS.filter((k) => before[k] !== after[k])
    .map((k) => `<span>${statName(k)} ${before[k]} → <b>${after[k]}</b></span>`)
    .join('');
}

/** 商店頁面的內容；portrait 是角色頭像的網址 */
export function shopPageHtml(state: GameState, unit: Unit, skin: Skin, portrait: string): string {
  const blocked = shopBlockReason(state, unit);
  const slotCount = state.config.itemSlots;
  const full = unit.items.length >= slotCount;
  const stats = effectiveStats(unit, state);
  const disabled = (reason: string | null) => (reason ? ' aria-disabled="true"' : '');

  const slots = Array.from({ length: slotCount }, (_, i) => {
    const id = unit.items[i];
    if (id === undefined) return '<li class="item-slot empty">空欄位</li>';
    const item = itemDef(id);
    const refund = Math.floor(item.cost * state.config.itemSellRatio);
    return `
      <li class="item-slot">
        <img class="item-icon" src="${skin.icon('item', id)}" alt="" />
        <span class="shop-slot-text"><strong>${item.name}</strong><small>${itemEffectText(item)}</small></span>
        <button type="button" class="item-sell" data-sell="${i}" aria-label="賣出${item.name}，得 ${refund} 金"${disabled(blocked)}>賣 +${refund}</button>
      </li>`;
  }).join('');

  const cards = allItems()
    .map((item) => {
      const reason = blocked ? '目前不能買賣' : full ? '裝備欄已滿' : unit.gold < item.cost ? `還差 ${item.cost - unit.gold} 金` : null;
      return `
        <li class="shop-card">
          <img src="${skin.icon('item', item.id)}" alt="" />
          <div class="shop-card-text">
            <strong>${item.name}</strong>
            <p>${itemEffectText(item)}</p>
            <div class="shop-change">${statChanges(state, unit, item)}</div>
          </div>
          <button type="button" class="shop-buy" data-buy="${item.id}" aria-label="買${item.name}，${item.cost} 金${reason ? `，${reason}` : ''}"${disabled(reason)}>
            <span class="shop-price"><i class="ico ico-gold" aria-hidden="true"></i>${item.cost}</span><small>${reason ?? '購買'}</small>
          </button>
        </li>`;
    })
    .join('');

  return `
    <header class="shop-head">
      <h2 id="shop-title">商店</h2>
      <span class="shop-gold" aria-live="polite"><i class="ico ico-gold" aria-hidden="true"></i>${unit.gold} 金</span>
      <button type="button" class="shop-close" data-close>關閉 <kbd>Esc</kbd></button>
    </header>
    ${blocked ? `<p class="shop-blocked" role="status">${blocked}，現在只能瀏覽。</p>` : ''}
    <div class="shop-body">
      <aside class="shop-unit">
        <div class="unit-head">
          <img class="portrait" src="${portrait}" alt="" />
          <div class="unit-title"><div class="unit-name"><strong>${unit.name}</strong><span class="team-tag team-${unit.owner}">${TEAM_NAMES[unit.owner]}</span></div></div>
        </div>
        <ul class="shop-stats">${STAT_KEYS.map((k) => `<li>${statName(k)}<b>${stats[k]}</b></li>`).join('')}</ul>
        <h3>裝備欄 ${unit.items.length}/${slotCount}</h3>
        <ul class="item-slots">${slots}</ul>
        <p class="item-note">賣出退回原價的 ${state.config.itemSellRatio * 100}%。新的防禦要到下個回合開始才會變成護盾，新的速度也是下個回合才換成移動點。</p>
      </aside>
      <ul class="shop-list" aria-label="商品">${cards}</ul>
    </div>`;
}

export interface ShopPage {
  open(unit: Unit): void;
  isOpen(): boolean;
  /** 買賣之後更新內容 */
  refresh(): void;
}

export function createShopPage(
  root: HTMLElement,
  state: GameState,
  skin: Skin,
  callbacks: { onBuy(itemId: string): void; onSell(slot: number): void },
): ShopPage {
  // 用原生 dialog：焦點鎖在視窗內、Esc 關閉、關閉後焦點回到原本的按鈕都由瀏覽器處理
  const el = document.createElement('dialog');
  el.id = 'shop';
  el.setAttribute('aria-labelledby', 'shop-title');
  root.appendChild(el);
  let unit: Unit | null = null;

  const render = () => {
    if (!unit) return;
    // 重建內容會換掉有焦點的按鈕，買賣後把焦點還給同一顆
    const { buy, sell } = document.activeElement instanceof HTMLElement ? document.activeElement.dataset : {};
    const scroll = el.scrollTop;
    el.innerHTML = shopPageHtml(state, unit, skin, unitPortrait(skin, unit.owner, unit.classId, unit.name.charAt(0), 56));
    el.scrollTop = scroll;
    const again = buy !== undefined ? `[data-buy="${buy}"]` : sell !== undefined ? `[data-sell="${sell}"]` : '[data-close]';
    (el.querySelector<HTMLElement>(again) ?? el.querySelector<HTMLElement>('[data-close]'))?.focus({ preventScroll: true });
  };

  el.addEventListener('click', (e) => {
    // 點在視窗外的暗處時，事件目標是 dialog 本身（內距由裡面的元素負責）
    if (e.target === el) {
      el.close();
      return;
    }
    const btn = e.target instanceof Element ? e.target.closest<HTMLButtonElement>('button') : null;
    if (!btn || btn.getAttribute('aria-disabled') === 'true') return;
    if (btn.dataset.close !== undefined) el.close();
    else if (btn.dataset.buy !== undefined) callbacks.onBuy(btn.dataset.buy);
    else if (btn.dataset.sell !== undefined) callbacks.onSell(Number(btn.dataset.sell));
  });
  // 商店開著時按鍵不該傳到棋盤（空白鍵會結束回合、方向鍵會捲動地圖）
  el.addEventListener('keydown', (e) => e.stopPropagation());

  return {
    open(next) {
      unit = next;
      el.showModal();
      render();
    },
    isOpen: () => el.open,
    refresh() {
      if (el.open) render();
    },
  };
}
