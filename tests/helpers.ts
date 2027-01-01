// 測試共用：快速建立小型地圖與單位。

import { createGameState, loadMap, type GameState, type RawMapJson } from '../src/core/state';
import { createUnit, type PlayerId, type Unit, type UnitStats } from '../src/core/unit';
import type { Pos } from '../src/core/grid';

export const BASE_STATS: UnitStats = {
  maxHp: 100,
  pAtk: 20,
  mAtk: 10,
  pDef: 15,
  mDef: 8,
  speed: 30,
  atkRange: 1,
  vision: 4,
  maxEnergy: 100,
};

/** 以字元列建立測試地圖（. 平地、# 障礙、~ 水、E 能量站、* 冰、s 雪、f 平地上的霧、F 水上的霧；下水道：% 磚牆、w 汙水、P 管道、= 獨木橋、H 鐵柵欄） */
export function makeMap(rows: string[]): ReturnType<typeof loadMap> {
  const raw: RawMapJson = {
    name: '測試地圖',
    width: rows[0].length,
    height: rows.length,
    legend: { '.': 'plain', '#': 'obstacle', '~': 'water', E: 'station', '*': 'ice', s: 'snow', f: { terrain: 'plain', fog: true }, F: { terrain: 'water', fog: true }, '%': 'brickWall', w: 'sewage', P: 'pipe', '=': 'bridge', H: 'fence' },
    rows,
    deployZones: {
      A: { x: 0, y: 0, w: 1, h: rows.length },
      B: { x: rows[0].length - 1, y: 0, w: 1, h: rows.length },
    },
  };
  return loadMap(raw);
}

export function makeUnit(owner: PlayerId, pos: Pos, overrides: Partial<UnitStats> = {}, name = '測試兵'): Unit {
  return createUnit({ owner, name, races: ['human'], base: { ...BASE_STATS, ...overrides }, pos });
}

export function makeState(rows: string[], units: Unit[], seed = 1): GameState {
  return createGameState(makeMap(rows), units, { seed });
}
