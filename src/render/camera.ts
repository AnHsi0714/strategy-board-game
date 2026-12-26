// 相機：格座標 ↔ 螢幕像素轉換，加上大地圖的捲動與縮放。
// 畫布只有視窗大小，地圖比畫布大時用 offset 捲動；地圖比畫布小時置中。

import type { Pos } from '../core/grid';

const DEFAULT_TILE = 56;
const MAX_TILE = 80;
/** 縮到最小時仍要看得清楚格子 */
const MIN_TILE = 14;

export class Camera {
  tileSize = DEFAULT_TILE;
  offsetX = 0;
  offsetY = 0;
  /** 畫布（視口）大小，CSS 像素 */
  viewW = 0;
  viewH = 0;
  private mapW = 0;
  private mapH = 0;

  /** 換地圖或視窗大小改變時呼叫；回傳畫布該用的大小（不超過可用空間，也不大於預設比例下的地圖） */
  fit(mapW: number, mapH: number, availW: number, availH: number): { w: number; h: number } {
    this.mapW = mapW;
    this.mapH = mapH;
    this.viewW = Math.max(160, Math.min(availW, mapW * DEFAULT_TILE));
    this.viewH = Math.max(160, Math.min(availH, mapH * DEFAULT_TILE));
    this.tileSize = Math.max(this.minTile(), Math.min(this.tileSize, MAX_TILE));
    this.clamp();
    return { w: this.viewW, h: this.viewH };
  }

  /** 最小縮放：整張地圖剛好塞進畫布（小地圖則維持預設大小） */
  private minTile(): number {
    if (!this.mapW || !this.mapH) return MIN_TILE;
    const whole = Math.min(this.viewW / this.mapW, this.viewH / this.mapH);
    return Math.min(DEFAULT_TILE, Math.max(MIN_TILE, Math.floor(whole)));
  }

  /** 地圖比畫布大時把邊界夾在畫布內，比畫布小時置中 */
  private clamp(): void {
    const w = this.mapW * this.tileSize;
    const h = this.mapH * this.tileSize;
    this.offsetX = w <= this.viewW ? (this.viewW - w) / 2 : Math.min(0, Math.max(this.viewW - w, this.offsetX));
    this.offsetY = h <= this.viewH ? (this.viewH - h) / 2 : Math.min(0, Math.max(this.viewH - h, this.offsetY));
    this.offsetX = Math.round(this.offsetX);
    this.offsetY = Math.round(this.offsetY);
  }

  panBy(dx: number, dy: number): void {
    this.offsetX += dx;
    this.offsetY += dy;
    this.clamp();
  }

  centerOn(pos: Pos): void {
    this.offsetX = this.viewW / 2 - (pos.x + 0.5) * this.tileSize;
    this.offsetY = this.viewH / 2 - (pos.y + 0.5) * this.tileSize;
    this.clamp();
  }

  /** 以畫布上的 (sx, sy) 為中心縮放，游標下的那一點保持不動；回傳格子大小是否改變 */
  zoomAt(factor: number, sx: number, sy: number): boolean {
    const next = Math.round(Math.max(this.minTile(), Math.min(MAX_TILE, this.tileSize * factor)));
    if (next === this.tileSize) return false;
    const wx = (sx - this.offsetX) / this.tileSize;
    const wy = (sy - this.offsetY) / this.tileSize;
    this.tileSize = next;
    this.offsetX = sx - wx * next;
    this.offsetY = sy - wy * next;
    this.clamp();
    return true;
  }

  tileToScreen(pos: Pos): { x: number; y: number } {
    return {
      x: pos.x * this.tileSize + this.offsetX,
      y: pos.y * this.tileSize + this.offsetY,
    };
  }

  screenToTile(px: number, py: number): Pos {
    return {
      x: Math.floor((px - this.offsetX) / this.tileSize),
      y: Math.floor((py - this.offsetY) / this.tileSize),
    };
  }
}
