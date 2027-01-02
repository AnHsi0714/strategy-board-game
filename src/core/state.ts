// GameState：整場遊戲的唯一真實狀態。core/ 只操作此物件並發出事件，
// render/ 與 ui/ 負責把它畫出來，絕不反向依賴。

import type { Dir, Pos } from './grid';
import { eq, inBounds, posKey } from './grid';
import type { PlayerId, Side, Unit } from './unit';
import { isAlive } from './unit';
import { EventBus, type GoldSource } from './events';
import { Rng } from './rng';
import { TurnQueue } from './turnOrder';
import { Scheduler } from './scheduler';
import { config, type GameConfig } from '../data/config';
import type { Zone } from './skills/zones';
import type { Fortress } from './fortress';
import { terrainDef } from './terrain/terrain';

// ── 地圖 ──────────────────────────────────────────

export interface TileState {
  terrainId: string; // 對應 terrains.json
  wind?: { dir: Dir; level: 1 | 2 | 3 | 4 };
  flow?: { dir: Dir }; // 水流方向
  snowLevel?: 0 | 1 | 2 | 3;
  /** 雪地被經過的累計次數（達 snowPassDowngrade 降一級後歸零） */
  snowPasses?: number;
  obstacleHp?: number; // 障礙物剩餘生命
  stationCooldown?: number; // 能量站冷卻輪數
  /** 地形高度 0–2；省略＝0（見 terrain.ts 的高度規則） */
  height?: 0 | 1 | 2;
  /** 屬於某座堡壘（見 fortress.ts）；wall＝外圈城牆 */
  fortress?: { id: string; owner: PlayerId; wall: boolean };
  /** 籠罩著霧：疊在地形上的一層，不改變底下地形的規則，只擋住後方視線（見 terrain.blocksVision） */
  fog?: boolean;
}

export interface MapData {
  name: string;
  description?: string;
  width: number;
  height: number;
  tiles: TileState[][]; // tiles[y][x]
  deployZones: { A: Pos[]; B: Pos[] };
  /** 所有部署方式（第一種＝deployZones 的預設）；開局時用 withDeployLayout 隨機挑一種 */
  deployLayouts: { A: Pos[]; B: Pos[] }[];
  /** 岩石的初始生命（地圖檔覆寫；省略＝地形預設），畫生命條時當上限 */
  obstacleHp?: number;
  /** 搶奪戰的旗座：每方在自己那半邊有 A、B 兩個（依序），放著自己的旗 */
  flagBases?: Record<PlayerId, Pos[]>;
  creepSpawns?: { pos: Pos; creepId: string }[];
  /** 每方出戰人數（選角時決定） */
  teamSize: number;
  /** 選角時每方可 ban 的角色數 */
  bansPerSide: number;
  /** 天花板高度（層）；地下地圖才有，頂到天花板的牆視為封死（見 terrain.sealsToCeiling） */
  ceiling?: number;
}

/** 地圖 JSON 格式：以字元列＋圖例描述地形，部署區用矩形展開 */
export interface RawMapJson {
  /** 地圖選單顯示的名稱與說明 */
  name: string;
  description?: string;
  width: number;
  height: number;
  /** 字元 → terrainId；要疊霧時寫成 { terrain, fog: true }，例如霧中的河 */
  legend: Record<string, LegendEntry>;
  rows: string[];
  /** 可以是多個矩形：對角部署的三角形區域用階梯狀矩形拼，2V2 一方的兩個對角各一塊 */
  deployZones: Record<'A' | 'B', Rect | Rect[]>;
  /** 其他部署方式（格式同 deployZones）：每次進這張地圖時，和 deployZones 一起隨機挑一種 */
  altDeployZones?: Record<'A' | 'B', Rect | Rect[]>[];
  /** 每方出戰人數；省略＝config.defaultTeamSize */
  teamSize?: number;
  /** 每方 ban 數；省略＝config.defaultBansPerSide */
  bansPerSide?: number;
  /** 搶奪戰的旗座：每方 A、B 兩個，放在自己那半邊、不在部署區內（座標用 x／y 欄位，理由同 creepSpawns） */
  flagBases?: Record<'A' | 'B', { x: number; y: number }[]>;
  /** 野怪生成點（JSON 推不出 tuple 型別，座標用 x／y 欄位） */
  creepSpawns?: { x: number; y: number; creepId: string }[];
  obstacleHp?: number;
  /** 風區（矩形），每格寫入基礎風向／等級 */
  winds?: (Rect & { dir: Dir; level: 1 | 2 | 3 | 4 })[];
  /** 水流（矩形）；可蓋在冰上，冰融化成水後即帶此流向 */
  flows?: (Rect & { dir: Dir })[];
  /** 雪級覆寫（矩形）；未覆寫的雪地預設 1 級 */
  snowLevels?: (Rect & { level: 0 | 1 | 2 | 3 })[];
  /** 高地（矩形）；未覆寫＝高度 0 */
  heights?: (Rect & { level: 1 | 2 })[];
  /** 天花板高度（層）；省略＝戶外，沒有天花板 */
  ceiling?: number;
}

