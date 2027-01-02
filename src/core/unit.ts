// 單位屬性、護盾、能量。effectiveStats 為所有屬性讀取的唯一入口。

import type { Dir, Pos } from './grid';
import type { GameState } from './state';
import { carriedFlag, tileAt } from './state';
import { terrainSpeedModifier } from './terrain/snow';
import { standHeight } from './terrain/terrain';
import type { LeaderEffectDef, StatModifiers } from './skills/defs';
import { traitsOf } from './skills/traits';
import { visibleEnemies } from './vision';
import type { FieldSkillState } from './fieldSkills';
import { itemDef } from './items';

export type PlayerId = 'A' | 'B';
/** 單位所屬陣營：玩家之一，或中立野怪 */
export type Side = PlayerId | 'neutral';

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
  /** 剩餘輪數（狀態定義有 tick 時為持有者的回合數）；-1 = 永久 */
  duration: number;
  /** 可疊加狀態的層數；省略 = 1 */
  stacks?: number;
  /** 施加者（持續傷害的擊殺歸屬） */
  sourceId?: string;
  /** 階段狀態（見 StatusDef.stages）已走過幾個階段 */
  stage?: number;
}

export interface SkillInstance {
  skillId: string;
  cd: number;
  chargesLeft?: number;
}

export interface Unit {
  id: string;
  owner: Side;
  name: string;
  /** 所屬種族（可多個：各自計入陣容、各自套用陣容效果） */
  races: string[];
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
  /** 被型態狀態換下、暫時不能用的技能（見 StatusDef.replacesSkills） */
  stashedSkills: SkillInstance[];
  passiveIds: string[];
  /** 已分析出的敵人弱點方位：敵人 id → 方位（見 TraitDef.analyzesWeakPoints） */
  weakPoints: Record<string, Dir[]>;
  /** 普攻消耗的能量 */
  attackCost: number;
  /** 每回合回復的能量；省略＝config.energyRegenPerTurn */
  energyRegen?: number;
  /** 擔任隊長時的光環（見 GameState.leaders） */
  leaderEffect?: LeaderEffectDef;
  /** 上次同步時的生命上限，用來算出上限的變化量（見 syncMaxHp） */
  syncedMaxHp: number;
  /** 金幣為角色個人持有，只能買給自己（計畫書 3.10） */
  gold: number;
  /** 已購裝備 id（items.json），上限 config.itemSlots */
  items: string[];
  /** 配備的戰場技能（見 fieldSkills.ts） */
  fieldSkill?: FieldSkillState;
  /** 上次被戰場技能「治癒」的輪次（不論誰施放），用來判定減半 */
  lastFieldHealRound?: number;
  /** 整場永久的屬性加成（如戰場技能「斬殺」成功），陣亡復活後仍保留 */
  permanentModifiers: StatModifiers[];
  /** 中立野怪才有：定義 id 與排定的重生輪（見 creeps.ts） */
  creep?: { defId: string; respawnAtRoundEnd?: number };
  drownCount: number;
  /** 開局位置（復活點） */
  spawnPos: Pos;
  /** 已排定的復活：於此輪結束時復活（見 PassiveSkillDef.reviveOnDeath） */
  pendingRevive?: { atRoundEnd: number; skillId: string };
  /** 搶奪攻防戰：死亡後於此輪結束時復活；undefined = 存活或永久死亡 */
  deadUntilRound?: number;
  /** 搶奪攻防戰：剛復活、本回合還沒行動或移動前，可在己方部署區改選位置（見 relocate 指令） */
  canRelocate?: boolean;
}

let unitSeq = 0;

