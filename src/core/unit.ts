// 單位屬性、護盾、能量。effectiveStats 為所有屬性讀取的唯一入口。

import type { Pos } from './grid';
import type { GameState } from './state';
import { terrainSpeedModifier } from './terrain/snow';

export type PlayerId = 'A' | 'B';

export interface UnitStats {
  maxHp: number;
  pAtk: number;
  mAtk: number;
  pDef: number;
  mDef: number;
  /** 十位數＝每回合步數（speed 30 → 3.0 移動點）；個位數作為同速裁決 */
  speed: number;
  atkRange: number; // 0–6，0 = 無法攻擊
  vision: number;   // 0–6，0 = 無法看見周圍
  maxEnergy: number;
}

export interface StatusInstance {
  id: string;
  /** 剩餘輪數；-1 = 永久 */
  duration: number;
  data?: Record<string, unknown>;
}

export interface SkillInstance {
  skillId: string;
  cd: number;
  chargesLeft?: number;
}

export interface Unit {
  id: string;
  owner: PlayerId;
  name: string;
  race: string;
  /** 角色模板 id（units.json），供渲染層挑選職業圖示 */
  classId?: string;
  /** 基礎值（不變）；最終屬性一律經 effectiveStats 計算 */
  base: UnitStats;
  pos: Pos;
  hp: number;
  energy: number;
  /** 每回合重置的護盾池（見 combat.resetTurnShields） */
  pShield: number;
  mShield: number;
  statuses: StatusInstance[];
  skills: SkillInstance[];
  passiveIds: string[];
  gold: number; // 金幣歸屬方式為開放問題（計畫書第 9 節），暫記在單位上
  items: string[];
  drownCount: number;
  carryingObjective?: boolean;
  /** 搶奪攻防戰：死亡後於此輪數復活；undefined = 存活或永久死亡 */
  deadUntilRound?: number;
}

let unitSeq = 0;

export function createUnit(
  params: Pick<Unit, 'owner' | 'name' | 'race' | 'base' | 'pos'> & Partial<Pick<Unit, 'id' | 'skills' | 'passiveIds' | 'classId'>>,
): Unit {
  return {
    id: params.id ?? `u${++unitSeq}`,
    owner: params.owner,
    name: params.name,
    race: params.race,
    classId: params.classId,
    base: { ...params.base },
    pos: { ...params.pos },
    hp: params.base.maxHp,
    energy: params.base.maxEnergy,
    pShield: 0,
    mShield: 0,
    statuses: [],
    skills: params.skills ?? [],
    passiveIds: params.passiveIds ?? [],
    gold: 0,
    items: [],
    drownCount: 0,
  };
}

export function isAlive(u: Unit): boolean {
  return u.hp > 0;
}

/**
 * 最終屬性 = base → 裝備 → 被動 → 狀態 → 地形，疊加順序固定。
 * TODO(M8): 裝備 modifiers 疊加
 * TODO(M7): 被動技屬性修正
 * TODO(M7): 狀態（buff/debuff）修正
 * 地形修正：冰 +10 速度、雪 −10/−20/−30（依站立格）。TODO(M10): 搬運目標 −10
 */
export function effectiveStats(u: Unit, state: GameState): UnitStats {
  const s = { ...u.base };
  s.speed = Math.max(0, s.speed + terrainSpeedModifier(state, u.pos));
  return s;
}

/** 每回合移動點數（浮點）：speed / 10 */
export function movePoints(u: Unit, state: GameState): number {
  return effectiveStats(u, state).speed / 10;
}
