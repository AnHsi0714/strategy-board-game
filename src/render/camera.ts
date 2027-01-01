// 相機：斜俯視正交投影，繞地圖中心任意角度水平旋轉、俯角可調，加上縮放與捲動。
// 座標轉換：格座標（世界，可為小數）→ 以地圖中心為軸旋轉 → 依俯角把地面壓扁、高度往上抬 → 立面座標 U（未縮放）
// → 螢幕（CSS 像素）＝ offset + U × zoom。角度 0、俯角 30° 是 2:1 等角菱形（格子的一個角朝下）。
// 地面上的東西（地形、範圍、迷霧）沿用俯視時的「地圖像素」（格座標 × TS）繪製，
// 由 groundMatrix 仿射到等角菱形上；立起來的東西（棋子、文字）用 uprightMatrix 在 U 座標繪製。

import type { Pos } from '../core/grid';

/** 地圖像素中一格的邊長（地面層沿用俯視繪製程式的尺寸） */
export const TS = 56;
/** 預設視角下等角菱形的寬（U 單位；高是一半） */
export const ISO_W = 80;
/** 預設俯角（30°）時每層高度抬升的量（U 單位）；其他俯角依 heightScale 縮放 */
export const LEVEL_H = 16;
/** 預設俯角時地塊底座厚度：高度 0 的格子在地圖邊緣也看得到一點側面 */
export const BASE_H = 10;

const DEFAULT_PITCH = Math.PI / 6;
/** 俯角範圍：太平看不到地面，太接近正上方時立牌與立著的道具看起來像紙片 */
export const MIN_PITCH = (20 * Math.PI) / 180;
export const MAX_PITCH = (65 * Math.PI) / 180;

/** 旋轉後地面上一格的邊長（U 單位）：角度 0 時對角線剛好是菱形寬 ISO_W */
const GRID_U = ISO_W / Math.SQRT2;
/** CanvasRenderingContext2D.setTransform 的六個參數 */
export type Matrix = [number, number, number, number, number, number];

const MAX_ZOOM = 1.8;
const MIN_ZOOM = 0.2;
/** 地圖外留給棋子頭頂與高地的空間（U 單位） */
const TOP_MARGIN = 2 * LEVEL_H + 70;
const BOTTOM_MARGIN = BASE_H + 20;
const SIDE_MARGIN = 30;

export class Camera {
  zoom = 1;
  /** 水平旋轉角（弧度，順時針為正） */
  angle = 0;
  /** 俯角（弧度，0＝水平看過去、π/2＝正上方往下看） */
  pitch = DEFAULT_PITCH;
  offsetX = 0;
  offsetY = 0;
  /** 畫布（視口）大小，CSS 像素 */
  viewW = 0;
  viewH = 0;
  /** 每格顯示的高度（渲染器每幀依目前視角設定，點擊判定與繪製才會一致） */
  heightAt: (x: number, y: number) => number = () => 0;
  /** 點到立起來的棋子時回傳它所在的格子（渲染器每幀設定）；棋子會蓋住後方的格子，點棋子身上要選到棋子 */
  pickFigure: (ux: number, uy: number) => Pos | null = () => null;
  private mapW = 0;
  private mapH = 0;
  /** 玩家還沒自己縮放過：畫布有多的空間時自動把地圖放大到剛好填滿 */
  private autoZoom = true;
  /** 由後往前的繪製順序，依角度快取 */
  private order: { angle: number; w: number; h: number; tiles: Pos[] } | null = null;

  /** 高度方向相對於預設俯角的縮放：俯角越大（越往正上方）立面越矮 */
  get heightScale(): number {
    return Math.cos(this.pitch) / Math.cos(DEFAULT_PITCH);
  }

  /** 目前俯角下每層高度的 U 長度 */
  get levelH(): number {
    return LEVEL_H * this.heightScale;
  }

  /** 一格邊長的東西直立起來時的 U 長度（與 project 同一個正投影，立體物件才能和格子對齊） */
  get tileUp(): number {
    return GRID_U * Math.cos(this.pitch);
  }

  /** 目前俯角下地塊底座的 U 厚度 */
  get baseH(): number {
    return BASE_H * this.heightScale;
  }

  /** 換地圖或視窗大小改變時呼叫；畫布填滿可用空間，地圖比畫布小時放大並置中。回傳畫布該用的大小 */
  fit(mapW: number, mapH: number, availW: number, availH: number): { w: number; h: number } {
    const first = this.mapW === 0;
    this.mapW = mapW;
    this.mapH = mapH;
    this.viewW = Math.max(160, availW);
    this.viewH = Math.max(160, availH);
    const zoom = this.autoZoom ? Math.max(1, this.fitZoom()) : this.zoom;
    this.zoom = Math.max(this.minZoom(), Math.min(zoom, MAX_ZOOM));
    if (first) this.centerOnMap();
    else this.clamp();
    return { w: this.viewW, h: this.viewH };
  }

