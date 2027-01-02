// HUD（HTML 疊層）：棋盤上方的行動順序條（含輪次）、行動方、目前/選取單位卡（血量·護盾·能量條、屬性）、
// 技能與戰場技能的圖示格（主動技可點擊）、裝備欄（買賣在商店頁面，見 shop.ts）、hover 格子資訊（地形、高度等）與收在「?」裡的操作說明。沒東西可顯示的面板整個不列。
// 版面只放圖示與數字，名稱、說明與不能用的原因放進提示框（tooltip.ts）。

import type { Pos } from '../core/grid';
import { DIR_VECTORS, add, eq, inBounds, posKey } from '../core/grid';
import type { GameState, TileState } from '../core/state';
import { tileAt, unitById } from '../core/state';
import { effectiveStats, isAlive, playerOwner } from '../core/unit';
import type { PlayerId, Unit, moveBreakdown } from '../core/unit';
import { skillDef, statusDef } from '../core/skills/defs';
import { castBlockReason, skillCost } from '../core/skills/skillSystem';
import { isStealthed, raceCombosOf } from '../core/skills/traits';
import { terrainDef, isHitBased, isPipe, isWater, obstacleMaxHp, pipeOpenings, sealsToCeiling, standHeight } from '../core/terrain/terrain';
import { obstacleHitAmount } from '../core/combat';
import { STRONG_WIND, effectiveWindAt } from '../core/terrain/wind';
import { isAquatic } from '../core/terrain/water';
import { canSeeUnit, perspectiveOf } from '../core/vision';
import { fortressAt, wallAt } from '../core/fortress';
import { type FieldSkillState, fieldSkillBlockReason, fieldSkillCooldown, fieldSkillDef } from '../core/fieldSkills';
import { fieldSkillText } from './fieldSkillText';
import { type Perspective, rememberedTile } from '../core/knowledge';
import { raceDef } from '../data/races';
import { terrainThumb } from '../render/mapPreview';
import { TEAM_NAMES, unitLook, unitPortrait } from '../render/unitArt';
import { creepInfoHtml, itemEffectText } from './shop';
import { modeStatusHtml } from './modeStatus';
import { itemDef } from '../core/items';
import type { Victory } from '../core/modes/mode';
import { UI_IMAGES, type Skin, type UiImageId } from '../render/skin';
import { icon, namedIcon } from './theme';
import { DAMAGE_NOTE, handleSkillTextClick, hasShieldedDamage, skillTextHtml, skillTextMode, skillTextToggleHtml } from './skillText';
import { initTooltips, tipAttr, tipSource } from './tooltip';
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
  /** 替目前行動者打開商店頁面 */
  onOpenShop(): void;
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
  /** 對電腦時由電腦操作的一方；null＝熱座 */
  aiSide: PlayerId | null;
  /** 對電腦時看畫面的玩家（電腦行動時 HUD 仍以這一方的視角顯示）；null＝目前行動方（熱座） */
  viewer: PlayerId | null;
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
  /** 看畫面的一方目前行動的角色：可破壞地形寫出它普攻要打幾下 */
  attacker?: Unit;
}

/**
 * 可破壞地形的生命（次數制寫剩幾下）、目前行動的角色要打幾下、打破後變成什麼；
 * 第一個是放在地形那一行的生命，其餘各佔一行
 */
function obstacleNotes(state: GameState, tile: TileState, attacker: Unit | undefined): { life: string; lines: string[] } | null {
  const max = obstacleMaxHp(state.map, tile);
  const left = tile.obstacleHp;
  if (max === undefined || left === undefined) return null;
  const lines: string[] = [];
  if (isHitBased(tile)) {
    lines.push('每次普攻扣 1 下，不看攻擊力');
  } else if (attacker) {
    const amount = obstacleHitAmount(state, attacker, tile);
    lines.push(amount > 0 ? `${attacker.name}普攻一次 −${amount}，要打 ${Math.ceil(left / amount)} 下` : `${attacker.name}打不動（物攻、魔攻都是 0）`);
  }
  const breaksTo = terrainDef(tile.terrainId).breaksTo;
  if (breaksTo) lines.push(`打破後變成${terrainDef(breaksTo).name}`);
  return { life: isHitBased(tile) ? `剩 ${left}/${max} 下` : `生命 ${left}/${max}`, lines };
}

/** 格子資訊裡可破壞地形的生命條（數字寫在文字裡，這裡只畫條） */
function obstacleBarHtml(state: GameState, tile: TileState): string {
  const max = obstacleMaxHp(state.map, tile);
  if (max === undefined || tile.obstacleHp === undefined) return '';
  const pct = Math.max(0, Math.min(100, (tile.obstacleHp / max) * 100));
  return `<div class="meter meter-hp tile-hp" aria-hidden="true"><div class="bar"><div class="bar-fill" style="width:${pct.toFixed(1)}%"></div></div></div>`;
}

