// 速度序位制：輪開始時對所有存活單位排序並「快照」，本輪內順序不變。
// 佇列為可拆接的鏈結串列，支援三種操作（計畫書第 5 節）：
//   (a) 「頂上」修改下一輪快照的排序（pendingPromotions）
//   (b) 「時空干涉」在任意回合中插入中斷節點（insertBeforeCurrent 系列，TODO M9）
//   (c) 延遲效果掛佇列節點（scheduler.ts 以回合數計數，見該檔）

import type { GameState } from './state';
import { aliveUnits, unitById } from './state';
import type { Unit } from './unit';
import { effectiveStats, isAlive } from './unit';
import { resetTurnShields } from './combat';
import { settleRoundEndTerrain } from './terrain/terrain';

interface TurnNode {
  unitId: string;
  next: TurnNode | null;
}

export class TurnQueue {
  private head: TurnNode | null = null;
  private current: TurnNode | null = null;
  /** 「頂上」：下一輪快照時提前至最前的單位（暫定，細節見計畫書開放問題） */
  pendingPromotions: string[] = [];
  /** 上一輪的排序，同速時作為先後裁決依據 */
  private lastOrder: string[] = [];

  /** 輪開始：依速度由高到低排序並快照。同速以速度小數、再以上一輪順序裁決。 */
  buildSnapshot(state: GameState): void {
    const units = aliveUnits(state);
    const speedOf = (u: Unit) => effectiveStats(u, state).speed;
    const lastIndex = (u: Unit) => {
      const i = this.lastOrder.indexOf(u.id);
      return i === -1 ? Number.MAX_SAFE_INTEGER : i;
    };
    const sorted = [...units].sort((a, b) => {
      const d = speedOf(b) - speedOf(a);
      if (d !== 0) return d;
      return lastIndex(a) - lastIndex(b);
      // TODO: 完全同速且無上輪紀錄時的裁決規則（計畫書 3.2）待確認
    });

    // 「頂上」的單位提前至最前（保持彼此原相對順序）
    for (const id of [...this.pendingPromotions].reverse()) {
      const i = sorted.findIndex((u) => u.id === id);
      if (i > 0) sorted.unshift(sorted.splice(i, 1)[0]);
    }
    this.pendingPromotions = [];

    this.head = null;
    let tail: TurnNode | null = null;
    for (const u of sorted) {
      const node: TurnNode = { unitId: u.id, next: null };
      if (tail) tail.next = node;
      else this.head = node;
      tail = node;
    }
    this.current = this.head;
    this.lastOrder = sorted.map((u) => u.id);
  }

  currentUnitId(): string | null {
    return this.current?.unitId ?? null;
  }

  /** 前進到下一個節點；本輪耗盡回傳 null */
  advance(): string | null {
    this.current = this.current?.next ?? null;
    return this.currentUnitId();
  }

  /** 單位陣亡：從本輪剩餘順序移除（已行動過的節點不受影響） */
  remove(unitId: string): void {
    // 目前節點正在行動中不移除（死亡於自身回合時由流程層處理）
    let prev: TurnNode | null = null;
    let node = this.current;
    while (node) {
      if (node.unitId === unitId && node !== this.current) {
        if (prev) prev.next = node.next;
        node = node.next;
        continue;
      }
      prev = node;
      node = node.next;
    }
  }

  /**
   * 「時空干涉」：把指定單位的回合節點插入目前行動者之後（中斷完成後恢復原回合）。
   * TODO(M9): 與輸入等待點的中斷請求檢查整合。
   */
  insertAfterCurrent(unitId: string): void {
    if (!this.current) return;
    const node: TurnNode = { unitId, next: this.current.next };
    this.current.next = node;
  }

  /** 本輪快照的完整順序（不受行動進度影響），供輪末結算排序 */
  roundOrder(): string[] {
    return [...this.lastOrder];
  }

  /** 本輪剩餘順序（含目前行動者），供 UI 順序條顯示 */
  toArray(): string[] {
    const out: string[] = [];
    let node = this.current;
    while (node) {
      out.push(node.unitId);
      node = node.next;
    }
    return out;
  }
}

// ── 回合流程 ──────────────────────────────────────

/** 開始新的一輪：round+1 → 排序快照 → roundStart → 第一個單位回合開始 */
export function startNextRound(state: GameState): void {
  state.round += 1;
  state.turnQueue.buildSnapshot(state);
  state.events.emit('roundStart', { round: state.round }, state);
  const first = state.turnQueue.currentUnitId();
  if (first) beginUnitTurn(state, unitById(state, first)!);
}

/** 單人回合開始：技能 CD−1、護盾重置、能量自動回復 */
export function beginUnitTurn(state: GameState, unit: Unit): void {
  for (const s of unit.skills) {
    if (s.cd > 0) s.cd -= 1;
  }
  resetTurnShields(state, unit);
  const stats = effectiveStats(unit, state);
  unit.energy = Math.min(stats.maxEnergy, unit.energy + state.config.energyRegenPerTurn);
  state.events.emit('unitTurnStart', { unit }, state);
}

/**
 * 單人回合結束：前進佇列；佇列耗盡則整輪結束：
 * 地形結算（落水／吹動）→ roundEnd（全場結算）→ 開啟下一輪。
 */
export function endUnitTurn(state: GameState): void {
  const currentId = state.turnQueue.currentUnitId();
  if (currentId) {
    const unit = unitById(state, currentId)!;
    state.events.emit('unitTurnEnd', { unit }, state);
    state.scheduler.tick(state);
  }
  let nextId = state.turnQueue.advance();
  // 跳過在本輪中陣亡但仍殘留於佇列的單位
  while (nextId) {
    const u = unitById(state, nextId);
    if (u && isAlive(u)) break;
    nextId = state.turnQueue.advance();
  }
  if (nextId) {
    beginUnitTurn(state, unitById(state, nextId)!);
  } else {
    settleRoundEndTerrain(state, state.turnQueue.roundOrder());
    state.events.emit('roundEnd', { round: state.round }, state);
    startNextRound(state);
  }
}
