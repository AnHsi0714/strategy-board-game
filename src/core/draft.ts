// 開戰前的 ban pick 選角（參考 MOBA 競技選角），角色全場唯一：被任一方 ban 或選走就不能再選。
// 出戰人數與 ban 數由地圖決定。流程分兩段，人數與 ban 數各自對半拆（前段取較多的一半）：
//   第一段 ban：A、B 交替（A 先）
//   第一段選角：蛇形 A → B B → A A → … （A 先）
//   第二段 ban：B、A 交替（B 先）
//   第二段選角：蛇形 B → A A → B B → … （B 先）
// 每方 5 人、5 ban 時與 MOBA 競技選角的順序完全相同。

import type { Pos } from './grid';
import { eq } from './grid';
import type { GameState, MapData } from './state';
import { unitAt, unitById } from './state';
import type { Rng } from './rng';
import type { PlayerId } from './unit';
import { isWater, terrainEntryCost } from './terrain/terrain';

export interface DraftStep {
  side: PlayerId;
  action: 'ban' | 'pick';
}

export interface Draft {
  /** 可選的角色模板 id */
  pool: string[];
  steps: DraftStep[];
  /** 下一個要進行的步驟索引；等於 steps.length 時選角結束 */
  index: number;
  bans: Record<PlayerId, string[]>;
  picks: Record<PlayerId, string[]>;
}

const other = (side: PlayerId): PlayerId => (side === 'A' ? 'B' : 'A');

/** 雙方交替各 count 次 */
function alternate(first: PlayerId, count: number, action: DraftStep['action']): DraftStep[] {
  return Array.from({ length: count * 2 }, (_, i) => ({ side: i % 2 === 0 ? first : other(first), action }));
}

/** 蛇形各 count 次：先手一次，之後兩兩輪替，最後一次回到後手 */
function snake(first: PlayerId, count: number): DraftStep[] {
  return Array.from({ length: count * 2 }, (_, i) => ({
    side: Math.floor((i + 1) / 2) % 2 === 0 ? first : other(first),
    action: 'pick' as const,
  }));
}

export function draftSequence(teamSize: number, bansPerSide: number): DraftStep[] {
  const bans1 = Math.ceil(bansPerSide / 2);
  const picks1 = Math.ceil(teamSize / 2);
  return [
    ...alternate('A', bans1, 'ban'),
    ...snake('A', picks1),
    ...alternate('B', bansPerSide - bans1, 'ban'),
    ...snake('B', teamSize - picks1),
  ];
}

export function createDraft(pool: string[], teamSize: number, bansPerSide: number): Draft {
  if (teamSize < 1) throw new Error(`出戰人數至少 1 人：${teamSize}`);
  const needed = (teamSize + bansPerSide) * 2;
  if (pool.length < needed) {
    throw new Error(`角色不足：每方 ${teamSize} 人、ban ${bansPerSide} 名需要 ${needed} 名角色，目前只有 ${pool.length} 名`);
  }
  return { pool: [...pool], steps: draftSequence(teamSize, bansPerSide), index: 0, bans: { A: [], B: [] }, picks: { A: [], B: [] } };
}

export function currentStep(draft: Draft): DraftStep | null {
  return draft.steps[draft.index] ?? null;
}

/** 已被任一方 ban 掉或選走 */
export function isTaken(draft: Draft, id: string): boolean {
  return [...draft.bans.A, ...draft.bans.B, ...draft.picks.A, ...draft.picks.B].includes(id);
}

/** 以目前步驟 ban 或選擇角色；成功回傳 null，否則回傳原因 */
export function draftChoose(draft: Draft, id: string): string | null {
  const step = currentStep(draft);
  if (!step) return '選角已結束';
  if (!draft.pool.includes(id)) return '沒有這名角色';
  if (isTaken(draft, id)) return '這名角色已被禁用或選走';
  (step.action === 'ban' ? draft.bans : draft.picks)[step.side].push(id);
  draft.index += 1;
  return null;
}

