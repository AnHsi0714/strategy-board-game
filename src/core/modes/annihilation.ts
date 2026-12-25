// 殲滅戰：對方全隊陣亡即獲勝。經過 shrinkStartRound 輪後開始縮圈，
// 之後每 shrinkInterval 輪縮一圈，圈外角色每輪扣 outsideZoneDamage。

import type { GameMode } from './mode';
import type { GameState } from '../state';
import { aliveUnits } from '../state';
import type { PlayerId } from '../unit';

export const annihilationMode: GameMode = {
  id: 'annihilation',

  register(_state: GameState): void {
    // TODO(M10): 訂閱 roundEnd——計算目前安全區矩形、對圈外單位以 true damage 扣血
  },

  checkVictory(state: GameState): PlayerId | null {
    const aAlive = aliveUnits(state, 'A').length > 0;
    const bAlive = aliveUnits(state, 'B').length > 0;
    if (aAlive && !bAlive) return 'A';
    if (!aAlive && bAlive) return 'B';
    return null; // 同歸於盡的判定 TODO(M10)
  },
};
