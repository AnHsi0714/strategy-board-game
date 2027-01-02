// 開戰前的畫面：主選單 →（對電腦時選陣營）→ 選遊玩模式 → 選地圖 → 選角。選角為 ban pick（公開進行，雙方都看得到），選完後雙方輪流在換手遮蔽下
// 秘密指定隊長與每名角色配備的戰場技能；對電腦時電腦那一方自動完成，也不必換手。
// 只負責介面；選角規則在 core/draft.ts。

import type { UnitStats, PlayerId } from '../core/unit';
import { createDraft, currentStep, draftChoose, isTaken, mapUnavailableReason, type Draft } from '../core/draft';
import { skillDef, type LeaderEffectDef } from '../core/skills/defs';
import { raceDef } from '../data/races';
import { TEAM_NAMES, unitPortrait } from '../render/unitArt';
import { DAMAGE_NOTE, handleSkillTextClick, skillTextHtml, skillTextMode, skillTextToggleHtml, STAT_KEYS, statName } from './skillText';
import type { Handoff } from './handoff';
import type { GameState, MapData } from '../core/state';
import type { GameConfig } from '../data/config';
import { mapPreview } from '../render/mapPreview';
import type { Skin, UiImageId } from '../render/skin';
import { mountTitleScene } from '../render/titleScene';
import { icon, namedIcon } from './theme';
import { version } from '../../package.json';
import { aiDraftChoice, aiLoadout } from '../core/aiDraft';
import type { Rng } from '../core/rng';

type ModeId = GameState['modeId'];

const MODE_NAMES: Record<ModeId, string> = { annihilation: '殲滅戰', ctf: '搶奪攻防戰' };

/** 建立全螢幕選單畫面 */
function screen(root: HTMLElement, cls: string, html: string): HTMLElement {
  const el = document.createElement('div');
  el.className = `screen ${cls}`;
  el.innerHTML = html;
  root.appendChild(el);
  return el;
}

/** 開局方式：'normal'＝兩人熱座，'ai'＝對電腦，'quick'＝快速測試（跳過選角與部署，用來檢查地圖） */
export type StartKind = 'normal' | 'ai' | 'quick';

export function runMainMenu(root: HTMLElement, skin: Skin): Promise<StartKind> {
  const title = '戰棋遊戲';
  const el = screen(
    root,
    'title-screen',
    `<canvas class="scene" aria-hidden="true"></canvas>
    <div class="main-menu">
      <h1 class="main-title" data-text="${title}">${title}</h1>
      <p class="main-sub">熱座對戰：兩位玩家輪流使用同一台裝置，換手時畫面會遮蔽；也可以一個人對電腦</p>
      <div class="main-buttons">
        <button type="button" class="btn btn-gold btn-big" data-start="normal">開始對戰</button>
        <button type="button" class="btn btn-big" data-start="ai">對電腦</button>
        <button type="button" class="btn" data-start="quick">快速測試（跳過選角與部署）</button>
      </div>
    </div>
    <p class="main-version">v${version}</p>`,
  );
  const unmount = mountTitleScene(el.querySelector<HTMLCanvasElement>('.scene')!, skin);
  return new Promise((resolve) => {
    for (const btn of el.querySelectorAll<HTMLElement>('[data-start]')) {
      btn.addEventListener('click', () => {
        unmount();
        el.remove();
        const start = btn.dataset.start;
        resolve(start === 'quick' || start === 'ai' ? start : 'normal');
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
        `第 ${c.ctfRoundLimit} 輪結束仍未分出勝負即為平手。`,
      ],
    },
  ];
}

/** 對電腦：玩家選自己是哪一方（藍方在選角與同速時先手），另一方由電腦操作；quick＝隨機陣容、跳過選角與部署。按「返回」回傳 null */
export function runSideSelectScreen(root: HTMLElement): Promise<{ side: PlayerId; quick: boolean } | null> {
  const card = (side: PlayerId, lines: string[]) => `
    <button type="button" class="card mode-card side-card team-${side}" data-side="${side}">
      <span class="mode-art" style="background-image:var(--ui-flag${side})"></span>
      <span class="card-title">${TEAM_NAMES[side]}</span>
      ${lines.map((l) => `<span class="card-line">${l}</span>`).join('')}
    </button>`;
  const el = screen(
    root,
    'menu-screen',
    `<header class="screen-head"><button type="button" class="btn" data-back>← 返回</button><h1>選擇陣營<small>另一方由電腦操作</small></h1></header>
     <div class="mode-grid">
       ${card('A', ['選角時先禁用、先選角。', '完全同速時，單數輪先行動。'])}
       ${card('B', ['選角時後手，但第二段禁用與選角先開始。', '完全同速時，偶數輪先行動。'])}
     </div>
     <label class="fog-toggle side-quick">
       <input type="checkbox" class="sr-only" data-quick />
       <span class="switch" aria-hidden="true"></span>
       <span>快速開始：雙方隨機陣容，跳過選角與部署</span>
     </label>`,
  );
  return new Promise((resolve) => {
    el.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-back]')) {
        el.remove();
        resolve(null);
        return;
      }
      const side = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-side]')?.dataset.side;
      if (side !== 'A' && side !== 'B') return;
      const quick = el.querySelector<HTMLInputElement>('[data-quick]')?.checked ?? false;
      el.remove();
      resolve({ side, quick });
    });
  });
}

