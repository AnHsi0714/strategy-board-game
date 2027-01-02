// 技能說明分兩種：簡單＝資料檔的一句說明；詳細＝再列出射程範圍與每個效果的數字（以角色目前的攻擊力、生命上限代入公式）。
// 詳細內容直接由技能資料產生，調整數值時不必另外改文字。

import type { DamageKind } from '../core/events';
import { terrainDef } from '../core/terrain/terrain';
import type { UnitStats } from '../core/unit';
import { raceDef } from '../data/races';
import { type ConditionDef, type DamageModDef, type SkillDef, type StatModifiers, type TargetingDef, type TraitDef, type TriggerDef, skillDef, statusDef } from '../core/skills/defs';
import { type EffectDef, type Formula, formulaValue } from '../core/skills/effects';

export type SkillTextMode = 'simple' | 'detailed';

const MODE_KEY = 'strategyBoardGame.skillText';
let mode: SkillTextMode | null = null;

/** 上次選的說明方式（存在 localStorage），選角畫面與 HUD 共用 */
export function skillTextMode(): SkillTextMode {
  if (mode) return mode;
  try {
    mode = localStorage.getItem(MODE_KEY) === 'detailed' ? 'detailed' : 'simple';
  } catch {
    // 瀏覽器停用儲存空間時照樣能用，只是不記住選擇
    mode = 'simple';
  }
  return mode;
}

export function setSkillTextMode(next: SkillTextMode): void {
  mode = next;
  try {
    localStorage.setItem(MODE_KEY, next);
  } catch {
    // 同上：存不了就只在這次生效
  }
}

/** 簡單／詳細切換鈕；按鈕帶 data-skill-text */
export function skillTextToggleHtml(): string {
  const button = (id: SkillTextMode, name: string) =>
    `<button type="button" data-skill-text="${id}" aria-pressed="${skillTextMode() === id}">${name}</button>`;
  return `<span class="seg" role="group" aria-label="技能說明">${button('simple', '簡單')}${button('detailed', '詳細')}</span>`;
}

/** 點到切換鈕就換說明方式；回傳是否點到 */
export function handleSkillTextClick(target: EventTarget | null): boolean {
  const btn = target instanceof Element ? target.closest<HTMLElement>('[data-skill-text]') : null;
  if (!btn) return false;
  setSkillTextMode(btn.dataset.skillText === 'detailed' ? 'detailed' : 'simple');
  return true;
}

const STAT_NAMES: Record<keyof StatModifiers, string> = {
  maxHp: '生命',
  pAtk: '物攻',
  mAtk: '魔攻',
  pDef: '物防',
  mDef: '魔防',
  speed: '速度',
  atkRange: '射程',
  vision: '視野',
};
export const STAT_KEYS = Object.keys(STAT_NAMES) as (keyof StatModifiers)[];
export const statName = (k: keyof StatModifiers): string => STAT_NAMES[k];

const signed = (n: number, unit = '') => `${n < 0 ? '−' : '+'}${Math.abs(n)}${unit}`;

export function modifiersText(m: StatModifiers, unit = ''): string {
  return STAT_KEYS.flatMap((k) => (m[k] ? [`${STAT_NAMES[k]} ${signed(m[k], unit)}`] : [])).join('、');
}

const DAMAGE_NAMES: Record<DamageKind, string> = { physical: '物理', magic: '魔法', true: '真實' };

/** 例如「300（100＋物攻 250×0.8）」；只有固定值時不列算式 */
function amountText(f: Formula, stats: UnitStats): string {
  const terms: string[] = [];
  if (f.flat) terms.push(String(f.flat));
  if (f.pAtkScale) terms.push(`物攻 ${stats.pAtk}×${f.pAtkScale}`);
  if (f.mAtkScale) terms.push(`魔攻 ${stats.mAtk}×${f.mAtkScale}`);
  if (f.maxHpScale) terms.push(`生命上限 ${stats.maxHp}×${f.maxHpScale}`);
  const scaled = f.pAtkScale || f.mAtkScale || f.maxHpScale;
  const parts = terms.length ? [`${formulaValue(f, stats)}${scaled ? `（${terms.join('＋')}）` : ''}`] : [];
  if (f.perStack) parts.push(`${f.perStack.amount}×自己的「${statusDef(f.perStack.statusId).name}」層數`);
  let max = '';
  if (f.perTargetStack) {
    const status = statusDef(f.perTargetStack.statusId);
    const top = status.stacking?.max;
    parts.push(`${f.perTargetStack.amount}×目標的「${status.name}」層數`);
    if (top) max = `（${top} 層共 ${formulaValue(f, stats, 0, top)}）`;
  }
  return `${parts.join('＋') || '0'}${max}`;
}

