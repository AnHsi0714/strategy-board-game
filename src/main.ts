// 組裝與遊戲主迴圈：載入示範地圖、擺上雙方單位、串接輸入→指令→核心→渲染。
// 這裡的控制器只組裝 Command 丟給 core/commands，不直接改動核心狀態。

import demoMapJson from './data/maps/demo.json';
import unitsJson from './data/units.json';
import { createGameState, loadMap, tileAt, unitAt, unitById, type GameState, type RawMapJson } from './core/state';
import { createUnit, isAlive, movePoints, playerOwner, type PlayerId, type Unit, type UnitStats } from './core/unit';
import { computeReachable } from './core/movement';
import { attackBlockReason, executeCommand, type Command, type TurnContext } from './core/commands';
import { startNextRound } from './core/turnOrder';
import { registerBountyListeners } from './core/economy';
import { registerCreeps } from './core/creeps';
import { registerTerrainRules } from './core/terrain/terrain';
import { annihilationMode } from './core/modes/annihilation';
import type { Pos } from './core/grid';
import { eq, posKey } from './core/grid';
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

const map = loadMap(demoMapJson as RawMapJson);
// TODO(M11): 部署階段 UI；目前直接在部署區內固定擺位
const leaderA = spawn('darkEmperor', 'A', { x: 0, y: 9 });
const leaderB = spawn('darkEmperor', 'B', { x: 11, y: 2 });
const units: Unit[] = [
  leaderA,
  leaderB,
  // 以棋盤中心 180° 旋轉對稱擺位：(x, y) ↔ (11 − x, 11 − y)
  spawn('scout', 'A', { x: 0, y: 2 }),
  spawn('warrior', 'A', { x: 1, y: 4 }),
  spawn('archer', 'A', { x: 0, y: 6 }),
  spawn('mage', 'A', { x: 1, y: 8 }),
  spawn('eres', 'A', { x: 1, y: 0 }),
  spawn('lykaen', 'A', { x: 1, y: 6 }),
  spawn('mazoul', 'A', { x: 0, y: 4 }),
  spawn('rogan', 'A', { x: 1, y: 2 }),
  spawn('lightEmperor', 'A', { x: 0, y: 11 }),
  spawn('scout', 'B', { x: 11, y: 9 }),
  spawn('warrior', 'B', { x: 10, y: 7 }),
  spawn('archer', 'B', { x: 11, y: 5 }),
  spawn('mage', 'B', { x: 10, y: 3 }),
  spawn('eres', 'B', { x: 10, y: 11 }),
  spawn('lykaen', 'B', { x: 10, y: 5 }),
  spawn('mazoul', 'B', { x: 11, y: 7 }),
  spawn('rogan', 'B', { x: 10, y: 9 }),
  spawn('lightEmperor', 'B', { x: 11, y: 0 }),
];

const state: GameState = createGameState(map, units, { seed: 42, leaders: { A: leaderA.id, B: leaderB.id } });
registerBountyListeners(state);
registerTerrainRules(state);
registerPassives(state);
registerCreeps(state);
registerVisionMemory(state);
annihilationMode.register(state);

// FX 層要在第一輪開始前掛上，才收得到「第 1 輪」橫幅
const fx = new FxLayer();
fx.attach(state);
startNextRound(state);

// ── 渲染與 UI ─────────────────────────────────────

const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const camera = new Camera();
const renderer = new CanvasRenderer(canvas, camera, fx);
renderer.attach(state);
renderer.resizeToMap(state);

const view: ViewState = {
  hover: null,
  selectedUnitId: null,
  reachable: null,
  skillRange: null,
  skillArea: null,
  canAttack: false,
  winner: null,
};
let winner: PlayerId | null = null;

// 目前行動者的回合上下文（移動點可拆段、行動限一次）
let ctx: TurnContext = { movePointsLeft: 0, hasActed: false };
let ctxUnitId: string | null = null;
let ctxRound = 0;

// 瞄準中的主動技（點技能按鈕 → 點目標施放）
let pendingSkillId: string | null = null;

function cancelSkillTargeting(): void {
  pendingSkillId = null;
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
    ctx = { movePointsLeft: unit ? movePoints(unit, state) : 0, hasActed: false };
    view.selectedUnitId = currentId;
    view.reachable = null;
    cancelSkillTargeting();
  }
}
syncTurnContext();

function refreshReachable(): void {
  const currentId = state.turnQueue.currentUnitId();
  if (view.selectedUnitId === currentId && currentId) {
    const unit = unitById(state, currentId)!;
    view.reachable = preventingStatus(unit, 'move') ? null : computeReachable(state, unit, ctx.movePointsLeft);
  } else {
    view.reachable = null;
  }
}

// 熱座換手：迷霧開啟時，行動方換人就先遮住畫面，等新玩家確認
const handoff = createHandoff(document.body);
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
  return handoff.isOpen() || winner !== null;
}

/** 看不見（迷霧中或隱身）的敵人視同不存在，點擊不會選到它 */
function visibleUnitAt(pos: Pos): Unit | undefined {
  const u = unitAt(state, pos);
  const owner = currentOwner();
  if (!u || !owner) return u;
  return canSeeUnit(state, owner, u) ? u : undefined;
}

function afterCommand(): void {
  winner = annihilationMode.checkVictory(state);
  checkHandoff();
  syncTurnContext();
  refreshReachable();
}

/** 買賣裝備：只影響目前行動者，不耗行動 */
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
    if (pendingSkillId) {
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
    if (handoff.isOpen()) return;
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
  view.canAttack = !winner && !ctx.hasActed && !!actor && !attackBlockReason(actor);
  view.winner = winner;
  renderer.render(state, view);
  const inspected = view.selectedUnitId ? unitById(state, view.selectedUnitId) : undefined;
  hud.update(state, {
    selectedUnitId: inspected && isAlive(inspected) ? inspected.id : null,
    movePointsLeft: view.selectedUnitId === ctxUnitId ? ctx.movePointsLeft : null,
    pendingSkillId,
    canAct: !winner && view.selectedUnitId === ctxUnitId && !ctx.hasActed,
    hoverPos: view.hover,
    winner,
  });
  requestAnimationFrame(frame);
}
checkHandoff(); // 開局先遮住畫面，交給第一位玩家
requestAnimationFrame(frame);