/** 選角前先選遊玩模式（雙方共用同一畫面，公開進行）；按「返回」回傳 null */
export function runModeSelectScreen(root: HTMLElement, config: GameConfig): Promise<ModeId | null> {
  const cards = modeCards(config)
    .map(
      (m) => `
      <button type="button" class="card mode-card" data-mode="${m.id}">
        <span class="mode-art" style="background-image:var(--ui-${m.id})"></span>
        <span class="card-title">${m.name}</span>
        ${m.lines.map((l) => `<span class="card-line">${l}</span>`).join('')}
      </button>`,
    )
    .join('');
  const el = screen(
    root,
    'menu-screen',
    `<header class="screen-head"><button type="button" class="btn" data-back>← 返回</button><h1>選擇遊玩模式</h1></header><div class="mode-grid">${cards}</div>`,
  );
  return new Promise((resolve) => {
    el.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-back]')) {
        el.remove();
        resolve(null);
        return;
      }
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-mode]');
      if (!btn || btn.disabled) return;
      const id = btn.dataset.mode;
      if (id !== 'annihilation' && id !== 'ctf') return;
      el.remove();
      resolve(id);
    });
  });
}

/** 地圖縮圖的圖框大小；各張地圖大小不一，都取塞得進框裡的整數格寬 */
const PREVIEW_W = 256;
const PREVIEW_H = 192;

