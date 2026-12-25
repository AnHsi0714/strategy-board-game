// 技能、被動、狀態的資料型別與註冊表。只依賴 JSON 與型別，任何核心模組都能引用而不產生循環。

import skillsJson from '../../data/skills.json';
import statusesJson from '../../data/statuses.json';
import type { DamageKind } from '../events';
import type { SkillInstance, UnitStats } from '../unit';
import type { EffectDef } from './effects';

/** 能量上限不開放修正：加成消失時如何處理溢出的目前值，規則尚未定義 */
export type StatModifiers = Partial<Omit<UnitStats, 'maxEnergy'>>;

/** 條件全部成立才生效；以持有者為準 */
export interface ConditionDef {
  /** 生命百分比低於此值 */
  hpBelowPct?: number;
  /** 站在其中一種地形上 */
  onTerrain?: string[];
  /** 與對方（傷害的另一方、被擊殺者）的距離至少為此值 */
  minDistance?: number;
  /** 隱身中 */
  stealthed?: boolean;
  /** 身上有此狀態 */
  hasStatus?: string;
  /** 身上沒有此狀態（用狀態當作冷卻計時） */
  lacksStatus?: string;
  /** 對方（傷害的另一方）目前有任何護盾（回合護盾或特殊護盾） */
  otherShielded?: boolean;
  /** 站在自己分析出的對方弱點方位上（見 TraitDef.analyzesWeakPoints） */
  atWeakPoint?: boolean;
  /** 身上有此階段狀態（見 StatusDef.stages），且還沒走完所有階段 */
  canAdvanceStage?: string;
}

/** 傷害修正（beforeDamage），依層數倍增。省略 kind 只修正物理與魔法；真實傷害只吃 kind: 'true' 的修正。 */
export interface DamageModDef {
  role: 'dealt' | 'taken';
  kind?: DamageKind;
  pct: number;
  condition?: ConditionDef;
}

export interface TriggerDef {
  /** 開局（第一輪前）／持有者回合開始／回合結束／整輪結束／持有者擊殺單位／持有者普攻後／持有者復活完畢／持有者施放主動技後／持有者自行移動後（含突進、瞬移，不含被推動）／持有者的主動技命中敵人後（每個敵人各一次，對方＝被命中者） */
  when: 'battleStart' | 'turnStart' | 'turnEnd' | 'roundEnd' | 'kill' | 'basicAttack' | 'revive' | 'skillCast' | 'move' | 'skillHit';
  condition?: ConditionDef;
  /** 預設作用於持有者；on: 'other' 改為對方（被攻擊者、被擊殺者） */
  effects: EffectDef[];
}

/** 被動技、狀態、種族陣容效果共用的「特性」 */
export interface TraitDef {
  modifiers?: StatModifiers;
  damageMods?: DamageModDef[];
  triggers?: TriggerDef[];
  /** 免疫所有傷害 */
  invulnerable?: boolean;
  /** 普攻吸血：回復該次普攻造成傷害（含被護盾吸收的部分）的百分比 */
  basicAttackLifestealPct?: number;
  /** 持有者自己的視野內每有一名看得見的敵人，屬性修正一次。不可修正視野：視野本身要先算出來才能數敵人 */
  perVisibleEnemy?: StatModifiers;
  /** 敵人首次出現在持有者自己的視野內時，隨機選出它的這麼多個弱點方位（上下左右），記在持有者身上 */
  analyzesWeakPoints?: number;
}

/** 隊長光環：只影響與隊長同種族的單位（預設不含隊長自己） */
export interface LeaderEffectDef {
  description: string;
  allies?: TraitDef;
  enemies?: TraitDef;
  /** 隊長自己也套用 allies */
  includeSelf?: boolean;
  /** 不限種族：影響全體友軍／敵軍 */
  allRaces?: boolean;
}

