// 組裝與遊戲主迴圈：載入示範地圖、選角後擺上雙方單位、串接輸入→指令→核心→渲染。
// 這裡的控制器只組裝 Command 丟給 core/commands，不直接改動核心狀態。

import { MAPS } from './data/maps/index';
import unitsJson from './data/units.json';
import { aliveUnits, createGameState, loadMap, tileAt, unitAt, unitById, type GameState, type MapData } from './core/state';
import { createUnit, isAlive, isPlayerUnit, moveBreakdown, playerOwner, type PlayerId, type Unit, type UnitStats } from './core/unit';
import { computeReachable } from './core/movement';
import { attackBlockReason, executeCommand, type Command, type TurnContext } from './core/commands';
import { startNextRound } from './core/turnOrder';
import { registerBountyListeners } from './core/economy';
import { registerCreeps } from './core/creeps';
import { registerTerrainRules } from './core/terrain/terrain';
import { gameModeOf } from './core/modes/index';
import type { Victory } from './core/modes/mode';
import { relocateError } from './core/modes/ctf';
import type { Pos } from './core/grid';
import { DIR_VECTORS, distance, eq, posKey } from './core/grid';
import { createSkillInstance, skillDef, type LeaderEffectDef } from './core/skills/defs';
import { registerPassives } from './core/skills/passives';
import { affectedTiles, affectedUnits, targetTileError } from './core/skills/targeting';
import { preventingStatus } from './core/skills/traits';
import { FxLayer } from './render/animations';
import { Camera } from './render/camera';
import { CanvasRenderer, type ViewState } from './render/canvasRenderer';
import { attachInput } from './input/input';
import { initHud } from './ui/hud';
import { createHandoff } from './ui/handoff';
import { createUnitChooser } from './ui/unitChooser';
import { runDeployPhase } from './ui/deployUI';
import { fieldSkillText } from './ui/fieldSkillText';
import { allFieldSkills, createFieldSkillState, fieldSkillBlockReason, fieldSkillDef, registerFieldSkills } from './core/fieldSkills';
import { config } from './data/config';
import { basicAttackRange } from './core/combat';
import { runDraftScreen, runMainMenu, runMapSelectScreen, runModeSelectScreen } from './ui/menus';
import { autoDeployPositions, quickRoster } from './core/draft';
import { canSeeUnit, perspectiveOf, registerVisionMemory } from './core/vision';

// ── 開局 ──────────────────────────────────────────

interface UnitTemplate {
  id: string;
  name: string;
  races: string[];
  stats: UnitStats;
  skillIds: string[];
  passiveIds: string[];
  initialEnergy?: number;
  attackCost?: number;
  energyRegen?: number;
  taunt?: number;
  leaderEffect?: LeaderEffectDef;
}

const templates = unitsJson as UnitTemplate[];

function spawn(templateId: string, owner: PlayerId, pos: Pos): Unit {
  const tpl = templates.find((t) => t.id === templateId);
  if (!tpl) throw new Error(`未定義的單位模板：${templateId}`);
  return createUnit({
    owner,
    name: tpl.name,
    races: tpl.races,
    classId: tpl.id,
    base: tpl.stats,
    pos,
    skills: tpl.skillIds.map(createSkillInstance),
    passiveIds: tpl.passiveIds,
    initialEnergy: tpl.initialEnergy,
    attackCost: tpl.attackCost,
    energyRegen: tpl.energyRegen,
    taunt: tpl.taunt,
    leaderEffect: tpl.leaderEffect,
  });
}

// 地圖選單的縮圖要用到地形資料，先全部載入（格式錯誤會在這裡就丟出）
const maps = MAPS.map(loadMap);
const startKind = await runMainMenu(document.body);
let modeId: GameState['modeId'];
let map: MapData | null = null;
do {
  modeId = await runModeSelectScreen(document.body, config);
  map = await runMapSelectScreen(document.body, { maps, modeId, characterCount: templates.length });
} while (!map);
const mode = gameModeOf(modeId);
// 換手遮蔽在選角（秘密指定隊長）與對戰中共用
const handoff = createHandoff(document.body);
const roster =
  startKind === 'quick'
    ? quickRoster(
        templates.map((t) => t.id),
        allFieldSkills().map((f) => f.id),
        map.teamSize,
      )
    : await runDraftScreen(document.body, {
        characters: templates,
        fieldSkills: allFieldSkills().map((f) => ({ id: f.id, name: f.name, description: fieldSkillText(config, f.id) })),
        teamSize: map.teamSize,
        bansPerSide: map.bansPerSide,
        handoff,
      });
