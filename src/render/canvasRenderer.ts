// Canvas 繪製（等角 2.5D）：地形（靜態快取＋動態疊加）、部署區、戰爭迷霧（未探索／記憶）、移動／技能範圍、
// 路徑預覽、可攻擊目標準星、單位棋子與血條、FX（飄字、粒子、投射物、橫幅）。
// 只讀取 GameState、ViewState 與 FxLayer，不改動任何核心狀態。
//
// 依格子深度由後往前逐格繪製（相機可任意角度旋轉）：先畫地塊側面，再把該格的地面內容（地形與各種疊加層，
// 仍以俯視的地圖像素座標繪製）仿射到該格高度的菱形上，最後畫站在格上的棋子。
// 前方較高的格子因此會擋住後方的地面與棋子；血條等資訊最後統一畫在最上層，不會被擋住。

import type { Dir, Pos } from '../core/grid';
import { ALL_DIRS, DIR_VECTORS, distance, posKey } from '../core/grid';
import type { GameState, TileState } from '../core/state';
import { aliveUnits, tileAt, unitById } from '../core/state';
import type { ReachNode } from '../core/movement';
import type { PlayerId, Unit } from '../core/unit';
import { effectiveStats, playerOwner } from '../core/unit';
import { perspectiveOf } from '../core/vision';
import { basicAttackRange } from '../core/combat';
import { fortificationTotal, type Fortress, type FortressWall } from '../core/fortress';
import { knownTile, seesUnit } from '../core/knowledge';
import { statusDef } from '../core/skills/defs';
import { isStealthed } from '../core/skills/traits';
import { type Camera, type Matrix, TS } from './camera';
import type { FxLayer } from './animations';
import { bridgeDeck, bridgeShadow, bridgeWater, drawBridgeBoards, drawStationCrystal, drawTerrainAnim, drawTerrainBase, hash2, type BridgeDeck } from './terrainArt';
import { STRONG_WIND, effectiveWindAt } from '../core/terrain/wind';
import { isBreakable, isPipe, isWater, pipeOpeningsAt, terrainDef, tileHeight } from '../core/terrain/terrain';
import type { Victory } from '../core/modes/mode';
import { inSafeZone, nextShrinkRound, safeZone } from '../core/modes/annihilation';
import { objectiveCarrier, objectiveShownTo } from '../core/modes/ctf';
import { STANDEE_H, TEAM_NAMES, TEAM_PALETTES, type TokenOptions, drawStandee, drawStatusPips, drawToken, drawTokenShadow, drawUnitBars, roundRect } from './unitArt';
import { BLOCK_SPECS, PROP_SPECS, type PropSprite, type Skin, type SkinImage, imageSize } from './skin';
import { drawPixelStationCrystal, drawPixelTerrainAnim } from './pixelAnim';
import { brickTextures, bridgeTextures, drawBridgeDeck, drawBridgeSides, drawBrickBlock, drawFence, drawPipe, pipeTextures, type WallFace } from './sewerArt';

/** 依鏡頭角度程式繪製的地下水道物件（管道、鐵柵欄）底下的地面 */
const SEWER_UNDERLAY: Record<string, string> = { pipe: 'concrete', fence: 'concrete' };

/** 純 UI 層的暫態（選取、hover、預覽），與核心狀態分離 */
export interface ViewState {
  hover: Pos | null;
  selectedUnitId: string | null;
  reachable: Map<string, ReachNode> | null;
  /** 瞄準中技能的可施放格（posKey 集合）；null = 未瞄準 */
  skillRange: Set<string> | null;
  /** 技能在目前 hover 格施放時影響的格子，以及其中看得見的受影響單位位置 */
  skillArea: { tiles: Set<string>; targets: Pos[] } | null;
  /** 目前行動者本回合還能普攻（顯示可攻擊目標準星） */
  canAttack: boolean;
  /** 可擺放角色的格子（部署階段、搶奪戰復活後改選位置） */
  placeTiles: Set<string> | null;
  /** 部署階段正在擺放的一方：以該方視角繪製，只畫該方的角色；null＝對戰中 */
  deploySide: PlayerId | null;
  winner: Victory | null;
}

/** 桌遊風的棋盤：地形板之間的縫（地圖像素寬）、縫的顏色、地形板側面的木頭色 */
const TILE_GAP = 1.5;
const BOARD_GAP = '#24180e';
const BOARD_SIDE = '#9a6a3c';
const WATERY_SIDES = new Set(['water', 'sewage']);

/**
 * 木橋在畫面上抬高的量（高度層）：規則上的高度仍是 0，但橋面、橋上的棋子與範圍標示都畫高一點，
 * 底下露出水面與影子，看起來才是架在水上而不是貼在水面
 */
const BRIDGE_LIFT = 0.8;

/** 某格的地面疊加層：(sx, sy) 為該格左上角的地圖像素座標，已套用該格高度的地面矩陣 */
type GroundLayer = (p: Pos, key: string, sx: number, sy: number) => void;

interface PlacedUnit {
  u: Unit;
  d: { x: number; y: number; moving: boolean };
  /** U 座標：cx 為水平中心、baseY 為格子頂面中心、top 為棋子頂端、barY 為血條位置 */
  cx: number;
  baseY: number;
  top: number;
  barY: number;
  /** 上下跳動量 */
  lift: number;
  r: number;
  portrait: SkinImage | null;
}

export class CanvasRenderer {
  private ctx: CanvasRenderingContext2D;
  private terrainCache: HTMLCanvasElement | null = null;
  /** 木橋橋面（每格一張，和地形快取同解析度）：橋面抬高畫，不能烤進地形快取 */
  private deckCache = new Map<string, HTMLCanvasElement>();
  private cacheScale = 1;
  private dpr = 1;
  private maxObstacleHp = 500;
  /** 畫布（視口）大小，CSS 像素 */
  private width = 0;
  private height = 0;
  private shake = { x: 0, y: 0 };

  constructor(
    private canvas: HTMLCanvasElement,
    private camera: Camera,
    private fx: FxLayer,
    private skin: Skin,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('瀏覽器不支援 Canvas 2D');
    this.ctx = ctx;
  }

  /** 地形改變（障礙物被毀等）時重建靜態快取 */
  attach(state: GameState): void {
    state.events.on('tileChanged', () => this.invalidateTerrain());
    for (const row of state.map.tiles)
      for (const t of row) if (t.terrainId === 'obstacle' && t.obstacleHp !== undefined) this.maxObstacleHp = Math.max(this.maxObstacleHp, t.obstacleHp);
  }

  invalidateTerrain(): void {
    this.terrainCache = null;
    this.deckCache.clear();
  }

  private deckImage(key: string, p: Pos, deck: BridgeDeck): HTMLCanvasElement {
    const cached = this.deckCache.get(key);
    if (cached) return cached;
    const ts = TS;
    const scale = this.cacheScale;
    const c = document.createElement('canvas');
    c.width = c.height = Math.ceil(ts * scale);
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('瀏覽器不支援 Canvas 2D');
    ctx.imageSmoothingEnabled = !this.skin.pixelated;
    ctx.scale(scale, scale);
    const tex = bridgeTextures(this.skin.texture);
    if (tex) drawBridgeDeck(ctx, deck, tex, 0, 0, ts);
    else drawBridgeBoards(ctx, p.x, p.y, ts, 0, 0, deck);
    this.deckCache.set(key, c);
    return c;
  }

  /** 換地圖或視窗大小改變時呼叫：畫布取可用空間與地圖兩者較小者，超出的部分靠相機捲動 */
  resizeToMap(state: GameState, availW: number, availH: number): void {
    this.dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    this.camera.heightAt = (x, y) => tileHeight(state.map.tiles[y][x]);
    const view = this.camera.fit(state.map.width, state.map.height, availW, availH);
    this.width = view.w;
    this.height = view.h;
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.invalidateTerrain();
  }