export interface StatusDef extends TraitDef {
  id: string;
  name: string;
  description: string;
  kind: 'buff' | 'debuff';
  prevents?: ('move' | 'attack' | 'skill')[];
  /**
   * 持有者行動完一回合就解除。控制類狀態使用：持續輪數以整輪計，
   * 否則「還沒行動」的目標會比「已行動」的目標多損失一個回合。
   */
  endsAfterTurn?: boolean;
  /** 持續時間改以持有者自己的回合計，於回合開始或結束時倒數；省略＝每輪結束倒數 */
  tick?: 'turnStart' | 'turnEnd';
  /** 敵方看不見也無法指定；持有者可提前結束 */
  stealth?: boolean;
  /**
   * 重複施加時疊層，修正值依層數倍增；不同施加者分開計，shared 則不分施加者共用一份。
   * 最多 max 層；達 burstAt 層即移除並執行 onBurst
   */
  stacking?: { burstAt?: number; onBurst?: EffectDef[]; max?: number; shared?: boolean };
  /** 到期或提前結束時執行（陣亡不觸發；barrier 被打光而移除也不觸發） */
  onEnd?: EffectDef[];
  /** 特殊護盾量：同時吸收物理與魔法傷害，比回合護盾先扣；打光即移除 */
  barrier?: number;
  /** 特殊護盾被打光時執行，但須已撐過持有者 afterTurns 個回合結束（獲得的回合算第 1 回合）；持有者陣亡則不執行 */
  onBreak?: { afterTurns: number; effects: EffectDef[] };
  /** 每次施加都是獨立的一份（各自計時、各自的護盾量），同時最多這麼多份，已滿時不再施加 */
  maxCopies?: number;
  /** 持有期間把技能（鍵）換成另一個或數個技能（值），結束時換回；被換下的技能照常冷卻 */
  replacesSkills?: Record<string, string | string[]>;
  /**
   * 階段追蹤：advanceStage 效果依序給予 statusIds 中的下一個階段狀態（取代上一個，各持續 duration）。
   * 最後一個階段狀態結束時，若此狀態還在就提早結束它並執行 onComplete
   */
  stages?: { statusIds: string[]; duration: number; onComplete?: EffectDef[] };
  /** 使下一次針對持有者的敵方普攻完全落空（含普攻附帶效果），之後移除此狀態並執行這些效果 */
  blocksBasicAttack?: EffectDef[];
}

export interface TargetingDef {
  type: 'self' | 'unit' | 'tile' | 'area';
  /** 施放距離；省略＝不限 */
  range?: number;
  /** 省略＝只有目標格；line 由施放者往目標方向延伸 range 格，其餘以目標格為中心、radius 為半徑 */
  shape?: 'diamond' | 'line' | 'cross';
  radius?: number;
  needsVision: boolean;
  /** 範圍內哪些單位受影響（相對施放者，allies 含自己）；省略＝只作用於地形 */
  affects?: 'enemies' | 'allies' | 'all';
}

interface SkillBase {
  id: string;
  name: string;
  description: string;
  isUltimate?: boolean;
}

/** 主動技也可帶特性，持有期間常駐生效 */
export interface ActiveSkillDef extends SkillBase, TraitDef {
  kind: 'active';
  cost: number; // 能量消耗
  cd: number;
  charges?: number; // 使用次數上限（可選）
  /** 另外消耗的生命；生命不足以支付（會降到 0）時不能施放 */
  hpCost?: number;
  /** 條件（以施放者為主體）成立時，能量與生命消耗乘以 mult */
  costMult?: { condition: ConditionDef; mult: number };
  /** 施放者須符合此條件才能施放 */
  requires?: ConditionDef;
  /** 不佔本回合的行動（普攻／主動技擇一），已行動後仍可使用；也不觸發「施放主動技後」的特性 */
  freeAction?: boolean;
  targeting: TargetingDef;
  effects: EffectDef[];
}

export interface PassiveSkillDef extends SkillBase, TraitDef {
  kind: 'passive';
  cd?: number;
  /** 受到致死傷害時抵免該次傷害並執行（CD 中無效） */
  onLethal?: EffectDef[];
}

export type SkillDef = ActiveSkillDef | PassiveSkillDef;

const skills = new Map((skillsJson as SkillDef[]).map((s) => [s.id, s]));
const statuses = new Map((statusesJson as StatusDef[]).map((s) => [s.id, s]));

export function skillDef(id: string): SkillDef {
  const def = skills.get(id);
  if (!def) throw new Error(`未定義的技能：${id}`);
  return def;
}

export function statusDef(id: string): StatusDef {
  const def = statuses.get(id);
  if (!def) throw new Error(`未定義的狀態：${id}`);
  return def;
}

/** 依定義建立技能實例（帶入次數上限） */
export function createSkillInstance(skillId: string): SkillInstance {
  const def = skillDef(skillId);
  const instance: SkillInstance = { skillId, cd: 0 };
  if (def.kind === 'active' && def.charges !== undefined) instance.chargesLeft = def.charges;
  return instance;
}