// 先依選角順序自動擺進部署區，部署階段再由雙方自由調整
const units: Unit[] = [];
const leaders: GameState['leaders'] = {};
for (const side of ['A', 'B'] satisfies PlayerId[]) {
  const positions = autoDeployPositions(map, side, roster.picks[side].length);
  roster.picks[side].forEach((id, i) => {
    const unit = spawn(id, side, positions[i]);
    unit.fieldSkill = createFieldSkillState(config, roster.fieldSkills[id]);
    units.push(unit);
    if (id === roster.leaders[side]) leaders[side] = unit.id;
  });
}

const state: GameState = createGameState(map, units, { seed: 42, leaders, modeId });

const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const camera = new Camera();
const fx = new FxLayer();
const renderer = new CanvasRenderer(canvas, camera, fx);
renderer.attach(state);

/** 畫布佔滿 HUD 以外的空間；地圖比這大時靠相機捲動 */
function fitView(): void {
  const hud = document.querySelector<HTMLElement>('#hud')!;
  const bar = document.querySelector<HTMLElement>('#order-bar')!;
  // 扣掉 #app 的內距與間距、畫布外框，以及還沒填內容時的行動順序條高度
  renderer.resizeToMap(state, window.innerWidth - hud.offsetWidth - 96, window.innerHeight - Math.max(bar.offsetHeight, 56) - 76);
}
fitView();
window.addEventListener('resize', fitView);

// 規則要在部署完才掛上：開局觸發、地形記憶與野怪都以部署後的位置為準
if (startKind === 'normal') {
  await runDeployPhase({ state, renderer, camera, canvas, handoff, panel: document.querySelector<HTMLElement>('#hud')! });
}

registerBountyListeners(state);
registerTerrainRules(state);
registerPassives(state);
registerCreeps(state);
registerFieldSkills(state);
registerVisionMemory(state);
mode.register(state);

// FX 層要在第一輪開始前掛上，才收得到「第 1 輪」橫幅
fx.attach(state);
startNextRound(state);

// ── 渲染與 UI ─────────────────────────────────────

const view: ViewState = {
  hover: null,
  selectedUnitId: null,
  reachable: null,
  skillRange: null,
  skillArea: null,
  canAttack: false,
  placeTiles: null,
  deploySide: null,
  winner: null,
};
let winner: Victory | null = null;

// 目前行動者的回合上下文（移動點可拆段）
let ctx: TurnContext = { movePointsLeft: 0 };
let ctxUnitId: string | null = null;
/** 本回合移動點的算法，回合開始時算好給 HUD 顯示 */
let turnMove: ReturnType<typeof moveBreakdown> | null = null;
let ctxRound = 0;

// 瞄準中的主動技（點技能按鈕 → 點目標施放）
let pendingSkillId: string | null = null;

// 點地圖指定目標中的戰場技能：斬殺（敵人）、瞬移（格子）、傳送的目的地（已選好要傳送的友軍）
let pendingField: { kind: 'enemy' | 'tile' | 'teleportDest'; targetId?: string } | null = null;

function cancelSkillTargeting(): void {
  pendingSkillId = null;
  pendingField = null;
  view.skillRange = null;
  view.skillArea = null;
}

