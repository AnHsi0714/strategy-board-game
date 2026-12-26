// Canvas 繪製：地形（靜態快取＋動態疊加）、部署區、戰爭迷霧（未探索／記憶）、移動／技能範圍、
// 路徑預覽、可攻擊目標準星、單位棋子與血條、FX（飄字、粒子、投射物、橫幅）。
// 只讀取 GameState、ViewState 與 FxLayer，不改動任何核心狀態。

import type { Dir, Pos } from '../core/grid';
import { DIR_VECTORS, distance, parseKey, posKey } from '../core/grid';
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
import type { Camera } from './camera';
import type { FxLayer } from './animations';
import { drawTerrainAnim, drawTerrainBase, hash2 } from './terrainArt';
import { STRONG_WIND, effectiveWindAt } from '../core/terrain/wind';
import { isWater } from '../core/terrain/terrain';
import type { Victory } from '../core/modes/mode';
import { inSafeZone, nextShrinkRound, safeZone } from '../core/modes/annihilation';
import { objectiveCarrier, objectiveShownTo } from '../core/modes/ctf';
import { TEAM_NAMES, TEAM_PALETTES, drawStatusPips, drawToken, drawTokenShadow, drawUnitBars, roundRect } from './unitArt';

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

export class CanvasRenderer {
  private ctx: CanvasRenderingContext2D;
  private terrainCache: HTMLCanvasElement | null = null;
  private dpr = 1;
  private maxObstacleHp = 500;
  /** 畫布（視口）大小，CSS 像素 */
  private width = 0;
  private height = 0;
  /** 地形快取建立時的格子大小；縮放後要重建 */
  private cacheTile = 0;

  constructor(
    private canvas: HTMLCanvasElement,
    private camera: Camera,
    private fx: FxLayer,
  ) {
    this.ctx = canvas.getContext('2d')!;
  }

  /** 地形改變（障礙物被毀等）時重建靜態快取 */
  attach(state: GameState): void {
    state.events.on('tileChanged', () => this.invalidateTerrain());
    for (const row of state.map.tiles)
      for (const t of row) if (t.obstacleHp !== undefined) this.maxObstacleHp = Math.max(this.maxObstacleHp, t.obstacleHp);
  }

  invalidateTerrain(): void {
    this.terrainCache = null;
  }