type Rect = { x: number; y: number; w: number; h: number };

export type LegendEntry = string | { terrain: string; fog?: boolean };

/** 圖例字元代表的地形與是否有霧；字元不在圖例裡時報錯 */
export function legendTile(raw: RawMapJson, ch: string): { terrainId: string; fog: boolean } {
  const entry = raw.legend[ch];
  if (entry === undefined) throw new Error(`地圖字元未定義於 legend：'${ch}'`);
  return typeof entry === 'string' ? { terrainId: entry, fog: false } : { terrainId: entry.terrain, fog: entry.fog === true };
}

function eachInRect(r: Rect, fn: (x: number, y: number) => void): void {
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) fn(x, y);
}

export function loadMap(raw: RawMapJson): MapData {
  if (raw.rows.length !== raw.height || raw.rows.some((r) => r.length !== raw.width)) {
    throw new Error('地圖尺寸與 rows 不一致');
  }
  const tiles: TileState[][] = raw.rows.map((row) =>
    [...row].map((ch) => {
      const { terrainId, fog } = legendTile(raw, ch);
      const tile: TileState = { terrainId };
      if (fog) tile.fog = true;
      const def = terrainDef(terrainId);
      if (def.breaksTo !== undefined) tile.obstacleHp = def.hits ?? (terrainId === 'obstacle' ? raw.obstacleHp : undefined) ?? def.hp;
      if (terrainId === 'snow') tile.snowLevel = 1;
      return tile;
    }),
  );
  const at = (x: number, y: number): TileState | undefined => tiles[y]?.[x];
  for (const w of raw.winds ?? []) eachInRect(w, (x, y) => { const t = at(x, y); if (t) t.wind = { dir: w.dir, level: w.level }; });
  for (const f of raw.flows ?? []) eachInRect(f, (x, y) => { const t = at(x, y); if (t) t.flow = { dir: f.dir }; });
  for (const s of raw.snowLevels ?? []) eachInRect(s, (x, y) => { const t = at(x, y); if (t?.terrainId === 'snow') t.snowLevel = s.level; });
  for (const h of raw.heights ?? []) eachInRect(h, (x, y) => { const t = at(x, y); if (t) t.height = h.level; });
  const expandZone = (zone: Rect | Rect[]): Pos[] => {
    const out: Pos[] = [];
    for (const z of Array.isArray(zone) ? zone : [zone]) eachInRect(z, (x, y) => out.push({ x, y }));
    return out;
  };
  const layouts = [raw.deployZones, ...(raw.altDeployZones ?? [])].map((z) => ({ A: expandZone(z.A), B: expandZone(z.B) }));
  return {
    name: raw.name,
    description: raw.description,
    width: raw.width,
    height: raw.height,
    tiles,
    deployZones: layouts[0],
    deployLayouts: layouts,
    obstacleHp: raw.obstacleHp,
    flagBases: raw.flagBases && { A: raw.flagBases.A.map(({ x, y }) => ({ x, y })), B: raw.flagBases.B.map(({ x, y }) => ({ x, y })) },
    creepSpawns: raw.creepSpawns?.map((c) => ({ pos: { x: c.x, y: c.y }, creepId: c.creepId })),
    teamSize: raw.teamSize ?? config.defaultTeamSize,
    bansPerSide: raw.bansPerSide ?? config.defaultBansPerSide,
    ceiling: raw.ceiling,
  };
}

// ── 遊戲狀態 ──────────────────────────────────────