/** self、other 是條件主體與另一方的稱呼 */
function conditionText(c: ConditionDef, self: string, other: string): string {
  const has = (v: boolean) => (v ? '有' : '沒有');
  const parts: string[] = [];
  if (c.hpBelowPct !== undefined) parts.push(`${self}生命低於 ${c.hpBelowPct}%`);
  if (c.onTerrain) parts.push(`${self}站在${c.onTerrain.map((id) => terrainDef(id).name).join('、')}上`);
  if (c.minDistance !== undefined) parts.push(`距離${other} ${c.minDistance} 格以上`);
  if (c.stealthed !== undefined) parts.push(`${self}${c.stealthed ? '隱身中' : '沒有隱身'}`);
  if (c.hasStatus) parts.push(`${self}有「${statusDef(c.hasStatus).name}」`);
  if (c.lacksStatus) parts.push(`${self}沒有「${statusDef(c.lacksStatus).name}」`);
  if (c.otherOutOfSight !== undefined) parts.push(`${other}在${self}視野${c.otherOutOfSight ? '外' : '內'}`);
  if (c.otherShielded !== undefined) parts.push(`${other}${has(c.otherShielded)}護盾`);
  if (c.atWeakPoint !== undefined) parts.push(`${self}${c.atWeakPoint ? '' : '不'}在${other}的弱點方位`);
  if (c.canAdvanceStage) parts.push(`「${statusDef(c.canAdvanceStage).name}」還有下一階段`);
  if (c.hasFortress !== undefined) parts.push(`${self}${has(c.hasFortress)}堡壘`);
  if (c.otherHasStatus) parts.push(`${other}有「${statusDef(c.otherHasStatus).name}」`);
  return parts.join('且');
}

function statusText(id: string, duration: number): string {
  const def = statusDef(id);
  // 行動完就解除的狀態，資料上的輪數只是撐到下一個回合用的，說明裡已寫明何時解除
  const time = duration > 0 && !def.endsAfterTurn ? `，持續 ${duration} ${def.tick ? '回合' : '輪'}` : '';
  return `「${def.name}」${time}：${def.description}`;
}

const TERRAIN_EFFECTS = { heat: '融化範圍內的冰雪', freeze: '範圍內的水面結冰', destroy: '擊碎範圍內的障礙物' };

