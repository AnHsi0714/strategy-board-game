// 等角投影與 90° 旋轉。核心座標 (x, y) 先依旋轉換成「視圖座標」，再投影到螢幕；
// 點擊判定走反方向，旋轉後一樣點得到正確的格子。

export const TW = 64; // 格子菱形寬
export const TH = 32; // 格子菱形高
export const CH = 14; // 地塊側面厚度

export type Rot = 0 | 1 | 2 | 3;
export interface V {
  x: number;
  y: number;
}

export function viewDims(w: number, h: number, r: Rot): V {
  return r % 2 === 0 ? { x: w, y: h } : { x: h, y: w };
}

export function toView(x: number, y: number, w: number, h: number, r: Rot): V {
  switch (r) {
    case 0:
      return { x, y };
    case 1:
      return { x: h - 1 - y, y: x };
    case 2:
      return { x: w - 1 - x, y: h - 1 - y };
    case 3:
      return { x: y, y: w - 1 - x };
  }
}

export function fromView(vx: number, vy: number, w: number, h: number, r: Rot): V {
  switch (r) {
    case 0:
      return { x: vx, y: vy };
    case 1:
      return { x: vy, y: h - 1 - vx };
    case 2:
      return { x: w - 1 - vx, y: h - 1 - vy };
    case 3:
      return { x: w - 1 - vy, y: vx };
  }
}

/** 視圖格 (vx, vy) 地面菱形的上頂點 */
export function project(vx: number, vy: number): V {
  return { x: ((vx - vy) * TW) / 2, y: ((vx + vy) * TH) / 2 };
}

export function unproject(sx: number, sy: number): V {
  const a = sx / (TW / 2);
  const b = sy / (TH / 2);
  return { x: Math.floor((a + b) / 2), y: Math.floor((b - a) / 2) };
}