/** 瞄準中的技能在 hover 格施放時會影響的格子與單位（只含玩家看得見的單位） */
function refreshSkillArea(): void {
  view.skillArea = null;
  const current = ctxUnitId ? unitById(state, ctxUnitId) : undefined;
  if (!pendingSkillId || !current) return;
  const def = skillDef(pendingSkillId);
  if (def.kind !== 'active') return;
  // 以自身為中心的技能不需選位置，滑鼠在哪都顯示範圍
  const center = def.targeting.type === 'self' ? current.pos : view.hover;
  if (!center || !view.skillRange?.has(posKey(center))) return;
  const tiles = affectedTiles(state, current, def, center, perspectiveOf(state, playerOwner(current)));
  view.skillArea = {
    tiles: new Set(tiles.map(posKey)),
    targets: affectedUnits(state, current, def, tiles)
      .filter((u) => canSeeUnit(state, playerOwner(current), u))
      .map((u) => u.pos),
  };
}

function syncTurnContext(): void {
  const currentId = state.turnQueue.currentUnitId();
  // 輪末最後行動者可能就是下一輪的第一個，只比對單位會漏掉新回合
  if (currentId !== ctxUnitId || state.round !== ctxRound) {
    ctxUnitId = currentId;
    ctxRound = state.round;
    const unit = currentId ? unitById(state, currentId) : undefined;
    // 被「我的回合」中斷的角色接續時，沿用中斷當下的移動點與行動狀態
    turnMove = unit ? moveBreakdown(unit, state) : null;
    ctx = state.turnQueue.resumeContext() ?? { movePointsLeft: turnMove?.points ?? 0 };
    // 大地圖上輪到的角色可能在畫面外
    if (unit) camera.centerOn(unit.pos);
    view.selectedUnitId = currentId;
    view.reachable = null;
    cancelSkillTargeting();
  }
}
syncTurnContext();

function refreshReachable(): void {
  const currentId = state.turnQueue.currentUnitId();
  view.placeTiles = null;
  if (view.selectedUnitId === currentId && currentId) {
    const unit = unitById(state, currentId)!;
    view.reachable = preventingStatus(unit, 'move') ? null : computeReachable(state, unit, ctx.movePointsLeft);
    if (unit.canRelocate && isPlayerUnit(unit)) {
      const owner = unit.owner;
      // 迷霧中的敵人佔著的格子照樣標成可選，否則會洩漏它的位置（實際擺放時才失敗）
      const hiddenFoe = (p: Pos) => {
        const u = unitAt(state, p);
        return !!u && !canSeeUnit(state, owner, u);
      };
      view.placeTiles = new Set(
        state.map.deployZones[owner].filter((p) => !relocateError(state, unit, p) || hiddenFoe(p)).map(posKey),
      );
    }
  } else {
    view.reachable = null;
  }
}

// 熱座換手：迷霧開啟時，行動方換人就先遮住畫面，等新玩家確認
let lastViewer: PlayerId | null = null;

function currentOwner(): PlayerId | null {
  const currentId = state.turnQueue.currentUnitId();
  const current = currentId ? unitById(state, currentId) : undefined;
  return current ? playerOwner(current) : null;
}

function checkHandoff(): void {
  const owner = currentOwner();
  if (!owner || winner) return;
  if (state.config.debugFullVision) {
    lastViewer = owner;
    return;
  }
  if (owner === lastViewer || handoff.isOpen()) return;
  const current = unitById(state, state.turnQueue.currentUnitId()!)!;
  handoff.show(owner, `第 ${state.round} 輪・輪到${current.name}行動`, () => {
    lastViewer = owner;
  });
}

/** 輸入是否該被忽略：換手遮蔽中或已分出勝負 */
function inputLocked(): boolean {
  return handoff.isOpen() || chooser.isOpen() || winner !== null;
}

// ── 戰場技能 ──────────────────────────────────────

const chooser = createUnitChooser(document.body);

function runFieldSkill(casterId: string, target: { targetId?: string; pos?: Pos }): void {
  const result = executeCommand(state, { kind: 'fieldSkill', unitId: casterId, ...target }, ctx);
  if (!result.ok) console.warn(result.error);
  cancelSkillTargeting();
  afterCommand();
}

const chooserOptions = (units: Unit[]) => units.map((u) => ({ id: u.id, name: u.name, classId: u.classId }));

function chooseAlly(player: PlayerId, title: string, onPick: (unitId: string) => void): void {
  chooser.show(player, title, chooserOptions(aliveUnits(state, player)), '', (id) => {
    if (id) onPick(id);
  });
}

