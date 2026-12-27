// 戰場技能的說明文字：資料檔的說明加上目前 config 的數值與次數，選角畫面與 HUD 共用。

import type { GameConfig } from '../data/config';
import { createFieldSkillState, fieldSkillCooldown, fieldSkillDef, type FieldSkillId } from '../core/fieldSkills';

function numbers(c: GameConfig, id: FieldSkillId): string {
  switch (id) {
    case 'heal':
      return `周圍 ${c.healRadius} 格內，回復 ${c.healAllAmount}；${c.healDiminishRounds} 輪內被治癒過減半`;
    case 'energyRestore':
      return `每回合 +${c.energyRegenBuffAmount} 能量，${c.energyRegenBuffRounds} 回合`;
    case 'teleport':
      return `隊友 ${c.teleportAllyRadius} 格內；${c.teleportDelayTurns} 個角色回合後生效`;
    case 'blink':
      return `最遠 ${c.blinkRange} 格，穿過至多 ${c.blinkObstaclePierce} 格障礙`;
    case 'execute':
      return `生命低於 ${c.executeThresholdPct}%；成功後物攻 +${c.executeAtkBonus.pAtk}、魔攻 +${c.executeAtkBonus.mAtk}`;
    case 'rich':
      return `立即 +${c.richBaseGold} 金幣；本輪收入 ×${c.richMultiplier}`;
    case 'interrupt':
      return '無 CD，可在對方回合發動，按「插入我的回合」';
  }
}

export function fieldSkillText(c: GameConfig, id: string): string {
  const def = fieldSkillDef(id);
  const cd = fieldSkillCooldown(c, def.id);
  const limit = cd !== undefined ? `CD ${cd}` : `共 ${createFieldSkillState(c, def.id).charges} 次`;
  return `${def.description}（${numbers(c, def.id)}；${limit}）`;
}
