// 視野（迷霧）：以單位為中心、視野值為半徑的 recursive shadowcasting，
// 障礙物與霧格為不透明體（霧後方自然形成扇形盲區）。
// 玩家總視野 = 其所有存活單位視野的聯集；看見的格子把當下狀態記入 explored（戰爭迷霧記憶）。（計畫書 3.7、5）

import type { Dir, Pos } from './grid';
import { DIR_VECTORS, add, distance, eq, inBounds, oppositeDir, parseKey, posKey } from './grid';
import type { GameState } from './state';
import { aliveUnits, tileAt, unitById } from './state';
import type { PlayerId, Unit } from './unit';
import { effectiveStats, isPlayerUnit } from './unit';
import { blocksVision, isPipe, pipeOpeningsAt, standHeight } from './terrain/terrain';
import type { Perspective } from './knowledge';
import { seesUnit } from './knowledge';
import { traitsOf } from './skills/traits';

const PLAYERS: PlayerId[] = ['A', 'B'];

// 八個卦限的座標變換 [xx, xy, yx, yy]：把「往北、右上半邊」的掃描套用到全部方向
const OCTANTS: [number, number, number, number][] = [
  [1, 0, 0, 1],
  [0, 1, 1, 0],
  [0, -1, 1, 0],
  [-1, 0, 0, 1],
  [-1, 0, 0, -1],
  [0, -1, -1, 0],
  [0, 1, -1, 0],
  [1, 0, 0, -1],
];

interface CastContext {
  state: GameState;
  origin: Pos;
  radius: number;
  /** 觀看者所站格的高度：高出 2 層以上的格子會擋住後方 */
  viewerHeight: number;
  /** 觀看者無視地形遮蔽（見 TraitDef.seesThroughTerrain） */
  piercing: boolean;
  out: Set<string>;
}

/**
 * 掃描單一卦限中斜率介於 start（較陡）與 end 之間的扇形。
 * 遇到不透明格時，以遞迴處理它前方仍可見的那一段，自身之後的扇形縮窄，形成陰影。
 */
function castLight(c: CastContext, row: number, start: number, end: number, oct: [number, number, number, number]): void {
  if (start < end) return;
  const [xx, xy, yx, yy] = oct;
  const { width, height } = c.state.map;
  let newStart = 0;
  for (let j = row; j <= c.radius; j++) {
    let blocked = false;
    const dy = -j;
    for (let dx = -j; dx <= 0; dx++) {
      const leftSlope = (dx - 0.5) / (dy + 0.5);
      const rightSlope = (dx + 0.5) / (dy - 0.5);
      if (start < rightSlope) continue;
      if (end > leftSlope) break;

      const p = { x: c.origin.x + dx * xx + dy * xy, y: c.origin.y + dx * yx + dy * yy };
      const inside = inBounds(p, width, height);
      // 不透明格本身看得到（看得到牆／霧），只是擋住後方
      if (inside && distance(c.origin, p, c.state.config.rangeMetric) <= c.radius) c.out.add(posKey(p));
      const opaque = !inside || blocksVision(c.state, p, c.viewerHeight, c.piercing);

      if (blocked) {
        if (opaque) {
          newStart = rightSlope;
          continue;
        }
        blocked = false;
        start = newStart;
      } else if (opaque && j < c.radius) {
        blocked = true;
        castLight(c, j + 1, start, leftSlope, oct);
        newStart = rightSlope;
      }
    }
    if (blocked) break;
  }
}

/** 單一單位的可見格集合（posKey 集合）。視野 0 只看得到自己所站的格子。 */
export function visibleTiles(state: GameState, unit: Unit): Set<string> {
  const out = new Set<string>([posKey(unit.pos)]);
  const radius = effectiveStats(unit, state, { forVision: true }).vision;
  if (radius <= 0) return out;
  const piercing = traitsOf(state, unit).some(({ trait }) => trait.seesThroughTerrain);
  const viewerHeight = standHeight(tileAt(state, unit.pos));
  if (!piercing && isPipe(tileAt(state, unit.pos))) {
    pipeView(state, unit.pos, radius, viewerHeight, out);
    return out;
  }
  const ctx: CastContext = { state, origin: unit.pos, radius, viewerHeight, piercing, out };
  for (const oct of OCTANTS) castLight(ctx, 1, 1.0, 0.0, oct);
  return out;
}

/** 卦限掃描的正前方（dy = −j 那一軸） */
const octantForward = (oct: [number, number, number, number]): Pos => ({ x: -oct[1], y: -oct[3] });

/**
 * 站在管道裡：左右被管壁擋住，只看得到管子走向的前後。沿著每個開口一路看下去，遇到彎管或管尾就停
 * （那一格看得到）；看出管口後，從管口朝外看一個 ±45° 的扇形，距離是剩下的視野。
 */
function pipeView(state: GameState, from: Pos, radius: number, viewerHeight: number, out: Set<string>): void {
  const { width, height } = state.map;
  for (const d of pipeOpeningsAt(state, from)) {
    const step = DIR_VECTORS[d];
    let p = from;
    for (let dist = 1; dist <= radius; dist++) {
      const next = add(p, step);
      if (!inBounds(next, width, height)) break;
      out.add(posKey(next));
      if (!isPipe(tileAt(state, next))) {
        const ctx: CastContext = { state, origin: p, radius: radius - (dist - 1), viewerHeight, piercing: false, out };
        for (const oct of OCTANTS) if (eq(octantForward(oct), step)) castLight(ctx, 1, 1.0, 0.0, oct);
        break;
      }
      if (!pipeOpeningsAt(state, next).includes(d)) break;
      p = next;
    }
  }
}

const DIRS: Dir[] = ['N', 'E', 'S', 'W'];

