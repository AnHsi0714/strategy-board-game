// 開戰前的畫面：主選單 → 選遊玩模式 → 選地圖 → 選角。選角為 ban pick（公開進行，雙方都看得到），選完後雙方輪流在換手遮蔽下
// 秘密指定隊長與每名角色配備的戰場技能。
// 只負責介面；選角規則在 core/draft.ts。

import type { UnitStats, PlayerId } from '../core/unit';
import { createDraft, currentStep, draftChoose, isTaken, mapUnavailableReason, type Draft } from '../core/draft';
import { skillDef, type LeaderEffectDef } from '../core/skills/defs';
import { raceDef } from '../data/races';
import { TEAM_NAMES, unitPortrait } from '../render/unitArt';
import type { Handoff } from './handoff';
import type { GameState, MapData } from '../core/state';
import type { GameConfig } from '../data/config';
import { mapPreview } from '../render/mapPreview';
import { SKINS, type Skin, type SkinId, isSkinId } from '../render/skin';

const SKIN_KEY = 'strategyBoardGame.skin';

/** 上次選的美術風格（存在 localStorage）；沒選過或存的值已失效時用棋子風 */
function savedSkin(): SkinId {
  try {
    const v = localStorage.getItem(SKIN_KEY);
    return isSkinId(v) ? v : 'token';
  } catch {
    // 瀏覽器停用儲存空間（例如隱私模式的限制）時照樣能玩，只是不記住選擇
    return 'token';
  }
}

function saveSkin(id: SkinId): void {
  try {
    localStorage.setItem(SKIN_KEY, id);
  } catch {
    // 同上：存不了就只在這次生效
  }
}

type ModeId = GameState['modeId'];

const MODE_NAMES: Record<ModeId, string> = { annihilation: '殲滅戰', ctf: '搶奪攻防戰' };

/** 建立全螢幕選單畫面（沿用選角畫面的底） */
function screen(root: HTMLElement, html: string): HTMLElement {
  const el = document.createElement('div');
  el.id = 'draft';
  el.innerHTML = html;
  root.appendChild(el);
  return el;
}

/** start：'quick'＝快速測試，跳過選角與部署，用來檢查地圖；skin：選的美術風格 */
export function runMainMenu(root: HTMLElement): Promise<{ start: 'normal' | 'quick'; skin: SkinId }> {
  const current = savedSkin();
  const options = (Object.entries(SKINS) as [SkinId, (typeof SKINS)[SkinId]][])
    .map(([id, s]) => `<option value="${id}"${id === current ? ' selected' : ''}>${s.name}</option>`)
    .join('');
  const el = screen(
    root,
    `<div class="main-menu">
      <h1 class="main-title">戰棋遊戲</h1>
      <p class="main-sub">熱座對戰：兩位玩家輪流使用同一台電腦，換手時畫面會遮蔽</p>
      <button class="main-start" data-start="normal">開始對戰</button>
      <button class="main-quick" data-start="quick">快速測試（跳過選角與部署）</button>
      <label class="main-skin">美術風格 <select data-skin>${options}</select></label>
    </div>`,
  );
  const select = el.querySelector<HTMLSelectElement>('[data-skin]')!;
  return new Promise((resolve) => {
    for (const btn of el.querySelectorAll<HTMLElement>('[data-start]')) {
      btn.addEventListener('click', () => {
        const skin = isSkinId(select.value) ? select.value : 'token';
        saveSkin(skin);
        el.remove();
        resolve({ start: btn.dataset.start === 'quick' ? 'quick' : 'normal', skin });
      });
    }
  });
}

