// 暫代圖：外部圖片還沒到位的格位，由程式畫成同規格的離屏畫布，交給素材層當成圖片用。
// 立繪是印在立牌上的人物（藍紅兩方共用，隊伍色由立牌卡框表現）；道具是立在格子上的岩石與磚牆。

import { drawBeast, drawFigure, findLook, hasBeast } from './looks';
import { ISO_H } from './camera';

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('瀏覽器不支援 Canvas 2D');
  return [c, ctx];
}

function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const r = clamp(((n >> 16) & 255) + amt);
  const g = clamp(((n >> 8) & 255) + amt);
  const b = clamp((n & 255) + amt);
  return `rgb(${r},${g},${b})`;
}

/** 立繪（寬:高＝4:5，透明背景）；沒有外觀設定的角色回傳 null */
export function placeholderPortrait(classId: string): HTMLCanvasElement | null {
  const look = findLook(classId);
  if (!look && !hasBeast(classId)) return null;
  const [c, ctx] = canvas(160, 200);
  if (look) drawFigure(ctx, look, 80, 198, 3.7, shade(look.accent, -40));
  else drawBeast(ctx, classId, 86, 192, 2.6);
  return c;
}

export interface PlaceholderProp {
  img: HTMLCanvasElement;
  /** 畫出來的寬度（U 單位） */
  width: number;
  anchorY: number;
}

/** 畫布解析度：U 單位的兩倍，放大時仍清楚 */
const RES = 2;

/** 立起來的道具；不是道具的地形回傳 null */
export function placeholderProp(terrainId: string): PlaceholderProp | null {
  if (terrainId === 'obstacle') return rock();
  if (terrainId === 'brickWall') return brickWall();
  return null;
}

/** 圓潤的大石塊，頂上長一點青苔 */
function rock(): PlaceholderProp {
  const W = 72;
  const H = 54;
  const [c, ctx] = canvas(W * RES, H * RES);
  ctx.scale(RES, RES);
  const cx = W / 2;
  const gy = H - 8;
  const tall = 36;
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.ellipse(cx, gy + 1, 26, 9, 0, 0, Math.PI * 2);
  ctx.fill();
  const g = ctx.createRadialGradient(cx - 9, gy - tall * 0.72, 2, cx, gy - tall * 0.4, 32);
  g.addColorStop(0, '#cfc8bc');
  g.addColorStop(0.6, '#8d867b');
  g.addColorStop(1, '#55504a');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(cx - 24, gy + 2);
  ctx.quadraticCurveTo(cx - 28, gy - tall * 0.6, cx - 7, gy - tall);
  ctx.quadraticCurveTo(cx + 20, gy - tall * 0.96, cx + 25, gy - 2);
  ctx.quadraticCurveTo(cx, gy + 10, cx - 24, gy + 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(40,34,28,0.55)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = '#6f9a4f';
  ctx.beginPath();
  ctx.ellipse(cx - 8, gy - tall * 0.82, 8, 3.5, -0.3, 0, Math.PI * 2);
  ctx.fill();
  return { img: c, width: W, anchorY: gy / H };
}

/** 磚牆：佔滿一格的等角方塊，側面有磚縫 */
function brickWall(): PlaceholderProp {
  const w = 76;
  const h = (w * ISO_H) / 80;
  const depth = 30;
  const W = w + 2;
  const H = h + depth + 2;
  const [c, ctx] = canvas(Math.ceil(W * RES), Math.ceil(H * RES));
  ctx.scale(RES, RES);
  const ox = W / 2;
  const oy = 1;
  const hw = w / 2;
  const hh = h / 2;
  const face = (pts: [number, number][], fill: string) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (const [x, y] of pts.slice(1)) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fill();
  };
  face([[ox - hw, oy + hh], [ox, oy + h], [ox, oy + h + depth], [ox - hw, oy + hh + depth]], '#a5553a');
  face([[ox + hw, oy + hh], [ox, oy + h], [ox, oy + h + depth], [ox + hw, oy + hh + depth]], '#7d3c27');
  face([[ox, oy], [ox + hw, oy + hh], [ox, oy + h], [ox - hw, oy + hh]], '#c2795c');
  // 磚縫：水平線平行於頂面的邊，直縫交錯
  ctx.strokeStyle = 'rgba(40,18,10,0.45)';
  ctx.lineWidth = 0.8;
  const rows = 5;
  for (let i = 1; i < rows; i++) {
    const dy = (depth * i) / rows;
    ctx.beginPath();
    ctx.moveTo(ox - hw, oy + hh + dy);
    ctx.lineTo(ox, oy + h + dy);
    ctx.lineTo(ox + hw, oy + hh + dy);
    ctx.stroke();
  }
  for (let i = 0; i < rows; i++) {
    const y0 = (depth * i) / rows;
    const y1 = (depth * (i + 1)) / rows;
    for (let j = 1; j < 4; j++) {
      const t = (j + (i % 2 ? 0.5 : 0)) / 4;
      if (t >= 1) continue;
      for (const side of [-1, 1]) {
        const x = ox + side * hw * (1 - t);
        const y = oy + hh + hh * t;
        ctx.beginPath();
        ctx.moveTo(x, y + y0);
        ctx.lineTo(x, y + y1);
        ctx.stroke();
      }
    }
  }
  // 落腳點＝方塊底面菱形的中心
  return { img: c, width: W, anchorY: (oy + hh + depth) / H };
}

/** 圖示的種類：決定暫代圖的底色（外部圖片不受影響） */
export type IconVariant = 'active' | 'ultimate' | 'passive' | 'item' | 'field';

const ICON_COLORS: Record<IconVariant, string> = {
  active: '#3c6a94',
  ultimate: '#6a4596',
  passive: '#5f6e48',
  item: '#9a6a14',
  field: '#2c7268',
};

export const ICON_SIZE = 96;

/** 方形圖示：厚紙板方塊印上名稱首字；名稱帶括號（例如「提升階段（能量）」）時，括號內首字小字印在右下角區分 */
export function placeholderIcon(variant: IconVariant, name: string): HTMLCanvasElement {
  const S = ICON_SIZE;
  const [c, ctx] = canvas(S, S);
  const base = ICON_COLORS[variant];
  const bevel = 6;
  ctx.fillStyle = shade(base, -45);
  ctx.fillRect(0, 0, S, S);
  const g = ctx.createLinearGradient(0, bevel, 0, S - bevel);
  g.addColorStop(0, shade(base, 30));
  g.addColorStop(1, shade(base, -15));
  ctx.fillStyle = g;
  ctx.fillRect(bevel, bevel, S - bevel * 2, S - bevel * 2);
  ctx.strokeStyle = 'rgba(255,240,210,0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(bevel + 4, bevel + 4, S - (bevel + 4) * 2, S - (bevel + 4) * 2);
  const glyph = name.charAt(0);
  const sub = /（(.)/.exec(name)?.[1];
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${S * 0.5}px "Microsoft JhengHei", "PingFang TC", "Noto Sans TC", sans-serif`;
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillText(glyph, S / 2 + 2, S / 2 + 4);
  ctx.fillStyle = '#fbf2dc';
  ctx.fillText(glyph, S / 2, S / 2 + 2);
  if (sub) {
    ctx.font = `900 ${S * 0.24}px "Microsoft JhengHei", "PingFang TC", "Noto Sans TC", sans-serif`;
    ctx.fillStyle = '#ffe28a';
    ctx.fillText(sub, S - bevel - 14, S - bevel - 14);
  }
  return c;
}
