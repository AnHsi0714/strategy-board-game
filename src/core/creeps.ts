// 中立野怪：屬性、重生、擊殺賞金。配置寫在地圖檔 creepSpawns。（計畫書 3.10）

import type { GameState } from './state';

export interface CreepDef {
  id: string;
  name: string;
  maxHp: number;
  pDef: number;
  mDef: number;
  bounty: number; // 擊殺賞金（預設 config.creepBounty）
  respawnRounds: number;
  // 預設細節：不主動攻擊、計入風場遮蔽（計畫書 3.10）
}

/**
 * TODO(M8): 依地圖 creepSpawns 生成野怪（以中立 owner 的 Unit 或獨立實體表示——
 * 傾向獨立實體＋計入佔位與風場遮蔽）、訂閱 unitKilled 發賞金、roundEnd 計數重生。
 */
export function registerCreeps(_state: GameState): void {}
