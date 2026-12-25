// 延遲效果排程器：「經過 N 個角色回合後執行」的操作（傳送落地、N 回合後的狀態等）。
// 每個單位回合結束時 tick 一次；到期時觸發 onExpire（執行前由效果自行重新驗證
// 目標格是否仍可站立，失敗處理見計畫書開放問題）。

import type { GameState } from './state';

export interface DelayedAction {
  id: string;
  /** 剩餘角色回合數 */
  remainingTurns: number;
  onExpire: (state: GameState) => void;
}

export class Scheduler {
  private queue: DelayedAction[] = [];
  private seq = 0;

  schedule(turns: number, onExpire: (state: GameState) => void): string {
    const id = `d${++this.seq}`;
    this.queue.push({ id, remainingTurns: turns, onExpire });
    return id;
  }

  cancel(id: string): void {
    this.queue = this.queue.filter((a) => a.id !== id);
  }

  /** 每個單位回合結束呼叫一次 */
  tick(state: GameState): void {
    const expired: DelayedAction[] = [];
    for (const a of this.queue) {
      a.remainingTurns -= 1;
      if (a.remainingTurns <= 0) expired.push(a);
    }
    this.queue = this.queue.filter((a) => a.remainingTurns > 0);
    for (const a of expired) a.onExpire(state);
  }

  pending(): readonly DelayedAction[] {
    return this.queue;
  }
}