  /**
   * 由後往前的格子順序（依格子中心的深度排序）。俯角固定、格子大小一致，
   * 相鄰格中心較前的那格一定在共用邊的前側，照這個順序畫，前方較高的格子會蓋住後方。
   */
  drawOrder(): readonly Pos[] {
    const o = this.order;
    if (o && o.angle === this.angle && o.w === this.mapW && o.h === this.mapH) return o.tiles;
    const tiles: Pos[] = [];
    for (let y = 0; y < this.mapH; y++) for (let x = 0; x < this.mapW; x++) tiles.push({ x, y });
    const depth = (p: Pos) => this.rotated(p.x + 0.5, p.y + 0.5).b;
    tiles.sort((p, q) => depth(p) - depth(q));
    this.order = { angle: this.angle, w: this.mapW, h: this.mapH, tiles };
    return tiles;
  }

  /** 世界上的點（格座標，可為小數）在 U 平面的位置；h 為高度層 */
  project(x: number, y: number, h = 0): { x: number; y: number } {
    const r = this.rotated(x, y);
    return { x: r.a * GRID_U, y: r.b * GRID_U * Math.sin(this.pitch) - h * this.levelH };
  }

  /** 格子頂面中心的 U 座標（依顯示高度） */
  tileCenter(p: Pos): { x: number; y: number } {
    return this.project(p.x + 0.5, p.y + 0.5, this.heightAt(p.x, p.y));
  }

  uprightMatrix(): Matrix {
    return [this.zoom, 0, 0, this.zoom, this.offsetX, this.offsetY];
  }

  /** 地圖像素（格座標 × TS）→ 螢幕的仿射矩陣；h 為該格的高度層 */
  groundMatrix(h: number): Matrix {
    const s = (x: number, y: number) => {
      const u = this.project(x, y, h);
      return { x: this.offsetX + u.x * this.zoom, y: this.offsetY + u.y * this.zoom };
    };
    const o = s(0, 0);
    const ex = s(1, 0);
    const ey = s(0, 1);
    return [(ex.x - o.x) / TS, (ex.y - o.y) / TS, (ey.x - o.x) / TS, (ey.y - o.y) / TS, o.x, o.y];
  }

  /** 每格捲動量（方向鍵用） */
  get panStep(): number {
    return ISO_W * this.zoom;
  }

  panBy(dx: number, dy: number): void {
    this.offsetX += dx;
    this.offsetY += dy;
    this.clamp();
  }

  centerOn(pos: Pos): void {
    const h = this.inMap(Math.floor(pos.x + 0.5), Math.floor(pos.y + 0.5)) ? this.heightAt(Math.floor(pos.x + 0.5), Math.floor(pos.y + 0.5)) : 0;
    const u = this.project(pos.x + 0.5, pos.y + 0.5, h);
    this.offsetX = this.viewW / 2 - u.x * this.zoom;
    this.offsetY = this.viewH / 2 - u.y * this.zoom;
    this.clamp();
  }

  /** 以畫布上的 (sx, sy) 為中心縮放，游標下的那一點保持不動；回傳縮放是否改變 */
  zoomAt(factor: number, sx: number, sy: number): boolean {
    const next = Math.max(this.minZoom(), Math.min(MAX_ZOOM, this.zoom * factor));
    if (Math.abs(next - this.zoom) < 1e-4) return false;
    this.autoZoom = false;
    const ux = (sx - this.offsetX) / this.zoom;
    const uy = (sy - this.offsetY) / this.zoom;
    this.zoom = next;
    this.offsetX = sx - ux * next;
    this.offsetY = sy - uy * next;
    this.clamp();
    return true;
  }

  /** 旋轉 90°（d = 1 順時針；鍵盤 Q／E），畫面中央看的那一點維持在中央 */
  rotate(d: 1 | -1): void {
    this.rotateBy((d * Math.PI) / 2);
  }