/** 本回合移動點的算法：「速度 41 ÷ 10 ＝ 4.1（基礎 31、冰面 +10）」；每走一格基本耗 1，地形另計 */
function moveCalcHtml(unit: Unit, info: ReturnType<typeof moveBreakdown>): string {
  const mult = info.pct ? ` × ${(1 + info.pct / 100).toFixed(2).replace(/\.?0+$/, '')}` : '';
  const sources = [`基礎 ${unit.base.speed}`, ...info.factors.map((f) => `${f.label} ${f.amount}`)].join('、');
  return tipBody(
    '本回合移動點',
    `速度 ${info.speed} ÷ 10${mult} ＝ ${info.points.toFixed(1)}（${sources}）`,
    '每回合開始時以速度算出移動點；每走一格基本耗 1 點，風、水流、爬坡與搬運另計，不足一步的零頭作廢。',
  );
}

/**
 * 格子的高度：岩石、磚牆這類有高度的阻擋地形算到頂端；從地面封到頂的（地下水道頂到天花板的磚牆、
 * 沒有高度的鐵柵欄）站得再高也越不過，顯示成 ∞
 */
function heightText(state: GameState, tile: TileState): string {
  return sealsToCeiling(state, tile) ? '高度 ∞' : `高度 ${standHeight(tile)}`;
}

/**
 * 格子資訊：第一行是地形本身（名稱、堡壘、高度、生命等），之後每個疊在格子上的效果各一行
 * （霧、積雪、風、水流、能量站、持續區域），效果疊得再多也看得清楚。例如
 * 「水　高度 0」換行「有霧（擋住後方視線）」換行「靈霧・剩 2 回合（身在靈霧中：…）」
 */
export function describeTile(state: GameState, pos: Pos, view: TileView = {}): string {
  const tile = view.memory ?? tileAt(state, pos);
  const main: string[] = [terrainDef(tile.terrainId).name];
  const effects: string[] = [];
  if (tile.fortress) main.push(`${TEAM_NAMES[tile.fortress.owner]}堡壘${tile.fortress.wall ? '城牆' : ''}`);
  main.push(heightText(state, tile));
  // 管道走向由地圖固定的相鄰管道決定，記憶中的格子也照樣顯示
  if (isPipe(tile)) {
    const openings = pipeOpenings((d) => {
      const q = add(pos, DIR_VECTORS[d]);
      return inBounds(q, state.map.width, state.map.height) ? tileAt(state, q) : undefined;
    });
    main.push(`開口：${openings.map((d) => DIR_NAMES[d]).join('、')}`);
  }
  if (tile.fog) effects.push('有霧（擋住後方視線）');
  const obstacle = obstacleNotes(state, tile, view.attacker);
  if (obstacle) {
    main.push(obstacle.life);
    effects.push(...obstacle.lines);
  }
  if (view.memory) {
    main.push('（記憶）');
    if (tile.terrainId === 'snow') effects.push(`積雪 ${tile.snowLevel ?? 1} 級`);
    if (tile.wind) effects.push(`${DIR_NAMES[tile.wind.dir]}風（基礎 ${tile.wind.level} 級）`);
    if (tile.flow && isWater(tile)) effects.push(`水流向${DIR_NAMES[tile.flow.dir]}`);
    return [main.join('　'), ...effects].join('\n');
  }
  const fortress = tile.fortress?.wall ? fortressAt(state, pos) : undefined;
  const wall = fortress ? wallAt(fortress, pos) : undefined;
  if (fortress && wall) main.push(`城牆生命 ${wall.hp}/${fortress.wallHp}${wall.pShield || wall.mShield ? `（盾 ${wall.pShield}/${wall.mShield}）` : ''}`);
  if (tile.terrainId === 'ice') main.push(`速度 +${state.config.iceSpeedBonus}`);
  if (tile.terrainId === 'snow') {
    const lv = tile.snowLevel ?? 1;
    const penalty = state.config.snowSpeedPenalty[lv];
    effects.push(`積雪 ${lv} 級${penalty ? `（速度 ${penalty}）` : '（薄霜）'}・踩踏 ${tile.snowPasses ?? 0}/${state.config.snowPassDowngrade}`);
  }
  if (tile.wind) {
    const eff = effectiveWindAt(state, pos, { perspective: view.perspective })?.level ?? 0;
    const kind = eff >= STRONG_WIND ? '強風' : eff > 0 ? '弱風' : '無風';
    const decay = eff !== tile.wind.level ? `（基礎 ${tile.wind.level} 級，被擋衰減）` : '';
    effects.push(eff > 0 ? `${LEVEL_NAMES[eff]}級${DIR_NAMES[tile.wind.dir]}風・${kind}${decay}` : `${DIR_NAMES[tile.wind.dir]}風被擋住${decay}`);
  }
  if (tile.flow && isWater(tile)) effects.push(`水流向${DIR_NAMES[tile.flow.dir]}`);
  if (tile.terrainId === 'station') {
    effects.push(tile.stationCooldown ? `充能中（${tile.stationCooldown} 輪）` : '可補充能量');
  }
  effects.push(...zoneNotes(state, pos, view.perspective));
  return [main.join('　'), ...effects].join('\n');
}

