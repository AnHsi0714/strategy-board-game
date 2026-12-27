// 像素畫布：在小尺寸的格子上用形狀畫像素圖（不碰 DOM，產生 PNG 的腳本與測試都能用）。
// 形狀先畫成遮罩，再依「光從左上來」自動上三階明暗，最後描深色外框，整批圖的光影與線條才會一致。

export type Rgba = [number, number, number, number];

/** 一種材質的明暗：亮面、本色、暗面 */
export interface Ramp {
  hi: string;
  base: string;
  lo: string;
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`顏色格式要是 #rrggbb：${hex}`);
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** 往白（amt > 0）或往黑（amt < 0）混色；amt 為 -1～1 */
export function tint(hex: string, amt: number): string {
  const [r, g, b] = hexToRgb(hex);
  const t = amt > 0 ? 255 : 0;
  const k = Math.abs(amt);
  return rgbToHex(r + (t - r) * k, g + (t - g) * k, b + (t - b) * k);
}

/** 依本色自動產生明暗；暗面略帶紫，和整體的深紫外框協調 */
export function ramp(base: string, hi = 0.28, lo = 0.32): Ramp {
  const [r, g, b] = hexToRgb(tint(base, -lo));
  return { hi: tint(base, hi), base, lo: rgbToHex(r * 0.95, g * 0.9, b * 1.05 + 6) };
}

/** 形狀遮罩：記錄哪些格子屬於這個形狀 */
export class Mask {
  readonly on: Uint8Array;
  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.on = new Uint8Array(w * h);
  }

  has(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.w && y < this.h && this.on[y * this.w + x] === 1;
  }

  set(x: number, y: number, v = true): this {
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.on[y * this.w + x] = v ? 1 : 0;
    return this;
  }

  rect(x: number, y: number, w: number, h: number): this {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j);
    return this;
  }

  /** 以格子中心判斷是否落在橢圓內 */
  ellipse(cx: number, cy: number, rx: number, ry: number): this {
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.set(x, y);
      }
    }
    return this;
  }

  /** 多邊形（頂點以格線座標表示），以格子中心判斷內外 */
  poly(pts: [number, number][]): this {
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const [xi, yi] = pts[i];
          const [xj, yj] = pts[j];
          if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
        }
        if (inside) this.set(x, y);
      }
    }
    return this;
  }

  /** 1 格寬的直線（Bresenham），thick 為往右、往下加粗的格數 */
  line(x0: number, y0: number, x1: number, y1: number, thick = 1): this {
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    let x = x0;
    let y = y0;
    for (;;) {
      for (let t = 0; t < thick; t++) this.set(x + (dx > -dy ? 0 : t), y + (dx > -dy ? t : 0));
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y += sy;
      }
    }
    return this;
  }

  /** 挖掉另一個形狀 */
  minus(other: Mask): this {
    for (let i = 0; i < this.on.length; i++) if (other.on[i]) this.on[i] = 0;
    return this;
  }
}

export class PixelGrid {
  /** 每格的顏色（#rrggbb），null＝透明 */
  readonly px: (string | null)[];
  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.px = new Array<string | null>(w * h).fill(null);
  }

  mask(): Mask {
    return new Mask(this.w, this.h);
  }

  get(x: number, y: number): string | null {
    return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.px[y * this.w + x] : null;
  }

  dot(x: number, y: number, c: string): this {
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.px[y * this.w + x] = c;
    return this;
  }

  /** 單色填滿 */
  flat(m: Mask, c: string): this {
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) if (m.has(x, y)) this.dot(x, y, c);
    return this;
  }

  /** 三階明暗填滿：形狀的左上緣是亮面、右下緣是暗面 */
  fill(m: Mask, r: Ramp): this {
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (!m.has(x, y)) continue;
        const lit = !m.has(x - 1, y) || !m.has(x, y - 1);
        const dark = !m.has(x + 1, y) || !m.has(x, y + 1) || !m.has(x + 1, y + 1);
        this.dot(x, y, lit && !dark ? r.hi : dark ? r.lo : r.base);
      }
    }
    return this;
  }

  /** 沿著整個剪影的外側描一圈外框（只描外側，內部細節不受影響） */
  outline(c: string): this {
    const add: number[] = [];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (this.get(x, y) !== null) continue;
        if (this.get(x - 1, y) || this.get(x + 1, y) || this.get(x, y - 1) || this.get(x, y + 1)) add.push(y * this.w + x);
      }
    }
    for (const i of add) this.px[i] = c;
    return this;
  }

  /** 把另一張圖貼在 (dx, dy)，透明格不覆蓋 */
  paste(other: PixelGrid, dx: number, dy: number): this {
    for (let y = 0; y < other.h; y++) {
      for (let x = 0; x < other.w; x++) {
        const c = other.get(x, y);
        if (c) this.dot(x + dx, y + dy, c);
      }
    }
    return this;
  }

  /** 每格 RGBA 四個位元組（寫 PNG 用），透明格為 0 */
  rgba(): Uint8Array {
    const out = new Uint8Array(this.w * this.h * 4);
    this.px.forEach((c, i) => {
      if (!c) return;
      const [r, g, b] = hexToRgb(c);
      out.set([r, g, b, 255], i * 4);
    });
    return out;
  }
}