function effectBody(e: EffectDef, stats: UnitStats): string {
  switch (e.type) {
    case 'damage':
      return `${DAMAGE_NAMES[e.dmg]}傷害 ${amountText(e.amount, stats)}${e.lifestealPct ? `，施放者回復造成傷害的 ${e.lifestealPct}%` : ''}`;
    case 'heal':
      return `回復生命 ${amountText(e.amount, stats)}`;
    case 'energy':
      return `回復能量 ${amountText(e.amount, stats)}`;
    case 'shield':
      return `${e.which === 'p' ? '物理' : '魔法'}護盾 +${amountText(e.amount, stats)}`;
    case 'displace':
      switch (e.mode) {
        case 'push':
          return `擊退 ${e.distance} 格`;
        case 'pull':
          return `拉近 ${e.distance} 格`;
        case 'teleport':
          return '施放者瞬移到目標格';
        case 'dash':
          return '施放者突進到目標身旁';
        case 'leap':
          return '施放者跳到目標格';
      }
      break;
    case 'breakShields':
      return '物理與魔法護盾歸零';
    case 'cutShields':
      return `目前的物理與魔法護盾各 −${e.pct}%`;
    case 'removeStatus':
      return `移除「${statusDef(e.statusId).name}」`;
    case 'advanceStage': {
      const stages = statusDef(e.statusId).stages;
      if (!stages) return `推進「${statusDef(e.statusId).name}」的階段`;
      const list = stages.statusIds.map((id) => statusDef(id).description).join(' → ');
      return `進入下一階段（${list}，每階段持續 ${stages.duration} 回合）`;
    }
    case 'reduceCd':
      return `「${skillDef(e.skillId).name}」冷卻 −${e.amount}`;
    case 'status':
      return statusText(e.statusId, e.duration);
    case 'terrainTransform':
      return TERRAIN_EFFECTS[e.tag];
    case 'execute':
      return `生命低於 ${e.hpThresholdPct}% 直接斬殺`;
    case 'fortify':
      return `堡壘物防與魔防 +${amountText(e.amount, stats)}，持續 ${e.duration} 回合`;
    case 'buildFortress':
      return `建造半徑 ${e.radius} 格的堡壘：每格城牆生命 ${e.wallHp}、每回合回復 ${e.regen}，${e.invulnerableTurns} 回合內無敵；己方在堡壘內 ${modifiersText(e.allies.modifiers ?? {})}`;
    case 'zone': {
      const parts = [
        e.reveal ? '看得見範圍內所有格子，含隱身單位' : '',
        e.enemyStatus ? `範圍內的敵人${statusText(e.enemyStatus, -1)}` : '',
        ...(e.pulse ?? []).map((p) => `範圍內的敵人每回合：${effectText(p, stats)}`),
      ].filter(Boolean);
      return `「${e.name}」${e.endsAfterTurn ? '到這個回合結束' : `持續 ${e.duration} 回合`}：${parts.join('；')}`;
    }
  }
}

/** 效果的對象不是技能目標時標明是誰；holder＝觸發型效果省略 on 時的對象稱呼 */
function effectText(e: EffectDef, stats: UnitStats, holder = ''): string {
  const who = e.allEnemies
    ? '全場敵人'
    : e.enemiesWithin !== undefined
      ? `${e.on === 'self' ? '自身' : '目標'} ${e.enemiesWithin} 格內的敵人`
      : e.on === 'self'
        ? '自身'
        : e.on === 'other'
          ? '對方'
          : holder;
  const when = e.condition ? `（${conditionText(e.condition, '對象', '自己')}時）` : '';
  return `${who ? `${who}${when}：` : when}${effectBody(e, stats)}`;
}

const AFFECTS = { enemies: '敵人', allies: '友軍', all: '單位' };

/** 覆蓋全圖的技能在資料裡寫成半徑 99 */
const WHOLE_MAP_RADIUS = 99;

function targetingText(t: TargetingDef): string {
  const r = t.radius ?? 0;
  const area = t.shape === 'square' ? `${r * 2 + 1}×${r * 2 + 1} 格內` : t.shape === 'cross' ? `十字 ${r} 格內` : `${r} 格內`;
  const who = t.affects ? `的${AFFECTS[t.affects]}` : '';
  if (t.type === 'self') return r >= WHOLE_MAP_RADIUS ? '全圖' : r > 0 ? `自身周圍 ${area}${who}` : '自身';
  if (t.shape === 'line') return `朝一個方向，直線 ${t.range ?? 0} 格內${who}`;
  // 不需要視野的技能可以指定迷霧中的格子（例如先照亮遠處再放其他技能），寫出來玩家才知道
  const reach = `${t.range === undefined ? '不限距離' : `${t.range} 格內`}${t.needsVision ? '看得見的' : '任意（可在迷霧中）'}`;
  if (t.type === 'unit') return `${reach} 1 名${AFFECTS[t.affects ?? 'all']}`;
  return `${reach} 1 格${r > 0 ? `為中心，${area}${who}` : ''}`;
}

const TRIGGER_TIMES: Record<TriggerDef['when'], string> = {
  battleStart: '開局時',
  turnStart: '回合開始時',
  turnEnd: '回合結束時',
  roundEnd: '整輪結束時',
  kill: '擊殺敵人時',
  enemyDied: '敵人陣亡時',
  basicAttack: '普攻後',
  revive: '復活後',
  skillCast: '施放主動技後',
  move: '移動後',
  skillHit: '主動技命中敵人後',
};