/** 選地圖；「隨機地圖」從這個模式能玩的地圖裡抽一張。按「返回」回傳 null（回到選模式） */
export function runMapSelectScreen(
  root: HTMLElement,
  opts: { maps: readonly MapData[]; modeId: ModeId; characterCount: number },
): Promise<MapData | null> {
  const cards = opts.maps
    .map((m, i) => {
      const off = mapUnavailableReason(m, opts.modeId, opts.characterCount);
      const tile = Math.max(1, Math.floor(Math.min(PREVIEW_W / m.width, PREVIEW_H / m.height)));
      return `
      <button type="button" class="card map-card" data-map="${i}"${off ? ' disabled' : ''}>
        <span class="map-frame"><img src="${mapPreview(m, tile)}" alt="" /></span>
        <span class="map-text">
          <span class="card-title">${m.name}</span>
          ${m.description ? `<span class="card-line">${m.description}</span>` : ''}
          <span class="card-meta">${m.width}×${m.height}・每方 ${m.teamSize} 人・各 ban ${m.bansPerSide}${m.deployLayouts.length > 1 ? `・部署方式 ${m.deployLayouts.length} 種（每次隨機）` : ''}</span>
          ${off ? `<span class="card-off">${off}</span>` : ''}
        </span>
      </button>`;
    })
    .join('');
  const el = screen(
    root,
    'menu-screen',
    `<header class="screen-head">
       <button type="button" class="btn" data-back>← 返回</button>
       <h1>選擇地圖<small>${MODE_NAMES[opts.modeId]}</small></h1>
     </header>
     <div class="map-grid">
       <button type="button" class="card map-card random-card" data-random>
         <span class="map-frame random-frame" aria-hidden="true">？</span>
         <span class="map-text">
           <span class="card-title">隨機地圖</span>
           <span class="card-line">從這個模式能玩的地圖裡隨機抽一張，選角畫面會寫出抽到哪張。</span>
         </span>
       </button>
       ${cards}
     </div>`,
  );
  const playable = opts.maps.filter((m) => !mapUnavailableReason(m, opts.modeId, opts.characterCount));
  return new Promise((resolve) => {
    el.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('[data-back]')) {
        el.remove();
        resolve(null);
        return;
      }
      if (target.closest('[data-random]')) {
        if (playable.length === 0) throw new Error('這個模式沒有能玩的地圖');
        el.remove();
        resolve(playable[Math.floor(Math.random() * playable.length)]);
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
  /** 這局的地圖名稱（隨機地圖時讓玩家知道抽到哪張） */
  mapName: string;
  /** 對電腦時由電腦操作的一方：它的禁用、選角與秘密步驟自動完成，玩家這一方也不必換手遮蔽 */
  ai?: { side: PlayerId; rng: Rng };
}

/** 電腦每一步之間的停頓，讓玩家看得到它禁用、選了誰 */
const AI_DRAFT_DELAY_MS = 700;

const raceNames = (c: DraftCharacter) => c.races.map((r) => raceDef(r)?.name ?? r).join('・');
const avatar = (c: DraftCharacter, owner: PlayerId | 'neutral', skin: Skin) => unitPortrait(skin, owner, c.id, c.name.charAt(0));
/** 一項屬性；省略名稱時只有圖示與數字 */
const stat = (id: UiImageId, value: number, name?: string) => `<span class="stat">${name ? `${icon(id)}${name}` : namedIcon(id)}<b>${value}</b></span>`;

function cardHtml(c: DraftCharacter, cls: string, owner: PlayerId | 'neutral', skin: Skin): string {
  const s = c.stats;
  return `
    <button type="button" class="card draft-card ${cls}" data-id="${c.id}">
      <img class="avatar" src="${avatar(c, owner, skin)}" alt="" />
      <span class="draft-name">${c.name}</span>
      <span class="draft-race">${raceNames(c)}</span>
      <span class="draft-stats">${stat('maxHp', s.maxHp)}${stat('speed', s.speed)}${stat('atkRange', s.atkRange)}</span>
    </button>`;
}

function detailHtml(c: DraftCharacter, skin: Skin): string {
  const s = c.stats;
  const skills = [...c.passiveIds, ...c.skillIds]
    .map((id) => {
      const def = skillDef(id);
      const tag = def.kind === 'passive' ? '被動' : def.isUltimate ? '大招' : '主動';
      return `<li><img class="skill-icon" src="${skin.icon('skill', id)}" alt="" /><div><strong>${def.name}</strong><small>${tag}</small>${skillTextHtml(def, () => s)}</div></li>`;
    })
    .join('');
  const leader = c.leaderEffect ? `<p class="draft-leader">隊長效果：${c.leaderEffect.description}</p>` : '<p class="draft-leader none">無隊長效果</p>';
  return `
    <h2>${c.name}<small>${raceNames(c)}</small></h2>
    <div class="draft-statline">${STAT_KEYS.map((k) => stat(k, s[k], statName(k))).join('')}${stat('energy', s.maxEnergy, '能量')}</div>
    ${leader}
    <div class="panel-head"><h3>技能</h3>${skillTextToggleHtml()}</div>
    <ul class="draft-skills">${skills}</ul>${skillTextMode() === 'detailed' ? DAMAGE_NOTE : ''}`;
}

/** 選角；按「返回」回傳 null（回到選地圖，已選的角色作廢） */
export function runDraftScreen(root: HTMLElement, opts: DraftOptions): Promise<DraftResult | null> {
  const byId = new Map(opts.characters.map((c) => [c.id, c]));
  const charOf = (id: string): DraftCharacter => {
    const c = byId.get(id);
    if (!c) throw new Error(`未定義的角色：${id}`);
    return c;
  };
  const draft: Draft = createDraft(opts.characters.map((c) => c.id), opts.teamSize, opts.bansPerSide);
  const el = screen(root, 'draft', '');

  let selected: string | null = null;
  /** 正在秘密指定隊長的一方；null＝還在 ban pick */
  let leaderSide: PlayerId | null = null;
  /** 秘密步驟中，目前這一方為每名角色選的戰場技能 */
  let fieldChoice: Record<string, string> = {};
  let leaderA: string | null = null;
  const fieldSkills: Record<string, string> = {};

  return new Promise((resolve) => {
    const teamPanel = (side: PlayerId) => {
      const slot = (id: string, cls: string) => `<div class="draft-slot ${cls}"><img class="avatar" src="${avatar(charOf(id), side, opts.skin)}" alt="" /><span>${charOf(id).name}</span></div>`;
      const open = (text: string) => `<div class="draft-slot empty"><span>${text}</span></div>`;
      const bans = Array.from({ length: opts.bansPerSide }, (_, i) => (draft.bans[side][i] ? slot(draft.bans[side][i], 'ban') : open('未禁用'))).join('');
      const picks = Array.from({ length: opts.teamSize }, (_, i) => (draft.picks[side][i] ? slot(draft.picks[side][i], '') : open('待選'))).join('');
      return `
        <aside class="frame draft-team team-${side}" aria-label="${TEAM_NAMES[side]}">
          <h2>${TEAM_NAMES[side]}</h2>
          <h3>禁用</h3><div class="draft-slots draft-bans">${bans}</div>
          <h3>陣容</h3><div class="draft-slots">${picks}</div>
        </aside>`;
    };

    /** 秘密步驟：所有戰場技能的說明 */
    const fieldLegend = `
      <section class="frame draft-fields">
        <h3>戰場技能<small>每名角色配備一種，可重複</small></h3>
        <ul class="draft-skills">${opts.fieldSkills
          .map((f) => `<li><img class="skill-icon" src="${opts.skin.icon('field', f.id)}" alt="" /><div><strong>${f.name}</strong><p>${f.description}</p></div></li>`)
          .join('')}</ul>
      </section>`;

    /** 秘密步驟：角色卡下面接著選它配備的戰場技能 */
    const leaderCard = (id: string, side: PlayerId) => {
      const chosen = fieldChoice[id];
      const options = opts.fieldSkills.map((f) => `<option value="${f.id}"${chosen === f.id ? ' selected' : ''}>${f.name}</option>`).join('');
      return `
        <div class="draft-pick">
          ${cardHtml(charOf(id), id === selected ? 'selected' : '', side, opts.skin)}
          <label class="draft-field${chosen ? '' : ' empty'}">
            ${chosen ? `<img src="${opts.skin.icon('field', chosen)}" alt="" />` : ''}
            <select data-field-for="${id}" aria-label="${charOf(id).name}的戰場技能"><option value="">選技能</option>${options}</select>
          </label>
        </div>`;
    };

    const render = () => {
      const step = currentStep(draft);
      let banner: string;
      let cards: string;
      let order = '';
      let confirm = '';
      if (leaderSide) {
        const side = leaderSide;
        banner = `<span class="team-${side}">${TEAM_NAMES[side]}</span>秘密指定隊長與戰場技能`;
        cards = draft.picks[side].map((id) => leaderCard(id, side)).join('');
        const allChosen = draft.picks[side].every((id) => fieldChoice[id]);
        confirm =
          selected && allChosen
            ? `<button type="button" class="btn btn-gold btn-big" data-confirm>確認隊長：${charOf(selected).name}</button>`
            : `<p class="draft-todo">請選擇${[selected ? '' : '隊長', allChosen ? '' : '每名角色的戰場技能'].filter(Boolean).join('與')}</p>`;
      } else if (step) {
        const verb = step.action === 'ban' ? '禁用' : '選擇';
        const aiTurn = opts.ai?.side === step.side;
        banner = `<span class="team-${step.side}">${TEAM_NAMES[step.side]}${aiTurn ? '（電腦）' : ''}</span>${verb}角色${aiTurn ? '中…' : ''}<small>第 ${draft.index + 1} / ${draft.steps.length} 步</small>`;
        order = `<div class="draft-order">${draft.steps
          .map((s, i) => `<span class="draft-step team-${s.side}${i === draft.index ? ' now' : ''}${i < draft.index ? ' done' : ''}">${s.action === 'ban' ? '禁' : '選'}</span>`)
          .join('')}</div>`;
        cards = opts.characters
          .map((c) => {
            const taken = isTaken(draft, c.id);
            const banned = draft.bans.A.includes(c.id) || draft.bans.B.includes(c.id);
            const cls = [taken ? (banned ? 'banned' : 'taken') : '', c.id === selected ? 'selected' : ''].join(' ');
            return cardHtml(c, cls, 'neutral', opts.skin);
          })
          .join('');
        if (selected && !aiTurn) confirm = `<button type="button" class="btn ${step.action === 'ban' ? 'btn-red' : 'btn-gold'} btn-big" data-confirm>${verb}${charOf(selected).name}</button>`;
        if (aiTurn) scheduleAiChoice();
      } else {
        return;
      }
      const head = `<header class="screen-head"><button type="button" class="btn" data-back>← 返回</button><h1>${banner}</h1><span class="draft-map">地圖：${opts.mapName}</span>${order}</header>`;
      const grid = `<main class="draft-grid">${cards}</main>`;
      const detail = `
        <section class="frame draft-detail">
          <div class="draft-info">${selected ? detailHtml(charOf(selected), opts.skin) : '<p class="draft-empty">點選角色查看詳情</p>'}</div>
          ${confirm ? `<div class="draft-action">${confirm}</div>` : ''}
        </section>`;
      // 手機版的角色格自己捲動，重畫後要留在原本看到的位置
      const scroller = () => el.querySelector('.draft-left, .draft-grid');
      const scroll = scroller()?.scrollTop ?? 0;
      el.classList.toggle('secret', leaderSide !== null);
      el.innerHTML = leaderSide
        ? `${head}<div class="draft-left">${grid}${fieldLegend}</div><div class="draft-right">${detail}${teamPanel(leaderSide === 'A' ? 'B' : 'A')}</div>`
        : `${head}${teamPanel('A')}${grid}${detail}${teamPanel('B')}`;
      scroller()?.scrollTo(0, scroll);
    };

    /** 一方的隊長與戰場技能定案：藍方定完換紅方，紅方定完選角結束 */
    const finishLeader = (side: PlayerId, leader: string, choice: Record<string, string>) => {
      Object.assign(fieldSkills, choice);
      if (side === 'A') {
        leaderA = leader;
        askLeader('B');
        return;
      }
      if (!leaderA) throw new Error('藍方尚未指定隊長');
      el.remove();
      resolve({ picks: draft.picks, leaders: { A: leaderA, B: leader }, fieldSkills });
    };

    const askLeader = (side: PlayerId) => {
      leaderSide = null;
      selected = null;
      fieldChoice = {};
      el.innerHTML = '';
      const ai = opts.ai;
      if (ai?.side === side) {
        const loadout = aiLoadout(draft.picks[side], (id) => charOf(id).leaderEffect !== undefined, opts.fieldSkills.map((f) => f.id), ai.rng);
        finishLeader(side, loadout.leader, loadout.fieldSkills);
        return;
      }
      const reveal = () => {
        leaderSide = side;
        render();
      };
      // 對電腦時只有一位玩家，不必遮住畫面換手
      if (ai) reveal();
      else opts.handoff.show(side, '選角完成・秘密指定隊長與戰場技能', reveal);
    };

    /** 電腦的禁用／選角：停頓一下再選，選完接著畫下一步 */
    let aiTimer: number | null = null;
    const scheduleAiChoice = () => {
      const ai = opts.ai;
      if (!ai || aiTimer !== null) return;
      aiTimer = window.setTimeout(() => {
        aiTimer = null;
        const error = draftChoose(draft, aiDraftChoice(draft, ai.rng));
        if (error) throw new Error(`電腦選角失敗：${error}`);
        selected = null;
        if (currentStep(draft)) render();
        else askLeader('A');
      }, AI_DRAFT_DELAY_MS);
    };

    /** 現在是不是電腦在禁用或選角（玩家只能看角色詳情，不能替它選） */
    const aiChoosing = () => {
      const step = currentStep(draft);
      return leaderSide === null && !!step && opts.ai?.side === step.side;
    };

    el.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('[data-back]')) {
        if (aiTimer !== null) window.clearTimeout(aiTimer);
        el.remove();
        resolve(null);
        return;
      }
      if (handleSkillTextClick(target)) {
        render();
        el.querySelector<HTMLElement>('[data-skill-text][aria-pressed="true"]')?.focus();
        return;
      }
      const card = target.closest<HTMLButtonElement>('.draft-card');
      if (card && !card.classList.contains('taken') && !card.classList.contains('banned')) {
        selected = card.dataset.id ?? null;
        render();
        return;
      }
      if (!target.closest('[data-confirm]') || !selected || aiChoosing()) return;
      if (leaderSide) {
        if (!draft.picks[leaderSide].every((id) => fieldChoice[id])) return;
        finishLeader(leaderSide, selected, fieldChoice);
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