/**
 * 這格上的持續區域與效果，讓敵人決定要不要走進去；偵查類區域只有施放方知道，其餘看得見這格就看得到。
 * 效果取自區域掛給敵人的狀態說明，和角色身上狀態的提示是同一段文字
 */
function zoneNotes(state: GameState, pos: Pos, perspective: Perspective | null | undefined): string[] {
  return state.zones
    .filter((z) => z.tiles.some((p) => eq(p, pos)) && !(z.def.reveal && perspective && z.owner !== perspective.owner))
    .map((z) => {
      const effect = z.def.enemyStatus ? statusDef(z.def.enemyStatus).description : z.def.reveal ? '施放方看得見區域內所有格子與隱身單位' : '';
      return `${z.def.name}・剩 ${z.turnsLeft} 回合${effect ? `（${effect}）` : ''}`;
    });
}

/** 一列數值條：圖示＋條＋數字（數字印在面板上而不是彩色條上，對比才夠） */
function meter(cls: string, iconId: UiImageId, label: string, value: number, max: number, valueText: string, tip: string): string {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return `
    <div class="meter meter-${cls}" ${tipAttr(tip)}>
      ${icon(iconId)}
      <span class="sr-only">${label}</span>
      <div class="bar" aria-hidden="true"><div class="bar-fill" style="width:${pct.toFixed(1)}%"></div></div>
      <span class="meter-val">${valueText}</span>
    </div>`;
}

/** 可聚焦、附說明提示的小標籤（狀態、種族效果、隊長、移動點） */
function tipChip(cls: string, label: string, tipId: string, tipHtml: string): string {
  return `<span class="chip ${cls}" tabindex="0" aria-describedby="${tipId}">${label}</span>${tipSource(tipId, tipHtml)}`;
}

function unitCardHtml(state: GameState, unit: Unit, frame: HudFrame, skin: Skin): string {
  const s = effectiveStats(unit, state);
  const shieldMax = s.pDef + s.mDef;
  const portrait = unitPortrait(skin, unit.owner, unitLook(unit), unit.name.charAt(0));
  const move =
    frame.movePointsLeft !== null
      ? tipChip(
          'chip-move',
          `移動 ${frame.movePointsLeft.toFixed(1)}${frame.moveInfo ? ` / ${frame.moveInfo.points.toFixed(1)}` : ''}`,
          'tip-move',
          frame.moveInfo ? moveCalcHtml(unit, frame.moveInfo) : '本回合剩餘的移動點',
        )
      : '';
  const aquatic = isAquatic(unit);
  const raceNames = unit.races.map((r) => raceDef(r)?.name ?? r).join('・');
  const raceChip = raceNames || aquatic ? `<span class="chip chip-race">${raceNames}${aquatic ? '・適水' : ''}</span>` : '';
  const comboChip = raceCombosOf(state, unit)
    .map((combo, i) => tipChip('chip-buff', combo.name, `tip-combo-${i}`, combo.description))
    .join('');
  const statusChips = unit.statuses
    .map((st, i) => {
      const def = statusDef(st.id);
      const left = st.duration > 0 ? ` ${st.duration} ${def.tick ? '回合' : '輪'}` : '';
      const stacks = def.stacking ? ` ${st.stacks ?? 1} 層` : '';
      return tipChip(`chip-${def.kind}`, `${def.name}${stacks}${left}`, `tip-status-${i}`, def.description);
    })
    .join('');
  const leaderChip =
    unit.leaderEffect && unit.owner !== 'neutral' && state.leaders[unit.owner] === unit.id
      ? tipChip('chip-buff', '隊長', 'tip-leader', unit.leaderEffect.description)
      : '';
  const drown = unit.drownCount > 0 ? `<span class="chip chip-warn">落水 ${unit.drownCount}/${state.config.drownDeathCount}</span>` : '';
  const inWater =
    isWater(tileAt(state, unit.pos)) && !aquatic ? '<span class="chip chip-warn">在水中！本輪結束將落水</span>' : '';
  const stat = (id: UiImageId, value: number) => `<span ${tipAttr(UI_IMAGES[id])}>${namedIcon(id)}${value}</span>`;
  const attackCost = unit.attackCost > 0 ? `，普攻消耗 ${unit.attackCost}` : '';
  return `
    <div class="unit-head">
      <img class="avatar" src="${portrait}" alt="" />
      <div class="unit-title">
        <div class="unit-name"><strong>${unit.name}</strong><span class="team-tag team-${unit.owner}">${TEAM_NAMES[unit.owner]}</span></div>
        <div class="chips">${move}${leaderChip}${raceChip}${comboChip}${statusChips}${drown}${inWater}</div>
      </div>
    </div>
    <div class="meters">
      ${meter('hp', 'maxHp', '生命', unit.hp, s.maxHp, `${unit.hp} / ${s.maxHp}`, '生命')}
      ${meter('shield', 'pDef', '護盾', unit.pShield + unit.mShield, shieldMax, `${unit.pShield}｜${unit.mShield}`, `物理護盾 ${unit.pShield}・魔法護盾 ${unit.mShield}`)}
      ${s.maxEnergy > 0 ? meter('energy', 'energy', '能量', unit.energy, s.maxEnergy, `${unit.energy} / ${s.maxEnergy}`, `能量${attackCost}`) : ''}
    </div>
    <div class="stat-grid">
      ${stat('pAtk', s.pAtk)}${stat('mAtk', s.mAtk)}${stat('atkRange', s.atkRange)}${stat('pDef', s.pDef)}
      ${stat('mDef', s.mDef)}${stat('speed', s.speed)}${stat('vision', s.vision)}${stat('gold', unit.gold)}
    </div>${unit.creep ? creepInfoHtml(state, unit.creep.defId) : ''}`;
}

