// 相機：等角投影（2:1 菱形）、90° 旋轉、縮放與捲動。
// 座標轉換：格座標（世界，可為小數）→ 依旋轉換成視圖座標 → 立面座標 U（未縮放的等角平面，高度往上抬）
// → 螢幕（CSS 像素）＝ offset + U × zoom。
// 地面上的東西（地形、範圍、迷霧）沿用俯視時的「地圖像素」（格座標 × TS）繪製，
// 由 groundMatrix 仿射到等角菱形上；立起來的東西（棋子、文字）用 uprightMatrix 在 U 座標繪製。

import type { Pos } from '../core/grid';

/** 地圖像素中一格的邊長（地面層沿用俯視繪製程式的尺寸） */
export const TS = 56;
/** 等角菱形的寬與高（U 單位） */
export const ISO_W = 80;
export const ISO_H = 40;
/** 每層高度抬升的量（U 單位） */
export const LEVEL_H = 16;
/** 地塊底座厚度：高度 0 的格子在地圖邊緣也看得到一點側面 */
export const BASE_H = 10;

export type Rot = 0 | 1 | 2 | 3;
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
  rot: Rot = 0;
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

  /** 換地圖或視窗大小改變時呼叫；回傳畫布該用的大小（不超過可用空間，也不大於預設縮放下的地圖） */
  fit(mapW: number, mapH: number, availW: number, availH: number): { w: number; h: number } {
    const first = this.mapW === 0;
    this.mapW = mapW;
    this.mapH = mapH;
    const b = this.bounds();
    this.viewW = Math.max(160, Math.min(availW, b.w));
    this.viewH = Math.max(160, Math.min(availH, b.h));
    this.zoom = Math.max(this.minZoom(), Math.min(this.zoom, MAX_ZOOM));
    if (first) this.centerOnMap();
    else this.clamp();
    return { w: this.viewW, h: this.viewH };
  }

  /** 視圖的格數（旋轉 90°／270° 時寬高互換） */
  viewDims(): { w: number; h: number } {
    return this.rot % 2 === 0 ? { w: this.mapW, h: this.mapH } : { w: this.mapH, h: this.mapW };
  }

  /** 視圖格 (vx, vy) 對應的世界格 */
  tileAtView(vx: number, vy: number): Pos {
    const W = this.mapW;
    const H = this.mapH;
    switch (this.rot) {
      case 0:
        return { x: vx, y: vy };
      case 1:
        return { x: vy, y: H - 1 - vx };
      case 2:
        return { x: W - 1 - vx, y: H - 1 - vy };
      case 3:
        return { x: W - 1 - vy, y: vx };
    }
  }

  /** 世界上的點（格座標，可為小數）在 U 平面的位置；h 為高度層 */
  project(x: number, y: number, h = 0): { x: number; y: number } {
    const v = this.toView(x, y);
    return { x: ((v.x - v.y) * ISO_W) / 2, y: ((v.x + v.y) * ISO_H) / 2 - h * LEVEL_H };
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
    const ux = (sx - this.offsetX) / this.zoom;
    const uy = (sy - this.offsetY) / this.zoom;
    this.zoom = next;
    this.offsetX = sx - ux * next;
    this.offsetY = sy - uy * next;
    this.clamp();
    return true;
  }

  /** 旋轉 90°（d = 1 順時針），畫面中央看的那一點維持在中央 */
  rotate(d: 1 | -1): void {
    const c = this.groundPointAt(this.viewW / 2, this.viewH / 2);
    this.rot = ((this.rot + d + 4) % 4) as Rot;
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
    const { w, h } = this.viewDims();
    for (let s = w + h - 2; s >= 0; s--) {
      for (let vx = Math.min(w - 1, s); vx >= 0 && s - vx < h; vx--) {
        const vy = s - vx;
        const p = this.tileAtView(vx, vy);
        const top = this.heightAt(p.x, p.y) * LEVEL_H;
        // 從頂面往下掃到地面，涵蓋高地的側面
        for (let lift = top; ; lift = Math.max(0, lift - LEVEL_H / 2)) {
          const a = ux / (ISO_W / 2);
          const b = (uy + lift) / (ISO_H / 2);
          if (Math.floor((a + b) / 2) === vx && Math.floor((b - a) / 2) === vy) return p;
          if (lift === 0) break;
        }
      }
    }
    return null;
  }

  // ── 內部 ──

  private inMap(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.mapW && y < this.mapH;
  }

  private toView(x: number, y: number): { x: number; y: number } {
    switch (this.rot) {
      case 0:
        return { x, y };
      case 1:
        return { x: this.mapH - y, y: x };
      case 2:
        return { x: this.mapW - x, y: this.mapH - y };
      case 3:
        return { x: y, y: this.mapW - x };
    }
  }

  /** 螢幕點落在高度 0 地面上的世界座標（旋轉時找中心用，不必精確到高度） */
  private groundPointAt(px: number, py: number): { x: number; y: number } {
    const ux = (px - this.offsetX) / this.zoom;
    const uy = (py - this.offsetY) / this.zoom;
    const a = ux / (ISO_W / 2);
    const b = uy / (ISO_H / 2);
    const vx = (a + b) / 2;
    const vy = (b - a) / 2;
    switch (this.rot) {
      case 0:
        return { x: vx, y: vy };
      case 1:
        return { x: vy, y: this.mapH - vx };
      case 2:
        return { x: this.mapW - vx, y: this.mapH - vy };
      case 3:
        return { x: this.mapW - vy, y: vx };
    }
  }

  /** 地圖在 U 平面的外框（含頭頂與底座空間）；四個角投影後取極值，與旋轉無關 */
  private bounds(): { x: number; y: number; w: number; h: number } {
    const W = this.mapW;
    const H = this.mapH;
    const left = (-H * ISO_W) / 2;
    const right = (W * ISO_W) / 2;
    const top = -TOP_MARGIN;
    const bottom = ((W + H) * ISO_H) / 2 + BOTTOM_MARGIN;
    // 旋轉 90° 時寬高互換，外框左右也跟著互換
    const [l, r] = this.rot % 2 === 0 ? [left, right] : [(-W * ISO_W) / 2, (H * ISO_W) / 2];
    return { x: l - SIDE_MARGIN, y: top, w: r - l + SIDE_MARGIN * 2, h: bottom - top };
  }

  /** 最小縮放：整張地圖剛好塞進畫布（小地圖則維持 1） */
  private minZoom(): number {
    if (!this.mapW || !this.mapH) return MIN_ZOOM;
    const b = this.bounds();
    return Math.min(1, Math.max(MIN_ZOOM, Math.min(this.viewW / b.w, this.viewH / b.h)));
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
