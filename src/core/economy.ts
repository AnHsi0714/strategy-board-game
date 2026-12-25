// 經濟：金幣獲得一律走 awardGold 發出 goldEarned 事件（記錄來源與輪次），
// 「發大財」倍率、賞金加成等修改全部掛在事件層。

import type { GoldSource } from './events';
import type { GameState } from './state';
import type { Unit } from './unit';

export function awardGold(state: GameState, unit: Unit, amount: number, source: GoldSource): void {
  const ev = { unit, amount, source, round: state.round };
  // 監聽者（如發大財）可在事件中修改 amount
  state.events.emit('goldEarned', ev, state);
  unit.gold += ev.amount;
}

/** 擊殺賞金：訂閱 unitKilled，擊殺敵方角色得 config.killBounty */
export function registerBountyListeners(state: GameState): void {
  state.events.on('unitKilled', ({ unit, killer }, s) => {
    if (killer && killer.owner !== unit.owner) {
      awardGold(s, killer, s.config.killBounty, 'kill');
    }
  });
}

// TODO(M8): 裝備購買（buyItem：時機限制——部署階段/隨時/死亡等待中；欄位上限 itemSlots）
// TODO(M8): 裝備加成接入 effectiveStats
