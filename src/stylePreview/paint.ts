// 暫代圖片素材用的繪圖工具：先把地塊、道具、角色畫到離屏畫布（等同一張張圖片），
// 渲染時只貼圖。之後換成外部生成的圖片時，只要換掉產生 Sprite 的地方。

import { CH, TH, TW } from './iso';

export interface Sprite {
  img: HTMLCanvasElement;
  /** 錨點：地塊是地面菱形上頂點，道具與角色是落腳點 */
  ax: number;
  ay: number;
}

export function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w);
  c.height = Math.ceil(h);
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('瀏覽器不支援 Canvas 2D');
  return [c, ctx];
}

export function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const r = clamp(((n >> 16) & 255) + amt);
  const g = clamp(((n >> 8) & 255) + amt);
  const b = clamp((n & 255) + amt);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

export function mix(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (n: number, sh: number) => (n >> sh) & 255;
  const m = (sh: number) => Math.round(ch(pa, sh) * (1 - t) + ch(pb, sh) * t);
  return `#${((m(16) << 16) | (m(8) << 8) | m(0)).toString(16).padStart(6, '0')}`;
}

/** 低解析度畫完後以最近鄰放大，保留像素硬邊 */
export function upscale(c: HTMLCanvasElement, k: number): HTMLCanvasElement {
  const [out, ctx] = makeCanvas(c.width * k, c.height * k);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(c, 0, 0, out.width, out.height);
  return out;
}

export function hash2(x: number, y: number, salt = 0): number {
  let h = (x * 374761393 + y * 668265263 + salt * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

export function diamondPath(ctx: CanvasRenderingContext2D, ox: number, oy: number, w = TW, h = TH): void {
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.lineTo(ox + w / 2, oy + h / 2);
  ctx.lineTo(ox, oy + h);
  ctx.lineTo(ox - w / 2, oy + h / 2);
  ctx.closePath();
}

export interface BlockColors {
  top: string;
  left: string;
  right: string;
}

/** 等角方塊：(ox, oy) 為頂面上頂點；sink 讓頂面下沉（水面），露出內側岸壁 */
export function drawBlock(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  c: BlockColors,
  depth = CH,
  sink = 0,
  w = TW,
  h = TH,
): void {
  const hw = w / 2;
  const hh = h / 2;
  ctx.fillStyle = c.left;
  ctx.beginPath();
  ctx.moveTo(ox - hw, oy + hh);
  ctx.lineTo(ox, oy + h);
  ctx.lineTo(ox, oy + h + depth);
  ctx.lineTo(ox - hw, oy + hh + depth);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = c.right;
  ctx.beginPath();
  ctx.moveTo(ox + hw, oy + hh);
  ctx.lineTo(ox, oy + h);
  ctx.lineTo(ox, oy + h + depth);
  ctx.lineTo(ox + hw, oy + hh + depth);
  ctx.closePath();
  ctx.fill();
  if (sink > 0) {
    // 下沉的水面：先畫岸緣菱形，再把水面畫低一點
    ctx.fillStyle = shade(c.left, -10);
    diamondPath(ctx, ox, oy, w, h);
    ctx.fill();
  }
  ctx.fillStyle = c.top;
  diamondPath(ctx, ox, oy + sink, w - sink * 1.2, h - sink * 0.6);
  ctx.fill();
}

/** 圖片尺寸：容得下地塊與上方高 extra 的東西 */
export function tileCanvas(extra = 0): [HTMLCanvasElement, CanvasRenderingContext2D, number, number] {
  const [c, ctx] = makeCanvas(TW + 2, TH + CH + extra + 2);
  return [c, ctx, TW / 2 + 1, extra + 1];
}

/**
 * 像素化：在低解析度畫完後，把半透明邊緣二值化並加 1px 深色描邊，
 * 放大時關掉平滑就有像素美術的硬邊。
 */
export function pixelate(c: HTMLCanvasElement, outline: string | null): void {
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('瀏覽器不支援 Canvas 2D');
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  const q = (v: number) => Math.round(v / 24) * 24;
  for (let i = 0; i < d.length; i += 4) {
    const solid = d[i + 3] >= 110;
    d[i + 3] = solid ? 255 : 0;
    if (solid) {
      d[i] = q(d[i]);
      d[i + 1] = q(d[i + 1]);
      d[i + 2] = q(d[i + 2]);
    }
  }
  if (outline) {
    const n = parseInt(outline.slice(1), 16);
    const src = new Uint8ClampedArray(d);
    const W = c.width;
    const H = c.height;
    const at = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : src[(y * W + x) * 4 + 3]);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        if (src[i + 3] !== 0) continue;
        if (at(x - 1, y) || at(x + 1, y) || at(x, y - 1) || at(x, y + 1)) {
          d[i] = (n >> 16) & 255;
          d[i + 1] = (n >> 8) & 255;
          d[i + 2] = n & 255;
          d[i + 3] = 255;
        }
      }
    }
  }
  ctx.putImageData(img, 0, 0);
}