/** 目前行動的角色從 HUD 發動自己配備的戰場技能 */
function startFieldSkill(): void {
  if (inputLocked()) return;
  const currentId = state.turnQueue.currentUnitId();
  const current = currentId ? unitById(state, currentId) : undefined;
  const fs = current?.fieldSkill;
  if (!current || !fs || !isPlayerUnit(current)) return;
  if (pendingField) {
    cancelSkillTargeting();
    return;
  }
  cancelSkillTargeting();
  const owner = current.owner;
  const def = fieldSkillDef(fs.id);
  const inBounds = (p: Pos) => p.x >= 0 && p.y >= 0 && p.x < state.map.width && p.y < state.map.height;
  switch (def.target) {
    case 'none':
      runFieldSkill(current.id, {});
      return;
    case 'ally':
      chooseAlly(owner, def.name, (targetId) => runFieldSkill(current.id, { targetId }));
      return;
    case 'enemy': {
      const keys = aliveUnits(state)
        .filter((u) => isPlayerUnit(u) && u.owner !== owner && canSeeUnit(state, owner, u))
        .filter((u) => distance(current.pos, u.pos, state.config.rangeMetric) <= basicAttackRange(state, current, u.pos))
        .map((u) => posKey(u.pos));
      pendingField = { kind: 'enemy' };
      view.skillRange = new Set(keys);
      return;
    }
    case 'tile': {
      const keys = new Set<string>();
      for (const v of Object.values(DIR_VECTORS)) {
        for (let d = 1; d <= state.config.blinkRange; d++) {
          const p = { x: current.pos.x + v.x * d, y: current.pos.y + v.y * d };
          if (inBounds(p)) keys.add(posKey(p));
        }
      }
      pendingField = { kind: 'tile' };
      view.skillRange = keys;
      return;
    }
    case 'allyTile':
      chooseAlly(owner, `${def.name}：選擇要傳送的友軍`, (targetId) => {
        const keys = new Set<string>();
        for (const ally of aliveUnits(state, owner)) {
          if (ally.id === targetId) continue;
          for (let y = 0; y < state.map.height; y++)
            for (let x = 0; x < state.map.width; x++)
              if (distance(ally.pos, { x, y }, state.config.rangeMetric) <= state.config.teleportAllyRadius) keys.add(posKey({ x, y }));
        }
        pendingField = { kind: 'teleportDest', targetId };
        view.skillRange = keys;
      });
      return;
  }
}

/**
 * 插入「我的回合」：任一方在任何輸入等待點都能按。另一方按時先換手，
 * 換手後才列出能發動的角色（配備「我的回合」、本輪還沒行動、還有次數），配備與否不會洩漏
 */
function requestInterrupt(player: PlayerId): void {
  if (inputLocked()) return;
  const owner = currentOwner();
  if (!owner) return;
  cancelSkillTargeting();
  const open = () => {
    const ready = aliveUnits(state, player).filter((u) => u.fieldSkill?.id === 'interrupt' && !fieldSkillBlockReason(state, u));
    chooser.show(player, '我的回合：選擇插隊行動的角色', chooserOptions(ready), ready.length ? '' : '沒有可以發動的角色', (id) => {
      if (id) runFieldSkill(id, {});
      else afterCommand(); // 取消：若是對方回合中途插入的，交回目前行動方
    });
  };
  if (player === owner || state.config.debugFullVision) {
    open();
    return;
  }
  handoff.show(player, '插入「我的回合」', () => {
    lastViewer = player;
    open();
  });
}

/** 看不見（迷霧中或隱身）的敵人視同不存在，點擊不會選到它 */
function visibleUnitAt(pos: Pos): Unit | undefined {
  const u = unitAt(state, pos);
  const owner = currentOwner();
  if (!u || !owner) return u;
  return canSeeUnit(state, owner, u) ? u : undefined;
}

function afterCommand(): void {
  winner = mode.checkVictory(state);
  checkHandoff();
  syncTurnContext();
  refreshReachable();
}

