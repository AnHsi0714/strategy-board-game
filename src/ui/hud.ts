// HUD（HTML 疊層）：棋盤上方的行動順序條、輪次、目前/選取單位卡（血量·護盾·能量條、屬性）、
// 技能列（主動技可點擊）、hover 格子資訊、地形圖例（程序化縮圖）、操作按鈕。

import type { Pos } from '../core/grid';
import { DIR_VECTORS, add, inBounds, posKey } from '../core/grid';
import type { GameState, TileState } from '../core/state';
import { tileAt, unitById } from '../core/state';
import { effectiveStats, isAlive, playerOwner } from '../core/unit';
import type { PlayerId, Unit, moveBreakdown } from '../core/unit';
import { skillDef, statusDef } from '../core/skills/defs';
import { castBlockReason, skillCost } from '../core/skills/skillSystem';
import { isStealthed, raceCombosOf } from '../core/skills/traits';
import { terrainDef, allTerrains, isPipe, isWater, pipeOpenings } from '../core/terrain/terrain';
import { STRONG_WIND, effectiveWindAt } from '../core/terrain/wind';
import { isAquatic } from '../core/terrain/water';
import { perspectiveOf } from '../core/vision';
import { fortressAt, wallAt } from '../core/fortress';
import { type FieldSkillState, fieldSkillBlockReason, fieldSkillCooldown, fieldSkillDef } from '../core/fieldSkills';
import { fieldSkillText } from './fieldSkillText';
import type { Perspective } from '../core/knowledge';
import { raceDef } from '../data/races';
import { terrainThumb } from '../render/terrainArt';
import { TEAM_NAMES, unitPortrait } from '../render/unitArt';
import { itemsPanelHtml } from './shop';
import { modeStatusHtml } from './modeStatus';
import type { Victory } from '../core/modes/mode';
import { version } from '../../package.json';

export interface HudCallbacks {
  onEndTurn(): void;
  onEndStealth(): void;
  onToggleFog(enabled: boolean): void;
  /** 點擊主動技（再點一次可取消瞄準） */
  onSkillClick(skillId: string): void;
  /** 目前行動方發動自己攜帶的戰場技能（瞄準中再按一次＝取消） */
  onFieldSkill(): void;
  /** 該方插入「我的回合」 */
  onInterrupt(player: PlayerId): void;
  onBuyItem(itemId: string): void;
  /** 賣出目前行動者第 slot 格的裝備 */
  onSellItem(slot: number): void;
}

export interface HudFrame {
  selectedUnitId: string | null;
  /** 戰場技能正在點地圖指定目標 */
  pendingField: boolean;
  /** 選取單位＝目前行動者時的剩餘移動點，否則 null */
  movePointsLeft: number | null;
  /** 選取單位＝目前行動者時，本回合移動點的算法（回合開始時算好，回合中途速度變化不影響） */
  moveInfo: ReturnType<typeof moveBreakdown> | null;
  /** 瞄準中的技能（高亮該按鈕） */
  pendingSkillId: string | null;
  /** 選取單位是目前行動者、可以普攻與施放技能（分出勝負後為 false） */
  canAct: boolean;
  /** 滑鼠所在格（顯示地形資訊） */
  hoverPos: Pos | null;
  winner: Victory | null;
}

export interface Hud {
  update(state: GameState, frame: HudFrame): void;
}

const DIR_NAMES: Record<string, string> = { N: '北', E: '東', S: '南', W: '西' };
const LEVEL_NAMES = ['零', '一', '二', '三', '四'];

export interface TileView {
  /** 觀看方的視角：實際風級依其所知計算（null／省略＝全知） */
  perspective?: Perspective | null;
  /** 迷霧中的記憶快照：依快照描述，且不顯示需要即時觀察的資訊 */
  memory?: TileState;
}

/** 本回合移動點的算法：「速度 41 ÷ 10 ＝ 4.1（基礎 31、冰面 +10）」；每走一格基本耗 1，地形另計 */
function moveCalcHtml(unit: Unit, info: ReturnType<typeof moveBreakdown>): string {
  const mult = info.pct ? ` × ${(1 + info.pct / 100).toFixed(2).replace(/\.?0+$/, '')}` : '';
  const sources = [`基礎 ${unit.base.speed}`, ...info.factors.map((f) => `${f.label} ${f.amount}`)].join('、');
  return `<div class="move-calc" title="每回合開始時以速度算出移動點；每走一格基本耗 1 點，風、水流、爬坡與搬運另計，不足一步的零頭作廢">
      本回合移動點：速度 ${info.speed} ÷ 10${mult} ＝ ${info.points.toFixed(1)}<small>（${sources}）</small>
    </div>`;
}