function modeCards(c: GameConfig): { id: ModeId; name: string; lines: string[] }[] {
  return [
    {
      id: 'annihilation',
      name: MODE_NAMES.annihilation,
      lines: [
        '擊敗對方全員即獲勝。',
        `第 ${c.shrinkStartRound} 輪結束開始縮圈，之後每 ${c.shrinkInterval} 輪縮一圈。`,
        `圈外角色每輪結束受到 ${c.outsideZoneDamage} 點真實傷害。`,
      ],
    },
    {
      id: 'ctf',
      name: MODE_NAMES.ctf,
      lines: [
        '雙方各有 A、B 兩支旗，奪下對方任一支、搬回己方部署區即獲勝。',
        '自己的旗被搶走掉在外面時，撿起來搬回旗座就歸位（搬著自己的旗時位置會公開給對手）。',
        '搬旗時用位移技能（瞬移、傳送、突進、跳躍）移動，旗子會掉在出發的格子。',
        `搬旗者速度 ${c.carrierSpeedPenalty}、每步 +${c.carrierStepExtraCost}、技能能量 ×${c.carrierEnergyCostMult}，死亡才會掉落。`,
        `陣亡後經過 ${c.respawnRounds} 輪於己方部署區復活。`,
      ],
    },
  ];
}

/** 選角前先選遊玩模式（雙方共用同一畫面，公開進行） */
export function runModeSelectScreen(root: HTMLElement, config: GameConfig): Promise<ModeId> {
  const cards = modeCards(config)
    .map(
      (m) => `
      <button class="mode-card" data-mode="${m.id}">
        <span class="mode-card-name">${m.name}</span>
        <ul>${m.lines.map((l) => `<li>${l}</li>`).join('')}</ul>
      </button>`,
    )
    .join('');
  const el = screen(root, `<header class="draft-header"><h1>選擇遊玩模式</h1></header><div class="mode-grid">${cards}</div>`);
  return new Promise((resolve) => {
    el.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-mode]');
      if (!btn || btn.disabled) return;
      const id = btn.dataset.mode;
      if (id !== 'annihilation' && id !== 'ctf') return;
      el.remove();
      resolve(id);
    });
  });
}

/** 選地圖；按「返回」回傳 null（回到選模式） */
export function runMapSelectScreen(
  root: HTMLElement,
  opts: { maps: readonly MapData[]; modeId: ModeId; characterCount: number },
): Promise<MapData | null> {
  const cards = opts.maps
    .map((m, i) => {
      const off = mapUnavailableReason(m, opts.modeId, opts.characterCount);
      return `
      <button class="mode-card map-card" data-map="${i}"${off ? ' disabled' : ''}>
        <img src="${mapPreview(m)}" alt="" />
        <span class="mode-card-name">${m.name}</span>
        <ul>
          ${m.description ? `<li>${m.description}</li>` : ''}
          <li>${m.width}×${m.height}・每方 ${m.teamSize} 人・各 ban ${m.bansPerSide}</li>
        </ul>
        ${off ? `<span class="mode-card-off">${off}</span>` : ''}
      </button>`;
    })
    .join('');
  const el = screen(
    root,
    `<header class="draft-header"><h1>選擇地圖<small>${MODE_NAMES[opts.modeId]}</small></h1></header>
     <div class="mode-grid">${cards}</div>
     <div class="menu-back"><button data-back>← 返回選擇模式</button></div>`,
  );
  return new Promise((resolve) => {
    el.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('[data-back]')) {
        el.remove();
        resolve(null);
        return;
      }
      const btn = target.closest<HTMLButtonElement>('button[data-map]');
      const map = btn && !btn.disabled ? opts.maps[Number(btn.dataset.map)] : undefined;
      if (!map) return;
      el.remove();
      resolve(map);
    });
  });
}

export interface DraftCharacter {
  id: string;
  name: string;
  races: string[];
  stats: UnitStats;
  skillIds: string[];
  passiveIds: string[];
  leaderEffect?: LeaderEffectDef;
}

export interface DraftResult {
  picks: Record<PlayerId, string[]>;
  /** 各方隊長的角色模板 id（必為該方選到的角色） */
  leaders: Record<PlayerId, string>;
  /** 每名角色配備的戰場技能：角色模板 id → 戰場技能 id */
  fieldSkills: Record<string, string>;
}

/** 選角畫面列出的戰場技能（說明已含數值） */
export interface DraftFieldSkill {
  id: string;
  name: string;
  description: string;
}

export interface DraftOptions {
  characters: DraftCharacter[];
  fieldSkills: DraftFieldSkill[];
  teamSize: number;
  bansPerSide: number;
  handoff: Handoff;
  skin: Skin;
}

const raceNames = (c: DraftCharacter) => c.races.map((r) => raceDef(r)?.name ?? r).join('・');

