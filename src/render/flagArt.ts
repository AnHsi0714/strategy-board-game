// 搶奪攻防戰的旗子與旗座：旗面是旗主的隊伍色，印著 A／B 點的字母。
// 旗子正面朝向鏡頭立著（U 座標）；旗座是地上的一圈隊伍色（地圖像素座標，跟著地面轉）。
// 以旗子的像素為單位畫、飄動一格一格跳，和立繪同一種顆粒。

import type { TeamPalette } from './unitArt';

/** 像素風旗子的高度（像素）：旗桿 24 格、旗面 12×9；以戰場上的大小算，和立牌立繪的像素差不多大 */
const PX_H = 24;
const POLE = '#2a1a0c';
const INK = '#140c1c';

/** 3×5 像素字母（旗面上的 A／B 點記號） */
const GLYPHS: Record<'A' | 'B', string[]> = {
  A: ['.#.', '#.#', '###', '#.#', '#.#'],
  B: ['##.', '#.#', '##.', '#.#', '##.'],
};

/**
 * 立著的旗子：(cx, footY) 是旗桿底端，h 是整支旗的高度；t＝秒（旗面飄動）。
 * alpha 用在迷霧中只憑記憶顯示的旗子（畫淡一點）
 */
export function drawFlag(
  ctx: CanvasRenderingContext2D,
  cx: number,
  footY: number,
  h: number,
  pal: TeamPalette,
  point: 'A' | 'B',
  t: number,
  alpha = 1,
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  pixelFlag(ctx, cx, footY, h, pal, point, t);
  ctx.restore();
}

/** 旗面飄動的畫格數：以畫格快取成小圖，不必每幀重畫 */
const WAVE_FRAMES = 8;
const spriteCache = new Map<string, HTMLCanvasElement>();

/** 像素旗的小圖（原始像素大小）：旗桿在第 1 欄，外框多留一格，飄動多留一列 */
function flagSprite(pal: TeamPalette, point: 'A' | 'B', frame: number): HTMLCanvasElement {
  const key = `${pal.mid}|${point}|${frame}`;
  const hit = spriteCache.get(key);
  if (hit) return hit;
  const W = 12;
  const H = 9;
  const c = document.createElement('canvas');
  c.width = W + 3;
  c.height = PX_H + 3;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('瀏覽器不支援 Canvas 2D');
  const px = (x: number, y: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(x + 1, y + 1, w, h);
  };
  // 旗桿（含外框）與頂端的金球
  px(-1, 0, 3, PX_H, INK);
  px(0, 1, 1, PX_H - 1, POLE);
  px(-1, -1, 3, 3, INK);
  px(0, 0, 1, 1, '#ffd966');
  // 旗面：每一欄依相位上下錯開 0 或 1 格，看起來在飄
  const glyph = GLYPHS[point];
  const phase = (frame / WAVE_FRAMES) * Math.PI * 2;
  for (let col = 0; col < W; col++) {
    const y = 2 + (Math.sin(phase - col * 0.7) > 0.3 ? 1 : 0);
    const x = 1 + col;
    px(x, y - 1, 1, H + 2, INK);
    for (let row = 0; row < H; row++) {
      const gx = col - 4;
      const gy = row - 2;
      const letter = gx >= 0 && gx < 3 && gy >= 0 && gy < 5 && glyph[gy][gx] === '#';
      px(x, y + row, 1, 1, letter ? '#fff6e0' : row === 0 ? pal.light : row === H - 1 ? pal.dark : pal.mid);
    }
  }
  spriteCache.set(key, c);
  return c;
}

function pixelFlag(ctx: CanvasRenderingContext2D, cx: number, footY: number, h: number, pal: TeamPalette, point: 'A' | 'B', t: number): void {
  const k = h / PX_H;
  const frame = Math.floor(((t * 4) / (Math.PI * 2)) * WAVE_FRAMES) % WAVE_FRAMES;
  const sprite = flagSprite(pal, point, frame);
  ctx.imageSmoothingEnabled = false;
  // 小圖的 (1, 1) 是旗桿頂端
  ctx.drawImage(sprite, cx - 1.5 * k, footY - (PX_H + 1) * k, sprite.width * k, sprite.height * k);
}

/** 旗座：地上的一圈隊伍色（地圖像素座標，(sx, sy) 為格子左上角），雙方都知道在哪 */
export function drawFlagBase(ctx: CanvasRenderingContext2D, sx: number, sy: number, ts: number, pal: TeamPalette): void {
  const cx = sx + ts / 2;
  const cy = sy + ts / 2;
  // 一格 32 像素的方格上畫一圈方正的環
  const k = ts / 32;
  const ring = (r: number, w: number, color: string) => {
    ctx.fillStyle = color;
    for (let dy = -r; dy < r; dy++) {
      const half = Math.round(Math.sqrt(Math.max(0, r * r - (dy + 0.5) ** 2)));
      const inner = Math.round(Math.sqrt(Math.max(0, (r - w) ** 2 - (dy + 0.5) ** 2)));
      if (half <= 0) continue;
      if (inner <= 0) ctx.fillRect(cx - half * k, cy + dy * k, half * 2 * k, k);
      else {
        ctx.fillRect(cx - half * k, cy + dy * k, (half - inner) * k, k);
        ctx.fillRect(cx + inner * k, cy + dy * k, (half - inner) * k, k);
      }
    }
  };
  ring(12, 4, 'rgba(20,12,28,0.55)');
  ring(11, 2, pal.mid);
}
