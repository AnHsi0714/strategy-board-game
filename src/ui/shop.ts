// 商店頁面：全螢幕視窗，左邊是目前行動角色的金幣、屬性與裝備欄（可半價賣出），右邊是商品卡（效果、價格、買了之後屬性怎麼變）。
// 另有 HUD 用的裝備說明與野怪說明。買賣的規則在 core/economy.ts，這裡只把點擊轉成回呼。

import type { GameState } from '../core/state';
import { type Unit, effectiveStats, energyRegenOf } from '../core/unit';
import { consumedSlots, purchaseError, purchasePrice, shopBlockReason } from '../core/economy';
import { allItems, itemDef, type ItemDef } from '../core/items';
import { skillDef } from '../core/skills/defs';
import { creepDef } from '../core/creeps';
import type { Skin } from '../render/skin';
import { TEAM_NAMES, unitLook, unitPortrait } from '../render/unitArt';
import { modifiersText, STAT_KEYS, statName } from './skillText';
import { icon } from './theme';

export function itemEffectText(item: ItemDef): string {
  const parts = item.modifiers ? [modifiersText(item.modifiers)] : [];
  if (item.maxEnergy) parts.push(`能量上限 +${item.maxEnergy}`);
  if (item.energyRegen) parts.push(`每回合能量 +${item.energyRegen}`);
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

/** 合成材料，例如「合成：鐵劍＋生命寶石」；身上有的材料標出來（會折抵、買了就消耗掉） */
function recipeText(unit: Unit, item: ItemDef): string {
  if (!item.from?.length) return '';
  const owned = consumedSlots(unit, item).map((slot) => unit.items[slot]);
  const parts = item.from.map((id) => {
    const i = owned.indexOf(id);
    if (i >= 0) owned.splice(i, 1);
    return i >= 0 ? `<b>${itemDef(id).name}（已有）</b>` : itemDef(id).name;
  });
  return `<p class="shop-recipe">合成：${parts.join('＋')}</p>`;
}

/**
 * 買了之後會改變的屬性，例如「物攻 160 → 276」；用實際的屬性計算，百分比加成與上限都算進去，
 * 合成消耗掉的材料也扣掉
 */
function statChanges(state: GameState, unit: Unit, item: ItemDef): string {
  const used = consumedSlots(unit, item);
  const next = { ...unit, items: [...unit.items.filter((_, i) => !used.includes(i)), item.id] };
  const before = effectiveStats(unit, state);
  const after = effectiveStats(next, state);
  const rows = STAT_KEYS.filter((k) => before[k] !== after[k]).map((k) => [statName(k), before[k], after[k]] as const);
  if (before.maxEnergy !== after.maxEnergy) rows.push(['能量上限', before.maxEnergy, after.maxEnergy]);
  const regen = [energyRegenOf(unit, state), energyRegenOf(next, state)] as const;
  if (regen[0] !== regen[1]) rows.push(['每回合能量', regen[0], regen[1]]);
  return rows.map(([name, a, b]) => `<span>${name} ${a} → <b>${b}</b></span>`).join('');
}

/** 商店頁面的內容；portrait 是角色頭像的網址 */
export function shopPageHtml(state: GameState, unit: Unit, skin: Skin, portrait: string): string {
  const blocked = shopBlockReason(state, unit);
  const slotCount = state.config.itemSlots;
  const stats = effectiveStats(unit, state);
  const disabled = (reason: string | null) => (reason ? ' aria-disabled="true"' : '');

  const slots = Array.from({ length: slotCount }, (_, i) => {
    const id = unit.items[i];
    if (id === undefined) return '<li class="item-slot empty"><span class="icon-slot"></span>空欄位</li>';
    const item = itemDef(id);
    const refund = Math.floor(item.cost * state.config.itemSellRatio);
    return `
      <li class="item-slot">
        <img class="skill-icon" src="${skin.icon('item', id)}" alt="" />
        <span class="shop-slot-text"><strong>${item.name}</strong><small>${itemEffectText(item)}</small></span>
        <button type="button" class="btn" data-sell="${i}" aria-label="賣出${item.name}，得 ${refund} 金"${disabled(blocked)}>賣 +${refund}</button>
      </li>`;
  }).join('');

  const cards = allItems()
    .map((item) => {
      const price = purchasePrice(unit, item);
      const error = purchaseError(state, unit, item);
      const reason = blocked ? '目前不能買賣' : error === '金幣不足' ? `還差 ${price - unit.gold} 金` : error;
      return `
        <li class="shop-card">
          <img class="skill-icon" src="${skin.icon('item', item.id)}" alt="" />
          <div class="shop-card-text">
            <strong>${item.name}</strong>
            <p>${itemEffectText(item)}</p>
            ${recipeText(unit, item)}
            <div class="shop-change">${statChanges(state, unit, item)}</div>
          </div>
          <button type="button" class="btn btn-gold shop-buy" data-buy="${item.id}" aria-label="買${item.name}，${price} 金${reason ? `，${reason}` : ''}"${disabled(reason)}>
            <span class="shop-price">${icon('gold')}${price}</span><small>${reason ?? '購買'}</small>
          </button>
        </li>`;
    })
    .join('');

  return `
    <header class="shop-head">
      <h2 id="shop-title">商店</h2>
      <span class="shop-gold" aria-live="polite">${icon('gold')}${unit.gold} 金</span>
      <button type="button" class="btn" data-close>關閉 <kbd>Esc</kbd></button>
    </header>
    ${blocked ? `<p class="shop-blocked" role="status">${blocked}，現在只能瀏覽。</p>` : ''}
    <div class="shop-body">
      <aside class="shop-unit">
        <div class="unit-head">
          <img class="avatar" src="${portrait}" alt="" />
          <div class="unit-title"><div class="unit-name"><strong>${unit.name}</strong><span class="team-tag team-${unit.owner}">${TEAM_NAMES[unit.owner]}</span></div></div>
        </div>
        <ul class="shop-stats">${STAT_KEYS.map((k) => `<li>${icon(k)}${statName(k)}<b>${stats[k]}</b></li>`).join('')}<li>${icon('energy')}能量上限<b>${stats.maxEnergy}</b></li><li>${icon('energy')}每回合能量<b>${energyRegenOf(unit, state)}</b></li></ul>
        <h3>裝備欄 ${unit.items.length}/${slotCount}</h3>
        <ul class="item-slots">${slots}</ul>
        <p class="item-note">自己的回合在哪裡都能買賣。合成裝會用掉身上的材料，只付差額。賣出退回總價的 ${state.config.itemSellRatio * 100}%。新的防禦要到下個回合開始才會變成護盾，新的速度也是下個回合才換成移動點。</p>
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
  el.className = 'frame';
  el.setAttribute('aria-labelledby', 'shop-title');
  root.appendChild(el);
  let unit: Unit | null = null;

  const render = () => {
    if (!unit) return;
    // 重建內容會換掉有焦點的按鈕，買賣後把焦點還給同一顆
    const { buy, sell } = document.activeElement instanceof HTMLElement ? document.activeElement.dataset : {};
    const scroll = el.scrollTop;
    el.innerHTML = shopPageHtml(state, unit, skin, unitPortrait(skin, unit.owner, unitLook(unit), unit.name.charAt(0)));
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