/**
 * 管道裡的敵人只有兩種人看得見：同樣在管子裡、視野看得到那格的人，以及站在管口正外面那一格的人。
 * 回傳這一方看不見裡面的管道格。
 */
function concealedOf(state: GameState, owner: PlayerId): Set<string> {
  const pipes = new Set<string>();
  for (let y = 0; y < state.map.height; y++)
    for (let x = 0; x < state.map.width; x++) if (isPipe(state.map.tiles[y][x])) pipes.add(posKey({ x, y }));
  if (pipes.size === 0) return pipes;
  for (const u of aliveUnits(state, owner)) {
    if (isPipe(tileAt(state, u.pos))) {
      for (const key of visibleTiles(state, u)) pipes.delete(key);
      continue;
    }
    for (const d of DIRS) {
      const n = add(u.pos, DIR_VECTORS[d]);
      if (pipes.has(posKey(n)) && pipeOpeningsAt(state, n).includes(oppositeDir(d))) pipes.delete(posKey(n));
    }
  }
  return pipes;
}

/** 單位自己的視野內看得見的存活敵方角色（隱身者須在己方偵查區域內才算；野怪不算敵人角色） */
export function visibleEnemies(state: GameState, unit: Unit): Unit[] {
  const owner = unit.owner;
  if (owner === 'neutral') return [];
  const perspective: Perspective = {
    owner,
    visible: visibleTiles(state, unit),
    trueSight: trueSightOf(state, owner),
    concealed: concealedOf(state, owner),
    memory: state.explored[owner],
    // 這是單位自己眼睛看到的，位置公開的敵人不算
    revealed: new Set(),
  };
  return aliveUnits(state).filter((u) => isPlayerUnit(u) && u.owner !== owner && seesUnit(perspective, u));
}

function trueSightOf(state: GameState, owner: PlayerId): Set<string> {
  const out = new Set<string>();
  for (const z of state.zones) {
    if (z.owner === owner && z.def.reveal) for (const p of z.tiles) out.add(posKey(p));
  }
  return out;
}

/** 玩家真實看得見的格子：所有存活單位視野與己方偵查區域的聯集 */
export function realTeamVision(state: GameState, owner: PlayerId): Set<string> {
  const out = new Set<string>();
  for (const u of aliveUnits(state, owner)) {
    for (const key of visibleTiles(state, u)) out.add(key);
  }
  for (const z of state.zones) {
    if (z.owner === owner && z.def.reveal) for (const p of z.tiles) out.add(posKey(p));
  }
  return out;
}

/** 玩家總視野：見 realTeamVision；debugFullVision 開啟時全圖可見 */
export function teamVision(state: GameState, owner: PlayerId): Set<string> {
  const out = new Set<string>();
  if (state.config.debugFullVision) {
    for (let y = 0; y < state.map.height; y++)
      for (let x = 0; x < state.map.width; x++) out.add(posKey({ x, y }));
    return out;
  }
  return realTeamVision(state, owner);
}

/** 該玩家的視角（看得見的格子＋地形記憶）；除錯全視野時回傳 null（全知） */
export function perspectiveOf(state: GameState, owner: PlayerId): Perspective | null {
  return state.config.debugFullVision ? null : realPerspectiveOf(state, owner);
}

/** 該玩家真正的視角，不受除錯全視野影響：電腦決策用，開發者關掉迷霧只是為了看畫面，不能讓電腦跟著全知 */
export function realPerspectiveOf(state: GameState, owner: PlayerId): Perspective {
  return {
    owner,
    visible: realTeamVision(state, owner),
    trueSight: trueSightOf(state, owner),
    concealed: concealedOf(state, owner),
    memory: state.explored[owner],
    revealed: revealedTo(state, owner),
  };
}

/** 搶奪戰中搬著自己旗子的敵人：位置公開給 owner，不受迷霧、隱身與管道遮蔽 */
function revealedTo(state: GameState, owner: PlayerId): Set<string> {
  const out = new Set<string>();
  for (const flag of state.flags) {
    if (flag.carrierId && flag.owner !== owner && unitById(state, flag.carrierId)?.owner === flag.owner) out.add(flag.carrierId);
  }
  return out;
}

/** 該玩家目前是否看得見此格 */
export function canSee(state: GameState, owner: PlayerId, pos: Pos): boolean {
  return teamVision(state, owner).has(posKey(pos));
}

/** 該玩家目前是否看得見此單位（隱身的敵人即使在視野內也看不見） */
export function canSeeUnit(state: GameState, owner: PlayerId, unit: Unit): boolean {
  return seesUnit(perspectiveOf(state, owner), unit);
}

/**
 * 以雙方目前的真實視野更新地形記憶（不受 debugFullVision 影響）：
 * 看得見的格子覆寫成當下的快照，看不見的維持最後一次看見的樣子。
 */
export function updateExplored(state: GameState): void {
  for (const owner of PLAYERS) {
    const memory = state.explored[owner];
    for (const key of realTeamVision(state, owner)) {
      memory.set(key, { ...tileAt(state, parseKey(key)) });
    }
  }
}

/** 單位位置或地形改變時更新記憶，確保格子離開視野前的最後狀態都有記下 */
export function registerVisionMemory(state: GameState): void {
  const update = (_ev: unknown, s: GameState) => updateExplored(s);
  state.events.on('roundStart', update);
  state.events.on('roundEnd', update);
  state.events.on('unitTurnStart', update);
  state.events.on('unitTurnEnd', update);
  state.events.on('unitMoved', update);
  state.events.on('unitPushed', update);
  state.events.on('unitRelocated', update);
  state.events.on('tileChanged', update);
  state.events.on('obstacleDamaged', update);
  state.events.on('skillCast', update);
  updateExplored(state);
}