  /** 調整俯角（弧度，正值＝往正上方；滑鼠上下拖曳），限制在 MIN_PITCH～MAX_PITCH，畫面中央看的那一點維持在中央 */
  tiltBy(rad: number): void {
    const c = this.groundPointAt(this.viewW / 2, this.viewH / 2);
    this.pitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, this.pitch + rad));
    this.centerOn({ x: c.x - 0.5, y: c.y - 0.5 });
  }

  /** 旋轉任意角度（弧度，滑鼠拖曳），畫面中央看的那一點維持在中央 */
  rotateBy(rad: number): void {
    const c = this.groundPointAt(this.viewW / 2, this.viewH / 2);
    const full = Math.PI * 2;
    this.angle = (((this.angle + rad) % full) + full) % full;
    this.centerOn({ x: c.x - 0.5, y: c.y - 0.5 });
  }

  /**
   * 螢幕座標 → 格子。先看是否點在棋子身上，再由前往後找，命中格子頂面或高地側面就算，
   * 高地擋住後方時點到的是前面那格（和畫面一致）。地圖外回傳 null。
   */
  screenToTile(px: number, py: number): Pos | null {
    const ux = (px - this.offsetX) / this.zoom;
    const uy = (py - this.offsetY) / this.zoom;
    const figure = this.pickFigure(ux, uy);
    if (figure) return figure;
    const order = this.drawOrder();
    for (let i = order.length - 1; i >= 0; i--) {
      const p = order[i];
      const top = this.heightAt(p.x, p.y) * this.levelH;
      // 從頂面往下掃到地面，涵蓋高地的側面
      for (let lift = top; ; lift = Math.max(0, lift - this.levelH / 2)) {
        const g = this.unproject(ux, uy + lift);
        if (Math.floor(g.x) === p.x && Math.floor(g.y) === p.y) return p;
        if (lift === 0) break;
      }
    }
    return null;
  }

  // ── 內部 ──

  inMap(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.mapW && y < this.mapH;
  }

  /** 以地圖中心為軸旋轉後的平面座標：a 往畫面右、b 往畫面前（下） */
  private rotated(x: number, y: number): { a: number; b: number } {
    const phi = this.angle + Math.PI / 4;
    const dx = x - this.mapW / 2;
    const dy = y - this.mapH / 2;
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    return { a: dx * c - dy * s, b: dx * s + dy * c };
  }

  /** U 座標反推高度 0 地面上的世界座標（project 的反函數） */
  private unproject(ux: number, uy: number): { x: number; y: number } {
    const a = ux / GRID_U;
    const b = uy / (GRID_U * Math.sin(this.pitch));
    const phi = this.angle + Math.PI / 4;
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    return { x: this.mapW / 2 + a * c + b * s, y: this.mapH / 2 - a * s + b * c };
  }

  /** 螢幕點落在高度 0 地面上的世界座標（旋轉時找中心用，不必精確到高度） */
  private groundPointAt(px: number, py: number): { x: number; y: number } {
    return this.unproject((px - this.offsetX) / this.zoom, (py - this.offsetY) / this.zoom);
  }

  /**
   * 地圖在 U 平面的外框（含頭頂與底座空間）。取地圖外接圓投影後的橢圓，不隨水平角度改變：
   * 拖曳旋轉時最小縮放與捲動範圍才不會跟著跳（正方形地圖在預設視角時剛好等於菱形外框）。
   */
  private bounds(): { x: number; y: number; w: number; h: number } {
    const radius = Math.hypot(this.mapW, this.mapH) / 2;
    const rx = radius * GRID_U;
    const ry = radius * GRID_U * Math.sin(this.pitch);
    const top = -ry - TOP_MARGIN;
    const bottom = ry + BOTTOM_MARGIN;
    return { x: -rx - SIDE_MARGIN, y: top, w: rx * 2 + SIDE_MARGIN * 2, h: bottom - top };
  }

  /** 整張地圖剛好塞進畫布的縮放 */
  private fitZoom(): number {
    const b = this.bounds();
    return Math.min(this.viewW / b.w, this.viewH / b.h);
  }

  /** 最小縮放：整張地圖剛好塞進畫布（小地圖則維持 1） */
  private minZoom(): number {
    if (!this.mapW || !this.mapH) return MIN_ZOOM;
    return Math.min(1, Math.max(MIN_ZOOM, this.fitZoom()));
  }

  private centerOnMap(): void {
    const b = this.bounds();
    this.offsetX = this.viewW / 2 - (b.x + b.w / 2) * this.zoom;
    this.offsetY = this.viewH / 2 - (b.y + b.h / 2) * this.zoom;
    this.clamp();
  }

  /** 地圖比畫布大時把邊界夾在畫布內，比畫布小時置中 */
  private clamp(): void {
    const b = this.bounds();
    const w = b.w * this.zoom;
    const h = b.h * this.zoom;
    const left = b.x * this.zoom;
    const top = b.y * this.zoom;
    this.offsetX = w <= this.viewW ? (this.viewW - w) / 2 - left : Math.min(-left, Math.max(this.viewW - w - left, this.offsetX));
    this.offsetY = h <= this.viewH ? (this.viewH - h) / 2 - top : Math.min(-top, Math.max(this.viewH - h - top, this.offsetY));
  }
}