/** 格子資訊描述，例如「平地　三級北風」「雪地（2 級）」「障礙物（生命 50）」 */
export function describeTile(state: GameState, pos: Pos, view: TileView = {}): string {
  const tile = view.memory ?? tileAt(state, pos);
  const parts: string[] = [terrainDef(tile.terrainId).name];
  if (tile.fortress) parts.push(`${TEAM_NAMES[tile.fortress.owner]}堡壘${tile.fortress.wall ? '城牆' : ''}`);
  if (tile.height) parts.push(`高度 ${tile.height}`);
  // 管道走向由地圖固定的相鄰管道決定，記憶中的格子也照樣顯示
  if (isPipe(tile)) {
    const openings = pipeOpenings((d) => {
      const q = add(pos, DIR_VECTORS[d]);
      return inBounds(q, state.map.width, state.map.height) ? tileAt(state, q) : undefined;
    });
    parts.push(`開口：${openings.map((d) => DIR_NAMES[d]).join('、')}`);
  }
  if (view.memory) {
    parts.push('（記憶）');
    if (tile.terrainId === 'snow') parts.push(`積雪 ${tile.snowLevel ?? 1} 級`);
    if (tile.wind) parts.push(`${DIR_NAMES[tile.wind.dir]}風（基礎 ${tile.wind.level} 級）`);
    if (tile.flow && isWater(tile)) parts.push(`水流向${DIR_NAMES[tile.flow.dir]}`);
    return parts.join('　');
  }
  if (tile.obstacleHp !== undefined) parts.push(`生命 ${tile.obstacleHp}`);
  const fortress = tile.fortress?.wall ? fortressAt(state, pos) : undefined;
  const wall = fortress ? wallAt(fortress, pos) : undefined;
  if (fortress && wall) parts.push(`城牆生命 ${wall.hp}/${fortress.wallHp}${wall.pShield || wall.mShield ? `（盾 ${wall.pShield}/${wall.mShield}）` : ''}`);
  if (tile.terrainId === 'snow') {
    const lv = tile.snowLevel ?? 1;
    const penalty = state.config.snowSpeedPenalty[lv];
    parts.push(`積雪 ${lv} 級${penalty ? `（速度 ${penalty}）` : '（薄霜）'}`);
    parts.push(`踩踏 ${tile.snowPasses ?? 0}/${state.config.snowPassDowngrade}`);
  }
  if (tile.terrainId === 'ice') parts.push(`速度 +${state.config.iceSpeedBonus}`);
  if (tile.wind) {
    const eff = effectiveWindAt(state, pos, { perspective: view.perspective })?.level ?? 0;
    const kind = eff >= STRONG_WIND ? '強風' : eff > 0 ? '弱風' : '無風';
    const decay = eff !== tile.wind.level ? `（基礎 ${tile.wind.level} 級，被擋衰減）` : '';
    parts.push(eff > 0 ? `${LEVEL_NAMES[eff]}級${DIR_NAMES[tile.wind.dir]}風・${kind}${decay}` : `${DIR_NAMES[tile.wind.dir]}風被擋住${decay}`);
  }
  if (tile.flow && isWater(tile)) parts.push(`水流向${DIR_NAMES[tile.flow.dir]}`);
  if (tile.terrainId === 'station') {
    parts.push(tile.stationCooldown ? `充能中（${tile.stationCooldown} 輪）` : '可補充能量');
  }
  return parts.join('　');
}

function bar(cls: string, value: number, max: number, label: string, extra = ''): string {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return `
    <div class="bar ${cls}">
      <div class="bar-fill" style="width:${pct.toFixed(1)}%"></div>
      ${extra}
      <span class="bar-label">${label}</span>
    </div>`;
}

