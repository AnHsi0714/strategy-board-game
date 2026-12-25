// 被動技：訂閱事件 → 條件 → 效果。每角色 1 個固定被動；
// 種族連容效果、裝備附帶被動也走同一套機制。（計畫書 3.5）

import type { GameEventName } from '../events';
import type { GameState } from '../state';
import type { EffectDef } from './effects';

export interface TriggerDef {
  event: GameEventName;
  /** 條件識別字＋參數，由 condition registry 解讀。TODO(M7) 定義條件詞彙表 */
  condition?: { id: string; params?: Record<string, unknown> };
  effects: EffectDef[];
}

export interface PassiveDef {
  id: string;
  name: string;
  trigger: TriggerDef;
}

/**
 * TODO(M7): 載入被動定義、為每個持有單位訂閱對應事件、
 * 條件判定後以 applyEffect 執行；單位陣亡時解除訂閱。
 */
export function registerPassives(_state: GameState): void {}
