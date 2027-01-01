// 電腦一方的選角：照 ban pick 順序輪流，禁用與選角都從還能選的角色隨機挑；
// 選完後指定隊長（有隊長效果的優先）與每名角色的戰場技能（只配電腦會用的）。

import { currentStep, isTaken, type Draft } from './draft';
import type { Rng } from './rng';

/** 電腦會主動使用的戰場技能（見 ai.ts）；瞬移、傳送與「我的回合」不會用，不配 */
const AI_FIELD_SKILLS = ['heal', 'execute', 'rich', 'energyRestore'];

/** 目前這一步電腦要禁用或選擇的角色 */
export function aiDraftChoice(draft: Draft, rng: Rng): string {
  if (!currentStep(draft)) throw new Error('選角已結束');
  const open = draft.pool.filter((id) => !isTaken(draft, id));
  if (open.length === 0) throw new Error('沒有可選的角色');
  return rng.pick(open);
}

/** 電腦的隊長與戰場技能；hasLeaderEffect：該角色有沒有隊長效果，availableFieldSkills：遊戲裡有的戰場技能 */
export function aiLoadout(
  picks: string[],
  hasLeaderEffect: (id: string) => boolean,
  availableFieldSkills: string[],
  rng: Rng,
): { leader: string; fieldSkills: Record<string, string> } {
  if (picks.length === 0) throw new Error('電腦沒有選到角色');
  const usable = AI_FIELD_SKILLS.filter((id) => availableFieldSkills.includes(id));
  if (usable.length === 0) throw new Error('沒有電腦會用的戰場技能');
  const withEffect = picks.filter(hasLeaderEffect);
  const candidates = withEffect.length ? withEffect : picks;
  const fieldSkills: Record<string, string> = {};
  for (const id of picks) fieldSkills[id] = rng.pick(usable);
  return { leader: rng.pick(candidates), fieldSkills };
}