function unitCardHtml(state: GameState, unit: Unit, frame: HudFrame): string {
  const s = effectiveStats(unit, state);
  const shieldMax = s.pDef + s.mDef;
  const portrait = unitPortrait(unit.owner, unit.classId, unit.name.charAt(0), 56);
  const move =
    frame.movePointsLeft !== null
      ? `<span class="chip chip-move">移動點 ${frame.movePointsLeft.toFixed(1)}${frame.moveInfo ? ` / ${frame.moveInfo.points.toFixed(1)}` : ''}</span>`
      : '';
  const moveCalc = frame.moveInfo ? moveCalcHtml(unit, frame.moveInfo) : '';
  const aquatic = isAquatic(unit);
  const raceNames = unit.races.map((r) => raceDef(r)?.name ?? r).join('・');
  const raceChip = raceNames || aquatic ? `<span class="chip chip-race">${raceNames}${aquatic ? '・適水' : ''}</span>` : '';
  const comboChip = raceCombosOf(state, unit)
    .map((combo) => `<span class="chip chip-buff" title="${combo.description}">${combo.name}</span>`)
    .join('');
  const statusChips = unit.statuses
    .map((s) => {
      const def = statusDef(s.id);
      const left = s.duration > 0 ? ` ${s.duration} ${def.tick ? '回合' : '輪'}` : '';
      const { stacking } = def;
      const stacks = stacking ? ` ${s.stacks ?? 1} 層` : '';
      return `<span class="chip chip-${def.kind}" title="${def.description}">${def.name}${stacks}${left}</span>`;
    })
    .join('');
  const leaderChip =
    unit.leaderEffect && unit.owner !== 'neutral' && state.leaders[unit.owner] === unit.id
      ? `<span class="chip chip-buff" title="${unit.leaderEffect.description}">隊長</span>`
      : '';
  const costText = unit.attackCost > 0 ? `（普攻 −${unit.attackCost}）` : '';
  const drown = unit.drownCount > 0 ? `<span class="chip chip-warn">落水 ${unit.drownCount}/${state.config.drownDeathCount}</span>` : '';
  const inWater =
    isWater(tileAt(state, unit.pos)) && !aquatic
      ? '<span class="chip chip-warn">在水中！本輪結束將落水</span>'
      : '';
  return `
    <div class="unit-head team-${unit.owner}">
      <img class="portrait" src="${portrait}" alt="" />
      <div class="unit-title">
        <strong>${unit.name}</strong>
        <span class="team-tag team-${unit.owner}">${TEAM_NAMES[unit.owner]}</span>
        <div class="chips">${leaderChip}${raceChip}${comboChip}${move}${statusChips}${drown}${inWater}</div>
      </div>
    </div>
    ${moveCalc}
    ${bar('bar-hp', unit.hp, s.maxHp, `生命 ${unit.hp} / ${s.maxHp}`)}
    ${bar('bar-shield', unit.pShield + unit.mShield, shieldMax, `物盾 ${unit.pShield}　魔盾 ${unit.mShield}`)}
    ${s.maxEnergy > 0 ? bar('bar-energy', unit.energy, s.maxEnergy, `能量 ${unit.energy} / ${s.maxEnergy}${costText}`) : ''}
    <div class="stat-grid">
      <span title="物理攻擊"><i class="ico ico-patk"></i>${s.pAtk}</span>
      <span title="魔法攻擊"><i class="ico ico-matk"></i>${s.mAtk}</span>
      <span title="攻擊射程"><i class="ico ico-range"></i>${s.atkRange}</span>
      <span title="物理防禦"><i class="ico ico-pdef"></i>${s.pDef}</span>
      <span title="魔法防禦"><i class="ico ico-mdef"></i>${s.mDef}</span>
      <span title="速度"><i class="ico ico-speed"></i>${s.speed}</span>
      <span title="視野"><i class="ico ico-vision"></i>${s.vision}</span>
      <span title="金幣"><i class="ico ico-gold"></i>${unit.gold}</span>
    </div>`;
}

/** 目前行動角色配備的戰場技能；雙方都有「插入我的回合」按鈕（另一方按下後先換手，配備與否不洩漏） */
function fieldPanelHtml(state: GameState, current: Unit, pending: boolean): string {
  const interrupt = (['A', 'B'] satisfies PlayerId[])
    .map((p) => `<button class="field-interrupt" data-interrupt="${p}">${TEAM_NAMES[p]}：插入「我的回合」</button>`)
    .join('');
  const fs = current.fieldSkill;
  if (!fs) return `<div class="empty">${current.name}沒有配備戰場技能</div>${interrupt}`;
  const def = fieldSkillDef(fs.id);
  const blocked = fieldSkillBlockReason(state, current);
  return `
    <button class="skill-btn${pending ? ' pending' : ''}" data-field ${blocked ? 'disabled' : ''} title="${blocked ?? ''}">
      <span class="skill-name">${def.name}<small>${fieldSkillLimitText(state, fs)}</small></span>
      <span class="skill-desc">${fieldSkillText(state.config, fs.id)}</span>
    </button>
    ${interrupt}`;
}

