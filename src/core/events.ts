// 事件層：被動技、種族連容效果、地形結算、遊戲模式規則全部以訂閱事件的方式插入，
// 核心流程不寫死任何特例。beforeDamage 等事件的 payload 可被監聽者就地修改（攔截）。

import type { GameState } from './state';
import type { PlayerId, Unit } from './unit';
import type { Pos } from './grid';
import type { Fortress } from './fortress';

export type DamageKind = 'physical' | 'magic' | 'true';
export type GoldSource = 'kill' | 'creep' | 'skill' | 'other';

export interface EventPayloads {
  roundStart: { round: number };
  roundEnd: { round: number };
  /** 回合開始的 CD、護盾、能量處理之前；依回合計時的狀態在此到期，護盾才會用到期後的防禦重置 */
  beforeTurnStart: { unit: Unit };
  unitTurnStart: { unit: Unit };
  unitTurnEnd: { unit: Unit };
  /** indirect＝由被動或狀態觸發（如灼燒），非直接攻擊。監聽者可修改 amount 或設 cancelled=true 攔截傷害 */
  beforeDamage: { source?: Unit; target: Unit; kind: DamageKind; amount: number; cancelled: boolean; indirect?: boolean };
  afterDamage: { source?: Unit; target: Unit; kind: DamageKind; hpDamage: number; shieldAbsorbed: number; indirect?: boolean };
  /** 普攻結算前；監聽者設 cancelled=true 使整次普攻落空 */
  beforeBasicAttack: { attacker: Unit; target: Unit; cancelled: boolean };
  /** 普攻落空（被殘影等吸收） */
  basicAttackBlocked: { attacker: Unit; target: Unit };
  /** 普攻結算完畢（被護盾擋下也算）；damage＝扣血＋被護盾吸收的總量 */
  basicAttacked: { attacker: Unit; target: Unit; damage: number };
  /** 主動技的效果全部執行完後，對每個受影響且存活的敵人各發一次 */
  skillHit: { caster: Unit; target: Unit; skillId: string };
  /** 堡壘受到一段傷害；blocked＝無敵中，傷害無效 */
  fortressDamaged: { fortress: Fortress; source?: Unit; pos: Pos; hpDamage: number; shieldAbsorbed: number; blocked: boolean };
  /** 一格城牆被打破成缺口（該格已轉為碎石） */
  fortressBreached: { fortress: Fortress; pos: Pos };
  /** 城牆全破，堡壘倒塌（地形已還原） */
  fortressDestroyed: { fortress: Fortress };
  /** 陣亡後復活回到場上（見 PassiveSkillDef.reviveOnDeath） */
  unitRevived: { unit: Unit };
  unitKilled: { unit: Unit; killer?: Unit };
  /** 被處決（緊接著發 unitKilled） */
  unitExecuted: { unit: Unit; killer?: Unit };
  unitMoved: { unit: Unit; from: Pos; to: Pos; path: Pos[] };
  /** 搶奪戰復活後在己方部署區改選位置：是擺放而非移動，不觸發「移動後」被動 */
  unitRelocated: { unit: Unit; from: Pos; to: Pos };
  tileEntered: { unit: Unit; pos: Pos };
  /** tiles＝實際影響的格子；在所有效果執行完後發出 */
  skillCast: { caster?: Unit; skillId: string; target: Pos | string; tiles: Pos[] };
  /** 戰場技能發動完畢；caster＝發動的角色（「我的回合」沒有） */
  fieldSkillCast: { player: PlayerId; skillId: string; caster?: Unit };
  /** 「發大財」訂閱此事件；經濟數值調整全部掛在事件層 */
  goldEarned: { unit: Unit; amount: number; source: GoldSource; round: number };
  /** 障礙物受到攻擊（destroyed=true 時該格已轉為碎石） */
  obstacleDamaged: { source?: Unit; pos: Pos; amount: number; hpLeft: number; destroyed: boolean };
  /** 地形本身改變（障礙物被毀、冰融化、雪降級…），渲染層據此重建地形快取 */
  tileChanged: { pos: Pos };
  /** 單位獲得能量（能量站、技能等；回合自動回復不發此事件） */
  energyGained: { unit: Unit; amount: number; source: 'station' | 'skill' | 'other' };
  unitHealed: { unit: Unit; amount: number };
  shieldGained: { unit: Unit; which: 'p' | 'm'; amount: number };
  statusApplied: { unit: Unit; statusId: string };
  /** 以位移技能瞬間換位置（瞬移、傳送、突進、跳躍）：落地後、觸發踩格前發出；from＝出發的格子 */
  unitDisplaced: { unit: Unit; from: Pos; to: Pos };
  /** 強制位移：輪末被強風或水流推動一格，或被技能推拉（可能多格） */
  unitPushed: { unit: Unit; from: Pos; to: Pos; cause: 'wind' | 'flow' | 'skill' };
  /** 非適水性單位輪末落水（count = 累計次數；fatal = 達上限直接陣亡） */
  unitDrowned: { unit: Unit; count: number; fatal: boolean };
  /** 移動途中被迫停在 at（剩餘移動點保留）；blockedBy 為撞上的迷霧中敵人 */
  moveInterrupted: { unit: Unit; at: Pos; reason: MoveInterruptReason; blockedBy?: Unit };
}

/** 移動中斷原因：撞上看不見的單位／未知的障礙地形／真實成本高於預期導致移動點不足 */
export type MoveInterruptReason = 'unit' | 'terrain' | 'exhausted';

export type GameEventName = keyof EventPayloads;

type Handler<E extends GameEventName> = (payload: EventPayloads[E], state: GameState) => void;

export class EventBus {
  private handlers = new Map<GameEventName, Set<Handler<GameEventName>>>();

  on<E extends GameEventName>(event: E, handler: Handler<E>): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler as Handler<GameEventName>);
    return () => this.off(event, handler);
  }

  off<E extends GameEventName>(event: E, handler: Handler<E>): void {
    this.handlers.get(event)?.delete(handler as Handler<GameEventName>);
  }

  emit<E extends GameEventName>(event: E, payload: EventPayloads[E], state: GameState): void {
    const set = this.handlers.get(event);
    if (!set) return;
    for (const handler of [...set]) {
      handler(payload, state);
    }
  }
}