/** 買賣裝備：只影響目前行動者 */
function runShopCommand(build: (unitId: string) => Command): void {
  if (inputLocked()) return;
  const currentId = state.turnQueue.currentUnitId();
  if (!currentId) return;
  const result = executeCommand(state, build(currentId), ctx);
  if (!result.ok) console.warn(result.error);
  afterCommand();
}

const hud = initHud(
  document.querySelector<HTMLElement>('#hud')!,
  document.querySelector<HTMLElement>('#order-bar')!,
  {
    onEndTurn() {
      if (inputLocked()) return;
      const currentId = state.turnQueue.currentUnitId();
      if (currentId) executeCommand(state, { kind: 'endTurn', unitId: currentId }, ctx);
      afterCommand();
    },
    onEndStealth() {
      if (inputLocked()) return;
      const currentId = state.turnQueue.currentUnitId();
      if (currentId) executeCommand(state, { kind: 'endStealth', unitId: currentId }, ctx);
      afterCommand();
    },
    onToggleFog(enabled) {
      // 迷霧開＝遊玩模式（正常視野）；迷霧關＝開發模式（debugFullVision，全圖可見）
      state.config.debugFullVision = !enabled;
      // 中途開啟迷霧時視為目前玩家已在看畫面，不立即跳出換手
      lastViewer = currentOwner();
    },
    onBuyItem(itemId) {
      runShopCommand((unitId) => ({ kind: 'buyItem', unitId, itemId }));
    },
    onSellItem(slot) {
      runShopCommand((unitId) => ({ kind: 'sellItem', unitId, slot }));
    },
    onFieldSkill: startFieldSkill,
    onInterrupt: requestInterrupt,
    onSkillClick(skillId) {
      if (inputLocked()) return;
      if (pendingSkillId === skillId) {
        cancelSkillTargeting();
        return;
      }
      const currentId = state.turnQueue.currentUnitId();
      if (!currentId) return;
      const current = unitById(state, currentId)!;
      const def = skillDef(skillId);
      if (def.kind !== 'active') return;
      // 自身範圍技也先預覽再點擊確認，避免誤觸
      pendingSkillId = skillId;
      const range = new Set<string>();
      const perspective = perspectiveOf(state, playerOwner(current));
      if (def.targeting.type === 'self') {
        for (const p of affectedTiles(state, current, def, current.pos, perspective)) range.add(posKey(p));
      }
      for (let y = 0; y < state.map.height; y++) {
        for (let x = 0; x < state.map.width; x++) {
          const p = { x, y };
          if (!targetTileError(state, current, def, p, perspective)) range.add(posKey(p));
        }
      }
      view.skillRange = range;
    },
  },
  !state.config.debugFullVision,
);

