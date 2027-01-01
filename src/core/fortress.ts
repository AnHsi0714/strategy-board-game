// 堡壘：技能建在地圖上的建築。外圈是城牆（高 2）、內部高 1；己方單位在堡壘內獲得加成（traits.ts）。
// 每格城牆各有生命與護盾，打破的那格變成碎石缺口（高度 0），城牆全破才整座倒塌。
// 敵人不能站上城牆；內部只能從缺口走進去，或用瞬移類技能直接落進去。

import type { DamageKind } from './events';
import type { Pos } from './grid';
import { eq, inBounds, manhattan } from './grid';
import type { GameState } from './state';
import { aliveUnits, tileAt } from './state';
import type { PlayerId, Unit } from './unit';
import { effectiveStats, playerOwner } from './unit';
import { nearestStandable } from './terrain/terrain';
import type { TraitDef } from './skills/defs';

/** 建造堡壘的效果參數（skills.json） */
export interface BuildFortressDef {
  type: 'buildFortress';
  name: string;
  /** 以施放者為中心的菱形半徑；最外圈是城牆 */
  radius: number;
  /** 每格城牆的生命 */
  wallHp: number;
  /** 每次施放者回合開始，每格城牆回復的生命（不超過上限） */
  regen: number;
  /** 建造後無敵的施放者回合數（建造的回合算第 1 回合） */
  invulnerableTurns: number;
  /** 己方單位站在堡壘內時獲得的特性 */
  allies: TraitDef;
}

export interface FortressWall {
  pos: Pos;
  hp: number;
  /** 護盾池：每次施放者回合開始重置為加固總量，同回合新加固的量立即加進來 */
  pShield: number;
  mShield: number;
}

export interface Fortress {
  id: string;
  name: string;
  owner: PlayerId;
  casterId: string;
  /** 建造時施放者的位置（菱形中心） */
  center: Pos;
  /** 仍屬於堡壘的格子（打破的城牆不算） */
  tiles: Pos[];
  /** 尚未打破的城牆 */
  walls: FortressWall[];
  /** 建造時的城牆格數 */
  wallCount: number;
  wallHp: number;
  regen: number;
  invulnerableTurns: number;
  /** 加固（固若金湯），各自計時 */
  fortifications: { amount: number; turnsLeft: number }[];
  allies: TraitDef;
}

let fortressSeq = 0;

export function fortressById(state: GameState, id: string): Fortress | undefined {
  return state.fortresses.find((f) => f.id === id);
}

/** 該格所屬的堡壘 */
export function fortressAt(state: GameState, pos: Pos): Fortress | undefined {
  const tag = tileAt(state, pos).fortress;
  return tag ? fortressById(state, tag.id) : undefined;
}

export function fortressOf(state: GameState, caster: Unit): Fortress | undefined {
  return state.fortresses.find((f) => f.casterId === caster.id);
}

/** 加固總量（物防與魔防相同） */
export function fortificationTotal(f: Fortress): number {
  return f.fortifications.reduce((sum, x) => sum + x.amount, 0);
}

/**
 * 建造：範圍內地形全部夷為平地並抬高（外圈 2、內部 1），
 * 原本在範圍內的敵人推到最近的堡壘外空格
 */
export function buildFortress(state: GameState, caster: Unit, def: BuildFortressDef): void {
  if (fortressOf(state, caster)) return;
  const { width, height } = state.map;
  const f: Fortress = {
    id: `fortress${++fortressSeq}`,
    name: def.name,
    owner: playerOwner(caster),
    casterId: caster.id,
    center: { ...caster.pos },
    tiles: [],
    walls: [],
    wallCount: 0,
    wallHp: def.wallHp,
    regen: def.regen,
    invulnerableTurns: def.invulnerableTurns,
    fortifications: [],
    allies: def.allies,
  };
  for (let y = caster.pos.y - def.radius; y <= caster.pos.y + def.radius; y++) {
    for (let x = caster.pos.x - def.radius; x <= caster.pos.x + def.radius; x++) {
      const p = { x, y };
      const d = manhattan(p, caster.pos);
      if (!inBounds(p, width, height) || d > def.radius) continue;
      const tile = tileAt(state, p);
      const wall = d === def.radius;
      // 風與霧屬於天候而非地形，保留
      state.map.tiles[y][x] = { terrainId: 'plain', wind: tile.wind, fog: tile.fog, height: wall ? 2 : 1, fortress: { id: f.id, owner: f.owner, wall } };
      f.tiles.push(p);
      if (wall) f.walls.push({ pos: p, hp: def.wallHp, pShield: 0, mShield: 0 });
    }
  }
  f.wallCount = f.walls.length;
  state.fortresses.push(f);
  for (const p of f.tiles) state.events.emit('tileChanged', { pos: { ...p } }, state);

  for (const unit of aliveUnits(state)) {
    if (unit.owner === f.owner || !inFortress(f, unit.pos)) continue;
    // 內部對敵人可站，要另外排除，否則會被推到堡壘裡面
    const to = nearestStandable(state, unit, unit.pos, (p) => !inFortress(f, p));
    if (!to) continue;
    const from = { ...unit.pos };
    unit.pos = to;
    state.events.emit('tileEntered', { unit, pos: { ...to } }, state);
    state.events.emit('unitPushed', { unit, from, to: { ...to }, cause: 'skill' }, state);
  }
}

