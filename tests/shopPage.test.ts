import { describe, expect, it } from 'vitest';
import type { Skin } from '../src/render/skin';
import { startNextRound } from '../src/core/turnOrder';
import { shopPageHtml } from '../src/ui/shop';
import { makeState, makeUnit } from './helpers';

const skin: Skin = { ground: () => null, prop: () => null, texture: () => null, portrait: () => null, avatar: () => null, icon: () => '', ui: () => null };

function setup(x: number, gold: number) {
  const unit = makeUnit('A', { x, y: 0 }, { speed: 90, pAtk: 160 });
  const state = makeState(['.......'], [unit, makeUnit('B', { x: 6, y: 0 })]);
  unit.gold = gold;
  startNextRound(state);
  return { unit, html: () => shopPageHtml(state, unit, skin, '') };
}
const buyButton = (html: string, id: string) => new RegExp(`<button[^>]*data-buy="${id}"[^>]*>`).exec(html)?.[0] ?? '';

describe('商店頁面', () => {
  it('買得起的可以買、買不起的寫出還差多少，並列出買了之後的屬性', () => {
    const { html } = setup(0, 120);
    expect(buyButton(html(), 'mail')).not.toContain('aria-disabled');
    expect(buyButton(html(), 'sword')).toContain('aria-disabled');
    expect(html()).toContain('還差 30 金');
    expect(html()).toContain('物攻 160 → <b>260</b>');
  });

  it('離開部署區照樣能買賣', () => {
    const { unit, html } = setup(3, 999);
    unit.items = ['sword'];
    expect(buyButton(html(), 'mail')).not.toContain('aria-disabled');
    expect(/<button[^>]*data-sell="0"[^>]*>/.exec(html())?.[0]).not.toContain('aria-disabled');
  });

  it('合成裝列出材料、標出身上已有的，價格只算差額，屬性變化扣掉消耗的材料', () => {
    const { unit, html } = setup(0, 0);
    unit.items = ['sword'];
    expect(html()).toContain('合成：<b>鐵劍（已有）</b>＋生命寶石');
    expect(buyButton(html(), 'giantSword')).toContain('買巨人之劍，280 金');
    // 鐵劍 +100 換成巨人之劍 +180
    expect(html()).toContain('物攻 260 → <b>340</b>');
  });

  it('裝備欄滿了不能再買，仍可賣出', () => {
    const { unit, html } = setup(0, 999);
    unit.items = ['sword', 'sword', 'mail'];
    expect(html()).toContain('裝備欄已滿');
    expect(buyButton(html(), 'boots')).toContain('aria-disabled');
    expect(/<button[^>]*data-sell="2"[^>]*>/.exec(html())?.[0]).not.toContain('aria-disabled');
  });
});