/** 次數制顯示剩餘次數；CD 制顯示冷卻中的剩餘回合或 CD 值 */
function fieldSkillLimitText(state: GameState, fs: FieldSkillState): string {
  if (fs.charges !== undefined) return `剩 ${fs.charges} 次`;
  return fs.cd > 0 ? `冷卻 ${fs.cd}` : `CD ${fieldSkillCooldown(state.config, fs.id) ?? 0}`;
}

function skillListHtml(state: GameState, unit: Unit, frame: HudFrame): string {
  if (unit.skills.length === 0 && unit.passiveIds.length === 0) {
    return `<div class="empty">${unit.creep ? '野怪沒有技能' : '此角色尚無技能'}</div>`;
  }
  const passiveRow = (id: string, cd = 0) => {
    const def = skillDef(id);
    const maxCd = def.kind === 'passive' ? def.cd : undefined;
    const cdText = cd > 0 ? `・冷卻 ${cd}` : maxCd ? `・CD ${maxCd}` : '';
    return `
      <div class="skill-passive">
        <span class="skill-name">◇ ${def.name}<small>被動${cdText}</small></span>
        <span class="skill-desc">${def.description}</span>
      </div>`;
  };
  const rows = unit.skills.map((inst) => {
    const def = skillDef(inst.skillId);
    if (def.kind === 'passive') return passiveRow(inst.skillId, inst.cd);
    const cost = skillCost(state, unit, def);
    const costText = [cost.energy > 0 || cost.hp === 0 ? `⚡${cost.energy}` : '', cost.hp > 0 ? `♡${cost.hp}` : ''].filter(Boolean).join(' ');
    const info: string[] = [`<span class="cost">${costText}</span>`];
    info.push(inst.cd > 0 ? `<span class="cd on">冷卻 ${inst.cd}</span>` : `<span class="cd">CD ${def.cd}</span>`);
    if (inst.chargesLeft !== undefined) info.push(`剩 ${inst.chargesLeft} 次`);

    const blocked = castBlockReason(state, unit, inst.skillId);
    const pending = frame.pendingSkillId === inst.skillId;
    const usable = frame.canAct;
    return `
      <button class="skill-btn${pending ? ' pending' : ''}${def.isUltimate ? ' ult' : ''}" data-skill="${inst.skillId}"
        ${usable && !blocked ? '' : 'disabled'} title="${blocked ?? ''}">
        <span class="skill-name">${def.name}${def.isUltimate ? '<small>大招</small>' : ''}</span>
        <span class="skill-info">${info.join('')}</span>
        <span class="skill-desc">${def.description}</span>
      </button>`;
  });
  const endStealth =
    frame.movePointsLeft !== null && !frame.winner && isStealthed(unit)
      ? '<button class="skill-btn" data-end-stealth><span class="skill-name">提前結束隱身</span><span class="skill-desc">不消耗行動</span></button>'
      : '';
  return endStealth + unit.passiveIds.map((id) => passiveRow(id)).join('') + rows.join('');
}

