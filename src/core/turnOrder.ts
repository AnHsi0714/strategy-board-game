// 速度序位制：輪開始時對所有存活單位依速度排序；輪內尚未行動的單位依「目前」速度即時重排，
// 冰雪、地形轉換造成的速度變化立刻反映在順序上。
// 佇列支援三種操作（計畫書第 5 節）：
//   (a) 「頂上」：下一輪排在最前（pendingPromotions）
//   (b) 「時空干涉」在任意回合中插入中斷節點（insertAfterCurrent，TODO M9）
//   (c) 延遲效果掛佇列節點（scheduler.ts 以回合數計數，見該檔）

import type { GameState } from './state';
import { aliveUnits, unitById } from './state';
import type { Unit } from './unit';
import { effectiveStats, isAlive, isPlayerUnit } from './unit';
import { resetTurnShields } from './combat';
import { settleRoundEndTerrain } from './terrain/terrain';

interface TurnEntry {
  unitId: string;
  /** 中斷插入的節點固定在最前，不參與速度重排 */
  pinned: boolean;
}

export class TurnQueue {
  private currentId: string | null = null;
  /** 本輪尚未行動者（不含目前行動者） */
  private rest: TurnEntry[] = [];
  /** 本輪已行動者，依實際行動先後 */
  private acted: string[] = [];
  /** 「頂上」：下一輪快照時提前至最前的單位（暫定，細節見計畫書開放問題） */
  pendingPromotions: string[] = [];
  private promoted = new Set<string>();
  /** 本輪開始時的排序，同速時作為先後裁決依據（延續上一輪的裁決結果） */
  private lastOrder: string[] = [];

  /** 排序規則：「頂上」優先 → 速度高者先 → 同速依上一次排序 */
  private compare(state: GameState): (a: string, b: string) => number {
    const speed = (id: string) => {
      const u = unitById(state, id);
      return u ? effectiveStats(u, state).speed : Number.NEGATIVE_INFINITY;
    };
    const rank = (id: string) => {
      const i = this.lastOrder.indexOf(id);
      return i === -1 ? Number.MAX_SAFE_INTEGER : i;
    };
    return (a, b) =>
      Number(this.promoted.has(b)) - Number(this.promoted.has(a)) || speed(b) - speed(a) || rank(a) - rank(b);
    // TODO: 完全同速且無上輪紀錄時的裁決規則（計畫書 3.2）待確認
  }

  /** 輪開始：依速度由高到低排序 */
  buildSnapshot(state: GameState): void {
    this.promoted = new Set(this.pendingPromotions);
    this.pendingPromotions = [];
    // 野怪沒有自己的回合
    const ids = aliveUnits(state)
      .filter(isPlayerUnit)
      .map((u) => u.id)
      .sort(this.compare(state));
    this.lastOrder = ids;
    this.currentId = ids[0] ?? null;
    this.rest = ids.slice(1).map((unitId) => ({ unitId, pinned: false }));
    this.acted = [];
  }

  /** 尚未行動者依目前速度排好的順序；中斷節點維持在最前 */
  private sortedRest(state: GameState): TurnEntry[] {
    const firstFree = this.rest.findIndex((e) => !e.pinned);
    if (firstFree === -1) return [...this.rest];
    const pinned = this.rest.slice(0, firstFree);
    const cmp = this.compare(state);
    const free = this.rest.slice(firstFree).sort((a, b) => cmp(a.unitId, b.unitId));
    return [...pinned, ...free];
  }

  currentUnitId(): string | null {
    return this.currentId;
  }

  /** 前進到下一個單位（取當下速度最高者）；本輪耗盡回傳 null */
  advance(state: GameState): string | null {
    if (this.currentId) this.acted.push(this.currentId);
    this.rest = this.sortedRest(state);
    this.currentId = this.rest.shift()?.unitId ?? null;
    return this.currentId;
  }

  /** 單位陣亡：從本輪尚未行動的順序移除（目前行動者死亡由流程層處理） */
  remove(unitId: string): void {
    this.rest = this.rest.filter((e) => e.unitId !== unitId);
  }

  /**
   * 「時空干涉」：把指定單位的回合插入目前行動者之後（中斷完成後恢復原回合）。
   * TODO(M9): 與輸入等待點的中斷請求檢查整合。
   */
  insertAfterCurrent(unitId: string): void {
    if (!this.currentId) return;
    this.rest.unshift({ unitId, pinned: true });
  }

  /** 本輪實際行動順序（已行動者＋目前行動者），供輪末結算排序 */
  actedOrder(): string[] {
    return this.currentId ? [...this.acted, this.currentId] : [...this.acted];
  }

  /** 本輪剩餘順序（含目前行動者），依目前速度排序，供 UI 順序條顯示 */
  toArray(state: GameState): string[] {
    const rest = this.sortedRest(state).map((e) => e.unitId);
    return this.currentId ? [this.currentId, ...rest] : rest;
  }
}

// ── 回合流程 ──────────────────────────────────────

/** 開始新的一輪：round+1 → 依速度排序 → roundStart → 第一個單位回合開始 */
export function startNextRound(state: GameState): void {
  state.round += 1;
  state.turnQueue.buildSnapshot(state);
  state.events.emit('roundStart', { round: state.round }, state);
  const first = state.turnQueue.currentUnitId();
  if (first) beginUnitTurn(state, unitById(state, first)!);
}

/** 單人回合開始：技能 CD−1、護盾重置、能量自動回復 */
export function beginUnitTurn(state: GameState, unit: Unit): void {
  state.events.emit('beforeTurnStart', { unit }, state);
  for (const s of [...unit.skills, ...unit.stashedSkills]) {
    if (s.cd > 0) s.cd -= 1;
  }
  resetTurnShields(state, unit);
  const stats = effectiveStats(unit, state);
  unit.energy = Math.min(stats.maxEnergy, unit.energy + (unit.energyRegen ?? state.config.energyRegenPerTurn));
  state.events.emit('unitTurnStart', { unit }, state);
  // 回合開始的觸發效果可能致死，輪到死者會卡住流程
  if (!isAlive(unit)) endUnitTurn(state);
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
  let nextId = state.turnQueue.advance(state);
  // 跳過在本輪中陣亡但仍殘留於佇列的單位
  while (nextId) {
    const u = unitById(state, nextId);
    if (u && isAlive(u)) break;
    nextId = state.turnQueue.advance(state);
  }
  if (nextId) {
    beginUnitTurn(state, unitById(state, nextId)!);
  } else {
    settleRoundEndTerrain(state, state.turnQueue.actedOrder());
    state.events.emit('roundEnd', { round: state.round }, state);
    startNextRound(state);
  }
}
