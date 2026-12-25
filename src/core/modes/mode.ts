// 遊戲模式介面：規則全部以訂閱事件方式插入，核心流程不寫死模式特例。

import type { GameState } from '../state';
import type { PlayerId } from '../unit';

export interface GameMode {
  id: string;
  /** 掛上此模式的事件監聽（縮圈、復活、目標生成…） */
  register(state: GameState): void;
  /** 每次狀態變化後檢查勝負；null = 尚未分出 */
  checkVictory(state: GameState): PlayerId | null;
}