  /** 換地圖或視窗大小改變時呼叫：畫布取可用空間與地圖兩者較小者，超出的部分靠相機捲動 */
  resizeToMap(state: GameState, availW: number, availH: number): void {
    this.dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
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
    const ts = this.camera.tileSize;
    const { width, height, tiles } = state.map;
    // 整張地圖畫成一張圖；超大地圖放大時降低解析度，避免快取吃掉過多記憶體
    const scale = Math.min(this.dpr, Math.sqrt(24_000_000 / (width * ts * height * ts)));
    const c = document.createElement('canvas');
    c.width = Math.ceil(width * ts * scale);
    c.height = Math.ceil(height * ts * scale);
    const ctx = c.getContext('2d')!;
    ctx.scale(scale, scale);
    this.cacheTile = ts;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const { x: px, y: py } = this.tilePx({ x, y });
        const nb = (dx: number, dy: number) => tiles[y + dy]?.[x + dx];
        drawTerrainBase(ctx, tiles[y][x], x, y, ts, px, py, nb);
      }
    }
    return c;
  }

  render(state: GameState, view: ViewState): void {
    const { ctx } = this;
    const ts = this.camera.tileSize;
    const t = this.fx.time;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    ctx.save();
    if (this.fx.shake > 0) {
      const s = this.fx.shake * 6;
      ctx.translate((Math.random() - 0.5) * s, (Math.random() - 0.5) * s);
    }
    // 以下到 restore 都以地圖左上角為原點繪製（格座標 × 格子大小），捲動只在這裡套用
    ctx.translate(this.camera.offsetX, this.camera.offsetY);

    // 迷霧：以目前行動方的視角顯示（熱座換手後畫面只屬於該玩家）；
    // 除錯全視野或分出勝負時全圖可見
    const currentId = state.turnQueue.currentUnitId();
    const current = currentId ? unitById(state, currentId) : undefined;
    const viewer = view.deploySide ?? (!state.config.debugFullVision && !view.winner && current ? playerOwner(current) : null);
    const perspective = viewer ? perspectiveOf(state, viewer) : null;
    const visible = perspective?.visible ?? null;
    const isVisible = (p: Pos) => !visible || visible.has(posKey(p));
    const isVisibleAt = (x: number, y: number) => isVisible({ x: Math.floor(x), y: Math.floor(y) });

    // ── 地形 ──
    if (!this.terrainCache || this.cacheTile !== ts) this.terrainCache = this.buildTerrainCache(state);
    ctx.drawImage(this.terrainCache, 0, 0, state.map.width * ts, state.map.height * ts);
    for (let y = 0; y < state.map.height; y++) {
      for (let x = 0; x < state.map.width; x++) {
        const { x: px, y: py } = this.tilePx({ x, y });
        // 看不見的格子不畫動態層：記憶中的地形是靜止的，也避免洩漏障礙物血量等即時資訊
        if (!isVisible({ x, y })) continue;
        const tile = state.map.tiles[y][x];
        const windLevel = tile.wind ? effectiveWindAt(state, { x, y }, { perspective })?.level : undefined;
        drawTerrainAnim(ctx, tile, x, y, ts, px, py, t, this.maxObstacleHp, windLevel);
      }
    }

    // ── 部署區（陣營色淡染＋虛線外框） ──
    for (const [player, zone] of Object.entries(state.map.deployZones) as [PlayerId, Pos[]][]) {
      const keys = new Set(zone.map(posKey));
      ctx.fillStyle = TEAM_PALETTES[player].glow.replace('0.55', '0.07');
      for (const p of zone) {
        const { x: sx, y: sy } = this.tilePx(p);
        ctx.fillRect(sx, sy, ts, ts);
      }
      ctx.setLineDash([6, 5]);
      this.strokePerimeter(keys, TEAM_PALETTES[player].light, 1.5, 2);
      ctx.setLineDash([]);
    }

    // ── 戰爭迷霧 ──
    if (viewer && visible) this.drawFogOfWar(state, visible, state.explored[viewer], t);

    // ── 殲滅戰縮圈：圈外染紅；本輪結束就要縮的下一圈以虛線預告（全場公開資訊，不受迷霧影響） ──
    if (state.modeId === 'annihilation') {
      const zone = safeZone(state);
      if (zone) {
        ctx.fillStyle = `rgba(200,40,30,${0.2 + 0.05 * Math.sin(t * 2)})`;
        const inside = new Set<string>();
        for (let y = 0; y < state.map.height; y++) {
          for (let x = 0; x < state.map.width; x++) {
            if (inSafeZone(zone, { x, y })) {
              inside.add(posKey({ x, y }));
              continue;
            }
            const { x: sx, y: sy } = this.tilePx({ x, y });
            ctx.fillRect(sx, sy, ts, ts);
          }
        }
        this.strokePerimeter(inside, 'rgba(255,110,90,0.95)', 2, 0);
      }
      if (nextShrinkRound(state) === state.round) {
        const next = safeZone(state, state.round + 1);
        const keys = new Set<string>();
        for (let y = 0; y < state.map.height; y++)
          for (let x = 0; x < state.map.width; x++) if (inSafeZone(next, { x, y })) keys.add(posKey({ x, y }));
        ctx.setLineDash([6, 4]);
        this.strokePerimeter(keys, 'rgba(255,190,90,0.95)', 2, 2);
        ctx.setLineDash([]);
      }
    }

    // ── 可擺放的格子（部署、搶奪戰復活改選位置） ──
    if (view.placeTiles) {
      ctx.fillStyle = `rgba(120,230,140,${0.18 + 0.06 * Math.sin(t * 3)})`;
      for (const key of view.placeTiles) {
        const { x: sx, y: sy } = this.tilePx(parseKey(key));
        ctx.fillRect(sx, sy, ts, ts);
      }
      this.strokePerimeter(view.placeTiles, 'rgba(160,255,170,0.9)', 2, 1.5);
    }

    // ── 搶奪戰：地上的目標物（看不見的格子依記憶顯示，被拿走也不會知道） ──
    const groundObjective = objectiveShownTo(state, viewer);
    if (groundObjective) {
      const { x: sx, y: sy } = this.tilePx(groundObjective);
      this.drawObjective(sx + ts / 2, sy + ts * 0.55, ts * 0.22, t, isVisible(groundObjective) ? 1 : 0.55);
    }

    // ── 持續區域：偵查視野只給施放方看；其餘只畫看得見的格子 ──
    for (const zone of state.zones) {
      if (zone.def.reveal && viewer && zone.owner !== viewer) continue;
      const keys = new Set(zone.tiles.filter(isVisible).map(posKey));
      if (zone.def.reveal) {
        ctx.setLineDash([4, 4]);
        this.strokePerimeter(keys, 'rgba(255,224,130,0.9)', 1.5, 3);
        ctx.setLineDash([]);
        continue;
      }
      ctx.fillStyle = 'rgba(190,225,255,0.16)';
      for (const key of keys) {
        const p = parseKey(key);
        const { x: sx, y: sy } = this.tilePx(p);
        ctx.fillRect(sx, sy, ts, ts);
        // 飄落的雪花
        ctx.fillStyle = 'rgba(240,248,255,0.85)';
        for (let i = 0; i < 3; i++) {
          const h = hash2(p.x, p.y, i);
          const fy = (h * 7.3 + t * (0.25 + 0.1 * i)) % 1;
          const fx = (h * 13.1 + 0.08 * Math.sin(t * 2 + i + h * 6)) % 1;
          ctx.fillRect(sx + fx * ts, sy + fy * ts, 2, 2);
        }
        ctx.fillStyle = 'rgba(190,225,255,0.16)';
      }
      this.strokePerimeter(keys, 'rgba(170,215,255,0.8)', 1.5, 2);
    }

    // ── 移動範圍（瞄準技能時隱藏，避免兩種範圍混淆） ──
    const reachable = view.skillRange ? null : view.reachable;
    if (reachable) {
      const keys = new Set<string>();
      const pulse = 0.18 + 0.06 * Math.sin(t * 3);
      for (const node of reachable.values()) {
        if (node.cost === 0) continue;
        keys.add(posKey(node.pos));
        const { x: sx, y: sy } = this.tilePx(node.pos);
        ctx.fillStyle = `rgba(110,190,255,${pulse})`;
        ctx.fillRect(sx, sy, ts, ts);
      }
      this.strokePerimeter(keys, 'rgba(170,220,255,0.95)', 2, 1.5);
    }

    // ── 技能施放範圍 ──
    if (view.skillRange) {
      const pulse = 0.2 + 0.08 * Math.sin(t * 4);
      ctx.fillStyle = `rgba(255,140,60,${pulse})`;
      for (const key of view.skillRange) {
        const { x: sx, y: sy } = this.tilePx(parseKey(key));
        ctx.fillRect(sx, sy, ts, ts);
      }
      this.strokePerimeter(view.skillRange, 'rgba(255,180,110,0.95)', 2, 1.5);
    }

    // ── 技能影響範圍 ──
    if (view.skillArea) {
      ctx.fillStyle = `rgba(255,70,50,${0.3 + 0.1 * Math.sin(t * 6)})`;
      for (const key of view.skillArea.tiles) {
        const { x: sx, y: sy } = this.tilePx(parseKey(key));
        ctx.fillRect(sx, sy, ts, ts);
      }
      this.strokePerimeter(view.skillArea.tiles, '#ffe0a0', 2.5, 2);
      for (const pos of view.skillArea.targets) this.drawReticle(pos, '#ffe066', true);
    }

    // ── 可攻擊目標準星 ──
    let hoverAttackable = false;
    if (current && view.canAttack && view.selectedUnitId === current.id && !view.skillRange) {
      const inRange = (p: Pos) => distance(current.pos, p, state.config.rangeMetric) <= basicAttackRange(state, current, p);
      for (const u of aliveUnits(state)) {
        if (u.owner === current.owner || !inRange(u.pos) || !seesUnit(perspective, u)) continue;
        const isHover = !!view.hover && view.hover.x === u.pos.x && view.hover.y === u.pos.y;
        hoverAttackable ||= isHover;
        this.drawReticle(u.pos, isHover ? '#ff4a3a' : 'rgba(255,90,70,0.85)', isHover);
      }
      const hoverTile = view.hover ? tileAt(state, view.hover) : undefined;
      const attackableTile = hoverTile?.terrainId === 'obstacle' || (hoverTile?.fortress?.wall && hoverTile.fortress.owner !== current.owner);
      if (view.hover && inRange(view.hover) && isVisible(view.hover) && attackableTile) {
        hoverAttackable = true;
        this.drawReticle(view.hover, '#ffb04a', true);
      }
    }
    this.canvas.style.cursor = hoverAttackable ? 'crosshair' : 'pointer';

    // ── 路徑預覽（標籤延後到單位之後繪製） ──
    let pathLabel: { pos: Pos; remaining: number; warns: string[] } | null = null;
    if (reachable && view.hover && current) {
      const path = tracePath(reachable, view.hover);
      if (path && path.length > 1) {
        // 終點地形警示：輪末會被水流或強風推動（非適水性根本走不進水，不需落水警示）
        const end = knownTile(state, view.hover, perspective);
        const warns: string[] = [];
        if (isWater(end) && end.flow) warns.push('沖走');
        else if ((effectiveWindAt(state, view.hover, { ignoreUnitId: current.id, perspective })?.level ?? 0) >= STRONG_WIND) warns.push('吹動');
        this.drawPath(path);
        this.drawStepCosts(path, reachable);
        pathLabel = { pos: view.hover, remaining: reachable.get(posKey(view.hover))!.remaining, warns };
      }
    }

    // ── hover 游標（四角括號） ──
    if (view.hover) this.drawBrackets(view.hover, 'rgba(255,255,255,0.9)', 0.22, 2);

    // ── 單位（依顯示 y 排序，下方的蓋住上方的） ──
    const remaining = new Set(state.turnQueue.toArray(state));
    const drawList = aliveUnits(state)
      // 部署時對方還在秘密擺放，就算在視野內也不畫
      .filter((u) => (view.deploySide ? u.owner === view.deploySide : seesUnit(perspective, u)))
      .map((u) => ({ u, d: this.fx.displayPos(u) }))
      .sort((a, b) => a.d.y - b.d.y);
    for (const { u, d } of drawList) {
      const cx = (d.x + 0.5) * ts;
      const baseY = (d.y + 0.5) * ts;
      const r = ts * 0.34;
      const isCurrent = u.id === currentId;
      const seed = (parseInt(u.id.replace(/\D/g, ''), 10) || 0) * 1.7;
      const bob = d.moving ? Math.abs(Math.sin(t * 18)) * ts * 0.08 : Math.sin(t * 2.2 + seed) * ts * 0.02 + (isCurrent ? ts * 0.03 : 0);
      const cy = baseY - ts * 0.06 - bob;

      if (isCurrent) this.drawActiveRing(cx, baseY + r * 0.55, r, t);
      drawTokenShadow(ctx, cx, baseY - ts * 0.06, r, bob);
      drawToken(ctx, cx, cy, r, {
        owner: u.owner,
        classId: u.classId,
        fallbackChar: u.name.charAt(0),
        flash: this.fx.flashOf(u.id),
        alpha: isStealthed(u) ? 0.45 : 1,
        dimmed: !remaining.has(u.id) && !view.winner && !view.deploySide,
      });
      drawStatusPips(ctx, cx, cy - r * 0.95, r, u.statuses.map((s) => statusDef(s.id).kind));
      const stats = effectiveStats(u, state);
      const shieldMax = stats.pDef + stats.mDef;
      drawUnitBars(
        ctx,
        cx,
        baseY + r * 0.78,
        ts * 0.7,
        u.hp / stats.maxHp,
        stats.maxEnergy > 0 ? u.energy / stats.maxEnergy : 0,
        shieldMax > 0 ? (u.pShield + u.mShield) / shieldMax : 0,
      );
      if (objectiveCarrier(state)?.id === u.id) this.drawObjective(cx + r * 0.85, cy - r * 0.75, ts * 0.13, t, 1);
      if (current && u.owner !== current.owner) this.drawWeakSides(cx, baseY, weakSidesKnown(state, playerOwner(current), u));
      if (isCurrent) {
        // 頭頂跳動箭頭
        const ay = cy - r - ts * 0.1 - Math.abs(Math.sin(t * 4)) * ts * 0.06;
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
      if (u.id === view.selectedUnitId && !isCurrent) {
        this.drawBrackets(u.pos, '#ffffff', 0.18, 2.5);
      }
    }

    if (pathLabel) this.drawPathLabel(pathLabel.pos, pathLabel.remaining, pathLabel.warns);
    for (const f of state.fortresses) {
      for (const w of f.walls) if (w.hp < f.wallHp && isVisible(w.pos)) this.drawWallHp(w, f.wallHp);
      if (isVisible(f.center)) this.drawFortressLabel(f);
    }

    // ── 陣亡殘影 ──
    for (const g of this.fx.ghosts) {
      if (!isVisible(g.pos)) continue;
      if (g.age < g.delay) {
        // 尚未命中：保持原樣
        const cx = (g.pos.x + 0.5) * ts;
        const cy = (g.pos.y + 0.5) * ts - ts * 0.06;
        drawToken(ctx, cx, cy, ts * 0.34, { owner: g.owner, classId: g.classId, fallbackChar: g.name.charAt(0) });
        continue;
      }
      const k = (g.age - g.delay) / g.life;
      const cx = (g.pos.x + 0.5) * ts;
      const cy = (g.pos.y + 0.5) * ts - ts * 0.06 - k * ts * 0.35;
      drawToken(ctx, cx, cy, ts * 0.34 * (1 + k * 0.3), {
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

    // ── 粒子 ──
    for (const p of this.fx.particles) {
      if (p.age < p.delay || !isVisibleAt(p.x, p.y)) continue;
      const k = (p.age - p.delay) / p.life;
      ctx.globalAlpha = Math.max(0, 1 - k);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x * ts, p.y * ts, p.size * ts * (1 - k * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // ── 飄字 ──
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const f of this.fx.floats) {
      if (f.age < f.delay || !isVisibleAt(f.x, f.y)) continue;
      const k = (f.age - f.delay) / f.life;
      const pop = k < 0.12 ? 1 + (1 - k / 0.12) * 0.5 : 1;
      const y = (f.y - easeOut(k) * 0.55) * ts;
      ctx.globalAlpha = k > 0.7 ? (1 - k) / 0.3 : 1;
      ctx.font = `900 ${Math.round(f.size * ts * pop)}px 'Segoe UI', 'Microsoft JhengHei', sans-serif`;
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(20,10,10,0.9)';
      ctx.strokeText(f.text, f.x * ts, y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x * ts, y);
    }
    ctx.globalAlpha = 1;
    ctx.restore(); // shake

    // ── 輪次橫幅 ──
    if (this.fx.banner && !view.winner) this.drawBanner(this.fx.banner.text, this.fx.banner.sub, this.fx.banner.color, this.fx.banner.age / this.fx.banner.life, 0.42);

    // ── 勝利畫面 ──
    if (view.winner) {
      ctx.fillStyle = 'rgba(5,8,14,0.55)';
      ctx.fillRect(0, 0, this.width, this.height);
      const w = view.winner.winner;
      if (w === 'draw') this.drawBanner('平手！', view.winner.reason, '#e8e8e8', 0.5, 0.6);
      else this.drawBanner(`${TEAM_NAMES[w]}獲勝！`, view.winner.reason, TEAM_PALETTES[w].light, 0.5, 0.6);
    }

    // 邊緣暗角
    const vg = ctx.createRadialGradient(this.width / 2, this.height / 2, Math.min(this.width, this.height) * 0.45, this.width / 2, this.height / 2, Math.max(this.width, this.height) * 0.75);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.28)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, this.width, this.height);
  }

  // ── 繪製輔助 ────────────────────────────────────

  /** 格子左上角在地圖層的座標（地圖層已平移過捲動量） */
  private tilePx(pos: Pos): { x: number; y: number } {
    const ts = this.camera.tileSize;
    return { x: pos.x * ts, y: pos.y * ts };
  }

  /** 標籤不要超出畫布左右邊（地圖層座標） */
  private clampLabelX(x: number, w: number): number {
    const left = -this.camera.offsetX + 2;
    return Math.max(left, Math.min(left + this.width - w - 4, x));
  }

  /** 沿格子集合的外緣描邊（只畫與集合外相鄰的邊） */
  private strokePerimeter(keys: Set<string>, color: string, width: number, inset: number): void {
    const { ctx } = this;
    const ts = this.camera.tileSize;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    for (const key of keys) {
      const p = parseKey(key);
      const { x: sx, y: sy } = this.tilePx(p);
      const l = sx + inset, r = sx + ts - inset, tp = sy + inset, b = sy + ts - inset;
      if (!keys.has(posKey({ x: p.x, y: p.y - 1 }))) { ctx.moveTo(sx, tp); ctx.lineTo(sx + ts, tp); }
      if (!keys.has(posKey({ x: p.x, y: p.y + 1 }))) { ctx.moveTo(sx, b); ctx.lineTo(sx + ts, b); }
      if (!keys.has(posKey({ x: p.x - 1, y: p.y }))) { ctx.moveTo(l, sy); ctx.lineTo(l, sy + ts); }
      if (!keys.has(posKey({ x: p.x + 1, y: p.y }))) { ctx.moveTo(r, sy); ctx.lineTo(r, sy + ts); }
    }
    ctx.stroke();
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

  private drawBrackets(pos: Pos, color: string, len: number, width: number): void {
    const { ctx } = this;
    const ts = this.camera.tileSize;
    const { x: sx, y: sy } = this.tilePx(pos);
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
   * 戰爭迷霧：未探索的格子以厚重雲霧完全遮住；探索過但目前看不見的格子
   * 依記憶快照畫出當時的地形，再去飽和並壓暗，單位與動態效果都不顯示。
   */
  private drawFogOfWar(state: GameState, visible: Set<string>, explored: Map<string, TileState>, t: number): void {
    const { ctx } = this;
    const ts = this.camera.tileSize;
    const hidden: { x: number; y: number; sx: number; sy: number; known: boolean }[] = [];
    for (let y = 0; y < state.map.height; y++) {
      for (let x = 0; x < state.map.width; x++) {
        const key = posKey({ x, y });
        if (visible.has(key)) continue;
        const { x: sx, y: sy } = this.tilePx({ x, y });
        hidden.push({ x, y, sx, sy, known: explored.has(key) });
      }
    }

    // 記憶：地形快取畫的是現在的地形；看不見期間有變化的格子改畫成記憶中的樣子
    const remembered = (x: number, y: number): TileState | undefined => {
      const key = posKey({ x, y });
      return visible.has(key) ? state.map.tiles[y]?.[x] : (explored.get(key) ?? state.map.tiles[y]?.[x]);
    };
    for (const h of hidden) {
      const snap = explored.get(posKey(h));
      const now = state.map.tiles[h.y][h.x];
      if (!snap || (snap.terrainId === now.terrainId && snap.snowLevel === now.snowLevel && snap.height === now.height && snap.fortress?.id === now.fortress?.id)) continue;
      drawTerrainBase(ctx, snap, h.x, h.y, ts, h.sx, h.sy, (dx, dy) => remembered(h.x + dx, h.y + dy));
    }

    // 記憶：先去飽和，再壓暗
    ctx.save();
    ctx.globalCompositeOperation = 'saturation';
    ctx.fillStyle = 'rgba(128,128,128,0.85)';
    for (const h of hidden) if (h.known) ctx.fillRect(h.sx, h.sy, ts, ts);
    ctx.restore();
    ctx.fillStyle = 'rgba(10,16,30,0.5)';
    for (const h of hidden) if (h.known) ctx.fillRect(h.sx, h.sy, ts, ts);

    // 未探索：深色底＋緩慢飄動的雲團
    for (const h of hidden) {
      if (h.known) continue;
      ctx.fillStyle = '#0c111b';
      ctx.fillRect(h.sx, h.sy, ts, ts);
    }
    ctx.save();
    ctx.beginPath();
    for (const h of hidden) if (!h.known) ctx.rect(h.sx, h.sy, ts, ts);
    ctx.clip();
    for (const h of hidden) {
      if (h.known) continue;
      for (let i = 0; i < 2; i++) {
        const r = hash2(h.x, h.y, 31 + i);
        const cx = h.sx + ts * (0.25 + 0.5 * hash2(h.x, h.y, 7 + i)) + Math.sin(t * 0.25 + r * 6) * ts * 0.12;
        const cy = h.sy + ts * (0.25 + 0.5 * hash2(h.x, h.y, 13 + i)) + Math.cos(t * 0.2 + r * 6) * ts * 0.08;
        const rad = ts * (0.55 + 0.35 * r);
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
        g.addColorStop(0, 'rgba(60,72,96,0.32)');
        g.addColorStop(1, 'rgba(60,72,96,0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
      }
    }
    ctx.restore();

    // 視野邊界：在看得見的格子內側畫一圈柔和暗邊，讓視野範圍一眼可辨
    const edge = ts * 0.22;
    for (let y = 0; y < state.map.height; y++) {
      for (let x = 0; x < state.map.width; x++) {
        if (!visible.has(posKey({ x, y }))) continue;
        const { x: sx, y: sy } = this.tilePx({ x, y });
        const dark = (dx: number, dy: number) => {
          const n = { x: x + dx, y: y + dy };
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
      }
    }
  }

  private drawReticle(pos: Pos, color: string, strong: boolean): void {
    const { ctx } = this;
    const ts = this.camera.tileSize;
    const t = this.fx.time;
    const cx = (pos.x + 0.5) * ts;
    const cy = (pos.y + 0.5) * ts;
    const r = ts * (0.4 + (strong ? 0.03 * Math.sin(t * 8) : 0));
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(t * 0.8);
    ctx.strokeStyle = color;
    ctx.lineWidth = strong ? 2.5 : 1.75;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.arc(0, 0, r, i * (Math.PI / 2) + 0.25, (i + 1) * (Math.PI / 2) - 0.25);
      ctx.stroke();
    }
    ctx.restore();
    if (strong) {
      ctx.fillStyle = color.startsWith('#') ? color + '22' : 'rgba(255,90,70,0.13)';
      ctx.fillRect(pos.x * ts, pos.y * ts, ts, ts);
    }
  }

  /** 弱點方位：在格子該側邊緣畫朝內的紅色三角 */
  private drawWeakSides(cx: number, cy: number, dirs: Dir[]): void {
    if (dirs.length === 0) return;
    const { ctx } = this;
    const ts = this.camera.tileSize;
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

  private drawActiveRing(cx: number, cy: number, r: number, t: number): void {
    const { ctx } = this;
    const pulse = 0.5 + 0.5 * Math.sin(t * 4);
    const g = ctx.createRadialGradient(cx, cy, r * 0.3, cx, cy, r * 1.5);
    g.addColorStop(0, `rgba(255,217,102,${0.35 + pulse * 0.25})`);
    g.addColorStop(1, 'rgba(255,217,102,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, r * 1.5, r * 0.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(255,224,130,${0.7 + pulse * 0.3})`;
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.lineDashOffset = -t * 12;
    ctx.beginPath();
    ctx.ellipse(cx, cy, r * 1.15, r * 0.45, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /** 路徑標籤畫在單位之上，避免被行動者頭頂箭頭蓋住 */
  /** 受損城牆的生命條（滿血的不畫，免得整圈城牆都是血條） */
  private drawWallHp(w: FortressWall, max: number): void {
    const { ctx } = this;
    const ts = this.camera.tileSize;
    const { x, y } = this.tilePx(w.pos);
    const bw = ts * 0.7;
    const bx = x + (ts - bw) / 2;
    const by = y + ts * 0.08;
    ctx.fillStyle = 'rgba(10,12,16,0.8)';
    ctx.fillRect(bx - 1, by - 1, bw + 2, ts * 0.08 + 2);
    ctx.fillStyle = '#e8c070';
    ctx.fillRect(bx, by, bw * (w.hp / max), ts * 0.08);
  }

  /** 堡壘狀態標籤（畫在中心格上方）：剩餘城牆、加固量、無敵剩餘回合 */
  private drawFortressLabel(f: Fortress): void {
    const { ctx } = this;
    const ts = this.camera.tileSize;
    const total = fortificationTotal(f);
    const shield = total > 0 ? `　加固 ${total}` : '';
    const invuln = f.invulnerableTurns > 0 ? `　無敵 ${f.invulnerableTurns}` : '';
    const label = `${f.name} 城牆 ${f.walls.length}/${f.wallCount}${shield}${invuln}`;
    ctx.font = `bold ${Math.round(ts * 0.2)}px 'Segoe UI', 'Microsoft JhengHei', sans-serif`;
    const w = ctx.measureText(label).width + 10;
    const cx = (f.center.x + 0.5) * ts;
    const lx = this.clampLabelX(cx - w / 2, w);
    const ly = Math.max(2, f.center.y * ts - ts * 0.32);
    ctx.fillStyle = 'rgba(40,32,10,0.85)';
    roundRect(ctx, lx, ly, w, ts * 0.28, 4);
    ctx.fill();
    ctx.fillStyle = TEAM_PALETTES[f.owner].rim;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, lx + w / 2, ly + ts * 0.14 + 0.5);
  }

  private drawPathLabel(endPos: Pos, remaining: number, warns: string[]): void {
    const { ctx } = this;
    const ts = this.camera.tileSize;
    const end = { x: (endPos.x + 0.5) * ts, y: (endPos.y + 0.5) * ts };
    // 剩餘移動點標籤
    const label = `剩 ${remaining.toFixed(1)}${warns.length ? `　⚠ ${warns.join('・')}` : ''}`;
    ctx.font = `bold ${Math.round(ts * 0.22)}px 'Segoe UI', 'Microsoft JhengHei', sans-serif`;
    const w = ctx.measureText(label).width + 10;
    const lx = this.clampLabelX(end.x - w / 2, w);
    const ly = Math.max(2, end.y - ts * 0.5 - 2);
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
  private drawStepCosts(path: Pos[], reachable: Map<string, ReachNode>): void {
    const { ctx } = this;
    const ts = this.camera.tileSize;
    ctx.font = `bold ${Math.round(ts * 0.2)}px 'Segoe UI', 'Microsoft JhengHei', sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 1; i < path.length; i++) {
      const cost = reachable.get(posKey(path[i]))!.cost - reachable.get(posKey(path[i - 1]))!.cost;
      const text = Number.isInteger(cost) ? `${cost}` : cost.toFixed(1);
      const x = (path[i].x + 0.82) * ts;
      const y = (path[i].y + 0.2) * ts;
      const r = ts * 0.15;
      ctx.fillStyle = 'rgba(12,24,40,0.85)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = Math.abs(cost - 1) < 1e-9 ? '#e8f4ff' : cost < 1 ? '#8fe39a' : '#ffb04a';
      ctx.fillText(text, x, y + 0.5);
    }
  }

  private drawPath(path: Pos[]): void {
    const { ctx } = this;
    const ts = this.camera.tileSize;
    const pts = path.map((p) => ({ x: (p.x + 0.5) * ts, y: (p.y + 0.5) * ts }));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(10,30,60,0.55)';
    ctx.lineWidth = 7;
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    ctx.strokeStyle = '#e8f4ff';
    ctx.lineWidth = 3;
    ctx.setLineDash([2, 7]);
    ctx.lineDashOffset = -this.fx.time * 20;
    ctx.stroke();
    ctx.setLineDash([]);
    // 終點
    const end = pts[pts.length - 1];
    const prev = pts[pts.length - 2];
    const a = Math.atan2(end.y - prev.y, end.x - prev.x);
    ctx.fillStyle = '#e8f4ff';
    ctx.strokeStyle = 'rgba(10,30,60,0.8)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(end.x + Math.cos(a) * 9, end.y + Math.sin(a) * 9);
    ctx.lineTo(end.x + Math.cos(a + 2.4) * 9, end.y + Math.sin(a + 2.4) * 9);
    ctx.lineTo(end.x + Math.cos(a - 2.4) * 9, end.y + Math.sin(a - 2.4) * 9);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  private drawProjectile(from: Pos, to: Pos, k: number, kind: string, color: string): void {
    const { ctx } = this;
    const ts = this.camera.tileSize;
    const fx = (from.x + 0.5) * ts, fy = (from.y + 0.5) * ts;
    const tx = (to.x + 0.5) * ts, ty = (to.y + 0.5) * ts;
    const x = fx + (tx - fx) * k;
    const arc = kind === 'arrow' ? Math.sin(k * Math.PI) * ts * 0.35 : 0;
    const y = fy + (ty - fy) * k - arc;
    if (kind === 'orb') {
      const g = ctx.createRadialGradient(x, y, 0, x, y, ts * 0.2);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.35, color);
      g.addColorStop(1, 'rgba(160,90,255,0)');
      ctx.fillStyle = g;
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
    const n: ReachNode = reach.get(key)!;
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
