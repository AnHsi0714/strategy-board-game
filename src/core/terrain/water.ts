// 水：水流方向成本修正、非適水性單位落水結算。（計畫書 3.7、5）
// 非適水性不能自行走進水格（movement.stepCost），只能靠橋或瞬移類技能越過；
// 被推下水、冰融化、瞬移落在水上時才會身在水中，整輪結束時落水結算。

import type { Dir } from '../grid';
import { oppositeDir } from '../grid';
import type { GameState } from '../state';
import type { Unit } from '../unit';
import { isAlive } from '../unit';
import { resolveDamage } from '../combat';
import { raceDef } from '../../data/races';
import { isWater } from './terrain';

/** 單位是否適水性：種族標記（races.ts aquatic）或被動標記 'aquatic' */
export function isAquatic(unit: Unit): boolean {
  return unit.races.some((r) => raceDef(r)?.aquatic) || unit.passiveIds.includes('aquatic');
}

/**
 * 水流的該步成本修正，比照強風，唯一差異是順流每步仍需 0.5：
 * 順流 −0.5（0.5）、逆流 +1（2）、垂直 0。
 */
export function flowStepModifier(stepDir: Dir, flow: { dir: Dir } | null): number {
  if (!flow) return 0;
  if (stepDir === flow.dir) return -0.5;
  if (stepDir === oppositeDir(flow.dir)) return 1;
  return 0;
}

/**
 * 輪末結算：非適水性單位若停在水中，扣除 drownDamage（真實傷害）並累計落水，
 * 累計達 config.drownDeathCount 直接陣亡。每輪只在結束時結算一次＝至多落水一次。
 * 回傳是否發生落水。
 */
export function settleDrowning(state: GameState, unit: Unit): boolean {
  if (!isAlive(unit) || isAquatic(unit)) return false;
  if (!isWater(state.map.tiles[unit.pos.y][unit.pos.x])) return false;
  unit.drownCount += 1;
  const fatal = unit.drownCount >= state.config.drownDeathCount;
  state.events.emit('unitDrowned', { unit, count: unit.drownCount, fatal }, state);
  resolveDamage(state, {
    target: unit,
    kind: 'true',
    amount: fatal ? unit.hp : state.config.drownDamage,
  });
  return true;
}