export function initHud(container: HTMLElement, orderBar: HTMLElement, callbacks: HudCallbacks, initialFogOn: boolean): Hud {
  const legendHtml = allTerrains()
    .map(
      (t) => `
      <span class="legend-item">
        <img class="legend-swatch" src="${terrainThumb(t.id)}" alt="" />${t.name}
      </span>`,
    )
    .join('');

  container.innerHTML = `
    <header class="hud-header">
      <h2>戰棋遊戲</h2>
      <span class="version">v${version}</span>
      <button class="hud-collapse" id="hud-collapse" aria-expanded="true">收合</button>
    </header>
    <div class="round-row">
      <div id="hud-round"></div>
      <label class="fog-toggle">
        <input type="checkbox" id="hud-fog" ${initialFogOn ? 'checked' : ''} />
        <span class="switch"></span>
        <span id="hud-fog-label"></span>
      </label>
    </div>
    <div class="hud-body">
      <div id="hud-mode" class="mode-status"></div>
      <section class="panel" id="hud-unit"></section>
      <section class="panel">
        <h3>技能</h3>
        <div id="hud-skills"></div>
      </section>
      <section class="panel">
        <h3>戰場技能</h3>
        <div id="hud-field"></div>
      </section>
      <section class="panel">
        <h3>裝備</h3>
        <div id="hud-items"></div>
      </section>
      <section class="panel">
        <h3>地形</h3>
        <div class="legend">${legendHtml}</div>
      </section>
      <p class="hint">
        <kbd>左鍵</kbd> 選取／移動　<kbd>右鍵</kbd> 攻擊（含障礙物）<br>
        點技能後 <kbd>左鍵</kbd> 目標施放，<kbd>右鍵</kbd>/<kbd>Esc</kbd> 取消
      </p>
    </div>
    <div id="hud-tile" class="tile-info"></div>
    <button id="hud-endturn">結束回合 <kbd>Space</kbd></button>
  `;
  const endBtn = container.querySelector<HTMLButtonElement>('#hud-endturn')!;
  endBtn.addEventListener('click', () => callbacks.onEndTurn());
  // HUD 在畫面下方時（窄螢幕），收合後只留輪次、格子資訊與結束回合，讓出棋盤空間；按鈕只在窄螢幕顯示
  const collapseBtn = container.querySelector<HTMLButtonElement>('#hud-collapse')!;
  collapseBtn.addEventListener('click', () => {
    const collapsed = container.classList.toggle('collapsed');
    collapseBtn.textContent = collapsed ? '展開' : '收合';
    collapseBtn.setAttribute('aria-expanded', String(!collapsed));
  });

  const roundEl = container.querySelector<HTMLElement>('#hud-round')!;
  const modeEl = container.querySelector<HTMLElement>('#hud-mode')!;
  const unitEl = container.querySelector<HTMLElement>('#hud-unit')!;
  const skillsEl = container.querySelector<HTMLElement>('#hud-skills')!;
  const itemsEl = container.querySelector<HTMLElement>('#hud-items')!;
  const fieldEl = container.querySelector<HTMLElement>('#hud-field')!;
  fieldEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!btn || btn.disabled) return;
    if (btn.dataset.field !== undefined) callbacks.onFieldSkill();
    else if (btn.dataset.interrupt === 'A' || btn.dataset.interrupt === 'B') callbacks.onInterrupt(btn.dataset.interrupt);
  });
  const tileEl = container.querySelector<HTMLElement>('#hud-tile')!;
  const fogInput = container.querySelector<HTMLInputElement>('#hud-fog')!;
  const fogLabel = container.querySelector<HTMLElement>('#hud-fog-label')!;

  const syncFogLabel = () => {
    fogLabel.textContent = fogInput.checked ? '迷霧開' : '迷霧關（除錯）';
  };
  syncFogLabel();
  fogInput.addEventListener('change', () => {
    syncFogLabel();
    callbacks.onToggleFog(fogInput.checked);
  });

  // 技能按鈕以事件代理處理（每幀可能重建 innerHTML，直接掛按鈕會掉監聽）
  skillsEl.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('[data-end-stealth]')) {
      callbacks.onEndStealth();
      return;
    }
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-skill]');
    if (btn && !btn.disabled) callbacks.onSkillClick(btn.dataset.skill!);
  });
  itemsEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-buy], button[data-sell]');
    if (!btn || btn.disabled) return;
    if (btn.dataset.buy !== undefined) callbacks.onBuyItem(btn.dataset.buy);
    else if (btn.dataset.sell !== undefined) callbacks.onSellItem(Number(btn.dataset.sell));
  });

  // 每幀重設 innerHTML 會打斷點擊，內容沒變就不動 DOM
  const last = { round: '', mode: '', unit: '', skills: '', items: '', field: '', order: '', tile: '' };
  const setHtml = (el: HTMLElement, key: keyof typeof last, html: string) => {
    if (last[key] !== html) {
      el.innerHTML = html;
      last[key] = html;
    }
  };

  return {
    update(state, frame) {
      const currentId = state.turnQueue.currentUnitId();
      const current = currentId ? unitById(state, currentId) : undefined;
      const roundHtml = frame.winner
        ? frame.winner.winner === 'draw'
          ? '<span class="winner">平手！</span>'
          : `<span class="winner team-${frame.winner.winner}">${TEAM_NAMES[frame.winner.winner]}獲勝！</span>`
        : `<span class="round-badge">第 ${state.round} 輪</span>${
            current ? `<span class="turn-of team-${current.owner}">${TEAM_NAMES[current.owner]}・${current.name}</span>` : ''
          }`;
      setHtml(roundEl, 'round', roundHtml);
      endBtn.disabled = !!frame.winner;
      setHtml(fieldEl, 'field', current && !frame.winner ? fieldPanelHtml(state, current, frame.pendingField) : '');

      // 頂部行動順序條：已行動（淡化）→ 目前 → 未行動（依目前速度即時排序）。
      // 迷霧開啟時以目前行動方的視角只列我方，避免熱座時洩漏敵方速度與順位。
      const viewer = current ? playerOwner(current) : undefined;
      const hideEnemies = !state.config.debugFullVision && !frame.winner && viewer !== undefined;
      setHtml(modeEl, 'mode', modeStatusHtml(state, hideEnemies && viewer !== undefined ? viewer : null));
      const toUnits = (ids: string[]) =>
        ids
          .map((id) => unitById(state, id))
          .filter((u): u is Unit => u !== undefined && isAlive(u) && (!hideEnemies || u.owner === viewer));
      const turnChip = (u: Unit, cls: string) => {
        const speed = effectiveStats(u, state).speed;
        const img = unitPortrait(u.owner, u.classId, u.name.charAt(0), 40);
        return `<div class="turn-chip team-${u.owner} ${cls}" title="${u.name}（速度 ${speed}）">
            <img src="${img}" alt="" /><span class="turn-name">${u.name}</span><span class="turn-speed">${speed}</span></div>`;
      };
      const actedIds = state.turnQueue.actedOrder().filter((id) => id !== currentId);
      const actedHtml = toUnits(actedIds).map((u) => turnChip(u, 'done')).join('');
      const queueHtml = toUnits(state.turnQueue.toArray(state))
        .map((u) => turnChip(u, u.id === currentId ? 'active' : ''))
        .join('');
      setHtml(
        orderBar,
        'order',
        `<span class="turn-round">第 ${state.round} 輪<small>行動順序</small></span>
         <div class="turn-track">${actedHtml}${queueHtml}</div>
         ${hideEnemies ? '<span class="turn-fog">迷霧中・僅顯示我方</span>' : ''}`,
      );

      // hover 格子資訊
      // 迷霧下：沒探索過的格子不透露地形；看不見的格子依記憶描述
      let tileHtml = '<em>指向格子查看地形</em>';
      if (frame.hoverPos) {
        const key = posKey(frame.hoverPos);
        const perspective = hideEnemies && viewer !== undefined ? perspectiveOf(state, viewer) : null;
        const visible = perspective?.visible ?? null;
        const memory = perspective && !perspective.visible.has(key) ? perspective.memory.get(key) : undefined;
        const tileView: TileView = { perspective, memory };
        const terrainId = (memory ?? tileAt(state, frame.hoverPos)).terrainId;
        tileHtml =
          visible && !visible.has(key) && !memory
            ? '<em>未探索的區域</em>'
            : `<img class="legend-swatch" src="${terrainThumb(terrainId)}" alt="" />
           <span class="coord">${frame.hoverPos.x},${frame.hoverPos.y}</span>${describeTile(state, frame.hoverPos, tileView)}`;
      }
      setHtml(tileEl, 'tile', tileHtml);

      const unit = frame.selectedUnitId ? unitById(state, frame.selectedUnitId) : undefined;
      if (!unit) {
        setHtml(unitEl, 'unit', '<div class="empty">未選取單位</div>');
        setHtml(skillsEl, 'skills', '');
        setHtml(itemsEl, 'items', '');
        return;
      }
      setHtml(unitEl, 'unit', unitCardHtml(state, unit, frame));
      setHtml(skillsEl, 'skills', skillListHtml(state, unit, frame));
      setHtml(itemsEl, 'items', itemsPanelHtml(state, unit, frame.movePointsLeft !== null && !frame.winner));
    },
  };
}