attachInput(canvas, camera, map, {
  onHover(pos) {
    view.hover = pos;
  },
  onClick(pos) {
    if (inputLocked()) return;
    const currentId = state.turnQueue.currentUnitId();
    if (!currentId) return;
    const current = unitById(state, currentId)!;
    const clicked = visibleUnitAt(pos);

    // 戰場技能指定目標：範圍外＝取消
    if (pendingField) {
      const field = pendingField;
      if (!view.skillRange?.has(posKey(pos))) {
        cancelSkillTargeting();
        return;
      }
      if (field.kind === 'enemy') {
        if (clicked) runFieldSkill(current.id, { targetId: clicked.id });
      } else {
        runFieldSkill(current.id, { targetId: field.targetId, pos });
      }
      return;
    }

    // 瞄準模式：點範圍內目標施放技能
    if (pendingSkillId) {
      if (view.skillRange?.has(posKey(pos))) {
        const def = skillDef(pendingSkillId);
        const target = def.kind === 'active' && def.targeting.type === 'unit' ? clicked?.id : pos;
        if (target === undefined) {
          console.warn('此技能需指定單位目標');
          return; // 保持瞄準，讓玩家重選
        }
        const result = executeCommand(
          state,
          { kind: 'skill', unitId: currentId, skillId: pendingSkillId, target },
          ctx,
        );
        if (!result.ok) console.warn(result.error);
        cancelSkillTargeting();
        afterCommand();
      } else {
        cancelSkillTargeting(); // 點在範圍外＝取消
      }
      return;
    }

    if (clicked) {
      // 點擊單位：選取檢視；點目前行動者則展開/收合移動範圍
      view.selectedUnitId = clicked.id;
      if (clicked.id === currentId && !view.reachable) refreshReachable();
      else if (clicked.id !== currentId) view.reachable = null;
      return;
    }

    // 搶奪戰剛復活：點己方部署區的空格改選位置（不耗移動點）
    if (view.placeTiles?.has(posKey(pos))) {
      const result = executeCommand(state, { kind: 'relocate', unitId: currentId, pos }, ctx);
      if (!result.ok) console.warn(result.error);
      afterCommand();
      return;
    }

    // 點擊空格：已展開移動範圍且格子可達 → 下移動指令
    if (view.reachable && !eq(pos, current.pos)) {
      const key = `${pos.x},${pos.y}`;
      if (view.reachable.has(key)) {
        const fullPath = buildPath(pos);
        if (fullPath) {
          executeCommand(state, { kind: 'move', unitId: currentId, path: fullPath }, ctx);
          afterCommand();
        }
      }
    }
  },
  onRightClick(pos) {
    if (inputLocked()) return;
    if (pendingSkillId || pendingField) {
      cancelSkillTargeting();
      return;
    }
    const currentId = state.turnQueue.currentUnitId();
    if (!currentId) return;
    const target = visibleUnitAt(pos);
    const current = unitById(state, currentId)!;
    if (target && target.owner !== current.owner) {
      const result = executeCommand(state, { kind: 'attack', unitId: currentId, targetId: target.id }, ctx);
      if (!result.ok) console.warn(result.error);
      afterCommand();
    } else if (!target && (tileAt(state, pos).terrainId === 'obstacle' || tileAt(state, pos).fortress?.wall)) {
      // 攻擊障礙物（打爆後變碎石，可通行）或敵方堡壘的城牆
      const result = executeCommand(state, { kind: 'attackTile', unitId: currentId, pos }, ctx);
      if (!result.ok) console.warn(result.error);
      afterCommand();
    }
  },
  onKey(key) {
    if (handoff.isOpen() || chooser.isOpen()) return;
    if (key === 'Escape') {
      cancelSkillTargeting();
      return;
    }
    if (key === ' ' && !winner) {
      const currentId = state.turnQueue.currentUnitId();
      if (currentId) executeCommand(state, { kind: 'endTurn', unitId: currentId }, ctx);
      afterCommand();
    }
  },
});

function buildPath(target: Pos): Pos[] | null {
  if (!view.reachable) return null;
  const path: Pos[] = [];
  let key: string | null = `${target.x},${target.y}`;
  while (key !== null) {
    const node = view.reachable.get(key);
    if (!node) return null;
    path.push(node.pos);
    key = node.prevKey;
  }
  return path.reverse();
}

// ── 主迴圈 ────────────────────────────────────────

let lastTime = performance.now();

function frame(now: number): void {
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  fx.update(dt);
  refreshSkillArea();
  const actor = ctxUnitId ? unitById(state, ctxUnitId) : undefined;
  view.canAttack = !winner && !!actor && !attackBlockReason(actor);
  view.winner = winner;
  renderer.render(state, view);
  const inspected = view.selectedUnitId ? unitById(state, view.selectedUnitId) : undefined;
  hud.update(state, {
    selectedUnitId: inspected && isAlive(inspected) ? inspected.id : null,
    movePointsLeft: view.selectedUnitId === ctxUnitId ? ctx.movePointsLeft : null,
    moveInfo: view.selectedUnitId === ctxUnitId ? turnMove : null,
    pendingSkillId,
    pendingField: pendingField !== null,
    canAct: !winner && view.selectedUnitId === ctxUnitId,
    hoverPos: view.hover,
    winner,
  });
  requestAnimationFrame(frame);
}
checkHandoff(); // 開局先遮住畫面，交給第一位玩家
requestAnimationFrame(frame);
