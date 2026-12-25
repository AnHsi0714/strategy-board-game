// 相機：格座標 ↔ 螢幕像素轉換。大地圖捲動與縮放 TODO(M11)。

import type { Pos } from '../core/grid';

export class Camera {
  tileSize = 56;
  offsetX = 0;
  offsetY = 0;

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

  // TODO(M11): pan / zoom / 邊緣捲動
}