function cardHtml(c: DraftCharacter, cls: string, owner: PlayerId | 'neutral', skin: Skin): string {
  const s = c.stats;
  return `
    <button class="draft-card ${cls}" data-id="${c.id}">
      <img src="${unitPortrait(skin, owner, c.id, c.name.charAt(0), 56)}" alt="" />
      <span class="draft-name">${c.name}</span>
      <span class="draft-race">${raceNames(c)}</span>
      <span class="draft-stats">生命 ${s.maxHp}・速度 ${s.speed}・射程 ${s.atkRange}</span>
    </button>`;
}

function detailHtml(c: DraftCharacter): string {
  const s = c.stats;
  const skills = [...c.passiveIds, ...c.skillIds]
    .map((id) => {
      const def = skillDef(id);
      const tag = def.kind === 'passive' ? '被動' : def.isUltimate ? '大招' : '主動';
      return `<li><strong>${def.name}</strong><small>${tag}</small>${def.description}</li>`;
    })
    .join('');
  const leader = c.leaderEffect ? `<p class="draft-leader">隊長效果：${c.leaderEffect.description}</p>` : '<p class="draft-leader none">無隊長效果</p>';
  return `
    <h3>${c.name}<small>${raceNames(c)}</small></h3>
    <p class="draft-statline">生命 ${s.maxHp}　物攻 ${s.pAtk}　魔攻 ${s.mAtk}　物防 ${s.pDef}　魔防 ${s.mDef}　速度 ${s.speed}　射程 ${s.atkRange}　視野 ${s.vision}　能量 ${s.maxEnergy}</p>
    ${leader}
    <ul class="draft-skills">${skills}</ul>`;
}