export function createUnit(
  params: Pick<Unit, 'owner' | 'name' | 'races' | 'base' | 'pos'> &
    Partial<Pick<Unit, 'id' | 'skills' | 'passiveIds' | 'classId' | 'attackCost' | 'energyRegen' | 'leaderEffect' | 'creep' | 'fieldSkill'>> & {
      /** 開局能量；省略＝能量上限 */
      initialEnergy?: number;
    },
): Unit {
  return {
    id: params.id ?? `u${++unitSeq}`,
    owner: params.owner,
    name: params.name,
    races: [...params.races],
    classId: params.classId,
    base: { ...params.base },
    pos: { ...params.pos },
    spawnPos: { ...params.pos },
    hp: params.base.maxHp,
    energy: Math.min(params.initialEnergy ?? params.base.maxEnergy, params.base.maxEnergy),
    pShield: 0,
    mShield: 0,
    statuses: [],
    skills: params.skills ?? [],
    stashedSkills: [],
    passiveIds: params.passiveIds ?? [],
    weakPoints: {},
    attackCost: params.attackCost ?? 0,
    energyRegen: params.energyRegen,
    leaderEffect: params.leaderEffect,
    syncedMaxHp: params.base.maxHp,
    gold: 0,
    items: [],
    permanentModifiers: [],
    drownCount: 0,
    creep: params.creep,
    fieldSkill: params.fieldSkill,
  };
}

/** 施放者、行動者等必定是玩家角色的場合取其陣營；中立野怪沒有玩家視角，傳進來就是程式錯誤 */
export function playerOwner(u: Unit): PlayerId {
  if (u.owner === 'neutral') throw new Error(`中立野怪沒有玩家陣營：${u.id}`);
  return u.owner;
}

/** 玩家陣營的角色（不含中立野怪） */
export function isPlayerUnit(u: Unit): u is Unit & { owner: PlayerId } {
  return u.owner !== 'neutral';
}

export function isAlive(u: Unit): boolean {
  return u.hp > 0;
}

/** 是否有任何回合護盾 */
export function hasShield(u: Unit): boolean {
  return u.pShield > 0 || u.mShield > 0;
}

/**
 * 最終屬性 = base → 裝備 → 被動 → 狀態 → 地形，疊加順序固定。
 * 裝備、被動（含種族陣容、隊長光環）與狀態的修正由 traitsOf 依序提供。
 * 地形修正：冰 +10 速度、雪 −10/−20/−30（依站立格）；搬運旗子再加 carrierSpeedPenalty。
 */
/** 速度或移動點數的一項修正來源（HUD 顯示移動點的算法用） */
export interface MoveFactor {
  label: string;
  /** 例如「+10」「−20%」 */
  amount: string;
}

const signed = (n: number) => (n >= 0 ? `+${n}` : `−${-n}`);