export function wallAt(f: Fortress, pos: Pos): FortressWall | undefined {
  return f.walls.find((w) => eq(w.pos, pos));
}

function inFortress(f: Fortress, pos: Pos): boolean {
  return f.tiles.some((p) => eq(p, pos));
}

/** 某格城牆受到一段傷害：無敵期間無效；物理、魔法先扣該格對應護盾，真實直接扣生命 */
export function damageFortress(state: GameState, f: Fortress, source: Unit | undefined, kind: DamageKind, amount: number, pos: Pos): void {
  const wall = wallAt(f, pos);
  if (!state.fortresses.includes(f) || !wall || amount <= 0) return;
  if (f.invulnerableTurns > 0) {
    state.events.emit('fortressDamaged', { fortress: f, source, pos: { ...pos }, hpDamage: 0, shieldAbsorbed: 0, blocked: true }, state);
    return;
  }
  let shieldAbsorbed = 0;
  if (kind === 'physical') {
    shieldAbsorbed = Math.min(wall.pShield, amount);
    wall.pShield -= shieldAbsorbed;
  } else if (kind === 'magic') {
    shieldAbsorbed = Math.min(wall.mShield, amount);
    wall.mShield -= shieldAbsorbed;
  }
  const hpDamage = Math.min(wall.hp, amount - shieldAbsorbed);
  wall.hp -= hpDamage;
  state.events.emit('fortressDamaged', { fortress: f, source, pos: { ...pos }, hpDamage, shieldAbsorbed, blocked: false }, state);
  if (wall.hp <= 0) breachWall(state, f, wall);
}

/** 打破一格城牆：變成碎石缺口並脫離堡壘；城牆全破則整座倒塌 */
function breachWall(state: GameState, f: Fortress, wall: FortressWall): void {
  f.walls = f.walls.filter((w) => w !== wall);
  f.tiles = f.tiles.filter((p) => !eq(p, wall.pos));
  const tile = tileAt(state, wall.pos);
  tile.terrainId = 'rubble';
  delete tile.fortress;
  delete tile.height;
  state.events.emit('tileChanged', { pos: { ...wall.pos } }, state);
  state.events.emit('fortressBreached', { fortress: f, pos: { ...wall.pos } }, state);
  if (f.walls.length === 0) destroyFortress(state, f);
}

/** 普攻城牆：比照普攻單位，物理與魔法兩段 */
export function attackFortress(state: GameState, attacker: Unit, f: Fortress, pos: Pos): void {
  const stats = effectiveStats(attacker, state);
  damageFortress(state, f, attacker, 'physical', stats.pAtk, pos);
  damageFortress(state, f, attacker, 'magic', stats.mAtk, pos);
}

/** 倒塌：剩下的城牆變碎石，整區恢復成高度 0 */
function destroyFortress(state: GameState, f: Fortress): void {
  state.fortresses = state.fortresses.filter((x) => x !== f);
  for (const p of f.tiles) {
    const tile = tileAt(state, p);
    if (tile.fortress?.wall) tile.terrainId = 'rubble';
    delete tile.fortress;
    delete tile.height;
    state.events.emit('tileChanged', { pos: { ...p } }, state);
  }
  state.events.emit('fortressDestroyed', { fortress: f }, state);
}

/** 加固：立即加進每格城牆的護盾池，持續 duration 個施放者回合（施放的回合算第 1 回合） */
export function fortify(f: Fortress, amount: number, duration: number): void {
  f.fortifications.push({ amount, turnsLeft: duration });
  for (const w of f.walls) {
    w.pShield += amount;
    w.mShield += amount;
  }
}

/** 堡壘的計時都跟著施放者的回合走；施放者陣亡後不再回復，也不再無敵 */
export function registerFortressRules(state: GameState): void {
  state.events.on('beforeTurnStart', ({ unit }, s) => {
    const f = fortressOf(s, unit);
    if (!f) return;
    if (f.invulnerableTurns > 0) f.invulnerableTurns -= 1;
    for (const x of f.fortifications) x.turnsLeft -= 1;
    f.fortifications = f.fortifications.filter((x) => x.turnsLeft > 0);
    const total = fortificationTotal(f);
    for (const w of f.walls) {
      w.pShield = w.mShield = total;
      w.hp = Math.min(f.wallHp, w.hp + f.regen);
    }
  });
  state.events.on('unitKilled', ({ unit }, s) => {
    const f = fortressOf(s, unit);
    if (f) f.invulnerableTurns = 0;
  });
}