function damageModText(m: DamageModDef): string {
  const kind = m.kind ? DAMAGE_NAMES[m.kind] : '物理與魔法';
  const when = m.condition ? `${conditionText(m.condition, '自身', '對方')}時` : '';
  return `${when}${m.role === 'dealt' ? '造成' : '受到'}的${kind}傷害 ${signed(m.pct, '%')}`;
}

function traitLines(t: TraitDef, stats: UnitStats): string[] {
  const lines: string[] = [];
  if (t.modifiers) lines.push(modifiersText(t.modifiers));
  if (t.modifiersPct) lines.push(modifiersText(t.modifiersPct, '%'));
  lines.push(...(t.damageMods ?? []).map(damageModText));
  for (const trigger of t.triggers ?? []) {
    const when = `${TRIGGER_TIMES[trigger.when]}${trigger.condition ? `（${conditionText(trigger.condition, '自身', '對方')}）` : ''}`;
    for (const e of trigger.effects) lines.push(`${when}，${effectText(e, stats, '自身')}`);
  }
  if (t.basicAttackLifestealPct) lines.push(`普攻回復造成傷害的 ${t.basicAttackLifestealPct}%`);
  if (t.perVisibleEnemy) lines.push(`自身視野內每有 1 名敵人：${modifiersText(t.perVisibleEnemy)}`);
  if (t.analyzesWeakPoints) lines.push(`每名敵人分析出 ${t.analyzesWeakPoints} 個弱點方位`);
  if (t.executesRace) lines.push(`${raceDef(t.executesRace.race)?.name ?? t.executesRace.race}敵人受傷後生命在 ${t.executesRace.hpPct}% 以下直接處決`);
  if (t.seesThroughTerrain) lines.push('視野不受霧與高低差遮蔽');
  if (t.marksVisibleEnemies) lines.push(`自身視野內的敵人${statusText(t.marksVisibleEnemies, -1)}`);
  if (t.movePointsPct) lines.push(`移動點數 ${signed(t.movePointsPct, '%')}`);
  if (t.slowDurationBonus) lines.push(`施加的緩速多持續 ${t.slowDurationBonus} 回合`);
  return lines;
}

/** 詳細說明的每一行；stats 為持有者的屬性（對戰中用目前屬性，選角時用基礎屬性） */
export function skillDetailLines(def: SkillDef, stats: UnitStats): string[] {
  const lines = traitLines(def, stats);
  if (def.kind === 'passive') {
    const r = def.reviveOnDeath;
    if (r) {
      const hp = Math.max(1, Math.round((stats.maxHp * r.hpPct) / 100));
      const energy = Math.round((stats.maxEnergy * r.energyPct) / 100);
      lines.push(`陣亡 ${r.delayRounds} 輪後復活：生命 ${hp}（${r.hpPct}%）、能量 ${energy}（${r.energyPct}%）`);
      if (r.castSkill) {
        const cast = skillDef(r.castSkill);
        lines.push(`復活時免費施放「${cast.name}」：`, ...(cast.kind === 'active' ? cast.effects.map((e) => effectText(e, stats)) : []));
      }
    }
    return lines;
  }
  return [`範圍：${targetingText(def.targeting)}`, ...lines, ...def.effects.map((e) => effectText(e, stats))];
}

/** 傷害數字都是打到護盾之前的值，不說明的話會和實際扣的血對不上 */
export const DAMAGE_NOTE = '<p class="skill-note">物理、魔法傷害會先扣對方同類護盾，剩下的才扣生命；另有增減傷效果時再加成。</p>';

export function hasShieldedDamage(def: SkillDef): boolean {
  return def.kind === 'active' && def.effects.some((e) => e.type === 'damage' && e.dmg !== 'true');
}

/** 依目前選的說明方式產生技能說明的 HTML（stats 只有詳細時才用到，以函式傳入免得每幀白算） */
export function skillTextHtml(def: SkillDef, stats: () => UnitStats): string {
  const lines = skillTextMode() === 'detailed' ? skillDetailLines(def, stats()) : [];
  return `<p>${def.description}</p>${lines.length ? `<ul class="skill-lines">${lines.map((l) => `<li>${l}</li>`).join('')}</ul>` : ''}`;
}