/**
 * 部署階段完成前的暫代擺位：在部署區內挑 count 個可站立（非水域、非障礙）的格子，盡量平均分散。
 * A 由上而下、B 由下而上挑，讓中心對稱的地圖擺出對稱的陣形。
 */
export function autoDeployPositions(map: MapData, side: PlayerId, count: number): Pos[] {
  const standable = map.deployZones[side].filter((p) => canDeployOn(map, side, p));
  standable.sort((a, b) => a.y - b.y || a.x - b.x);
  if (side === 'B') standable.reverse();
  if (standable.length < count) throw new Error(`${side} 方部署區只有 ${standable.length} 格可站，不夠擺 ${count} 人`);
  return Array.from({ length: count }, (_, i) => standable[Math.floor(((i + 0.5) * standable.length) / count)]);
}

/** 部署區內可以擺角色的格子：非水域（開局就落水）、可通行 */
export function canDeployOn(map: MapData, side: PlayerId, pos: Pos): boolean {
  if (!map.deployZones[side].some((p) => eq(p, pos))) return false;
  const tile = map.tiles[pos.y][pos.x];
  return !isWater(tile) && isFinite(terrainEntryCost(tile));
}

/**
 * 部署階段擺放：只能在開戰前、己方部署區內；目標格有己方角色時兩人互換。
 * 擺好的位置同時是開局位置（復活點）
 */
export function deployUnit(state: GameState, unitId: string, pos: Pos): string | null {
  if (state.round !== 0) return '已經開戰，不能再部署';
  const unit = unitById(state, unitId);
  if (!unit || unit.owner === 'neutral') return '只能部署玩家角色';
  if (!canDeployOn(state.map, unit.owner, pos)) return '只能擺在己方部署區可站立的格子';
  const other = unitAt(state, pos);
  if (other && other.owner !== unit.owner) return '該格已有其他單位';
  if (other) {
    other.pos = { ...unit.pos };
    other.spawnPos = { ...unit.pos };
  }
  unit.pos = { ...pos };
  unit.spawnPos = { ...pos };
  return null;
}

/** 此地圖不能用來開局的原因；可用則為 null */
export function mapUnavailableReason(map: MapData, modeId: GameState['modeId'], characterCount: number): string | null {
  if (modeId === 'ctf' && !(map.flagBases?.A.length === 2 && map.flagBases.B.length === 2)) return '沒有設定雙方的旗座，不能玩搶奪攻防戰';
  // 角色全場唯一：雙方的人數加 ban 數都要有角色可選
  const need = (map.teamSize + map.bansPerSide) * 2;
  if (characterCount < need) return `需要 ${need} 名角色，目前只有 ${characterCount} 名`;
  return null;
}

/** 洗牌後的新陣列（Fisher–Yates），不改原陣列 */
function shuffled<T>(arr: readonly T[], rng: Rng): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * 快速測試用的陣容：隨機抽出雙方各 teamSize 名（角色仍全場唯一），多測幾次每名角色都會上場；
 * 隊長為各方第一名，戰場技能洗牌後輪流配給，讓每種都看得到
 */
export function quickRoster(
  characterIds: string[],
  fieldSkillIds: string[],
  teamSize: number,
  rng: Rng,
): { picks: Record<PlayerId, string[]>; leaders: Record<PlayerId, string>; fieldSkills: Record<string, string> } {
  if (characterIds.length < teamSize * 2) throw new Error(`角色不足：需要 ${teamSize * 2} 名，只有 ${characterIds.length} 名`);
  if (fieldSkillIds.length === 0) throw new Error('沒有可配備的戰場技能');
  const picks: Record<PlayerId, string[]> = { A: [], B: [] };
  const fieldSkills: Record<string, string> = {};
  const skills = shuffled(fieldSkillIds, rng);
  shuffled(characterIds, rng)
    .slice(0, teamSize * 2)
    .forEach((id, i) => {
      picks[i % 2 === 0 ? 'A' : 'B'].push(id);
      fieldSkills[id] = skills[i % skills.length];
    });
  return { picks, leaders: { A: picks.A[0], B: picks.B[0] }, fieldSkills };
}
