// 速度序位制：輪開始時對所有存活單位依速度排序；輪內尚未行動的單位依「目前」速度即時重排，
// 冰雪、地形轉換造成的速度變化立刻反映在順序上。
// 佇列支援兩種操作（計畫書第 5 節）：
//   (a) 「我的回合」在任意回合中插入中斷節點（interrupt），被中斷者之後接著把回合做完
//   (b) 延遲效果掛佇列節點（scheduler.ts 以回合數計數，見該檔）

import type { GameState } from './state';
import { aliveUnits, unitById } from './state';
import type { Unit } from './unit';
import { effectiveStats, isAlive, isPlayerUnit } from './unit';
import { resetTurnShields } from './combat';
import { settleRoundEndTerrain } from './terrain/terrain';
import type { TurnContext } from './commands';

interface TurnEntry {
  unitId: string;
  /** 中斷插入的節點固定在最前，不參與速度重排 */
  pinned: boolean;
  /** 被「我的回合」中斷的回合：輪到時接續這份上下文，不重跑回合開始 */
  resume?: TurnContext;
}

export class TurnQueue {
  private currentId: string | null = null;
  /** 本輪尚未行動者（不含目前行動者） */
  private rest: TurnEntry[] = [];
  /** 本輪已行動者，依實際行動先後 */
  private acted: string[] = [];
  /** 目前行動者是接續被中斷的回合時，那份上下文 */
  private currentResume: TurnContext | null = null;
  /** 本輪開始時的排序，同一方的同速角色依此決定先後（延續上一輪的裁決結果） */
  private lastOrder: string[] = [];

  /** 排序規則：速度高者先 → 同速且分屬兩方時，單數輪藍方先、偶數輪紅方先 → 同一方同速依上一次排序 */
  private compare(state: GameState): (a: string, b: string) => number {
    const speed = (id: string) => {
      const u = unitById(state, id);
      return u ? effectiveStats(u, state).speed : Number.NEGATIVE_INFINITY;
    };
    const rank = (id: string) => {
      const i = this.lastOrder.indexOf(id);
      return i === -1 ? Number.MAX_SAFE_INTEGER : i;
    };
    // 雙方輪流取得同速先手，第一輪的藍方優勢會在下一輪還給紅方
    const first = state.round % 2 === 1 ? 'A' : 'B';
    const side = (id: string) => (unitById(state, id)?.owner === first ? 0 : 1);
    return (a, b) => speed(b) - speed(a) || side(a) - side(b) || rank(a) - rank(b);
  }

  /** 輪開始：依速度由高到低排序 */
  buildSnapshot(state: GameState): void {
    // 野怪沒有自己的回合
    const ids = aliveUnits(state)
      .filter(isPlayerUnit)
      .map((u) => u.id)
      .sort(this.compare(state));
    this.lastOrder = ids;
    this.currentResume = null;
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
    const next = this.rest.shift();
    this.currentId = next?.unitId ?? null;
    this.currentResume = next?.resume ?? null;
    return this.currentId;
  }

  /** 目前行動者若是接續被中斷的回合，回傳當時的上下文（剩餘移動點） */
  resumeContext(): TurnContext | null {
    return this.currentResume ? { ...this.currentResume } : null;
  }

  /** 本輪還沒開始行動（不含目前行動者與被中斷待續者） */
  isWaiting(unitId: string): boolean {
    return this.rest.some((e) => e.unitId === unitId && !e.resume);
  }

  /** 單位陣亡：從本輪尚未行動的順序移除（目前行動者死亡由流程層處理） */
  remove(unitId: string): void {
    this.rest = this.rest.filter((e) => e.unitId !== unitId);
  }

  /**
   * 「我的回合」：指定單位（本輪還沒行動）立刻成為目前行動者；
   * 目前行動者的回合暫停，排在它之後接續做完。巢狀中斷時後中斷者先接續
   */
  interrupt(unitId: string, suspended: TurnContext): void {
    if (!this.currentId) throw new Error('沒有正在進行的回合可中斷');
    this.rest = this.rest.filter((e) => e.unitId !== unitId);
    this.rest.unshift({ unitId: this.currentId, pinned: true, resume: { ...suspended } });
    this.currentId = unitId;
    this.currentResume = null;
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

/** 單人回合開始：技能與戰場技能 CD−1、護盾重置、能量自動回復 */
export function beginUnitTurn(state: GameState, unit: Unit): void {
  state.events.emit('beforeTurnStart', { unit }, state);
  for (const s of [...unit.skills, ...unit.stashedSkills]) {
    if (s.cd > 0) s.cd -= 1;
  }
  if (unit.fieldSkill && unit.fieldSkill.cd > 0) unit.fieldSkill.cd -= 1;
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
    // 接續被中斷的回合時，回合開始（CD、護盾、回能）已經做過
    if (!state.turnQueue.resumeContext()) beginUnitTurn(state, unitById(state, nextId)!);
  } else {
    settleRoundEndTerrain(state, state.turnQueue.actedOrder());
    state.events.emit('roundEnd', { round: state.round }, state);
    startNextRound(state);
  }
}