export function runDraftScreen(root: HTMLElement, opts: DraftOptions): Promise<DraftResult> {
  const byId = new Map(opts.characters.map((c) => [c.id, c]));
  const charOf = (id: string): DraftCharacter => {
    const c = byId.get(id);
    if (!c) throw new Error(`未定義的角色：${id}`);
    return c;
  };
  const draft: Draft = createDraft(opts.characters.map((c) => c.id), opts.teamSize, opts.bansPerSide);
  const el = document.createElement('div');
  el.id = 'draft';
  root.appendChild(el);

  let selected: string | null = null;
  /** 正在秘密指定隊長的一方；null＝還在 ban pick */
  let leaderSide: PlayerId | null = null;
  /** 秘密步驟中，目前這一方為每名角色選的戰場技能 */
  let fieldChoice: Record<string, string> = {};
  let leaderA: string | null = null;
  const fieldSkills: Record<string, string> = {};

  return new Promise((resolve) => {
    const teamPanel = (side: PlayerId) => {
      const bans = draft.bans[side].map((id) => `<span class="draft-ban">${charOf(id).name}</span>`).join('') || '<span class="draft-empty">—</span>';
      const picks = Array.from({ length: opts.teamSize }, (_, i) => {
        const id = draft.picks[side][i];
        if (!id) return '<div class="draft-slot empty">待選</div>';
        const c = charOf(id);
        return `<div class="draft-slot"><img src="${unitPortrait(opts.skin, side, c.id, c.name.charAt(0), 32)}" alt="" />${c.name}</div>`;
      }).join('');
      return `
        <aside class="draft-team team-${side}">
          <h2>${TEAM_NAMES[side]}</h2>
          <div class="draft-label">禁用</div><div class="draft-bans">${bans}</div>
          <div class="draft-label">陣容</div><div class="draft-picks">${picks}</div>
        </aside>`;
    };

    const render = () => {
      const step = currentStep(draft);
      let banner: string;
      let cards: string;
      let confirm = '';
      if (leaderSide) {
        const side = leaderSide;
        banner = `<span class="team-${side}">${TEAM_NAMES[side]}</span>秘密指定隊長與戰場技能`;
        cards = draft.picks[side].map((id) => cardHtml(charOf(id), id === selected ? 'selected' : '', side, opts.skin)).join('');
        const rows = draft.picks[side]
          .map((id) => {
            const options = opts.fieldSkills
              .map((f) => `<option value="${f.id}"${fieldChoice[id] === f.id ? ' selected' : ''}>${f.name}</option>`)
              .join('');
            return `<label class="draft-field-row">${charOf(id).name}<select data-field-for="${id}"><option value="">— 選擇 —</option>${options}</select></label>`;
          })
          .join('');
        const legend = opts.fieldSkills.map((f) => `<li><strong>${f.name}</strong>${f.description}</li>`).join('');
        cards += `<div class="draft-fields"><div class="draft-label">每名角色配備一種戰場技能（可重複）</div>${rows}<ul class="draft-field-legend">${legend}</ul></div>`;
        const allChosen = draft.picks[side].every((id) => fieldChoice[id]);
        confirm =
          selected && allChosen
            ? `<button class="draft-confirm" data-confirm>確認隊長：${charOf(selected).name}</button>`
            : `<p class="draft-empty">請選擇${[selected ? '' : '隊長', allChosen ? '' : '每名角色的戰場技能'].filter(Boolean).join('與')}</p>`;
      } else if (step) {
        const verb = step.action === 'ban' ? '禁用' : '選擇';
        banner = `<span class="team-${step.side}">${TEAM_NAMES[step.side]}</span>${verb}角色<small>第 ${draft.index + 1} / ${draft.steps.length} 步</small>`;
        cards = opts.characters
          .map((c) => {
            const taken = isTaken(draft, c.id);
            const banned = draft.bans.A.includes(c.id) || draft.bans.B.includes(c.id);
            const cls = [taken ? (banned ? 'banned' : 'taken') : '', c.id === selected ? 'selected' : ''].join(' ');
            return cardHtml(c, cls, 'neutral', opts.skin);
          })
          .join('');
        if (selected) confirm = `<button class="draft-confirm ${step.action}" data-confirm>${verb}${charOf(selected).name}</button>`;
      } else {
        return;
      }
      const order = draft.steps
        .map((s, i) => `<span class="draft-step team-${s.side}${i === draft.index && !leaderSide ? ' now' : ''}${i < draft.index ? ' done' : ''}">${s.action === 'ban' ? '禁' : '選'}</span>`)
        .join('');
      el.innerHTML = `
        <header class="draft-header">
          <h1>${banner}</h1>
          <div class="draft-order">${order}</div>
        </header>
        <div class="draft-body">
          ${teamPanel('A')}
          <main class="draft-main">
            <div class="draft-grid">${cards}</div>
            <section class="draft-detail">${selected ? detailHtml(charOf(selected)) : '<p class="draft-empty">點選角色查看詳情</p>'}${confirm}</section>
          </main>
          ${teamPanel('B')}
        </div>`;
    };

    const askLeader = (side: PlayerId) => {
      leaderSide = null;
      selected = null;
      fieldChoice = {};
      el.innerHTML = '';
      opts.handoff.show(side, '選角完成・秘密指定隊長與戰場技能', () => {
        leaderSide = side;
        render();
      });
    };

    el.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const card = target.closest<HTMLButtonElement>('.draft-card');
      if (card && !card.classList.contains('taken') && !card.classList.contains('banned')) {
        selected = card.dataset.id ?? null;
        render();
        return;
      }
      if (!target.closest('[data-confirm]') || !selected) return;
      if (leaderSide) {
        if (!draft.picks[leaderSide].every((id) => fieldChoice[id])) return;
        Object.assign(fieldSkills, fieldChoice);
        if (leaderSide === 'A') {
          leaderA = selected;
          askLeader('B');
          return;
        }
        if (!leaderA) throw new Error('藍方尚未指定隊長');
        el.remove();
        resolve({ picks: draft.picks, leaders: { A: leaderA, B: selected }, fieldSkills });
        return;
      }
      const error = draftChoose(draft, selected);
      if (error) {
        console.warn(error);
        return;
      }
      selected = null;
      if (currentStep(draft)) render();
      else askLeader('A');
    });

    el.addEventListener('change', (e) => {
      const select = e.target;
      if (!(select instanceof HTMLSelectElement) || !select.dataset.fieldFor) return;
      if (select.value) fieldChoice[select.dataset.fieldFor] = select.value;
      else delete fieldChoice[select.dataset.fieldFor];
      render();
    });

    render();
  });
}