/** 方形圖示按鈕或格子：圖示上疊消耗、冷卻與剩餘次數，名稱與說明放進提示框 */
interface IconTile {
  img: string;
  label: string;
  tipId: string;
  tipHtml: string;
  /** 按鈕要帶的 data 屬性（例如 data-skill="fireball"）；省略＝不可操作的被動技 */
  data?: string;
  blocked?: string | null;
  pending?: boolean;
  cls?: string;
  cost?: string;
  cd?: number;
  charges?: number;
}

function iconTileHtml(t: IconTile): string {
  const overlays = [
    t.cost ? `<span class="icon-cost" aria-hidden="true">${t.cost}</span>` : '',
    t.charges !== undefined ? `<span class="icon-charges" aria-hidden="true">×${t.charges}</span>` : '',
    t.cd ? `<span class="icon-cd" aria-hidden="true">${t.cd}</span>` : '',
  ].join('');
  const img = `<img src="${t.img}" alt="" />`;
  const cls = `icon-tile${t.cls ? ` ${t.cls}` : ''}${t.pending ? ' pending' : ''}`;
  const tip = tipSource(t.tipId, t.tipHtml);
  if (t.data === undefined) {
    return `<span class="${cls}" tabindex="0" role="img" aria-label="${t.label}" aria-describedby="${t.tipId}">${img}${overlays}</span>${tip}`;
  }
  // 不能用時用 aria-disabled 而不是 disabled：仍可聚焦、滑鼠移上去仍看得到原因
  return `<button type="button" class="${cls}" ${t.data} aria-label="${t.label}" aria-describedby="${t.tipId}"
      aria-pressed="${t.pending ? 'true' : 'false'}"${t.blocked ? ' aria-disabled="true"' : ''}>${img}${overlays}</button>${tip}`;
}

function tipBody(name: string, meta: string, desc: string, blocked?: string | null): string {
  return tipHtml(name, meta, `<p>${desc}</p>`, blocked);
}

function tipHtml(name: string, meta: string, body: string, blocked?: string | null): string {
  return `<strong>${name}</strong>${meta ? `<small>${meta}</small>` : ''}${body}${blocked ? `<p class="tip-warn">${blocked}</p>` : ''}`;
}

/**
 * 點選中單位的戰場技能（沒點選就是行動中的角色），和上方的角色資訊、技能一致：只有行動中的角色能按；
 * 己方其他角色只顯示配備；點到野怪、沒配備的角色與敵方（配備對另一方保密，計畫書 3.6）時沒東西可顯示，回傳空字串整個面板不列。
 * 看行動中的角色（含沒點選時）一定有雙方的「插入我的回合」按鈕（另一方按下後先換手，配備與否不洩漏）
 */
/**
 * 戰場技能面板。viewer：看畫面的一方（省略＝目前行動方，熱座），只列這一方角色的配備；
 * interruptSides：列出哪幾方的「插入我的回合」按鈕（對電腦時只有玩家這一方）
 */
