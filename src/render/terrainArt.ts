// 地形美術：全部以 Canvas 程序化繪製，不依賴外部圖檔。
// 分兩層：
//   drawTerrainBase  —— 靜態底圖（草地紋理、岩石、冰面…），由 renderer 快取到離屏畫布
//   drawTerrainAnim  —— 每幀疊加的動態效果（水波、霧氣流動、能量站脈動、障礙物裂痕）
// 只讀取 TileState，不改動核心狀態。

import type { Dir, Pos } from '../core/grid';
import type { TileState } from '../core/state';
import { isWater } from '../core/terrain/terrain';

// ── 決定性雜訊：同一格每次重畫都長得一樣 ─────────────

export function hash2(x: number, y: number, salt = 0): number {
  let h = (x * 374761393 + y * 668265263 + salt * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function rng(x: number, y: number) {
  let i = 0;
  return () => hash2(x, y, ++i);
}

function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const r = clamp(((n >> 16) & 255) + amt);
  const g = clamp(((n >> 8) & 255) + amt);
  const b = clamp((n & 255) + amt);
  return `rgb(${r},${g},${b})`;
}

/** 地形代表色（圖例縮圖失敗時的後備色、小地圖等用途） */
export const TERRAIN_BASE_COLORS: Record<string, string> = {
  plain: '#5a8a46',
  obstacle: '#7a7468',
  rubble: '#7a6648',
  water: '#2a6a9a',
  ice: '#bfe6f2',
  snow: '#e6edf2',
  fog: '#7d8790',
  station: '#5e6670',
  concrete: '#4d5153',
  brickWall: '#6e3f2e',
  sewage: '#3e4c1c',
  pipe: '#8a9a9c',
  fence: '#7c868b',
  bridge: '#8a643a',
};

type NeighborFn = (dx: number, dy: number) => TileState | undefined;

/** 城牆石色依堡壘陣營微調（不引用 unitArt，避免地形層依賴棋子層） */
const WALL_TINT: Record<string, string> = { A: 'rgba(110,170,255,0.22)', B: 'rgba(255,120,100,0.22)' };

/** 高度：城牆畫成石磚；其餘高地提亮，朝較低鄰格的邊畫出崖壁陰影 */
function elevation(ctx: CanvasRenderingContext2D, tile: TileState, ts: number, px: number, py: number, nb: NeighborFn): void {
  const h = tile.height ?? 0;
  if (h === 0) return;
  if (tile.fortress?.wall) {
    ctx.fillStyle = '#d8d0b8';
    ctx.fillRect(px, py, ts, ts);
    ctx.fillStyle = WALL_TINT[tile.fortress.owner] ?? 'transparent';
    ctx.fillRect(px, py, ts, ts);
    ctx.strokeStyle = 'rgba(80,70,50,0.5)';
    ctx.lineWidth = 1;
    const rows = 3;
    for (let r = 0; r < rows; r++) {
      const y0 = py + (r * ts) / rows;
      ctx.beginPath();
      ctx.moveTo(px, y0);
      ctx.lineTo(px + ts, y0);
      // 磚縫左右錯開
      const off = r % 2 === 0 ? ts / 4 : (ts * 3) / 4;
      ctx.moveTo(px + off, y0);
      ctx.lineTo(px + off, y0 + ts / rows);
      ctx.stroke();
    }
  } else {
    ctx.fillStyle = `rgba(255,244,210,${0.1 * h})`;
    ctx.fillRect(px, py, ts, ts);
  }
  // 崖壁：鄰格較低的那一側加深色邊，越高越厚
  const edge = Math.max(2, ts * 0.06) * h;
  ctx.fillStyle = 'rgba(40,30,10,0.35)';
  const lower = (dx: number, dy: number) => {
    const n = nb(dx, dy);
    return !!n && (n.height ?? 0) < h;
  };
  if (lower(0, 1)) ctx.fillRect(px, py + ts - edge, ts, edge);
  if (lower(1, 0)) ctx.fillRect(px + ts - edge / 2, py, edge / 2, ts);
  if (lower(-1, 0)) ctx.fillRect(px, py, edge / 2, ts);
  if (lower(0, -1)) {
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(px, py, ts, 2);
  }
}

// ── 各地形底圖 ────────────────────────────────────

function grass(ctx: CanvasRenderingContext2D, x: number, y: number, ts: number, px: number, py: number) {
  const r = rng(x, y);
  const checker = (x + y) % 2 === 0 ? 4 : -2;
  const base = shade('#557f40', checker + (r() - 0.5) * 10);
  ctx.fillStyle = base;
  ctx.fillRect(px, py, ts, ts);
  // 斑駁色塊
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = r() > 0.5 ? 'rgba(120,170,80,0.18)' : 'rgba(40,70,30,0.16)';
    ctx.beginPath();
    ctx.ellipse(px + r() * ts, py + r() * ts, ts * (0.12 + r() * 0.18), ts * (0.08 + r() * 0.12), r() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  // 草葉
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(1, ts / 40);
  for (let i = 0; i < 7; i++) {
    const gx = px + 4 + r() * (ts - 8);
    const gy = py + 6 + r() * (ts - 8);
    const h = ts * (0.06 + r() * 0.06);
    ctx.strokeStyle = r() > 0.5 ? 'rgba(150,200,100,0.55)' : 'rgba(35,65,28,0.5)';
    ctx.beginPath();
    ctx.moveTo(gx, gy);
    ctx.lineTo(gx - h * 0.4, gy - h);
    ctx.moveTo(gx, gy);
    ctx.lineTo(gx + h * 0.3, gy - h * 0.9);
    ctx.stroke();
  }
  // 偶爾一朵小花
  if (r() > 0.72) {
    const fx = px + 6 + r() * (ts - 12);
    const fy = py + 6 + r() * (ts - 12);
    ctx.fillStyle = ['#f4e27a', '#f2f2f2', '#e8a0c8'][Math.floor(r() * 3)];
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      ctx.beginPath();
      ctx.arc(fx + Math.cos(a) * 1.6, fy + Math.sin(a) * 1.6, 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#c98a2a';
    ctx.beginPath();
    ctx.arc(fx, fy, 1, 0, Math.PI * 2);
    ctx.fill();
  }
}

function rock(ctx: CanvasRenderingContext2D, x: number, y: number, ts: number, px: number, py: number) {
  const r = rng(x, y + 991);
  const cx = px + ts / 2 + (r() - 0.5) * ts * 0.06;
  const cy = py + ts / 2 + ts * 0.04;
  // 投影
  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.beginPath();
  ctx.ellipse(cx + ts * 0.05, cy + ts * 0.26, ts * 0.4, ts * 0.13, 0, 0, Math.PI * 2);
  ctx.fill();
  // 岩塊輪廓
  const pts: Pos[] = [];
  const n = 9;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    const rad = ts * (0.36 + r() * 0.08) * (Math.sin(a) > 0 ? 0.82 : 1);
    pts.push({ x: cx + Math.cos(a) * rad, y: cy + Math.sin(a) * rad * 0.92 - ts * 0.04 });
  }
  const g = ctx.createLinearGradient(px, py, px + ts, py + ts);
  g.addColorStop(0, '#a49e90');
  g.addColorStop(0.55, '#7a7468');
  g.addColorStop(1, '#4e4a42');
  ctx.fillStyle = g;
  ctx.beginPath();
  pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#3a372f';
  ctx.lineWidth = Math.max(1, ts / 32);
  ctx.stroke();
  // 稜面高光與暗面
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.beginPath();
  ctx.moveTo(pts[7].x, pts[7].y);
  ctx.lineTo(pts[8].x, pts[8].y);
  ctx.lineTo(pts[0].x, pts[0].y);
  ctx.lineTo(cx - ts * 0.04, cy - ts * 0.06);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.beginPath();
  ctx.moveTo(pts[2].x, pts[2].y);
  ctx.lineTo(pts[3].x, pts[3].y);
  ctx.lineTo(pts[4].x, pts[4].y);
  ctx.lineTo(cx + ts * 0.02, cy);
  ctx.closePath();
  ctx.fill();
  // 苔蘚
  ctx.fillStyle = 'rgba(110,150,70,0.55)';
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(cx + (r() - 0.6) * ts * 0.35, cy - ts * 0.2 + r() * ts * 0.08, ts * (0.03 + r() * 0.03), 0, Math.PI * 2);
    ctx.fill();
  }
}

function rubble(ctx: CanvasRenderingContext2D, x: number, y: number, ts: number, px: number, py: number) {
  const r = rng(x, y + 313);
  ctx.fillStyle = shade('#6e5c42', (r() - 0.5) * 10);
  ctx.fillRect(px, py, ts, ts);
  // 泥土斑
  for (let i = 0; i < 5; i++) {
    ctx.fillStyle = r() > 0.5 ? 'rgba(150,125,90,0.25)' : 'rgba(50,38,25,0.25)';
    ctx.beginPath();
    ctx.ellipse(px + r() * ts, py + r() * ts, ts * 0.15, ts * 0.09, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  // 碎石
  for (let i = 0; i < 9; i++) {
    const sx = px + 4 + r() * (ts - 8);
    const sy = py + 4 + r() * (ts - 8);
    const s = ts * (0.04 + r() * 0.07);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(sx + 1, sy + s * 0.6, s, s * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = shade('#8a8478', (r() - 0.5) * 40);
    ctx.beginPath();
    ctx.moveTo(sx - s, sy);
    ctx.lineTo(sx - s * 0.3, sy - s * 0.8);
    ctx.lineTo(sx + s * 0.8, sy - s * 0.5);
    ctx.lineTo(sx + s, sy + s * 0.3);
    ctx.lineTo(sx, sy + s * 0.6);
    ctx.closePath();
    ctx.fill();
  }
}

function water(ctx: CanvasRenderingContext2D, x: number, y: number, ts: number, px: number, py: number, nb: NeighborFn) {
  const g = ctx.createLinearGradient(px, py, px, py + ts);
  g.addColorStop(0, '#2d75a8');
  g.addColorStop(1, '#1f5a88');
  ctx.fillStyle = g;
  ctx.fillRect(px, py, ts, ts);
  const r = rng(x, y + 77);
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = 'rgba(20,50,90,0.25)';
    ctx.beginPath();
    ctx.ellipse(px + r() * ts, py + r() * ts, ts * 0.2, ts * 0.1, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // 岸邊：與非水格相鄰的邊畫沙岸與浪花
  const edges: [number, number, (w: number) => void][] = [
    [0, -1, (w) => ctx.fillRect(px, py, ts, w)],
    [0, 1, (w) => ctx.fillRect(px, py + ts - w, ts, w)],
    [-1, 0, (w) => ctx.fillRect(px, py, w, ts)],
    [1, 0, (w) => ctx.fillRect(px + ts - w, py, w, ts)],
  ];
  for (const [dx, dy, fill] of edges) {
    const n = nb(dx, dy);
    if (!n || isWater(n)) continue;
    ctx.fillStyle = 'rgba(120,180,215,0.45)';
    fill(Math.max(4, ts * 0.14));
    ctx.fillStyle = 'rgba(200,180,120,0.9)';
    fill(Math.max(2, ts * 0.05));
  }
}

function ice(ctx: CanvasRenderingContext2D, x: number, y: number, ts: number, px: number, py: number) {
  const g = ctx.createLinearGradient(px, py, px + ts, py + ts);
  g.addColorStop(0, '#e2f6fc');
  g.addColorStop(0.5, '#b4e0ef');
  g.addColorStop(1, '#8fc7de');
  ctx.fillStyle = g;
  ctx.fillRect(px, py, ts, ts);
  // 反光斜線
  ctx.save();
  ctx.beginPath();
  ctx.rect(px, py, ts, ts);
  ctx.clip();
  ctx.strokeStyle = 'rgba(255,255,255,0.65)';
  ctx.lineWidth = ts * 0.06;
  ctx.beginPath();
  ctx.moveTo(px + ts * 0.1, py + ts * 0.55);
  ctx.lineTo(px + ts * 0.55, py + ts * 0.1);
  ctx.stroke();
  ctx.lineWidth = ts * 0.025;
  ctx.beginPath();
  ctx.moveTo(px + ts * 0.3, py + ts * 0.72);
  ctx.lineTo(px + ts * 0.72, py + ts * 0.3);
  ctx.stroke();
  ctx.restore();
  // 冰裂紋
  const r = rng(x, y + 555);
  ctx.strokeStyle = 'rgba(70,130,160,0.45)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  let cx = px + ts * (0.3 + r() * 0.4);
  let cy = py + ts * (0.3 + r() * 0.4);
  ctx.moveTo(cx, cy);
  for (let i = 0; i < 4; i++) {
    cx += (r() - 0.5) * ts * 0.4;
    cy += (r() - 0.5) * ts * 0.4;
    ctx.lineTo(cx, cy);
  }
  ctx.stroke();
}

function snow(ctx: CanvasRenderingContext2D, x: number, y: number, ts: number, px: number, py: number, level: number) {
  // 底下透出的草地（積雪越淺越明顯）
  grass(ctx, x, y, ts, px, py);
  const r = rng(x, y + 4242);
  const coverage = [0.3, 0.62, 0.84, 0.96][level] ?? 0.62;
  ctx.fillStyle = `rgba(236,242,247,${coverage})`;
  ctx.fillRect(px, py, ts, ts);
  // 雪堆：底部藍灰陰影＋頂部亮面，形成柔和起伏
  for (let i = 0; i < (level === 0 ? 0 : 1 + level); i++) {
    const sx = px + ts * 0.15 + r() * ts * 0.7;
    const sy = py + ts * 0.2 + r() * ts * 0.65;
    const w = ts * (0.18 + r() * 0.14);
    const h = w * 0.45;
    ctx.fillStyle = 'rgba(150,172,200,0.35)';
    ctx.beginPath();
    ctx.ellipse(sx + 1, sy + h * 0.4, w, h, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(252,254,255,0.9)';
    ctx.beginPath();
    ctx.ellipse(sx, sy, w * 0.92, h * 0.85, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // 藍色陰影點
  ctx.fillStyle = 'rgba(150,175,205,0.35)';
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.arc(px + r() * ts, py + r() * ts, 1 + r() * 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function station(ctx: CanvasRenderingContext2D, x: number, y: number, ts: number, px: number, py: number) {
  grass(ctx, x, y, ts, px, py);
  const cx = px + ts / 2;
  const cy = py + ts / 2;
  // 石砌八角平台
  const rad = ts * 0.42;
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const fn = i === 0 ? 'moveTo' : 'lineTo';
    ctx[fn](cx + Math.cos(a) * rad + 1.5, cy + Math.sin(a) * rad * 0.9 + 2.5);
  }
  ctx.closePath();
  ctx.fill();
  const g = ctx.createLinearGradient(px, py, px, py + ts);
  g.addColorStop(0, '#8b929c');
  g.addColorStop(1, '#5a616b');
  ctx.fillStyle = g;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const fn = i === 0 ? 'moveTo' : 'lineTo';
    ctx[fn](cx + Math.cos(a) * rad, cy + Math.sin(a) * rad * 0.9);
  }
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#3d434b';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // 符文刻痕
  ctx.strokeStyle = 'rgba(40,45,52,0.6)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, ts * 0.27, 0, Math.PI * 2);
  ctx.stroke();
}

function fogBase(ctx: CanvasRenderingContext2D, x: number, y: number, ts: number, px: number, py: number) {
  grass(ctx, x, y, ts, px, py);
  ctx.fillStyle = 'rgba(150,160,172,0.5)';
  ctx.fillRect(px, py, ts, ts);
}

/** 靜態底圖。nb(dx,dy) 取鄰格（出界回傳 undefined），供岸線等接縫判定 */
export function drawTerrainBase(
  ctx: CanvasRenderingContext2D,
  tile: TileState,
  x: number,
  y: number,
  ts: number,
  px: number,
  py: number,
  nb: NeighborFn,
): void {
  switch (tile.terrainId) {
    case 'obstacle':
      grass(ctx, x, y, ts, px, py);
      rock(ctx, x, y, ts, px, py);
      break;
    case 'rubble':
      rubble(ctx, x, y, ts, px, py);
      break;
    case 'water':
      water(ctx, x, y, ts, px, py, nb);
      break;
    case 'ice':
      ice(ctx, x, y, ts, px, py);
      break;
    case 'snow':
      snow(ctx, x, y, ts, px, py, tile.snowLevel ?? 1);
      break;
    case 'fog':
      fogBase(ctx, x, y, ts, px, py);
      break;
    case 'station':
      station(ctx, x, y, ts, px, py);
      break;
    case 'concrete':
      concrete(ctx, x, y, ts, px, py);
      break;
    case 'fence':
      // 遊戲畫面裡柵欄另外依鏡頭角度立起來畫；這裡只有圖例縮圖會用到
      concrete(ctx, x, y, ts, px, py);
      fenceIcon(ctx, ts, px, py);
      break;
    case 'brickWall':
      brickWall(ctx, x, y, ts, px, py, nb);
      break;
    case 'sewage':
      sewage(ctx, x, y, ts, px, py, nb);
      break;
    case 'bridge':
      bridge(ctx, x, y, ts, px, py, nb);
      break;
    default:
      grass(ctx, x, y, ts, px, py);
  }
  elevation(ctx, tile, ts, px, py, nb);
  // 棋盤格的淡淡斜角，讓每格像一塊地磚
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.fillRect(px, py, ts, 1);
  ctx.fillRect(px, py, 1, ts);
  ctx.fillStyle = 'rgba(0,0,0,0.14)';
  ctx.fillRect(px, py + ts - 1, ts, 1);
  ctx.fillRect(px + ts - 1, py, 1, ts);
}

// ── 下水道 ────────────────────────────────────────

/** 水泥走道：潮濕發黑的舊石板，接縫長青苔、地上有積水，偶爾一個排水孔鐵蓋 */
function concrete(ctx: CanvasRenderingContext2D, x: number, y: number, ts: number, px: number, py: number) {
  const r = rng(x, y + 311);
  ctx.fillStyle = shade('#4d5153', (r() - 0.5) * 12);
  ctx.fillRect(px, py, ts, ts);
  // 每格切成兩塊石板，方向依格子交錯；每塊深淺不同
  const split = (x + y) % 2 === 0;
  ctx.fillStyle = `rgba(0,0,0,${0.05 + r() * 0.08})`;
  if (split) ctx.fillRect(px, py + ts * 0.5, ts, ts * 0.5);
  else ctx.fillRect(px + ts * 0.5, py, ts * 0.5, ts);
  ctx.strokeStyle = 'rgba(20,24,18,0.6)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  if (split) {
    ctx.moveTo(px, py + ts * 0.5);
    ctx.lineTo(px + ts, py + ts * 0.5);
  } else {
    ctx.moveTo(px + ts * 0.5, py);
    ctx.lineTo(px + ts * 0.5, py + ts);
  }
  ctx.stroke();
  // 接縫裡的青苔
  ctx.fillStyle = 'rgba(70,96,40,0.45)';
  for (let i = 0; i < 3; i++) {
    const t = r();
    if (split) ctx.fillRect(px + t * ts, py + ts * 0.5 - 1, ts * 0.12, 2.5);
    else ctx.fillRect(px + ts * 0.5 - 1, py + t * ts, 2.5, ts * 0.12);
  }
  // 積水：淡淡的深色水窪加一點反光
  if (r() < 0.3) {
    const wx = px + ts * (0.25 + r() * 0.5);
    const wy = py + ts * (0.25 + r() * 0.5);
    const rx = ts * (0.1 + r() * 0.1);
    const ry = rx * (0.45 + r() * 0.25);
    const rot = r() * Math.PI;
    ctx.fillStyle = 'rgba(20,28,26,0.28)';
    ctx.beginPath();
    ctx.ellipse(wx, wy, rx, ry, rot, 0, Math.PI * 2);
    ctx.ellipse(wx + rx * 0.7, wy + ry * 0.4, rx * 0.55, ry * 0.6, rot, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(190,210,200,0.12)';
    ctx.fillRect(wx - rx * 0.4, wy - ry * 0.2, rx * 0.5, 1.2);
  }
  // 排水孔鐵蓋
  if (hash2(x, y, 919) < 0.07) {
    const gx = px + ts * 0.3;
    const gy = py + ts * 0.3;
    const gs = ts * 0.4;
    ctx.fillStyle = '#25282a';
    ctx.fillRect(gx, gy, gs, gs);
    ctx.fillStyle = '#5a5248';
    for (let i = 0; i < 5; i++) ctx.fillRect(gx + 2 + i * ((gs - 4) / 5), gy + 2, (gs - 4) / 5 - 2, gs - 4);
    ctx.strokeStyle = '#6e6458';
    ctx.lineWidth = 1;
    ctx.strokeRect(gx + 0.5, gy + 0.5, gs - 1, gs - 1);
  }
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = r() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.18)';
    ctx.fillRect(px + r() * ts, py + r() * ts, 1.5, 1.5);
  }
}

/** 圖例縮圖用的俯視鐵絲網 */
function fenceIcon(ctx: CanvasRenderingContext2D, ts: number, px: number, py: number) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(px, py + ts * 0.3, ts, ts * 0.4);
  ctx.clip();
  ctx.strokeStyle = 'rgba(190,200,204,0.8)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let k = -ts; k < ts; k += ts / 6) {
    ctx.moveTo(px + k, py + ts * 0.3);
    ctx.lineTo(px + k + ts * 0.4, py + ts * 0.7);
    ctx.moveTo(px + k + ts * 0.4, py + ts * 0.3);
    ctx.lineTo(px + k, py + ts * 0.7);
  }
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = '#5f676b';
  ctx.fillRect(px, py + ts * 0.28, ts, 2);
  ctx.fillRect(px, py + ts * 0.7, ts, 2);
}

/** 磚牆：深紅褐磚塊交錯排列，朝走道的一面帶青苔 */
function brickWall(ctx: CanvasRenderingContext2D, x: number, y: number, ts: number, px: number, py: number, nb: NeighborFn) {
  ctx.fillStyle = '#2e2522';
  ctx.fillRect(px, py, ts, ts);
  const rows = 4;
  const bh = ts / rows;
  const r = rng(x, y + 523);
  for (let row = 0; row < rows; row++) {
    const offset = (row + y) % 2 === 0 ? 0 : ts / 4;
    for (let bx = -ts / 4 + offset; bx < ts; bx += ts / 2) {
      const l = Math.max(px, px + bx + 1);
      const rgt = Math.min(px + ts, px + bx + ts / 2 - 1);
      if (rgt <= l) continue;
      ctx.fillStyle = shade('#7a3f30', (r() - 0.5) * 30);
      ctx.fillRect(l, py + row * bh + 1, rgt - l, bh - 2);
      ctx.fillStyle = 'rgba(255,220,200,0.08)';
      ctx.fillRect(l, py + row * bh + 1, rgt - l, 1);
    }
  }
  // 朝走道（非牆）的邊：青苔與水漬往下滴
  const below = nb(0, 1);
  if (below && below.terrainId !== 'brickWall') {
    ctx.fillStyle = 'rgba(70,110,50,0.55)';
    for (let i = 0; i < 4; i++) {
      const dx = r() * ts;
      ctx.fillRect(px + dx, py + ts * (0.7 + r() * 0.1), Math.max(2, ts * 0.06), ts * (0.15 + r() * 0.15));
    }
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(px, py + ts - 3, ts, 3);
  }
}

/** 汙水：混濁發綠、帶一點螢光的水面，漂著浮渣；靠岸的邊是一道水泥護岸 */
function sewage(ctx: CanvasRenderingContext2D, x: number, y: number, ts: number, px: number, py: number, nb: NeighborFn) {
  const g = ctx.createLinearGradient(px, py, px + ts, py + ts);
  g.addColorStop(0, '#3e4c1c');
  g.addColorStop(1, '#2c3613');
  ctx.fillStyle = g;
  ctx.fillRect(px, py, ts, ts);
  const r = rng(x, y + 91);
  // 水面下透出來的螢光綠
  for (let i = 0; i < 2; i++) {
    const cx = px + r() * ts;
    const cy = py + r() * ts;
    const rad = ts * (0.25 + r() * 0.2);
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
    glow.addColorStop(0, 'rgba(120,170,40,0.2)');
    glow.addColorStop(1, 'rgba(140,190,40,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(px, py, ts, ts);
  }
  // 浮渣
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = `rgba(${150 + r() * 40},${150 + r() * 30},90,0.35)`;
    ctx.beginPath();
    ctx.ellipse(px + r() * ts, py + r() * ts, ts * (0.04 + r() * 0.1), ts * (0.03 + r() * 0.04), r() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  // 護岸：靠岸那一邊是一條淺色水泥邊，內側落下陰影
  for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]] as const) {
    const n = nb(dx, dy);
    if (!n || isWater(n) || n.terrainId === 'bridge') continue;
    const w = Math.max(4, ts * 0.11);
    const sh = Math.max(3, ts * 0.07);
    const band = (ox: number, oy: number, bw: number, bh: number, color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(ox, oy, bw, bh);
    };
    if (dy === -1) { band(px, py + w, ts, sh, 'rgba(10,14,6,0.5)'); band(px, py, ts, w, '#6d6f68'); band(px, py + w - 1.5, ts, 1.5, '#3c3e39'); }
    if (dy === 1) { band(px, py + ts - w - sh, ts, sh, 'rgba(10,14,6,0.3)'); band(px, py + ts - w, ts, w, '#5e605a'); band(px, py + ts - w, ts, 1.5, '#8a8c84'); }
    if (dx === -1) { band(px + w, py, sh, ts, 'rgba(10,14,6,0.45)'); band(px, py, w, ts, '#686a63'); band(px + w - 1.5, py, 1.5, ts, '#3c3e39'); }
    if (dx === 1) { band(px + ts - w - sh, py, sh, ts, 'rgba(10,14,6,0.3)'); band(px + ts - w, py, w, ts, '#5e605a'); band(px + ts - w, py, 1.5, ts, '#8a8c84'); }
  }
}

/** 木橋橋面在格子裡的範圍（格邊長比例）：alongX＝沿東西向；並排的木橋會把兩側接成一座寬橋 */
export interface BridgeDeck {
  alongX: boolean;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

const BRIDGE_HALF = 0.3;

function bridgeAlongX(nb: NeighborFn): boolean {
  const walkable = (dx: number, dy: number) => {
    const n = nb(dx, dy);
    return !!n && !isWater(n) && n.terrainId !== 'brickWall';
  };
  return walkable(-1, 0) || walkable(1, 0) || !(walkable(0, -1) || walkable(0, 1));
}

/** 橋面範圍：順著走向伸到格邊；側邊緊鄰同方向的木橋就伸到格邊和它接起來 */
export function bridgeDeck(nb: NeighborFn): BridgeDeck {
  const alongX = bridgeAlongX(nb);
  const merged = (dx: number, dy: number) => {
    const n = nb(dx, dy);
    return n?.terrainId === 'bridge' && bridgeAlongX((ex, ey) => nb(dx + ex, dy + ey)) === alongX;
  };
  const lo = 0.5 - BRIDGE_HALF;
  const hi = 0.5 + BRIDGE_HALF;
  return alongX
    ? { alongX, x0: 0, x1: 1, y0: merged(0, -1) ? 0 : lo, y1: merged(0, 1) ? 1 : hi }
    : { alongX, x0: merged(-1, 0) ? 0 : lo, x1: merged(1, 0) ? 1 : hi, y0: 0, y1: 1 };
}

/** 木橋底下的水：旁邊有清水就是清水（野外），否則是汙水（下水道） */
export function bridgeWater(nb: NeighborFn): 'water' | 'sewage' {
  return [nb(-1, 0), nb(1, 0), nb(0, -1), nb(0, 1)].some((n) => n?.terrainId === 'water') ? 'water' : 'sewage';
}

/**
 * 平面的木橋（地圖縮圖用）：周圍那種水（下水道是汙水，野外是清水）、影子、橋面。
 * 戰場上的渲染層只取水與影子鋪地面，橋面另外抬高一點貼上，影子才會從橋面底下露出來
 */
function bridge(ctx: CanvasRenderingContext2D, x: number, y: number, ts: number, px: number, py: number, nb: NeighborFn) {
  if (bridgeWater(nb) === 'water') water(ctx, x, y, ts, px, py, () => ({ terrainId: 'water' }));
  else sewage(ctx, x, y, ts, px, py, () => ({ terrainId: 'sewage' }));
  const d = bridgeDeck(nb);
  bridgeShadow(ctx, d, px, py, ts);
  drawBridgeBoards(ctx, x, y, ts, px, py, d);
}

/** 橋面投在水上的影子；和並排的木橋接起來的那側不往外畫，否則會壓在隔壁的影子上變成一條暗線 */
export function bridgeShadow(ctx: CanvasRenderingContext2D, d: BridgeDeck, px: number, py: number, ts: number): void {
  const pad = ts * 0.05;
  const x0 = px + d.x0 * ts - (d.x0 > 0 ? pad : 0);
  const x1 = px + d.x1 * ts + (d.x1 < 1 ? pad : 0);
  const y0 = py + d.y0 * ts - (d.y0 > 0 ? pad : 0);
  const y1 = py + d.y1 * ts + (d.y1 < 1 ? pad : 0);
  ctx.fillStyle = 'rgba(0,0,0,0.38)';
  ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
}

/** 程式繪製的木橋橋面（橫向木板加兩側縱樑），(px, py) 為格子左上角 */
export function drawBridgeBoards(ctx: CanvasRenderingContext2D, x: number, y: number, ts: number, px: number, py: number, d: BridgeDeck): void {
  const r = rng(x, y + 707);
  const X0 = px + d.x0 * ts;
  const Y0 = py + d.y0 * ts;
  const W = (d.x1 - d.x0) * ts;
  const H = (d.y1 - d.y0) * ts;
  // 一片片橫向木板（垂直於走向），深淺不一，板縫是深色
  ctx.fillStyle = '#3e2a16';
  ctx.fillRect(X0, Y0, W, H);
  const boards = 5;
  const len = d.alongX ? W : H;
  const step = len / boards;
  for (let i = 0; i < boards; i++) {
    ctx.fillStyle = shade('#8a6338', (r() - 0.5) * 30);
    if (d.alongX) ctx.fillRect(X0 + i * step + 0.8, Y0, step - 1.6, H);
    else ctx.fillRect(X0, Y0 + i * step + 0.8, W, step - 1.6);
    ctx.fillStyle = 'rgba(255,230,190,0.12)';
    if (d.alongX) ctx.fillRect(X0 + i * step + 0.8, Y0, 1.2, H);
    else ctx.fillRect(X0, Y0 + i * step + 0.8, W, 1.2);
    // 釘子
    ctx.fillStyle = 'rgba(30,24,18,0.7)';
    for (const f of [0.18, 0.82]) {
      if (d.alongX) ctx.fillRect(X0 + (i + 0.5) * step - 0.8, Y0 + H * f - 0.8, 1.6, 1.6);
      else ctx.fillRect(X0 + W * f - 0.8, Y0 + (i + 0.5) * step - 0.8, 1.6, 1.6);
    }
  }
  // 沒接上別座橋的兩側壓一根縱樑
  const beam = Math.max(2.5, ts * 0.06);
  ctx.fillStyle = '#5a3c1e';
  if (d.alongX) {
    if (d.y0 > 0) ctx.fillRect(X0, Y0, W, beam);
    if (d.y1 < 1) ctx.fillRect(X0, Y0 + H - beam, W, beam);
  } else {
    if (d.x0 > 0) ctx.fillRect(X0, Y0, beam, H);
    if (d.x1 < 1) ctx.fillRect(X0 + W - beam, Y0, beam, H);
  }
}

// ── 動態疊加層 ────────────────────────────────────

const DIR_ANGLE: Record<Dir, number> = { E: 0, S: Math.PI / 2, W: Math.PI, N: -Math.PI / 2 };

function chevrons(ctx: CanvasRenderingContext2D, px: number, py: number, ts: number, dir: Dir, t: number, color: string, count: number) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(px, py, ts, ts);
  ctx.clip();
  ctx.translate(px + ts / 2, py + ts / 2);
  ctx.rotate(DIR_ANGLE[dir]);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, ts / 22);
  ctx.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const off = ((t * 0.6 + i / count) % 1) * ts - ts / 2;
    const alpha = Math.sin(((off + ts / 2) / ts) * Math.PI);
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(off - ts * 0.08, -ts * 0.12);
    ctx.lineTo(off + ts * 0.04, 0);
    ctx.lineTo(off - ts * 0.08, ts * 0.12);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * 能量補充站的浮空水晶（U 座標，正面朝向鏡頭）：footY＝格子頂面中心，h＝水晶高度，
 * bob＝上下浮動（-1～1，冷卻中給 0）。冷卻中是灰色
 */
export function drawStationCrystal(ctx: CanvasRenderingContext2D, cx: number, footY: number, h: number, ready: boolean, bob: number): void {
  const w = h * 0.32;
  const bottom = footY - h * 0.3 + bob * h * 0.08;
  const top = bottom - h;
  const belt = top + h * 0.38;
  const cg = ctx.createLinearGradient(cx - w, top, cx + w, bottom);
  if (ready) {
    cg.addColorStop(0, '#e8fdff');
    cg.addColorStop(0.5, '#5fd6f5');
    cg.addColorStop(1, '#1a7fb0');
  } else {
    cg.addColorStop(0, '#9aa3ad');
    cg.addColorStop(1, '#4f5760');
  }
  ctx.fillStyle = cg;
  ctx.beginPath();
  ctx.moveTo(cx, top);
  ctx.lineTo(cx + w, belt);
  ctx.lineTo(cx, bottom);
  ctx.lineTo(cx - w, belt);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = ready ? 'rgba(220,250,255,0.9)' : 'rgba(60,66,74,0.9)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.beginPath();
  ctx.moveTo(cx, top);
  ctx.lineTo(cx - w, belt);
  ctx.lineTo(cx - w * 0.2, belt);
  ctx.closePath();
  ctx.fill();
}

/** 能量補充站的冷卻倒數徽章（格子右上角）：要讀的數字，兩種風格都用清楚的字，不做像素化 */
export function stationCooldownBadge(ctx: CanvasRenderingContext2D, px: number, py: number, ts: number, rounds: number): void {
  const bx = px + ts - ts * 0.17;
  const by = py + ts * 0.17;
  ctx.fillStyle = 'rgba(20,24,30,0.85)';
  ctx.beginPath();
  ctx.arc(bx, by, ts * 0.13, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#9fdcf0';
  ctx.font = `bold ${Math.floor(ts * 0.18)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(rounds), bx, by + 0.5);
}

/** 每幀疊加。t = 秒 */
export function drawTerrainAnim(
  ctx: CanvasRenderingContext2D,
  tile: TileState,
  x: number,
  y: number,
  ts: number,
  px: number,
  py: number,
  t: number,
  /** 有效風級（含阻擋衰減）；未提供時用地圖基礎風級 */
  windLevel?: number,
): void {
  switch (tile.terrainId) {
    case 'water': {
      ctx.save();
      ctx.beginPath();
      ctx.rect(px, py, ts, ts);
      ctx.clip();
      ctx.strokeStyle = 'rgba(190,225,255,0.35)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 3; i++) {
        const phase = hash2(x, y, i + 10) * Math.PI * 2;
        const wy = py + ts * (0.25 + i * 0.25);
        const wx = px + ((t * 8 + hash2(x, y, i) * ts) % (ts * 1.4)) - ts * 0.2;
        ctx.globalAlpha = 0.5 + 0.5 * Math.sin(t * 2 + phase);
        ctx.beginPath();
        ctx.moveTo(wx - ts * 0.15, wy);
        ctx.quadraticCurveTo(wx, wy - ts * 0.06, wx + ts * 0.15, wy);
        ctx.stroke();
      }
      ctx.restore();
      if (tile.flow) chevrons(ctx, px, py, ts, tile.flow.dir, t, 'rgba(220,240,255,0.7)', 2);
      break;
    }
    case 'sewage': {
      // 慢慢冒上來的氣泡
      for (let i = 0; i < 2; i++) {
        const ph = (t * 0.4 + hash2(x, y, i + 50)) % 1;
        ctx.globalAlpha = Math.sin(ph * Math.PI) * 0.7;
        ctx.strokeStyle = 'rgba(200,210,140,0.9)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(px + ts * (0.2 + hash2(x, y, i + 60) * 0.6), py + ts * (0.2 + hash2(x, y, i + 70) * 0.6), ts * 0.03 + ph * ts * 0.05, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      if (tile.flow) chevrons(ctx, px, py, ts, tile.flow.dir, t, 'rgba(220,230,170,0.6)', 2);
      break;
    }
    case 'fog': {
      ctx.save();
      ctx.beginPath();
      ctx.rect(px, py, ts, ts);
      ctx.clip();
      for (let i = 0; i < 4; i++) {
        const ph = hash2(x, y, i + 30) * Math.PI * 2;
        const fx = px + ts * 0.5 + Math.sin(t * 0.35 + ph) * ts * 0.35;
        const fy = py + ts * (0.2 + i * 0.22) + Math.cos(t * 0.25 + ph) * ts * 0.08;
        const r = ts * (0.28 + hash2(x, y, i + 40) * 0.18);
        const g = ctx.createRadialGradient(fx, fy, 0, fx, fy, r);
        g.addColorStop(0, 'rgba(225,230,238,0.55)');
        g.addColorStop(1, 'rgba(225,230,238,0)');
        ctx.fillStyle = g;
        ctx.fillRect(px, py, ts, ts);
      }
      ctx.restore();
      break;
    }
    case 'station': {
      const cx = px + ts / 2;
      const cy = py + ts / 2;
      const ready = !tile.stationCooldown;
      const pulse = 0.5 + 0.5 * Math.sin(t * 3 + x + y);
      if (ready) {
        const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, ts * 0.45);
        glow.addColorStop(0, `rgba(110,230,255,${0.35 + pulse * 0.25})`);
        glow.addColorStop(1, 'rgba(110,230,255,0)');
        ctx.fillStyle = glow;
        ctx.fillRect(px, py, ts, ts);
      }
      // 浮空水晶投在地上的影子；水晶本身由 drawStationCrystal 正面立著畫
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath();
      ctx.ellipse(cx, cy, ts * 0.12, ts * 0.08, 0, 0, Math.PI * 2);
      ctx.fill();
      if (tile.stationCooldown) stationCooldownBadge(ctx, px, py, ts, tile.stationCooldown);
      break;
    }
  }
  if (tile.wind) windStreaks(ctx, x, y, px, py, ts, tile.wind.dir, windLevel ?? tile.wind.level, t);
}

/**
 * 風：沿風向流動的氣流線。條數與速度隨有效風級增加；強風(3–4)更白更快，
 * 0 級（被擋到無風）只留下淡淡的方向記號。相位以全域座標計算，相鄰格的氣流可以接上。
 */
function windStreaks(ctx: CanvasRenderingContext2D, x: number, y: number, px: number, py: number, ts: number, dir: Dir, level: number, t: number) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(px, py, ts, ts);
  ctx.clip();
  ctx.translate(px + ts / 2, py + ts / 2);
  ctx.rotate(DIR_ANGLE[dir]);
  // 旋轉後「沿風向」= +x。tileStart = 此格在全域「沿風向座標」上的起點，
  // 同一列（同 across）的格子共用相位，氣流線可以跨格連續。
  const tileStart = (dir === 'E' ? x : dir === 'W' ? -(x + 1) : dir === 'S' ? y : -(y + 1)) * ts;
  const across = dir === 'E' || dir === 'W' ? y : x;
  if (level <= 0) {
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-ts * 0.1, -ts * 0.08);
    ctx.lineTo(ts * 0.02, 0);
    ctx.lineTo(-ts * 0.1, ts * 0.08);
    ctx.stroke();
    ctx.restore();
    return;
  }
  const strong = level >= 3;
  const speed = (0.5 + level * 0.35) * ts;
  const lanes = level + 1;
  ctx.lineCap = 'round';
  for (let i = 0; i < lanes; i++) {
    const laneY = ((i + 0.5) / lanes - 0.5) * ts * 0.8 + (hash2(across, i, 7) - 0.5) * ts * 0.12;
    const period = ts * 2.2;
    const len = ts * (strong ? 0.55 : 0.4);
    const base = (((t * speed + hash2(across, i, 9) * period) % period) + period) % period;
    for (let head = base + Math.floor((tileStart - base) / period) * period; head < tileStart + ts + len; head += period) {
      const local = head - tileStart - ts / 2;
      const g = ctx.createLinearGradient(local - len, 0, local, 0);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(1, strong ? 'rgba(255,255,255,0.75)' : 'rgba(225,240,255,0.5)');
      ctx.strokeStyle = g;
      ctx.lineWidth = strong ? 2.2 : 1.5;
      ctx.beginPath();
      const wob = Math.sin(t * 3 + i + across) * ts * 0.03;
      ctx.moveTo(local - len, laneY - wob);
      ctx.quadraticCurveTo(local - len / 2, laneY + wob, local, laneY);
      ctx.stroke();
    }
  }
  // 角落風級標記
  ctx.restore();
  ctx.save();
  ctx.fillStyle = strong ? 'rgba(255,255,255,0.8)' : 'rgba(220,235,255,0.55)';
  for (let k = 0; k < level; k++) {
    ctx.beginPath();
    ctx.arc(px + 5 + k * 5, py + 5, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// ── 圖例縮圖（HUD 用） ─────────────────────────────

const thumbCache = new Map<string, string>();

export function terrainThumb(terrainId: string, size = 18): string {
  const key = `${terrainId}@${size}`;
  const hit = thumbCache.get(key);
  if (hit) return hit;
  const scale = 3; // 以較大尺寸繪製後縮小，細節較清楚
  const c = document.createElement('canvas');
  c.width = c.height = size * scale;
  const ctx = c.getContext('2d')!;
  const ts = size * scale;
  const tile: TileState = { terrainId, obstacleHp: undefined };
  drawTerrainBase(ctx, tile, 3, 5, ts, 0, 0, () => undefined);
  drawTerrainAnim(ctx, tile, 3, 5, ts, 0, 0, 0.6);
  const url = c.toDataURL();
  thumbCache.set(key, url);
  return url;
}