  private buildTerrainCache(state: GameState): HTMLCanvasElement {
    const ts = TS;
    const { width, height, tiles } = state.map;
    // 整張地圖畫成一張圖，逐格貼到菱形上；放大時仍要清楚，但超大地圖要限制記憶體用量
    const scale = Math.min(this.dpr * 1.5, Math.sqrt(24_000_000 / (width * ts * height * ts)));
    const c = document.createElement('canvas');
    c.width = Math.ceil(width * ts * scale);
    c.height = Math.ceil(height * ts * scale);
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('瀏覽器不支援 Canvas 2D');
    ctx.imageSmoothingEnabled = !this.skin.pixelated;
    ctx.scale(scale, scale);
    this.cacheScale = scale;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const nb = (dx: number, dy: number) => tiles[y + dy]?.[x + dx];
        this.drawGround(ctx, tiles[y][x], x, y, x * ts, y * ts, nb);
      }
    }
    return c;
  }

  /**
   * 一格的地面：有地面貼圖就用貼圖，否則程式繪製。立起來的道具（岩石、磚牆）有圖片時，
   * 地面改畫它底下的地形，道具另外立著畫。木橋的地面只畫底下的水與橋面的影子，橋面另外抬高畫。
   * 堡壘格的城牆與高地外觀維持程式繪製。
   */
  private drawGround(
    ctx: CanvasRenderingContext2D,
    tile: TileState,
    x: number,
    y: number,
    sx: number,
    sy: number,
    nb: (dx: number, dy: number) => TileState | undefined,
  ): void {
    const ts = TS;
    const isBridge = tile.terrainId === 'bridge' && !tile.fortress;
    const underlay = tile.fortress
      ? undefined
      : ((isBridge ? bridgeWater(nb) : undefined) ??
        this.pipeOverWater(tile, nb) ??
        SEWER_UNDERLAY[tile.terrainId] ??
        (BLOCK_SPECS[tile.terrainId] ?? (this.skin.prop(tile.terrainId) ? PROP_SPECS[tile.terrainId] : undefined))?.underlay);
    const groundTile = underlay ? { ...tile, terrainId: underlay } : tile;
    const img = tile.fortress ? null : this.skin.ground(groundTile.terrainId);
    // 鄰格是橫越渠道的管子時當成水，護岸才不會畫在管子底下
    const groundNb = (dx: number, dy: number) => {
      const n = nb(dx, dy);
      const water = n && this.pipeOverWater(n, (ex, ey) => nb(dx + ex, dy + ey));
      return n && water ? { ...n, terrainId: water } : n;
    };
    if (img) ctx.drawImage(img, sx, sy, ts, ts);
    else drawTerrainBase(ctx, groundTile, x, y, ts, sx, sy, groundNb);
    if (isBridge) bridgeShadow(ctx, bridgeDeck(nb), sx, sy, ts);
  }

  /** 橫越渠道的管子：兩側都是水時底下畫成那種水，渠道才不會被一條水泥切斷 */
  private pipeOverWater(tile: TileState, nb: (dx: number, dy: number) => TileState | undefined): string | undefined {
    if (!isPipe(tile)) return undefined;
    for (const [a, b] of [[nb(0, -1), nb(0, 1)], [nb(-1, 0), nb(1, 0)]]) {
      if (a && b && isWater(a) && isWater(b)) return a.terrainId;
    }
    return undefined;
  }

  // ── 座標模式 ──────────────────────────────────

  private apply(m: Matrix): void {
    const d = this.dpr;
    this.ctx.setTransform(m[0] * d, m[1] * d, m[2] * d, m[3] * d, (m[4] + this.shake.x) * d, (m[5] + this.shake.y) * d);
  }

  /** 立起來的東西：U 座標（已縮放與捲動） */
  private upright(): void {
    this.apply(this.camera.uprightMatrix());
  }

  /** 地面：地圖像素座標仿射到高度 h 的菱形 */
  private ground(h: number): void {
    this.apply(this.camera.groundMatrix(h));
  }

  private screen(): void {
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  render(state: GameState, view: ViewState): void {
    const { ctx } = this;
    const ts = TS;
    const t = this.fx.time;
    const cam = this.camera;
    this.screen();
    // 像素風的圖片放大時不平滑，否則顆粒會糊掉
    ctx.imageSmoothingEnabled = !this.skin.pixelated;
    ctx.clearRect(0, 0, this.width, this.height);
    const bg = ctx.createLinearGradient(0, 0, 0, this.height);
    bg.addColorStop(0, '#2a2118');
    bg.addColorStop(1, '#120d09');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.width, this.height);
    const s = this.fx.shake * 6;
    this.shake = s > 0 ? { x: (Math.random() - 0.5) * s, y: (Math.random() - 0.5) * s } : { x: 0, y: 0 };

    // 迷霧：以目前行動方的視角顯示（熱座換手後畫面只屬於該玩家）；
    // 除錯全視野或分出勝負時全圖可見
    const currentId = state.turnQueue.currentUnitId();
    const current = currentId ? unitById(state, currentId) : undefined;
    const viewer = view.deploySide ?? (!state.config.debugFullVision && !view.winner && current ? playerOwner(current) : null);
    const perspective = viewer ? perspectiveOf(state, viewer) : null;
    const visible = perspective?.visible ?? null;
    const explored = viewer ? state.explored[viewer] : null;
    const isVisible = (p: Pos) => !visible || visible.has(posKey(p));
    const isVisibleAt = (x: number, y: number) => isVisible({ x: Math.floor(x), y: Math.floor(y) });

    // 看不見的格子依記憶顯示（含高度），未探索的格子不透露堡壘造成的地形變化
    const shownTile = (x: number, y: number): TileState => {
      const now = state.map.tiles[y][x];
      if (!visible || !explored) return now;
      const key = posKey({ x, y });
      if (visible.has(key)) return now;
      return explored.get(key) ?? (now.fortress ? { ...now, height: undefined } : now);
    };
    // 未探索的木橋不抬高，否則從畫面就看得出那裡有橋
    const known = (key: string) => !visible || !explored || visible.has(key) || explored.has(key);
    const shownHeight = (x: number, y: number, tile: TileState) =>
      tileHeight(tile) + (tile.terrainId === 'bridge' && !tile.fortress && known(posKey({ x, y })) ? BRIDGE_LIFT : 0);
    cam.heightAt = (x, y) => shownHeight(x, y, shownTile(x, y));
    const shownNb = (p: Pos) => (dx: number, dy: number) => (cam.inMap(p.x + dx, p.y + dy) ? shownTile(p.x + dx, p.y + dy) : undefined);

    if (!this.terrainCache) this.terrainCache = this.buildTerrainCache(state);
    const cache = this.terrainCache;
    const layers: GroundLayer[] = [];
    const square = (sx: number, sy: number) => ctx.fillRect(sx, sy, ts, ts);

    // ── 地形動態層（看不見的格子不畫：記憶中的地形是靜止的，也避免洩漏障礙物血量等即時資訊） ──
    layers.push((p, _key, sx, sy) => {
      if (!isVisible(p)) return;
      const tile = state.map.tiles[p.y][p.x];
      const windLevel = tile.wind ? effectiveWindAt(state, p, { perspective })?.level : undefined;
      // 像素風的動態效果也以地面貼圖的像素為單位畫，和底下的貼圖同一種顆粒
      (this.skin.pixelated ? drawPixelTerrainAnim : drawTerrainAnim)(ctx, tile, p.x, p.y, ts, sx, sy, t, windLevel);
    });

    // ── 部署區（陣營色淡染＋虛線外框） ──
    for (const [player, zone] of Object.entries(state.map.deployZones) as [PlayerId, Pos[]][]) {
      const keys = new Set(zone.map(posKey));
      const fill = TEAM_PALETTES[player].glow.replace('0.55', '0.07');
      layers.push((p, key, sx, sy) => {
        if (!keys.has(key)) return;
        ctx.fillStyle = fill;
        square(sx, sy);
        ctx.setLineDash([6, 5]);
        this.strokeEdges(p, sx, sy, keys, TEAM_PALETTES[player].light, 1.5, 2);
        ctx.setLineDash([]);
      });
    }

    // ── 戰爭迷霧 ──
    if (visible && explored) layers.push((p, key, sx, sy) => this.drawFogTile(state, p, key, sx, sy, visible, explored, t));

    // ── 殲滅戰縮圈：圈外染紅；本輪結束就要縮的下一圈以虛線預告（全場公開資訊，不受迷霧影響） ──
    if (state.modeId === 'annihilation') {
      const zone = safeZone(state);
      if (zone) {
        const inside = new Set<string>();
        for (let y = 0; y < state.map.height; y++)
          for (let x = 0; x < state.map.width; x++) if (inSafeZone(zone, { x, y })) inside.add(posKey({ x, y }));
        const fill = `rgba(200,40,30,${0.2 + 0.05 * Math.sin(t * 2)})`;
        layers.push((p, key, sx, sy) => {
          if (inside.has(key)) {
            this.strokeEdges(p, sx, sy, inside, 'rgba(255,110,90,0.95)', 2, 0);
            return;
          }
          ctx.fillStyle = fill;
          square(sx, sy);
        });
      }
      if (nextShrinkRound(state) === state.round) {
        const next = safeZone(state, state.round + 1);
        const keys = new Set<string>();
        for (let y = 0; y < state.map.height; y++)
          for (let x = 0; x < state.map.width; x++) if (inSafeZone(next, { x, y })) keys.add(posKey({ x, y }));
        layers.push((p, key, sx, sy) => {
          if (!keys.has(key)) return;
          ctx.setLineDash([6, 4]);
          this.strokeEdges(p, sx, sy, keys, 'rgba(255,190,90,0.95)', 2, 2);
          ctx.setLineDash([]);
        });
      }
    }

    // ── 可擺放的格子（部署、搶奪戰復活改選位置） ──
    const placeTiles = view.placeTiles;
    if (placeTiles) {
      const fill = `rgba(120,230,140,${0.18 + 0.06 * Math.sin(t * 3)})`;
      layers.push((p, key, sx, sy) => {
        if (!placeTiles.has(key)) return;
        ctx.fillStyle = fill;
        square(sx, sy);
        this.strokeEdges(p, sx, sy, placeTiles, 'rgba(160,255,170,0.9)', 2, 1.5);
      });
    }

    // ── 持續區域：偵查視野只給施放方看；其餘只畫看得見的格子 ──
    for (const zone of state.zones) {
      if (zone.def.reveal && viewer && zone.owner !== viewer) continue;
      const keys = new Set(zone.tiles.filter(isVisible).map(posKey));
      const reveal = zone.def.reveal;
      layers.push((p, key, sx, sy) => {
        if (!keys.has(key)) return;
        if (reveal) {
          ctx.setLineDash([4, 4]);
          this.strokeEdges(p, sx, sy, keys, 'rgba(255,224,130,0.9)', 1.5, 3);
          ctx.setLineDash([]);
          return;
        }
        ctx.fillStyle = 'rgba(190,225,255,0.16)';
        square(sx, sy);
        // 飄落的雪花
        ctx.fillStyle = 'rgba(240,248,255,0.85)';
        for (let i = 0; i < 3; i++) {
          const h = hash2(p.x, p.y, i);
          const fy = (h * 7.3 + t * (0.25 + 0.1 * i)) % 1;
          const fx = (h * 13.1 + 0.08 * Math.sin(t * 2 + i + h * 6)) % 1;
          ctx.fillRect(sx + fx * ts, sy + fy * ts, 2, 2);
        }
        this.strokeEdges(p, sx, sy, keys, 'rgba(170,215,255,0.8)', 1.5, 2);
      });
    }

    // ── 移動範圍（瞄準技能時隱藏，避免兩種範圍混淆） ──
    const reachable = view.skillRange ? null : view.reachable;
    if (reachable) {
      const keys = new Set<string>();
      for (const node of reachable.values()) if (node.cost !== 0) keys.add(posKey(node.pos));
      const fill = `rgba(110,190,255,${0.18 + 0.06 * Math.sin(t * 3)})`;
      layers.push((p, key, sx, sy) => {
        if (!keys.has(key)) return;
        ctx.fillStyle = fill;
        square(sx, sy);
        this.strokeEdges(p, sx, sy, keys, 'rgba(170,220,255,0.95)', 2, 1.5);
      });
    }

    // ── 技能施放範圍 ──
    const skillRange = view.skillRange;
    if (skillRange) {
      const fill = `rgba(255,140,60,${0.2 + 0.08 * Math.sin(t * 4)})`;
      layers.push((p, key, sx, sy) => {
        if (!skillRange.has(key)) return;
        ctx.fillStyle = fill;
        square(sx, sy);
        this.strokeEdges(p, sx, sy, skillRange, 'rgba(255,180,110,0.95)', 2, 1.5);
      });
    }

    // ── 技能影響範圍與其中的目標 ──
    const reticles = new Map<string, { color: string; strong: boolean }>();
    const skillArea = view.skillArea;
    if (skillArea) {
      const fill = `rgba(255,70,50,${0.3 + 0.1 * Math.sin(t * 6)})`;
      layers.push((p, key, sx, sy) => {
        if (!skillArea.tiles.has(key)) return;
        ctx.fillStyle = fill;
        square(sx, sy);
        this.strokeEdges(p, sx, sy, skillArea.tiles, '#ffe0a0', 2.5, 2);
      });
      for (const pos of skillArea.targets) reticles.set(posKey(pos), { color: '#ffe066', strong: true });
    }

    // ── 可攻擊目標準星 ──
    let hoverAttackable = false;
    if (current && view.canAttack && view.selectedUnitId === current.id && !view.skillRange) {
      const inRange = (p: Pos) => distance(current.pos, p, state.config.rangeMetric) <= basicAttackRange(state, current);
      for (const u of aliveUnits(state)) {
        if (u.owner === current.owner || !inRange(u.pos) || !seesUnit(perspective, u)) continue;
        const isHover = !!view.hover && view.hover.x === u.pos.x && view.hover.y === u.pos.y;
        hoverAttackable ||= isHover;
        reticles.set(posKey(u.pos), { color: isHover ? '#ff4a3a' : 'rgba(255,90,70,0.85)', strong: isHover });
      }
      const hoverTile = view.hover ? tileAt(state, view.hover) : undefined;
      const attackableTile = (hoverTile !== undefined && isBreakable(hoverTile)) || (hoverTile?.fortress?.wall && hoverTile.fortress.owner !== current.owner);
      if (view.hover && inRange(view.hover) && isVisible(view.hover) && attackableTile) {
        hoverAttackable = true;
        reticles.set(posKey(view.hover), { color: '#ffb04a', strong: true });
      }
    }
    if (reticles.size > 0) {
      layers.push((_p, key, sx, sy) => {
        const r = reticles.get(key);
        if (r) this.drawReticle(sx, sy, r.color, r.strong);
      });
    }
    this.canvas.style.cursor = hoverAttackable ? 'crosshair' : 'pointer';

    // ── 路徑預覽：每格畫自己那一段，高度不同的格子各自貼在自己的高度上 ──
    let pathInfo: { path: Pos[]; label: { pos: Pos; remaining: number; warns: string[] } } | null = null;
    if (reachable && view.hover && current) {
      const path = tracePath(reachable, view.hover);
      if (path && path.length > 1) {
        // 終點地形警示：輪末會被水流或強風推動（非適水性根本走不進水，不需落水警示）
        const end = knownTile(state, view.hover, perspective);
        const warns: string[] = [];
        if (isWater(end) && end.flow) warns.push('沖走');
        else if ((effectiveWindAt(state, view.hover, { ignoreUnitId: current.id, perspective })?.level ?? 0) >= STRONG_WIND) warns.push('吹動');
        const node = reachable.get(posKey(view.hover));
        if (node) pathInfo = { path, label: { pos: view.hover, remaining: node.remaining, warns } };
        const index = new Map(path.map((p, i) => [posKey(p), i]));
        layers.push((_p, key, sx, sy) => {
          const i = index.get(key);
          if (i !== undefined) this.drawPathPiece(path, i, sx, sy);
        });
      }
    }

    // ── hover 游標（四角括號）與選取中的非行動者 ──
    const hoverKey = view.hover ? posKey(view.hover) : null;
    const selected = view.selectedUnitId && view.selectedUnitId !== currentId ? unitById(state, view.selectedUnitId) : undefined;
    const selectedKey = selected ? posKey(selected.pos) : null;
    layers.push((_p, key, sx, sy) => {
      if (key === hoverKey) this.drawBrackets(sx, sy, 'rgba(255,255,255,0.9)', 0.22, 2);
      if (key === selectedKey) this.drawBrackets(sx, sy, '#ffffff', 0.18, 2.5);
    });

    // ── 弱點方位（敵方棋子所在格的邊緣） ──
    if (current) {
      const weak = new Map<string, Dir[]>();
      for (const u of aliveUnits(state)) {
        if (u.owner === current.owner || !seesUnit(perspective, u)) continue;
        const dirs = weakSidesKnown(state, playerOwner(current), u);
        if (dirs.length) weak.set(posKey(u.pos), dirs);
      }
      if (weak.size > 0) {
        layers.push((_p, key, sx, sy) => {
          const dirs = weak.get(key);
          if (dirs) this.drawWeakSides(sx + ts / 2, sy + ts / 2, dirs);
        });
      }
    }

    // ── 單位：依顯示位置歸到最近的格子，和該格一起依深度繪製 ──
    const remaining = new Set(state.turnQueue.toArray(state));
    const unitsByTile = new Map<string, PlacedUnit[]>();
    for (const u of aliveUnits(state)) {
      // 部署時對方還在秘密擺放，就算在視野內也不畫
      if (view.deploySide ? u.owner !== view.deploySide : !seesUnit(perspective, u)) continue;
      const d = this.fx.displayPos(u);
      const tx = Math.max(0, Math.min(state.map.width - 1, Math.round(d.x)));
      const ty = Math.max(0, Math.min(state.map.height - 1, Math.round(d.y)));
      const c = cam.project(d.x + 0.5, d.y + 0.5, cam.heightAt(tx, ty));
      // 用瞬移落在岩石頂上的棋子，畫在岩石頂上
      c.y -= this.propTop(shownTile(tx, ty));
      const r = this.figureRadius(u.classId);
      const seed = (parseInt(u.id.replace(/\D/g, ''), 10) || 0) * 1.7;
      const bob = d.moving ? Math.abs(Math.sin(t * 18)) * ts * 0.08 : Math.sin(t * 2.2 + seed) * ts * 0.02 + (u.id === currentId ? ts * 0.03 : 0);
      const placed = this.placeFigure(u, d, c.x, c.y, bob, r);
      const key = posKey({ x: tx, y: ty });
      const list = unitsByTile.get(key);
      if (list) list.push(placed);
      else unitsByTile.set(key, [placed]);
    }
    const groundObjective = objectiveShownTo(state, viewer);
    const objectiveKey = groundObjective ? posKey(groundObjective) : null;

    const wallTex = brickTextures(this.skin.texture);
    const pipeTex = pipeTextures(this.skin.texture);
    const bridgeTex = bridgeTextures(this.skin.texture);
    const fenceTex = this.skin.texture('fence/mesh');

    // ── 逐格由後往前 ──
    const drawn: PlacedUnit[] = [];
    const damagedObstacles: { p: Pos; damage: number }[] = [];
    const order = cam.drawOrder();
    const orderIndex = new Map(order.map((p, i) => [posKey(p), i]));
    // 橋邊與橋柱往下伸進前面那格水面，要等那格的地面畫完再畫，才不會被蓋掉
    const afterGround = new Map<string, (() => void)[]>();
    for (const p of order) {
      const key = posKey(p);
      const shown = shownTile(p.x, p.y);
      const base = tileHeight(shown);
      const h = shownHeight(p.x, p.y, shown);
      const sx = p.x * ts;
      const sy = p.y * ts;

      this.upright();
      this.drawSides(p, base, this.sideColor(shown, key, visible, explored));

      this.ground(base);
      // 桌遊風：每格是一塊地形板，板與板之間露出深色的棋盤縫
      const k = this.cacheScale;
      ctx.fillStyle = BOARD_GAP;
      ctx.fillRect(sx - 0.5, sy - 0.5, ts + 1, ts + 1);
      ctx.drawImage(cache, sx * k, sy * k, ts * k, ts * k, sx + TILE_GAP, sy + TILE_GAP, ts - TILE_GAP * 2, ts - TILE_GAP * 2);
      ctx.strokeStyle = 'rgba(0,0,0,0.16)';
      ctx.lineWidth = 2;
      ctx.strokeRect(sx + TILE_GAP + 1, sy + TILE_GAP + 1, ts - TILE_GAP * 2 - 2, ts - TILE_GAP * 2 - 2);
      const deck = shown.terrainId === 'bridge' && !shown.fortress && known(key) ? bridgeDeck(shownNb(p)) : null;
      for (const layer of layers) layer(p, key, sx, sy);
      if (deck) {
        // 抬高的橋面蓋過地形板之間的縫：相連的木橋接成一整座，橋頭搭到岸上；
        // 疊加層（範圍、迷霧等）在橋面上再畫一次，只留橋面範圍內
        this.ground(h);
        ctx.drawImage(this.deckImage(key, p, deck), sx, sy, ts, ts);
        ctx.save();
        ctx.beginPath();
        ctx.rect(sx + deck.x0 * ts, sy + deck.y0 * ts, (deck.x1 - deck.x0) * ts, (deck.y1 - deck.y0) * ts);
        ctx.clip();
        for (const layer of layers) layer(p, key, sx, sy);
        ctx.restore();
      }
      const units = unitsByTile.get(key);
      for (const pu of units ?? []) if (pu.u.id === currentId) this.drawActiveRing((pu.d.x + 0.5) * ts, (pu.d.y + 0.5) * ts, pu.r, t);

      this.upright();
      for (const draw of afterGround.get(key) ?? []) draw();
      if (deck) {
        const remembered = !isVisible(p);
        const lift = this.lift(h);
        const nb = shownNb(p);
        const bank = (dx: number, dy: number) => {
          const n = nb(dx, dy);
          return !!n && n.terrainId !== 'bridge';
        };
        const bankEnds: [boolean, boolean] = deck.alongX ? [bank(-1, 0), bank(1, 0)] : [bank(0, -1), bank(0, 1)];
        const drop = ((h - base) * cam.levelH) / cam.tileUp;
        const draw = () => drawBridgeSides(ctx, lift, p.x, p.y, deck, remembered, bridgeTex, drop, bankEnds);
        // 周圍八格裡最後才畫的那格（橋柱與橋頭會伸進前方與斜前方的格子）
        const front = [-1, 0, 1]
          .flatMap((dy) => [-1, 0, 1].map((dx) => ({ x: p.x + dx, y: p.y + dy })))
          .map(posKey)
          .filter((k) => (orderIndex.get(k) ?? -1) > (orderIndex.get(key) ?? 0))
          .sort((a, b) => (orderIndex.get(b) ?? 0) - (orderIndex.get(a) ?? 0))[0];
        if (front) {
          const list = afterGround.get(front);
          if (list) list.push(draw);
          else afterGround.set(front, [draw]);
        } else draw();
      }
      // 立起來的道具；未探索的格子不畫（地形本身也還不知道）
      if (!shown.fortress && (!visible || !explored || visible.has(key) || explored.has(key))) {
        if (BLOCK_SPECS[shown.terrainId]) {
          const corners = [cam.project(p.x, p.y, h), cam.project(p.x + 1, p.y, h), cam.project(p.x + 1, p.y + 1, h), cam.project(p.x, p.y + 1, h)];
          const faces = ALL_DIRS.map((d): WallFace => {
            const nx = p.x + DIR_VECTORS[d].x;
            const ny = p.y + DIR_VECTORS[d].y;
            if (!cam.inMap(nx, ny)) return 'plain';
            const n = shownTile(nx, ny);
            const k = hash2(p.x * 4 + ALL_DIRS.indexOf(d), p.y, 77);
            return isWater(n) && k < 0.45 ? 'outlet' : 'plain';
          });
          drawBrickBlock(ctx, corners, this.propTop(shown), !isVisible(p), { rand: (salt) => hash2(p.x, p.y, salt), faces, tileUp: cam.tileUp, t, textures: wallTex });
        }
        if (shown.terrainId === 'fence') {
          const blocked = (dx: number, dy: number) => cam.inMap(p.x + dx, p.y + dy) && terrainDef(shownTile(p.x + dx, p.y + dy).terrainId).blocksMove;
          const alongX = blocked(-1, 0) || blocked(1, 0) || !(blocked(0, -1) || blocked(0, 1));
          const damage = this.obstacleDamage(state, p, isVisible(p));
          drawFence(ctx, this.lift(h), p.x, p.y, alongX, !isVisible(p), damage, fenceTex);
          if (damage > 0) damagedObstacles.push({ p, damage });
        }
        const prop = this.skin.prop(shown.terrainId);
        if (prop) {
          // 障礙物受損：看得見時才顯示（記憶中的狀態不更新）
          const damage = this.obstacleDamage(state, p, isVisible(p));
          this.drawProp(prop, cam.tileCenter(p), !isVisible(p), damage, p);
          if (damage > 0) damagedObstacles.push({ p, damage });
        }
        // 能量補充站的水晶像岩石一樣正面立著；和地面的光一樣只在看得見時畫（冷卻狀態是即時資訊）
        if (shown.terrainId === 'station' && isVisible(p)) {
          const c = cam.tileCenter(p);
          const ready = !state.map.tiles[p.y][p.x].stationCooldown;
          const bob = ready ? Math.sin(t * 2 + p.x) : 0;
          (this.skin.pixelated ? drawPixelStationCrystal : drawStationCrystal)(ctx, c.x, c.y, ts * 0.4, ready, bob);
        }
      }
      if (key === objectiveKey) {
        const c = cam.tileCenter(p);
        this.drawObjective(c.x, c.y - ts * 0.15, ts * 0.22, t, isVisible(p) ? 1 : 0.55);
      }
      for (const pu of units ?? []) {
        this.drawUnitBody(state, pu, remaining, view);
        drawn.push(pu);
      }
      // 管子畫在棋子之後：鑽在裡面的棋子（只有看得到的一方會畫）透過半透明的管壁看得到
      if (isPipe(shown) && (!visible || !explored || visible.has(key) || explored.has(key))) {
        this.upright();
        const ends = pipeOpeningsAt(state, p).map((d) => {
          const q = { x: p.x + DIR_VECTORS[d].x, y: p.y + DIR_VECTORS[d].y };
          const inMap = q.x >= 0 && q.y >= 0 && q.x < state.map.width && q.y < state.map.height;
          return { dx: DIR_VECTORS[d].x, dy: DIR_VECTORS[d].y, mouth: !inMap || !isPipe(tileAt(state, q)) };
        });
        if (units?.length) ctx.globalAlpha = 0.55;
        drawPipe(ctx, this.lift(h), p.x, p.y, ends, !isVisible(p), pipeTex);
        ctx.globalAlpha = 1;
      }
    }

    // 點擊判定：後畫的在前面，由前往後找點到的棋子（點到的是它實際所在的格子）
    cam.pickFigure = (ux, uy) => {
      for (let i = drawn.length - 1; i >= 0; i--) {
        const pu = drawn[i];
        const half = pu.portrait ? pu.r * 0.85 : pu.r;
        if (ux >= pu.cx - half && ux <= pu.cx + half && uy >= pu.top && uy <= pu.baseY) return { ...pu.u.pos };
      }
      return null;
    };

    // ── 最上層：行動者箭頭與標籤（不被前方的棋子或高地擋住） ──
    this.upright();
    for (const pu of drawn) this.drawUnitMarks(state, pu, currentId, t);
    if (pathInfo) {
      this.drawStepCosts(pathInfo.path, reachable);
      this.drawPathLabel(pathInfo.label.pos, pathInfo.label.remaining, pathInfo.label.warns);
    }
    for (const { p, damage } of damagedObstacles) this.drawHpBar(cam.tileCenter(p), ts * 0.9, 1 - damage, '#c9b08a');
    for (const f of state.fortresses) {
      for (const w of f.walls) if (w.hp < f.wallHp && isVisible(w.pos)) this.drawWallHp(w, f.wallHp);
      if (isVisible(f.center)) this.drawFortressLabel(f);
    }

    // ── 陣亡殘影 ──
    for (const g of this.fx.ghosts) {
      if (!isVisible(g.pos)) continue;
      const c = cam.tileCenter(g.pos);
      const r = this.figureRadius(g.classId);
      const portrait = this.skin.portrait(g.classId);
      if (g.age < g.delay) {
        // 尚未命中：保持原樣
        this.drawFigure(c.x, c.y, 0, r, portrait, { owner: g.owner, classId: g.classId, fallbackChar: g.name.charAt(0) });
        continue;
      }
      const k = (g.age - g.delay) / g.life;
      this.drawFigure(c.x, c.y, k * ts * 0.35, r * (1 + k * 0.3), portrait, {
        owner: g.owner,
        classId: g.classId,
        fallbackChar: g.name.charAt(0),
        alpha: 1 - k,
        flash: 1 - k,
      });
    }

    // ── 投射物 ──
    // 射向迷霧中目標的不畫，否則飛行終點會洩漏敵人位置
    for (const p of this.fx.projectiles) if (isVisible(p.to)) this.drawProjectile(p.from, p.to, p.age / p.life, p.kind, p.color);

    // ── 粒子：有 anchor 的是從該點往上噴的（座標相對 anchor 以畫面方向計），沒有的是沿地面飄的（如風） ──
    const heightUnder = (x: number, y: number) => {
      const tx = Math.floor(x);
      const ty = Math.floor(y);
      return tx >= 0 && ty >= 0 && tx < state.map.width && ty < state.map.height ? cam.heightAt(tx, ty) : 0;
    };
    for (const p of this.fx.particles) {
      if (p.age < p.delay || !isVisibleAt(p.x, p.y)) continue;
      const k = (p.age - p.delay) / p.life;
      let px: number;
      let py: number;
      if (p.anchor) {
        const c = cam.project(p.anchor.x, p.anchor.y, heightUnder(p.anchor.x, p.anchor.y));
        px = c.x + (p.x - p.anchor.x) * ts;
        py = c.y - ts * 0.35 + (p.y - p.anchor.y) * ts;
      } else {
        const c = cam.project(p.x, p.y, heightUnder(p.x, p.y));
        px = c.x;
        py = c.y - ts * 0.3;
      }
      ctx.globalAlpha = Math.max(0, 1 - k);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(px, py, p.size * ts * (1 - k * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // ── 飄字：從格子上方往上飄 ──
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const f of this.fx.floats) {
      if (f.age < f.delay || !isVisibleAt(f.x, f.y)) continue;
      const k = (f.age - f.delay) / f.life;
      const pop = k < 0.12 ? 1 + (1 - k / 0.12) * 0.5 : 1;
      const c = cam.project(f.x, f.y, heightUnder(f.x, f.y));
      const y = c.y - ts * 0.7 - easeOut(k) * 0.55 * ts;
      ctx.globalAlpha = k > 0.7 ? (1 - k) / 0.3 : 1;
      ctx.font = `900 ${Math.round(f.size * ts * pop)}px 'Segoe UI', 'Microsoft JhengHei', sans-serif`;
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(20,10,10,0.9)';
      ctx.strokeText(f.text, c.x, y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, c.x, y);
    }
    ctx.globalAlpha = 1;

    // ── 螢幕層：輪次橫幅、勝利畫面、暗角 ──
    this.shake = { x: 0, y: 0 };
    this.screen();
    if (this.fx.banner && !view.winner) this.drawBanner(this.fx.banner.text, this.fx.banner.sub, this.fx.banner.color, this.fx.banner.age / this.fx.banner.life, 0.42);
    if (view.winner) {
      ctx.fillStyle = 'rgba(5,8,14,0.55)';
      ctx.fillRect(0, 0, this.width, this.height);
      const w = view.winner.winner;
      if (w === 'draw') this.drawBanner('平手！', view.winner.reason, '#e8e8e8', 0.5, 0.6);
      else this.drawBanner(`${TEAM_NAMES[w]}獲勝！`, view.winner.reason, TEAM_PALETTES[w].light, 0.5, 0.6);
    }
    const vg = ctx.createRadialGradient(this.width / 2, this.height / 2, Math.min(this.width, this.height) * 0.45, this.width / 2, this.height / 2, Math.max(this.width, this.height) * 0.75);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.28)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, this.width, this.height);
  }

  // ── 棋子 ────────────────────────────────────────

  /** 棋子、狀態燈與血條：和格子一起依深度繪製，前方的棋子會蓋住後方的血條 */
  private drawUnitBody(state: GameState, pu: PlacedUnit, remaining: Set<string>, view: ViewState): void {
    const { ctx } = this;
    const ts = TS;
    const { u, cx, baseY, lift, r } = pu;
    drawTokenShadow(ctx, cx, baseY - r * 0.9, r, lift);
    this.drawFigure(cx, baseY, lift, r, pu.portrait, {
      owner: u.owner,
      classId: u.classId,
      fallbackChar: u.name.charAt(0),
      flash: this.fx.flashOf(u.id),
      alpha: isStealthed(u) ? 0.45 : 1,
      dimmed: !remaining.has(u.id) && !view.winner && !view.deploySide,
    });
    drawStatusPips(ctx, cx, pu.top + r * 0.05, r, u.statuses.map((s) => statusDef(s.id).kind));
    const stats = effectiveStats(u, state);
    const shieldMax = stats.pDef + stats.mDef;
    drawUnitBars(
      ctx,
      cx,
      pu.barY,
      ts * 0.7,
      u.hp / stats.maxHp,
      stats.maxEnergy > 0 ? u.energy / stats.maxEnergy : 0,
      shieldMax > 0 ? (u.pShield + u.mShield) / shieldMax : 0,
    );
  }

  /** 搬運中的目標物與行動者頭頂箭頭 */
  private drawUnitMarks(state: GameState, pu: PlacedUnit, currentId: string | null, t: number): void {
    const { ctx } = this;
    const ts = TS;
    const { u, cx, top, r } = pu;
    if (objectiveCarrier(state)?.id === u.id) this.drawObjective(cx + r * 0.85, top + r * 0.25, ts * 0.13, t, 1);
    if (u.id === currentId) {
      // 頭頂跳動箭頭
      const ay = top - ts * 0.1 - Math.abs(Math.sin(t * 4)) * ts * 0.06;
      ctx.fillStyle = '#ffd966';
      ctx.strokeStyle = 'rgba(60,40,0,0.8)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, ay + ts * 0.08);
      ctx.lineTo(cx - ts * 0.08, ay - ts * 0.02);
      ctx.lineTo(cx + ts * 0.08, ay - ts * 0.02);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }

  /** 格座標＋離地高度 z（格邊長單位）→ U 座標，地面在高度 h 層 */
  private lift(h: number): (x: number, y: number, z: number) => { x: number; y: number } {
    const cam = this.camera;
    return (x, y, z) => {
      const q = cam.project(x, y, h);
      return { x: q.x, y: q.y - z * cam.tileUp };
    };
  }

  /** 可破壞地形的受損程度 0–1：看得見時才顯示（記憶中的狀態不更新） */
  private obstacleDamage(state: GameState, p: Pos, visibleNow: boolean): number {
    const tile = state.map.tiles[p.y][p.x];
    if (!visibleNow || !isBreakable(tile) || tile.obstacleHp === undefined) return 0;
    const max = tile.terrainId === 'obstacle' ? this.maxObstacleHp : (terrainDef(tile.terrainId).hp ?? tile.obstacleHp);
    return Math.max(0, 1 - tile.obstacleHp / max);
  }

  /** 站得上去的道具（岩石）頂端離地多高（U 座標）；其他格子為 0 */
  private propTop(tile: TileState): number {
    const topHeight = terrainDef(tile.terrainId).topHeight;
    if (tile.fortress || topHeight === undefined) return 0;
    if (BLOCK_SPECS[tile.terrainId]) return topHeight * this.camera.levelH;
    const prop = this.skin.prop(tile.terrainId);
    if (!prop) return 0;
    const size = imageSize(prop.img);
    return ((prop.width * size.h) / size.w) * prop.anchorY * 0.8;
  }

  /** 立牌比圓形棋子窄，放大一點才看得清楚卡面上的人物 */
  private figureRadius(classId: string | undefined): number {
    return TS * (this.skin.portrait(classId) ? 0.42 : 0.34);
  }

  /** 棋子在畫面上的外框：有立繪是立牌，沒有就是圓形棋子 */
  private placeFigure(u: Unit, d: PlacedUnit['d'], cx: number, baseY: number, lift: number, r: number): PlacedUnit {
    const portrait = this.skin.portrait(u.classId);
    if (portrait) {
      const foot = baseY - lift;
      return { u, d, cx, baseY, lift, r, portrait, top: foot - STANDEE_H * r, barY: foot + r * 0.2 };
    }
    const center = baseY - r * 0.9 - lift;
    return { u, d, cx, baseY, lift, r, portrait, top: center - r, barY: center + r * 1.05 };
  }

  private drawFigure(cx: number, baseY: number, lift: number, r: number, portrait: SkinImage | null, o: TokenOptions): void {
    if (portrait) drawStandee(this.ctx, cx, baseY - lift, r, portrait, o);
    else drawToken(this.ctx, cx, baseY - r * 0.9 - lift, r, o);
  }

  /** 立起來的道具圖片，落腳點對齊格子頂面中心；記憶中的格子去飽和並壓暗，受損越重裂痕越多 */
  private drawProp(prop: PropSprite, at: { x: number; y: number }, remembered: boolean, damage: number, p: Pos): void {
    const { ctx } = this;
    const w = prop.width;
    const size = imageSize(prop.img);
    const h = (w * size.h) / size.w;
    const top = at.y - h * prop.anchorY;
    if (remembered) ctx.filter = 'grayscale(0.85) brightness(0.55)';
    ctx.drawImage(prop.img, at.x - w / 2, top, w, h);
    ctx.filter = 'none';
    if (damage <= 0) return;
    const cracks = Math.ceil(damage * 4);
    ctx.strokeStyle = 'rgba(30,26,20,0.85)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < cracks; i++) {
      let cx = at.x + (hash2(p.x, p.y, i + 60) - 0.5) * w * 0.4;
      let cy = at.y - (at.y - top) * (0.3 + 0.4 * hash2(p.x, p.y, i + 70));
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      for (let k = 0; k < 3; k++) {
        cx += (hash2(p.x, p.y, i * 10 + k + 80) - 0.5) * w * 0.18;
        cy += hash2(p.x, p.y, i * 10 + k + 90) * h * 0.12;
        ctx.lineTo(cx, cy);
      }
      ctx.stroke();
    }
  }

  /** 物件頭上的小生命條（U 座標，at 為格子頂面中心） */
  private drawHpBar(at: { x: number; y: number }, lift: number, ratio: number, color: string): void {
    const { ctx } = this;
    const bw = TS * 0.6;
    const x = at.x - bw / 2;
    const y = at.y - lift;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(x - 1, y - 1, bw + 2, 6);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, bw * ratio, 4);
  }

  // ── 地塊 ────────────────────────────────────────

  /** 地塊的左右兩個側面（U 座標）：從頂面菱形的下緣往下延伸到底座 */
  private drawSides(p: Pos, h: number, color: string): void {
    const { ctx } = this;
    const cam = this.camera;
    const corners = [
      cam.project(p.x, p.y, h),
      cam.project(p.x + 1, p.y, h),
      cam.project(p.x + 1, p.y + 1, h),
      cam.project(p.x, p.y + 1, h),
    ];
    // 旋轉後哪兩個角在下方不固定：取 y 最大的角為底，左右相鄰兩角構成看得到的兩面
    let bi = 0;
    for (let i = 1; i < 4; i++) if (corners[i].y > corners[bi].y) bi = i;
    const bottom = corners[bi];
    const a = corners[(bi + 1) % 4];
    const b = corners[(bi + 3) % 4];
    const [left, right] = a.x < b.x ? [a, b] : [b, a];
    const depth = h * cam.levelH + cam.baseH;
    const face = (from: { x: number; y: number }, fill: string) => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(bottom.x, bottom.y);
      ctx.lineTo(bottom.x, bottom.y + depth);
      ctx.lineTo(from.x, from.y + depth);
      ctx.closePath();
      ctx.fill();
    };
    face(left, shadeHex(color, -30));
    face(right, shadeHex(color, -55));
  }

  private sideColor(tile: TileState, key: string, visible: Set<string> | null, explored: Map<string, TileState> | null): string {
    if (visible && explored && !visible.has(key)) return explored.has(key) ? '#4a4d52' : '#0c111b';
    if (tile.fortress?.wall) return '#8a8f98';
    // 桌遊風：地形板的側面是木頭，水邊帶一點地形色
    return WATERY_SIDES.has(tile.terrainId) ? '#5a6f7a' : BOARD_SIDE;
  }

  // ── 地面疊加層（地圖像素座標，已套用該格的地面矩陣） ──

  /** 沿格子集合的外緣描邊：只畫這一格與集合外相鄰的邊 */
  private strokeEdges(p: Pos, sx: number, sy: number, keys: Set<string>, color: string, width: number, inset: number): void {
    const { ctx } = this;
    const ts = TS;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    const l = sx + inset, r = sx + ts - inset, tp = sy + inset, b = sy + ts - inset;
    if (!keys.has(posKey({ x: p.x, y: p.y - 1 }))) { ctx.moveTo(sx, tp); ctx.lineTo(sx + ts, tp); }
    if (!keys.has(posKey({ x: p.x, y: p.y + 1 }))) { ctx.moveTo(sx, b); ctx.lineTo(sx + ts, b); }
    if (!keys.has(posKey({ x: p.x - 1, y: p.y }))) { ctx.moveTo(l, sy); ctx.lineTo(l, sy + ts); }
    if (!keys.has(posKey({ x: p.x + 1, y: p.y }))) { ctx.moveTo(r, sy); ctx.lineTo(r, sy + ts); }
    ctx.stroke();
  }

  private drawBrackets(sx: number, sy: number, color: string, len: number, width: number): void {
    const { ctx } = this;
    const ts = TS;
    const l = ts * len;
    const i = 2;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(sx + i, sy + i + l); ctx.lineTo(sx + i, sy + i); ctx.lineTo(sx + i + l, sy + i);
    ctx.moveTo(sx + ts - i - l, sy + i); ctx.lineTo(sx + ts - i, sy + i); ctx.lineTo(sx + ts - i, sy + i + l);
    ctx.moveTo(sx + ts - i, sy + ts - i - l); ctx.lineTo(sx + ts - i, sy + ts - i); ctx.lineTo(sx + ts - i - l, sy + ts - i);
    ctx.moveTo(sx + i + l, sy + ts - i); ctx.lineTo(sx + i, sy + ts - i); ctx.lineTo(sx + i, sy + ts - i - l);
    ctx.stroke();
    ctx.lineCap = 'butt';
  }

  /**
   * 戰爭迷霧（單格）：未探索的格子以厚重雲霧完全遮住；探索過但目前看不見的格子
   * 依記憶快照畫出當時的地形，再去飽和並壓暗，單位與動態效果都不顯示。
   * 看得見的格子在與看不見的格子相鄰的邊內側畫一圈柔和暗邊，讓視野範圍一眼可辨。
   */
  private drawFogTile(
    state: GameState,
    p: Pos,
    key: string,
    sx: number,
    sy: number,
    visible: Set<string>,
    explored: Map<string, TileState>,
    t: number,
  ): void {
    const { ctx } = this;
    const ts = TS;
    if (visible.has(key)) {
      const edge = ts * 0.22;
      const dark = (dx: number, dy: number) => {
        const n = { x: p.x + dx, y: p.y + dy };
        return n.x >= 0 && n.y >= 0 && n.x < state.map.width && n.y < state.map.height && !visible.has(posKey(n));
      };
      const sides: [number, number, number, number, number, number][] = [
        [0, -1, sx, sy, sx, sy + edge],
        [0, 1, sx, sy + ts, sx, sy + ts - edge],
        [-1, 0, sx, sy, sx + edge, sy],
        [1, 0, sx + ts, sy, sx + ts - edge, sy],
      ];
      for (const [dx, dy, x0, y0, x1, y1] of sides) {
        if (!dark(dx, dy)) continue;
        const g = ctx.createLinearGradient(x0, y0, x1, y1);
        g.addColorStop(0, 'rgba(10,16,30,0.45)');
        g.addColorStop(1, 'rgba(10,16,30,0)');
        ctx.fillStyle = g;
        if (dy !== 0) ctx.fillRect(sx, Math.min(y0, y1), ts, edge);
        else ctx.fillRect(Math.min(x0, x1), sy, edge, ts);
      }
      return;
    }

    const snap = explored.get(key);
    if (snap) {
      // 地形快取畫的是現在的地形；看不見期間有變化的格子改畫成記憶中的樣子
      const now = state.map.tiles[p.y][p.x];
      if (!(snap.terrainId === now.terrainId && snap.snowLevel === now.snowLevel && snap.height === now.height && snap.fortress?.id === now.fortress?.id)) {
        const remembered = (dx: number, dy: number): TileState | undefined => {
          const n = { x: p.x + dx, y: p.y + dy };
          const k = posKey(n);
          return visible.has(k) ? state.map.tiles[n.y]?.[n.x] : (explored.get(k) ?? state.map.tiles[n.y]?.[n.x]);
        };
        this.drawGround(ctx, snap, p.x, p.y, sx, sy, remembered);
      }
      // 記憶：先去飽和，再壓暗
      ctx.save();
      ctx.globalCompositeOperation = 'saturation';
      ctx.fillStyle = 'rgba(128,128,128,0.85)';
      ctx.fillRect(sx, sy, ts, ts);
      ctx.restore();
      ctx.fillStyle = 'rgba(10,16,30,0.5)';
      ctx.fillRect(sx, sy, ts, ts);
      return;
    }

    // 未探索：深色底＋緩慢飄動的雲團
    ctx.fillStyle = '#0c111b';
    ctx.fillRect(sx - 0.5, sy - 0.5, ts + 1, ts + 1);
    ctx.save();
    ctx.beginPath();
    ctx.rect(sx, sy, ts, ts);
    ctx.clip();
    for (let i = 0; i < 2; i++) {
      const r = hash2(p.x, p.y, 31 + i);
      const cx = sx + ts * (0.25 + 0.5 * hash2(p.x, p.y, 7 + i)) + Math.sin(t * 0.25 + r * 6) * ts * 0.12;
      const cy = sy + ts * (0.25 + 0.5 * hash2(p.x, p.y, 13 + i)) + Math.cos(t * 0.2 + r * 6) * ts * 0.08;
      const rad = ts * (0.55 + 0.35 * r);
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
      g.addColorStop(0, 'rgba(60,72,96,0.32)');
      g.addColorStop(1, 'rgba(60,72,96,0)');
      ctx.fillStyle = g;
      ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }
    ctx.restore();
  }

  private drawReticle(sx: number, sy: number, color: string, strong: boolean): void {
    const { ctx } = this;
    const ts = TS;
    const t = this.fx.time;
    const r = ts * (0.4 + (strong ? 0.03 * Math.sin(t * 8) : 0));
    if (strong) {
      ctx.fillStyle = color.startsWith('#') ? color + '22' : 'rgba(255,90,70,0.13)';
      ctx.fillRect(sx, sy, ts, ts);
    }
    ctx.save();
    ctx.translate(sx + ts / 2, sy + ts / 2);
    ctx.rotate(t * 0.8);
    ctx.strokeStyle = color;
    ctx.lineWidth = strong ? 2.5 : 1.75;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.arc(0, 0, r, i * (Math.PI / 2) + 0.25, (i + 1) * (Math.PI / 2) - 0.25);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** 弱點方位：在格子該側邊緣畫朝內的紅色三角 */
  private drawWeakSides(cx: number, cy: number, dirs: Dir[]): void {
    const { ctx } = this;
    const ts = TS;
    const half = ts * 0.5;
    const w = ts * 0.12;
    ctx.save();
    ctx.fillStyle = '#ff5a3a';
    ctx.strokeStyle = 'rgba(60,0,0,0.8)';
    ctx.lineWidth = 1;
    for (const d of dirs) {
      const v = DIR_VECTORS[d];
      // 邊緣中點往內縮一點，三角尖端朝向格子中心
      const ex = cx + v.x * (half - 2);
      const ey = cy + v.y * (half - 2);
      ctx.beginPath();
      ctx.moveTo(ex - v.x * w * 1.2, ey - v.y * w * 1.2);
      ctx.lineTo(ex + v.y * w, ey + v.x * w);
      ctx.lineTo(ex - v.y * w, ey - v.x * w);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  /** 行動者腳下的光圈（地面層畫圓，投影後自然成為橢圓） */
  private drawActiveRing(cx: number, cy: number, r: number, t: number): void {
    const { ctx } = this;
    const pulse = 0.5 + 0.5 * Math.sin(t * 4);
    const g = ctx.createRadialGradient(cx, cy, r * 0.3, cx, cy, r * 1.5);
    g.addColorStop(0, `rgba(255,217,102,${0.35 + pulse * 0.25})`);
    g.addColorStop(1, 'rgba(255,217,102,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(255,224,130,${0.7 + pulse * 0.3})`;
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.lineDashOffset = -t * 12;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.15, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /** 路徑在第 i 格的一段：從格心往前後兩格的邊界畫，終點格加箭頭 */
  private drawPathPiece(path: Pos[], i: number, sx: number, sy: number): void {
    const { ctx } = this;
    const ts = TS;
    const c = { x: sx + ts / 2, y: sy + ts / 2 };
    const toward = (q: Pos) => ({ x: c.x + (q.x - path[i].x) * ts * 0.5, y: c.y + (q.y - path[i].y) * ts * 0.5 });
    const ends: { x: number; y: number }[] = [];
    if (i > 0) ends.push(toward(path[i - 1]));
    if (i < path.length - 1) ends.push(toward(path[i + 1]));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const stroke = () => {
      ctx.beginPath();
      for (const e of ends) {
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(e.x, e.y);
      }
      ctx.stroke();
    };
    ctx.strokeStyle = 'rgba(10,30,60,0.55)';
    ctx.lineWidth = 7;
    stroke();
    ctx.strokeStyle = '#e8f4ff';
    ctx.lineWidth = 3;
    ctx.setLineDash([2, 7]);
    ctx.lineDashOffset = -this.fx.time * 20;
    stroke();
    ctx.setLineDash([]);
    if (i !== path.length - 1) return;
    const prev = path[i - 1];
    const a = Math.atan2(path[i].y - prev.y, path[i].x - prev.x);
    ctx.fillStyle = '#e8f4ff';
    ctx.strokeStyle = 'rgba(10,30,60,0.8)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(c.x + Math.cos(a) * 11, c.y + Math.sin(a) * 11);
    ctx.lineTo(c.x + Math.cos(a + 2.4) * 11, c.y + Math.sin(a + 2.4) * 11);
    ctx.lineTo(c.x + Math.cos(a - 2.4) * 11, c.y + Math.sin(a - 2.4) * 11);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // ── 立起來的東西（U 座標） ──────────────────────────

  /** 標籤不要超出畫布左右邊（U 座標） */
  private clampLabelX(x: number, w: number): number {
    const cam = this.camera;
    const left = -cam.offsetX / cam.zoom + 2;
    return Math.max(left, Math.min(left + cam.viewW / cam.zoom - w - 4, x));
  }

  /** 目標物：發光的金色晶石 */
  private drawObjective(cx: number, cy: number, r: number, t: number, alpha: number): void {
    const { ctx } = this;
    const bob = Math.sin(t * 2.5) * r * 0.15;
    ctx.save();
    ctx.globalAlpha = alpha;
    const glow = ctx.createRadialGradient(cx, cy + bob, 0, cx, cy + bob, r * 2);
    glow.addColorStop(0, 'rgba(255,220,100,0.55)');
    glow.addColorStop(1, 'rgba(255,220,100,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(cx - r * 2, cy + bob - r * 2, r * 4, r * 4);
    ctx.beginPath();
    ctx.moveTo(cx, cy + bob - r * 1.3);
    ctx.lineTo(cx + r * 0.8, cy + bob);
    ctx.lineTo(cx, cy + bob + r * 1.1);
    ctx.lineTo(cx - r * 0.8, cy + bob);
    ctx.closePath();
    const fill = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    fill.addColorStop(0, '#fff6c0');
    fill.addColorStop(0.5, '#ffc93a');
    fill.addColorStop(1, '#c07a10');
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = 'rgba(70,40,0,0.9)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }

  /** 受損城牆的生命條（滿血的不畫，免得整圈城牆都是血條） */
  private drawWallHp(w: FortressWall, max: number): void {
    const { ctx } = this;
    const ts = TS;
    const c = this.camera.tileCenter(w.pos);
    const bw = ts * 0.7;
    const bx = c.x - bw / 2;
    const by = c.y - ts * 0.35;
    ctx.fillStyle = 'rgba(10,12,16,0.8)';
    ctx.fillRect(bx - 1, by - 1, bw + 2, ts * 0.08 + 2);
    ctx.fillStyle = '#e8c070';
    ctx.fillRect(bx, by, bw * (w.hp / max), ts * 0.08);
  }

  /** 堡壘狀態標籤（畫在中心格上方）：剩餘城牆、加固量、無敵剩餘回合 */
  private drawFortressLabel(f: Fortress): void {
    const { ctx } = this;
    const ts = TS;
    const total = fortificationTotal(f);
    const shield = total > 0 ? `　加固 ${total}` : '';
    const invuln = f.invulnerableTurns > 0 ? `　無敵 ${f.invulnerableTurns}` : '';
    const label = `${f.name} 城牆 ${f.walls.length}/${f.wallCount}${shield}${invuln}`;
    ctx.font = `bold ${Math.round(ts * 0.2)}px 'Segoe UI', 'Microsoft JhengHei', sans-serif`;
    const w = ctx.measureText(label).width + 10;
    const c = this.camera.tileCenter(f.center);
    const lx = this.clampLabelX(c.x - w / 2, w);
    const ly = c.y - ts * 1.25;
    ctx.fillStyle = 'rgba(40,32,10,0.85)';
    roundRect(ctx, lx, ly, w, ts * 0.28, 4);
    ctx.fill();
    ctx.fillStyle = TEAM_PALETTES[f.owner].rim;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, lx + w / 2, ly + ts * 0.14 + 0.5);
  }

  /** 路徑終點的剩餘移動點標籤 */
  private drawPathLabel(endPos: Pos, remaining: number, warns: string[]): void {
    const { ctx } = this;
    const ts = TS;
    const end = this.camera.tileCenter(endPos);
    const label = `剩 ${remaining.toFixed(1)}${warns.length ? `　⚠ ${warns.join('・')}` : ''}`;
    ctx.font = `bold ${Math.round(ts * 0.22)}px 'Segoe UI', 'Microsoft JhengHei', sans-serif`;
    const w = ctx.measureText(label).width + 10;
    const lx = this.clampLabelX(end.x - w / 2, w);
    const ly = end.y - ts * 0.75;
    ctx.fillStyle = 'rgba(12,24,40,0.88)';
    roundRect(ctx, lx, ly, w, ts * 0.3, 4);
    ctx.fill();
    ctx.fillStyle = warns.length ? '#ffcf7a' : '#bfe2ff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, lx + w / 2, ly + ts * 0.15 + 0.5);
  }

  /**
   * 路徑上每一步的花費（走進該格耗的移動點）：1 為白、較省為綠、較貴為橘，
   * 風、水流、爬坡、搬運造成的增減一眼看得出來
   */
  private drawStepCosts(path: Pos[], reachable: Map<string, ReachNode> | null): void {
    if (!reachable) return;
    const { ctx } = this;
    const ts = TS;
    ctx.font = `bold ${Math.round(ts * 0.2)}px 'Segoe UI', 'Microsoft JhengHei', sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 1; i < path.length; i++) {
      const a = reachable.get(posKey(path[i]));
      const b = reachable.get(posKey(path[i - 1]));
      if (!a || !b) continue;
      const cost = a.cost - b.cost;
      const text = Number.isInteger(cost) ? `${cost}` : cost.toFixed(1);
      const c = this.camera.tileCenter(path[i]);
      const x = c.x + ts * 0.42;
      const y = c.y - ts * 0.12;
      const r = ts * 0.15;
      ctx.fillStyle = 'rgba(12,24,40,0.85)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = Math.abs(cost - 1) < 1e-9 ? '#e8f4ff' : cost < 1 ? '#8fe39a' : '#ffb04a';
      ctx.fillText(text, x, y + 0.5);
    }
  }

  private drawProjectile(from: Pos, to: Pos, k: number, kind: string, color: string): void {
    const { ctx } = this;
    const ts = TS;
    // 從棋子身體高度射出、打到目標身體高度
    const lift = ts * 0.35;
    const f = this.camera.tileCenter(from);
    const g = this.camera.tileCenter(to);
    const fx = f.x, fy = f.y - lift;
    const tx = g.x, ty = g.y - lift;
    const x = fx + (tx - fx) * k;
    const arc = kind === 'arrow' ? Math.sin(k * Math.PI) * ts * 0.35 : 0;
    const y = fy + (ty - fy) * k - arc;
    if (kind === 'orb') {
      const grad = ctx.createRadialGradient(x, y, 0, x, y, ts * 0.2);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.35, color);
      grad.addColorStop(1, 'rgba(160,90,255,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, ts * 0.2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    const k2 = Math.max(0, k - 0.05);
    const px = fx + (tx - fx) * k2;
    const py = fy + (ty - fy) * k2 - (kind === 'arrow' ? Math.sin(k2 * Math.PI) * ts * 0.35 : 0);
    const a = Math.atan2(y - py, x - px);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-ts * 0.7, 0);
    ctx.lineTo(-ts * 0.1, 0);
    ctx.stroke();
    ctx.strokeStyle = '#8a5e34';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-ts * 0.4, 0);
    ctx.lineTo(0, 0);
    ctx.stroke();
    ctx.fillStyle = '#e8574a';
    ctx.fillRect(-ts * 0.42, -ts * 0.05, ts * 0.08, ts * 0.1);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(ts * 0.1, 0);
    ctx.lineTo(-ts * 0.04, -ts * 0.07);
    ctx.lineTo(-ts * 0.04, ts * 0.07);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // ── 螢幕層 ──────────────────────────────────────

  private drawBanner(text: string, sub: string | undefined, color: string, k: number, yFrac: number): void {
    const { ctx } = this;
    const alpha = k < 0.15 ? k / 0.15 : k > 0.75 ? (1 - k) / 0.25 : 1;
    const slide = k < 0.15 ? (1 - k / 0.15) * 30 : 0;
    const cy = this.height * yFrac;
    const h = sub ? 84 : 58;
    ctx.save();
    ctx.globalAlpha = Math.max(0, alpha);
    const g = ctx.createLinearGradient(0, 0, this.width, 0);
    g.addColorStop(0, 'rgba(10,14,22,0)');
    g.addColorStop(0.2, 'rgba(10,14,22,0.88)');
    g.addColorStop(0.8, 'rgba(10,14,22,0.88)');
    g.addColorStop(1, 'rgba(10,14,22,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, cy - h / 2, this.width, h);
    ctx.fillStyle = color;
    ctx.globalAlpha = Math.max(0, alpha) * 0.8;
    ctx.fillRect(this.width * 0.15, cy - h / 2, this.width * 0.7, 1.5);
    ctx.fillRect(this.width * 0.15, cy + h / 2 - 1.5, this.width * 0.7, 1.5);
    ctx.globalAlpha = Math.max(0, alpha);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${sub ? 34 : 30}px 'Segoe UI', 'Microsoft JhengHei', sans-serif`;
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    ctx.fillStyle = color;
    ctx.fillText(text, this.width / 2 + slide, cy - (sub ? 12 : 0));
    ctx.shadowBlur = 0;
    if (sub) {
      ctx.font = `600 15px 'Segoe UI', 'Microsoft JhengHei', sans-serif`;
      ctx.fillStyle = 'rgba(230,235,245,0.85)';
      ctx.fillText(sub, this.width / 2 - slide, cy + 22);
    }
    ctx.restore();
  }
}

function tracePath(reach: Map<string, ReachNode>, target: Pos): Pos[] | null {
  let key: string | null = posKey(target);
  if (!reach.has(key)) return null;
  const out: Pos[] = [];
  while (key !== null) {
    const n: ReachNode | undefined = reach.get(key);
    if (!n) break;
    out.push(n.pos);
    key = n.prevKey;
  }
  return out.reverse();
}

/** 某隊伍已分析出的該敵人弱點方位（隊內所有分析者的聯集） */
function weakSidesKnown(state: GameState, owner: PlayerId, enemy: Unit): Dir[] {
  const out = new Set<Dir>();
  for (const u of aliveUnits(state, owner)) for (const d of u.weakPoints[enemy.id] ?? []) out.add(d);
  return [...out];
}

function easeOut(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function shadeHex(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const r = clamp(((n >> 16) & 255) + amt);
  const g = clamp(((n >> 8) & 255) + amt);
  const b = clamp((n & 255) + amt);
  return `rgb(${r},${g},${b})`;
}
