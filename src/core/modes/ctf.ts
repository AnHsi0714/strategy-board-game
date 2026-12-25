// 搶奪攻防戰：將目標物搬回己方回合區即獲勝。
// 搬運懲罰：速度 −carrierSpeedPenalty、每步 +carrierStepExtraCost、
// 技能能量 ×carrierEnergyCostMult；除死亡外不可放棄目標；
// 角色死亡後每 respawnRounds 輪於己方部署區自選位置復活。

import type { GameMode } from './mode';
import type { GameState } from '../state';
import type { PlayerId } from '../unit';

export const ctfMode: GameMode = {
  id: 'ctf',

  register(_state: GameState): void {
    // TODO(M10): 目標物生成（objectiveSpawns 隨機/固定，開放問題）、
    //            拾取/掉落、搬運懲罰接入 effectiveStats 與 stepCost、
    //            死亡復活排程（deadUntilRound + roundStart 檢查）、
    //            目標被奪走時對另一方的提示（穿透迷霧）
  },

  checkVictory(_state: GameState): PlayerId | null {
    // TODO(M10): 搬運者位於己方部署區 → 該方獲勝
    return null;
  },
};