/** speedFactors：傳入時把速度的每一項修正記錄進去，和實際計算共用同一段程式，顯示才不會和規則脫節 */
export function effectiveStats(
  u: Unit,
  state: GameState,
  opts: { forVision?: boolean; speedFactors?: MoveFactor[] } = {},
): UnitStats {
  const factors = opts.speedFactors;
  const s = { ...u.base };
  const apply = (m: StatModifiers, times: number) => {
    s.maxHp += (m.maxHp ?? 0) * times;
    s.pAtk += (m.pAtk ?? 0) * times;
    s.mAtk += (m.mAtk ?? 0) * times;
    s.pDef += (m.pDef ?? 0) * times;
    s.mDef += (m.mDef ?? 0) * times;
    s.speed += (m.speed ?? 0) * times;
    s.atkRange += (m.atkRange ?? 0) * times;
    s.vision += (m.vision ?? 0) * times;
  };
  let enemiesInSight: number | undefined;
  const pct: Partial<Record<keyof StatModifiers, number>> = {};
  for (const { trait, stacks, label } of traitsOf(state, u)) {
    if (trait.modifiers) apply(trait.modifiers, stacks);
    if (trait.modifiers?.speed) factors?.push({ label, amount: signed(trait.modifiers.speed * stacks) });
    for (const [k, v] of Object.entries(trait.modifiersPct ?? {}) as [keyof StatModifiers, number][]) {
      pct[k] = (pct[k] ?? 0) + v * stacks;
      if (k === 'speed' && v) factors?.push({ label, amount: `${signed(v * stacks)}%` });
    }
    // 視野計算本身要用到這裡的視野值，略過才不會無限遞迴
    if (trait.perVisibleEnemy && !opts.forVision) {
      enemiesInSight ??= visibleEnemies(state, u).length;
      apply(trait.perVisibleEnemy, enemiesInSight * stacks);
      const per = trait.perVisibleEnemy.speed;
      if (per && enemiesInSight) factors?.push({ label: `${label}（視野內 ${enemiesInSight} 名敵人）`, amount: signed(per * enemiesInSight * stacks) });
    }
  }
  for (const [k, v] of Object.entries(pct) as [keyof StatModifiers, number][]) s[k] = Math.round(s[k] * (1 + v / 100));
  const terrain = terrainSpeedModifier(state, u.pos);
  s.speed += terrain;
  if (terrain) {
    // 會改速度的地形只有冰與雪
    const tile = tileAt(state, u.pos);
    factors?.push({ label: tile.terrainId === 'snow' ? `積雪 ${tile.snowLevel ?? 1} 級` : '冰面', amount: signed(terrain) });
  }
  if (carriedFlag(state, u)) {
    s.speed += state.config.carrierSpeedPenalty;
    factors?.push({ label: '搬運旗子', amount: signed(state.config.carrierSpeedPenalty) });
  }

  // 站在高處看得更遠；視野 0（看不見）的單位不因高度恢復視野
  if (s.vision > 0) s.vision += standHeight(tileAt(state, u.pos));
  for (const id of u.items) s.maxEnergy += itemDef(id).maxEnergy ?? 0;

  s.maxHp = Math.max(1, s.maxHp);
  s.pAtk = Math.max(0, s.pAtk);
  s.mAtk = Math.max(0, s.mAtk);
  s.pDef = Math.max(0, s.pDef);
  s.mDef = Math.max(0, s.mDef);
  s.speed = Math.max(0, s.speed);
  s.atkRange = clampRadius(s.atkRange);
  s.vision = clampRadius(s.vision);
  return s;
}

/** 每回合開始回復的能量：角色本身的回復量（沒設定就用全域預設）加上裝備的回能 */
export function energyRegenOf(u: Unit, state: GameState): number {
  return (u.energyRegen ?? state.config.energyRegenPerTurn) + u.items.reduce((sum, id) => sum + (itemDef(id).energyRegen ?? 0), 0);
}

/** 能量上限變少（賣掉加能量上限的裝備）時，截掉超出的能量 */
export function clampEnergy(state: GameState, u: Unit): void {
  u.energy = Math.min(u.energy, effectiveStats(u, state).maxEnergy);
}

/** 生命上限改變後調整目前生命：上限增加時同量增加，減少時只截掉超出的部分 */
export function syncMaxHp(state: GameState, unit: Unit): void {
  if (!isAlive(unit)) return;
  const { maxHp } = effectiveStats(unit, state);
  unit.hp = Math.min(maxHp, unit.hp + Math.max(0, maxHp - unit.syncedMaxHp));
  unit.syncedMaxHp = maxHp;
}

/** 攻擊範圍與視野的上限（計畫書 3.1） */
const MAX_RADIUS = 6;

function clampRadius(v: number): number {
  return Math.max(0, Math.min(MAX_RADIUS, v));
}

/** 每回合移動點數（浮點）：speed / 10，再套用移動點數的百分比修正 */
export function movePoints(u: Unit, state: GameState): number {
  return moveBreakdown(u, state).points;
}

/** 移動點數與它的算法：最終速度、移動點百分比修正、各項速度與移動點修正的來源 */
export function moveBreakdown(u: Unit, state: GameState): { speed: number; pct: number; points: number; factors: MoveFactor[] } {
  const factors: MoveFactor[] = [];
  const speed = effectiveStats(u, state, { speedFactors: factors }).speed;
  let pct = 0;
  for (const { trait, stacks, label } of traitsOf(state, u)) {
    if (!trait.movePointsPct) continue;
    pct += trait.movePointsPct * stacks;
    factors.push({ label, amount: `移動點 ${signed(trait.movePointsPct * stacks)}%` });
  }
  return { speed, pct, points: Math.max(0, (speed / 10) * (1 + pct / 100)), factors };
}
