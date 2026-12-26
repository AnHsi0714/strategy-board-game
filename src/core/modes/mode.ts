// 遊戲模式介面：規則全部以訂閱事件方式插入，核心流程不寫死模式特例。

import type { GameState } from '../state';
import type { PlayerId } from '../unit';
import { aliveUnits } from '../state';

export interface Victory {
  winner: PlayerId | 'draw';
  /** 勝負原因，供勝利畫面顯示 */
  reason: string;
}

export interface GameMode {
  id: GameState['modeId'];
  /** 掛上此模式的事件監聽（縮圈、復活、目標生成…）；需在第一輪開始前呼叫 */
  register(state: GameState): void;
  /** 每次狀態變化後檢查勝負；null = 尚未分出 */
  checkVictory(state: GameState): Victory | null;
}

/**
 * 全滅判定：一方已無存活角色（且 canReturn 判定沒有人會回到場上）就輸；雙方同時全滅為平手。
 * 野怪不算任何一方
 */
export function eliminationVictory(state: GameState, canReturn: (side: PlayerId) => boolean = () => false): Victory | null {
  const out = (side: PlayerId) => aliveUnits(state, side).length === 0 && !canReturn(side);
  const aOut = out('A');
  const bOut = out('B');
  if (aOut && bOut) return { winner: 'draw', reason: '雙方同歸於盡' };
  if (bOut) return { winner: 'A', reason: '對方全軍覆沒' };
  if (aOut) return { winner: 'B', reason: '對方全軍覆沒' };
  return null;
}