export interface GameState {
  map: MapData;
  units: Unit[];
  round: number;
  turnQueue: TurnQueue;
  events: EventBus;
  rng: Rng;
  scheduler: Scheduler;
  config: GameConfig;
  modeId: 'annihilation' | 'ctf';
  /**
   * 各玩家的地形記憶：posKey → 最後一次看見時的格子快照；開局時雙方都記得整張原始地圖（地圖是固定的，
   * 不必撞了牆才知道那裡有牆）。迷霧下看不見的格子依快照顯示，看不到之後（技能等）造成的地形變化。
   */
  explored: Record<PlayerId, Map<string, TileState>>;
  /** 雙方各種族的存活數（每輪結束更新），決定種族陣容效果 */
  raceCounts: Record<PlayerId, Record<string, number>>;
  /** 雙方隊長的單位 id；隊長陣亡的那個回合結束後移除，光環隨之消失 */
  leaders: Partial<Record<PlayerId, string>>;
  /** 地圖上的持續區域（見 skills/zones.ts） */
  zones: Zone[];
  /** 地圖上的堡壘（見 fortress.ts） */
  fortresses: Fortress[];
  /** 各方發動「發大財」的輪次：該輪全隊收入加倍（見 fieldSkills.ts） */
  richRound: Partial<Record<PlayerId, number>>;
  /** 金幣收入紀錄（已套用事件層修正後的實得金額），供「發大財」等依輪次統計 */
  goldLog: GoldRecord[];
  /** 搶奪攻防戰的旗子（見 modes/ctf.ts）：每方兩支；其他模式是空的 */
  flags: Flag[];
}

/** 旗子：有搬運者時跟著搬運者走（pos 為最後落地的位置，搬運中不使用） */
export interface Flag {
  /** 例如 A-A＝藍方的 A 點旗 */
  id: string;
  owner: PlayerId;
  /** A 點或 B 點 */
  point: 'A' | 'B';
  /** 旗座；自己的旗搬回這裡才歸位 */
  base: Pos;
  pos: Pos;
  carrierId?: string;
  /** 各玩家最後一次看見地上這支旗的位置；被拿走不會通知，看到原處空了才清掉 */
  seenAt: Record<PlayerId, Pos | null>;
}

export interface GoldRecord {
  unitId: string;
  amount: number;
  source: GoldSource;
  round: number;
}

/** 開局的地形記憶：整張原始地圖 */
function initialMemory(map: MapData): Map<string, TileState> {
  return new Map(map.tiles.flatMap((row, y) => row.map((tile, x): [string, TileState] => [posKey({ x, y }), { ...tile }])));
}

/** 用第 index 種部署方式的地圖（其他內容共用，不複製地形） */
export function withDeployLayout(map: MapData, index: number): MapData {
  const layout = map.deployLayouts[index];
  if (!layout) throw new Error(`地圖「${map.name}」沒有第 ${index + 1} 種部署方式`);
  return { ...map, deployZones: layout };
}

export function createGameState(
  map: MapData,
  units: Unit[],
  opts: { seed?: number; modeId?: GameState['modeId']; leaders?: GameState['leaders'] } = {},
): GameState {
  return {
    map,
    units,
    round: 0,
    turnQueue: new TurnQueue(),
    events: new EventBus(),
    rng: new Rng(opts.seed ?? 1),
    scheduler: new Scheduler(),
    // 複製一份，避免開關迷霧等執行期調整改到全域預設值（也讓測試彼此隔離）
    config: { ...config },
    modeId: opts.modeId ?? 'annihilation',
    explored: { A: initialMemory(map), B: initialMemory(map) },
    raceCounts: { A: {}, B: {} },
    leaders: { ...opts.leaders },
    zones: [],
    fortresses: [],
    richRound: {},
    goldLog: [],
    flags: [],
  };
}

export function tileAt(state: GameState, pos: Pos): TileState {
  if (!inBounds(pos, state.map.width, state.map.height)) {
    throw new Error(`座標出界：${pos.x},${pos.y}`);
  }
  return state.map.tiles[pos.y][pos.x];
}

export function unitAt(state: GameState, pos: Pos): Unit | undefined {
  return state.units.find((u) => isAlive(u) && eq(u.pos, pos));
}

export function unitById(state: GameState, id: string): Unit | undefined {
  return state.units.find((u) => u.id === id);
}

/** 正在搬運的旗子（一次只能搬一支）；搬運懲罰見 config.carrier* */
export function carriedFlag(state: GameState, unit: Unit): Flag | undefined {
  return state.flags.find((f) => f.carrierId === unit.id);
}

export function aliveUnits(state: GameState, owner?: Side): Unit[] {
  return state.units.filter((u) => isAlive(u) && (owner === undefined || u.owner === owner));
}
