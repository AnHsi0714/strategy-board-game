// 堡壘：技能建在地圖上的建築。整座共用一條生命，外圈是城牆（高 2）、內部高 1；
// 敵人不能進入，只能攻擊城牆，生命歸零才會倒塌。己方單位在堡壘內獲得加成（traits.ts）。

import type { DamageKind } from './events';
import type { Pos } from './grid';
import { inBounds, manhattan } from './grid';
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
  hp: number;
  /** 每次施放者回合開始回復的生命（不超過上限） */
  regen: number;
  /** 建造後無敵的施放者回合數（建造的回合算第 1 回合） */
  invulnerableTurns: number;
  /** 己方單位站在堡壘內時獲得的特性 */
  allies: TraitDef;
}

export interface Fortress {
  id: string;
  name: string;
  owner: PlayerId;
  casterId: string;
  /** 建造時施放者的位置（菱形中心） */
  center: Pos;
  tiles: Pos[];
  hp: number;
  maxHp: number;
  regen: number;
  /** 護盾池：每次施放者回合開始重置為加固總量，同回合新加固的量立即加進來 */
  pShield: number;
  mShield: number;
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
    hp: def.hp,
    maxHp: def.hp,
    regen: def.regen,
    pShield: 0,
    mShield: 0,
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
      // 風屬於天候而非地形，保留
      state.map.tiles[y][x] = { terrainId: 'plain', wind: tile.wind, height: wall ? 2 : 1, fortress: { id: f.id, owner: f.owner, wall } };
      f.tiles.push(p);
    }
  }
  state.fortresses.push(f);
  for (const p of f.tiles) state.events.emit('tileChanged', { pos: { ...p } }, state);

  for (const unit of aliveUnits(state)) {
    if (unit.owner === f.owner || !f.tiles.some((p) => p.x === unit.pos.x && p.y === unit.pos.y)) continue;
    const to = nearestStandable(state, unit, unit.pos);
    if (!to) continue;
    const from = { ...unit.pos };
    unit.pos = to;
    state.events.emit('tileEntered', { unit, pos: { ...to } }, state);
    state.events.emit('unitPushed', { unit, from, to: { ...to }, cause: 'skill' }, state);
  }
}

/** 堡壘受到一段傷害：無敵期間無效；物理、魔法先扣對應護盾，真實直接扣生命 */
export function damageFortress(state: GameState, f: Fortress, source: Unit | undefined, kind: DamageKind, amount: number, pos: Pos): void {
  if (!state.fortresses.includes(f) || amount <= 0) return;
  if (f.invulnerableTurns > 0) {
    state.events.emit('fortressDamaged', { fortress: f, source, pos: { ...pos }, hpDamage: 0, shieldAbsorbed: 0, blocked: true }, state);
    return;
  }
  let shieldAbsorbed = 0;
  if (kind === 'physical') {
    shieldAbsorbed = Math.min(f.pShield, amount);
    f.pShield -= shieldAbsorbed;
  } else if (kind === 'magic') {
    shieldAbsorbed = Math.min(f.mShield, amount);
    f.mShield -= shieldAbsorbed;
  }
  const hpDamage = Math.min(f.hp, amount - shieldAbsorbed);
  f.hp -= hpDamage;
  state.events.emit('fortressDamaged', { fortress: f, source, pos: { ...pos }, hpDamage, shieldAbsorbed, blocked: false }, state);
  if (f.hp <= 0) destroyFortress(state, f);
}

/** 普攻城牆：比照普攻單位，物理與魔法兩段 */
export function attackFortress(state: GameState, attacker: Unit, f: Fortress, pos: Pos): void {
  const stats = effectiveStats(attacker, state);
  damageFortress(state, f, attacker, 'physical', stats.pAtk, pos);
  damageFortress(state, f, attacker, 'magic', stats.mAtk, pos);
}

/** 倒塌：城牆變碎石，整區恢復成高度 0 */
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

/** 加固：立即加進護盾池，持續 duration 個施放者回合（施放的回合算第 1 回合） */
export function fortify(f: Fortress, amount: number, duration: number): void {
  f.fortifications.push({ amount, turnsLeft: duration });
  f.pShield += amount;
  f.mShield += amount;
}

/** 堡壘的計時都跟著施放者的回合走；施放者陣亡後不再回復，也不再無敵 */
export function registerFortressRules(state: GameState): void {
  state.events.on('beforeTurnStart', ({ unit }, s) => {
    const f = fortressOf(s, unit);
    if (!f) return;
    if (f.invulnerableTurns > 0) f.invulnerableTurns -= 1;
    for (const x of f.fortifications) x.turnsLeft -= 1;
    f.fortifications = f.fortifications.filter((x) => x.turnsLeft > 0);
    f.pShield = f.mShield = fortificationTotal(f);
    f.hp = Math.min(f.maxHp, f.hp + f.regen);
  });
  state.events.on('unitKilled', ({ unit }, s) => {
    const f = fortressOf(s, unit);
    if (f) f.invulnerableTurns = 0;
  });
}