export function fieldPanelHtml(
  state: GameState,
  current: Unit,
  selected: Unit | undefined,
  pending: boolean,
  skin: Skin,
  opts: { viewer?: PlayerId; interruptSides?: PlayerId[] } = {},
): string {
  const sides = opts.interruptSides ?? (['A', 'B'] satisfies PlayerId[]);
  const note = sides.length > 1 ? '任一方隨時可按，按下後先換手' : '隨時可按，電腦行動時也可以';
  const interrupt = `<div class="interrupt-row">${sides
    .map((p) => `<button type="button" class="btn" data-interrupt="${p}" aria-describedby="tip-interrupt">${TEAM_NAMES[p]}：我的回合</button>`)
    .join('')}</div>${tipSource('tip-interrupt', tipBody('插入「我的回合」', note, fieldSkillText(state.config, 'interrupt')))}`;
  const viewer = opts.viewer ?? current.owner;
  const subject = selected ?? current;
  const lookingAtCurrent = subject.id === current.id;
  const acting = lookingAtCurrent && current.owner === viewer;
  const fs = subject.owner === viewer ? subject.fieldSkill : undefined;
  if (!fs) return lookingAtCurrent ? interrupt : '';
  const def = fieldSkillDef(fs.id);
  const blocked = acting ? fieldSkillBlockReason(state, subject) : fs.id === 'interrupt' ? '用下方的「我的回合」按鈕發動' : '輪到它行動時才能發動';
  const limit = fieldSkillLimitText(state, fs);
  const tile = iconTileHtml({
    img: skin.icon('field', fs.id),
    label: def.name,
    tipId: 'tip-field',
    tipHtml: tipBody(def.name, limit, fieldSkillText(state.config, fs.id), blocked),
    // 不是行動中的角色就只是顯示配備，不能按（按下去發動的是行動中角色的戰場技能）
    data: acting ? 'data-field' : undefined,
    blocked,
    pending: acting && pending,
    cd: fs.charges === undefined ? fs.cd : 0,
    charges: fs.charges,
  });
  return `<div class="field-row">${tile}<span class="field-name">${def.name}<small>${limit}</small></span></div>${interrupt}`;
}

/** 次數制顯示剩餘次數；CD 制顯示冷卻中的剩餘回合或 CD 值 */
function fieldSkillLimitText(state: GameState, fs: FieldSkillState): string {
  if (fs.charges !== undefined) return `剩 ${fs.charges} 次`;
  return fs.cd > 0 ? `冷卻 ${fs.cd}` : `CD ${fieldSkillCooldown(state.config, fs.id) ?? 0}`;
}

function skillListHtml(state: GameState, unit: Unit, frame: HudFrame, skin: Skin): string {
  if (unit.skills.length === 0 && unit.passiveIds.length === 0) return '';
  const stats = () => effectiveStats(unit, state);
  const passiveTile = (id: string, key: string, cd = 0) => {
    const def = skillDef(id);
    const maxCd = def.kind === 'passive' ? def.cd : undefined;
    const meta = ['被動', cd > 0 ? `冷卻 ${cd}` : maxCd ? `CD ${maxCd}` : ''].filter(Boolean).join('・');
    return iconTileHtml({
      img: skin.icon('skill', id),
      label: `${def.name}（被動）`,
      tipId: `tip-skill-${key}`,
      tipHtml: tipHtml(def.name, meta, skillTextHtml(def, stats)),
      cls: 'passive',
      cd,
    });
  };
  const tiles = unit.skills.map((inst, i) => {
    const def = skillDef(inst.skillId);
    if (def.kind === 'passive') return passiveTile(inst.skillId, `s${i}`, inst.cd);
    const cost = skillCost(state, unit, def);
    const costHtml = `${cost.energy > 0 || cost.hp === 0 ? `${namedIcon('energy')}${cost.energy}` : ''}${cost.hp > 0 ? `${namedIcon('maxHp')}${cost.hp}` : ''}`;
    const meta = [def.isUltimate ? '大招' : '主動', costHtml, inst.cd > 0 ? `冷卻 ${inst.cd}` : `CD ${def.cd}`, inst.chargesLeft !== undefined ? `剩 ${inst.chargesLeft} 次` : '']
      .filter(Boolean)
      .join('・');
    const note = skillTextMode() === 'detailed' && hasShieldedDamage(def) ? DAMAGE_NOTE : '';
    const blocked = frame.canAct ? castBlockReason(state, unit, inst.skillId) : '不是這名角色的回合';
    return iconTileHtml({
      img: skin.icon('skill', inst.skillId),
      label: def.name,
      tipId: `tip-skill-s${i}`,
      tipHtml: tipHtml(def.name, meta, skillTextHtml(def, stats) + note, blocked),
      data: `data-skill="${inst.skillId}"`,
      blocked,
      pending: frame.pendingSkillId === inst.skillId,
      cls: def.isUltimate ? 'ult' : undefined,
      cost: costHtml,
      cd: inst.cd,
      charges: inst.chargesLeft,
    });
  });
  const aiming = frame.pendingSkillId
    ? `<p class="skill-aim">瞄準中：${skillDef(frame.pendingSkillId).name}，點目標施放，再點一次技能<span class="hint">、<kbd>右鍵</kbd>或 <kbd>Esc</kbd></span> 取消</p>`
    : '';
  const endStealth =
    frame.movePointsLeft !== null && !frame.winner && isStealthed(unit)
      ? '<button type="button" class="btn end-stealth" data-end-stealth>提前結束隱身（不消耗行動）</button>'
      : '';
  const passives = unit.passiveIds.map((id) => passiveTile(id, `p-${id}`)).join('');
  return `<div class="icon-grid">${passives}${tiles.join('')}</div>${aiming}${endStealth}`;
}

/** 裝備欄：只顯示，買賣都在商店頁面；野怪沒有裝備欄 */
function itemSlotsHtml(state: GameState, unit: Unit, skin: Skin): string {
  if (unit.creep) return '';
  const slots = Array.from({ length: state.config.itemSlots }, (_, i) => {
    const id = unit.items[i];
    if (id === undefined) return '<span class="icon-slot"><span class="sr-only">空欄位</span></span>';
    const item = itemDef(id);
    return iconTileHtml({ img: skin.icon('item', id), label: item.name, tipId: `tip-slot-${i}`, tipHtml: tipBody(item.name, '', itemEffectText(item)), cls: 'passive' });
  });
  return `<div class="icon-grid">${slots.join('')}</div>`;
}

export function initHud(container: HTMLElement, orderBar: HTMLElement, callbacks: HudCallbacks, initialFogOn: boolean, skin: Skin): Hud {
  const tooltips = initTooltips();
  container.innerHTML = `
    <header class="hud-top">
      <div id="hud-round" aria-live="polite"></div>
      <label class="fog-toggle">
        <input type="checkbox" class="sr-only" id="hud-fog" ${initialFogOn ? 'checked' : ''} />
        <span class="switch" aria-hidden="true"></span>
        <span id="hud-fog-label"></span>
      </label>
      <button type="button" class="btn btn-icon hint" id="hud-help-toggle" aria-expanded="false" aria-controls="hud-help" aria-label="操作說明">?</button>
      <button type="button" class="btn hud-collapse" id="hud-collapse" aria-expanded="true" aria-controls="hud-body">收合</button>
    </header>
    <div class="hud-body" id="hud-body">
      <section class="panel hint" id="hud-help" aria-labelledby="hud-h-help" hidden>
        <h3 id="hud-h-help">操作<small>戰棋遊戲 v${version}</small></h3>
        <p>
            <kbd>左鍵</kbd> 選取／移動　<kbd>右鍵</kbd> 攻擊（含障礙物）<br>
            點技能後 <kbd>左鍵</kbd> 目標施放，<kbd>右鍵</kbd>/<kbd>Esc</kbd> 取消<br>
            <kbd>左鍵</kbd>拖曳或方向鍵捲動地圖　滾輪縮放<br>
            <kbd>右鍵</kbd>左右拖曳旋轉、上下拖曳調俯角（鍵盤 <kbd>Q</kbd>/<kbd>E</kbd> 轉 90°、<kbd>R</kbd>/<kbd>F</kbd> 調俯角）<br>
            <kbd>Space</kbd> 結束回合　移到圖示上看說明，<kbd>Esc</kbd> 關閉說明
        </p>
      </section>
      <div id="hud-mode" class="mode-status"></div>
      <section class="panel" id="hud-unit" aria-label="角色資訊"></section>
      <section class="panel panel-skills" aria-labelledby="hud-h-skills">
        <div class="panel-head">
          <h3 id="hud-h-skills">技能</h3>
          <span id="hud-skill-text">${skillTextToggleHtml()}</span>
        </div>
        <div id="hud-skills"></div>
      </section>
      <section class="panel panel-field" aria-labelledby="hud-h-field">
        <h3 id="hud-h-field">戰場技能</h3>
        <div id="hud-field"></div>
      </section>
      <section class="panel panel-items" aria-labelledby="hud-h-items">
        <div class="panel-head">
          <h3 id="hud-h-items">裝備</h3>
          <button type="button" class="btn" id="hud-shop" aria-haspopup="dialog">商店</button>
        </div>
        <div id="hud-items"></div>
      </section>
    </div>
    <div id="hud-tile" class="tile-info" aria-live="polite"></div>
    <button type="button" class="btn btn-gold btn-big" id="hud-endturn">結束回合 <kbd>Space</kbd></button>
  `;
  const endBtn = container.querySelector<HTMLButtonElement>('#hud-endturn')!;
  endBtn.addEventListener('click', () => callbacks.onEndTurn());

  const toggle = (btn: HTMLButtonElement, onChange: (open: boolean) => void) =>
    btn.addEventListener('click', () => {
      const open = btn.getAttribute('aria-expanded') !== 'true';
      btn.setAttribute('aria-expanded', String(open));
      onChange(open);
    });
  // HUD 在畫面下方時（窄螢幕），收合後只留行動方、格子資訊與結束回合，讓出棋盤空間；按鈕只在窄螢幕顯示
  const collapseBtn = container.querySelector<HTMLButtonElement>('#hud-collapse')!;
  toggle(collapseBtn, (open) => {
    container.classList.toggle('collapsed', !open);
    collapseBtn.textContent = open ? '收合' : '展開';
  });
  // 操作說明預設收起，要看再點「?」，平常少一塊要讀的字
  const helpEl = container.querySelector<HTMLElement>('#hud-help')!;
  toggle(container.querySelector<HTMLButtonElement>('#hud-help-toggle')!, (open) => {
    helpEl.hidden = !open;
    if (open) helpEl.scrollIntoView({ block: 'nearest' });
  });
  const shopBtn = container.querySelector<HTMLButtonElement>('#hud-shop')!;
  shopBtn.addEventListener('click', () => callbacks.onOpenShop());
  // 換說明方式後，技能提示框的內容由下一次 update 重建
  const skillTextEl = container.querySelector<HTMLElement>('#hud-skill-text')!;
  skillTextEl.addEventListener('click', (e) => {
    if (!handleSkillTextClick(e.target)) return;
    skillTextEl.innerHTML = skillTextToggleHtml();
    skillTextEl.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
  });

  const roundEl = container.querySelector<HTMLElement>('#hud-round')!;
  const modeEl = container.querySelector<HTMLElement>('#hud-mode')!;
  const unitEl = container.querySelector<HTMLElement>('#hud-unit')!;
  const skillsEl = container.querySelector<HTMLElement>('#hud-skills')!;
  const itemsEl = container.querySelector<HTMLElement>('#hud-items')!;
  const fieldEl = container.querySelector<HTMLElement>('#hud-field')!;
  /** 被點的可用按鈕；aria-disabled 的按鈕（不能用，但留著讓人看原因）回傳 null */
  const usableButton = (e: Event, selector: string): HTMLButtonElement | null => {
    if (!(e.target instanceof Element)) return null;
    const btn = e.target.closest<HTMLButtonElement>(selector);
    return btn && btn.getAttribute('aria-disabled') !== 'true' ? btn : null;
  };
  fieldEl.addEventListener('click', (e) => {
    const btn = usableButton(e, 'button');
    if (!btn) return;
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
    if (usableButton(e, '[data-end-stealth]')) {
      callbacks.onEndStealth();
      return;
    }
    const btn = usableButton(e, 'button[data-skill]');
    if (btn?.dataset.skill) callbacks.onSkillClick(btn.dataset.skill);
  });

  // 每幀重設 innerHTML 會打斷點擊，內容沒變就不動 DOM
  const last = { round: '', mode: '', unit: '', skills: '', items: '', field: '', order: '', tile: '' };
  let changed = false;
  const setHtml = (el: HTMLElement, key: keyof typeof last, html: string) => {
    if (last[key] !== html) {
      // 重建內容會換掉有焦點的按鈕；記下它的識別，重建後把焦點還回去，鍵盤操作才不會跳回頁首
      const focused = document.activeElement instanceof HTMLElement && el.contains(document.activeElement) ? focusKey(document.activeElement) : null;
      el.innerHTML = html;
      last[key] = html;
      changed = true;
      if (focused) el.querySelector<HTMLElement>(focused)?.focus();
    }
  };
  // 沒東西可顯示的面板（野怪的技能、沒選單位時的裝備等）整個拿掉，不留空標題
  const setPanel = (el: HTMLElement, key: keyof typeof last, html: string) => {
    setHtml(el, key, html);
    const panel = el.closest('section');
    if (panel) panel.hidden = html === '';
  };

  return {
    update(state, frame) {
      changed = false;
      const currentId = state.turnQueue.currentUnitId();
      const current = currentId ? unitById(state, currentId) : undefined;
      const aiActing = !!current && frame.aiSide !== null && current.owner === frame.aiSide;
      // 電腦的角色在迷霧中行動時不寫名字，免得透露是誰、在哪
      const actorName = (u: Unit) =>
        aiActing && frame.viewer && !state.config.debugFullVision && !canSeeUnit(state, frame.viewer, u) ? '行動中' : u.name;
      const roundHtml = frame.winner
        ? frame.winner.winner === 'draw'
          ? '<span class="winner">平手！</span>'
          : `<span class="winner team-${frame.winner.winner}">${TEAM_NAMES[frame.winner.winner]}獲勝！</span>`
        : current
          ? `<span class="team-badge team-${current.owner}">${TEAM_NAMES[current.owner]}${aiActing ? '（電腦）' : ''}・${actorName(current)}</span>`
          : '';
      setHtml(roundEl, 'round', roundHtml);
      endBtn.disabled = !!frame.winner || aiActing;
      shopBtn.disabled = !!frame.winner || aiActing;
      const selected = frame.selectedUnitId ? unitById(state, frame.selectedUnitId) : undefined;
      const fieldOpts = frame.viewer ? { viewer: frame.viewer, interruptSides: [frame.viewer] } : {};
      setPanel(fieldEl, 'field', current && !frame.winner ? fieldPanelHtml(state, current, selected, frame.pendingField, skin, fieldOpts) : '');

      // 頂部行動順序條：已行動（淡化）→ 目前 → 未行動（依目前速度即時排序）。
      // 迷霧開啟時以目前行動方（對電腦時是玩家）的視角只列我方，避免洩漏敵方速度與順位。
      const viewer = frame.viewer ?? (current ? playerOwner(current) : undefined);
      const hideEnemies = !state.config.debugFullVision && !frame.winner && viewer !== undefined;
      setHtml(modeEl, 'mode', modeStatusHtml(state, hideEnemies && viewer !== undefined ? viewer : null));
      const toUnits = (ids: string[]) =>
        ids
          .map((id) => unitById(state, id))
          .filter((u): u is Unit => u !== undefined && isAlive(u) && (!hideEnemies || u.owner === viewer));
      const turnChip = (u: Unit, cls: string) => {
        const speed = effectiveStats(u, state).speed;
        const img = unitPortrait(skin, u.owner, unitLook(u), u.name.charAt(0));
        const stateText = cls === 'done' ? '，已行動' : cls === 'active' ? '，行動中' : '';
        return `<li class="turn-chip team-${u.owner} ${cls}" ${tipAttr(`${TEAM_NAMES[u.owner]}・${u.name}（速度 ${speed}）`)}>
            <img class="avatar" src="${img}" alt="" /><span class="turn-name">${u.name}</span><span class="turn-speed" aria-hidden="true">${speed}</span>
            <span class="sr-only">速度 ${speed}${stateText}</span></li>`;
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
         <ol class="turn-track" aria-label="行動順序">${actedHtml}${queueHtml}</ol>
         ${hideEnemies ? '<span class="turn-fog">迷霧中・僅顯示我方</span>' : ''}`,
      );

      // hover 格子資訊
      // 迷霧下看不見的格子依記憶描述（開局就記得整張原始地圖）
      let tileHtml = '<em>指向格子查看地形</em>';
      if (frame.hoverPos) {
        const key = posKey(frame.hoverPos);
        const perspective = hideEnemies && viewer !== undefined ? perspectiveOf(state, viewer) : null;
        const memory = perspective && !perspective.visible.has(key) ? rememberedTile(perspective.memory, key) : undefined;
        // 可破壞地形寫出目前行動的角色要打幾下；電腦行動時不算（那不是玩家的角色）
        const attacker = current && !aiActing && isAlive(current) && current.owner !== 'neutral' ? current : undefined;
        const tileView: TileView = { perspective, memory, attacker };
        const shown = memory ?? tileAt(state, frame.hoverPos);
        tileHtml = `<img class="legend-swatch" src="${terrainThumb(shown.terrainId, shown.fog)}" alt="" /><span class="coord">${frame.hoverPos.x},${frame.hoverPos.y}</span><div class="tile-main"><span class="tile-desc">${describeTile(state, frame.hoverPos, tileView)}</span>${obstacleBarHtml(state, shown)}</div>`;
      }
      setHtml(tileEl, 'tile', tileHtml);

      const unit = frame.selectedUnitId ? unitById(state, frame.selectedUnitId) : undefined;
      if (!unit) {
        setHtml(unitEl, 'unit', '<div class="empty">未選取單位</div>');
        setPanel(skillsEl, 'skills', '');
        setPanel(itemsEl, 'items', '');
      } else {
        setHtml(unitEl, 'unit', unitCardHtml(state, unit, frame, skin));
        setPanel(skillsEl, 'skills', skillListHtml(state, unit, frame, skin));
        setPanel(itemsEl, 'items', itemSlotsHtml(state, unit, skin));
      }
      if (changed) tooltips.refresh();
    },
  };
}

/** 重建內容後找回同一個按鈕用的選擇器（依 data 屬性或提示框 id） */
function focusKey(el: HTMLElement): string | null {
  for (const attr of ['data-skill', 'data-field', 'data-interrupt', 'data-end-stealth', 'aria-describedby']) {
    const v = el.getAttribute(attr);
    if (v !== null) return `[${attr}="${CSS.escape(v)}"]`;
  }
  return null;
}
