// 地形動態效果（每幀疊加在地面上，地圖像素座標）：水波、霧、水流與風、能量補充站。
// 一律以「一格 32 像素」的方格為單位畫（和地面貼圖同密度），移動也一格一格跳，不用漸層與平滑線條。
// 純氣氛的（水波、汙水氣泡、霧）照樣淡淡的；帶資訊的（水流與風的方向、補充站能不能用）加粗、描深色邊，
// 格子縮小時方向仍看得出來。

import type { Dir } from '../core/grid';
import type { TileState } from '../core/state';
import { hash2 } from './terrainArt';

/** 一格邊長的像素數：和地面貼圖一樣 */
const T = 32;

interface Painter {
  /** 格子裡的像素方塊（超出格子的部分不畫） */
  rect(tx: number, ty: number, w: number, h: number, color: string): void;
  /**
   * 沿 dir 方向的座標系畫方塊：a 沿著方向（越大越下游）、b 橫過方向，單位都是像素；
   * 同一套形狀畫一次就能轉到四個方向
   */
  along(dir: Dir, a: number, b: number, len: number, thick: number, color: string): void;
}

function painter(ctx: CanvasRenderingContext2D, px: number, py: number, ts: number): Painter {
  const k = ts / T;
  const rect = (tx: number, ty: number, w: number, h: number, color: string) => {
    const x0 = Math.max(0, Math.round(tx));
    const y0 = Math.max(0, Math.round(ty));
    const x1 = Math.min(T, Math.round(tx + w));
    const y1 = Math.min(T, Math.round(ty + h));
    if (x1 <= x0 || y1 <= y0) return;
    ctx.fillStyle = color;
    ctx.fillRect(px + x0 * k, py + y0 * k, (x1 - x0) * k, (y1 - y0) * k);
  };
  const along = (dir: Dir, a: number, b: number, len: number, thick: number, color: string) => {
    if (dir === 'E') rect(a, b, len, thick, color);
    else if (dir === 'W') rect(T - a - len, b, len, thick, color);
    else if (dir === 'S') rect(b, a, thick, len, color);
    else rect(b, T - a - len, thick, len, color);
  };
  return { rect, along };
}

/** 把 0–1 的強弱量化成幾個固定階，明暗一段一段跳，不連續漸變 */
const steps = (v: number, n: number) => Math.round(Math.max(0, Math.min(1, v)) * n) / n;

/**
 * 水流、風向的箭頭「>」：尖端在 a0、置中於 b＝16；筆畫 2 像素粗、外圍一圈深色邊，
 * 地圖縮到最小時一格只剩十幾個螢幕像素，細的筆畫會糊成一團看不出方向
 */
function arrow(p: Painter, dir: Dir, a0: number, arms: number, light: string, dark: string): void {
  const mid = T / 2;
  for (let d = 0; d < arms; d++) {
    p.along(dir, a0 - d - 3, mid - 3 - d, 4, 4, dark);
    p.along(dir, a0 - d - 3, mid - 1 + d, 4, 4, dark);
  }
  for (let d = 0; d < arms; d++) {
    p.along(dir, a0 - d - 2, mid - 2 - d, 2, 2, light);
    p.along(dir, a0 - d - 2, mid + d, 2, 2, light);
  }
}

/** 水流：兩個往下游慢慢移動的箭頭，間隔半格，相鄰格的箭頭接得起來；靠近格邊時淡一點 */
function flowArrows(p: Painter, dir: Dir, t: number, light: string, dark: string): void {
  for (let i = 0; i < 2; i++) {
    const a0 = Math.floor((t * 14 + i * (T / 2)) % T);
    const faint = a0 < 7 || a0 > T - 4;
    arrow(p, dir, a0, 6, faint ? withAlpha(light, 0.5) : light, faint ? withAlpha(dark, 0.3) : dark);
  }
}

function withAlpha(rgba: string, mult: number): string {
  const m = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(rgba);
  if (!m) throw new Error(`顏色格式要是 rgba(r,g,b,a)：${rgba}`);
  return `rgba(${m[1]},${m[2]},${m[3]},${Number(m[4]) * mult})`;
}

/** 以像素為單位的實心橢圓（一列一段） */
function blob(p: Painter, cx: number, cy: number, rx: number, ry: number, color: string): void {
  for (let dy = -Math.floor(ry); dy <= Math.floor(ry); dy++) {
    const half = Math.round(rx * Math.sqrt(Math.max(0, 1 - (dy / ry) ** 2)));
    if (half > 0) p.rect(cx - half, cy + dy, half * 2, 1, color);
  }
}

/** 飄動的霧團：兩層橢圓疊出濃淡；地形上的霧與技能召喚的霧（換顏色）共用 */
function mistPuffs(p: Painter, x: number, y: number, t: number, outer: string, inner: string): void {
  for (let i = 0; i < 4; i++) {
    const ph = hash2(x, y, i + 30) * Math.PI * 2;
    const fx = Math.round(T * 0.5 + Math.sin(t * 0.35 + ph) * T * 0.35);
    const fy = Math.round(T * (0.2 + i * 0.22) + Math.cos(t * 0.25 + ph) * T * 0.08);
    const r = T * (0.28 + hash2(x, y, i + 40) * 0.18);
    blob(p, fx, fy, r, r * 0.6, outer);
    blob(p, fx, fy, r * 0.6, r * 0.36, inner);
  }
}

/** 技能召喚的霧（靈霧延滯）：和地形的霧同一種霧團，顏色由呼叫端決定 */
export function drawPixelMist(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  ts: number,
  px: number,
  py: number,
  t: number,
  outer: string,
  inner: string,
): void {
  mistPuffs(painter(ctx, px, py, ts), x, y, t, outer, inner);
}

/** 風：沿風向流動的氣流線（頭亮尾淡），條數與速度隨有效風級增加；相位以全域座標計算，相鄰格接得起來 */
function windStreaks(p: Painter, x: number, y: number, dir: Dir, level: number, t: number): void {
  if (level <= 0) {
    // 被擋到無風：只留淡淡的方向記號
    arrow(p, dir, T / 2 + 2, 3, 'rgba(255,255,255,0.3)', 'rgba(0,0,0,0.15)');
    return;
  }
  const strong = level >= 3;
  const tileStart = (dir === 'E' ? x : dir === 'W' ? -(x + 1) : dir === 'S' ? y : -(y + 1)) * T;
  const across = dir === 'E' || dir === 'W' ? y : x;
  const speed = (0.5 + level * 0.35) * T;
  const lanes = level + 1;
  const period = Math.round(T * 2.2);
  const len = strong ? 14 : 10;
  const head = strong ? 'rgba(255,255,255,0.9)' : 'rgba(230,242,255,0.7)';
  const tail = strong ? 'rgba(255,255,255,0.4)' : 'rgba(230,242,255,0.28)';
  for (let i = 0; i < lanes; i++) {
    const b = Math.round(T * 0.1 + ((i + 0.5) / lanes) * T * 0.8 + (hash2(across, i, 7) - 0.5) * 3);
    const base = (((Math.floor(t * speed) + Math.floor(hash2(across, i, 9) * period)) % period) + period) % period;
    for (let h = base + Math.floor((tileStart - base) / period) * period; h < tileStart + T + len; h += period) {
      const a = h - tileStart;
      p.along(dir, a - len, b, len - 3, 1, tail);
      p.along(dir, a - 3, b, 3, 1, head);
      if (strong) p.along(dir, a - 3, b + 1, 3, 1, 'rgba(0,0,0,0.25)');
    }
  }
  // 角落的風級記號：每級一個方點，描深色底才看得清
  for (let k = 0; k < level; k++) {
    p.rect(1 + k * 4, 1, 4, 4, 'rgba(0,0,0,0.45)');
    p.rect(2 + k * 4, 2, 2, 2, strong ? 'rgba(255,255,255,0.95)' : 'rgba(225,238,255,0.8)');
  }
}

/** 能量補充站的地面：可用時周圍一圈一段一段閃的光、水晶的影子；水晶本身由 drawPixelStationCrystal 正面立著畫 */
function station(p: Painter, tile: TileState, x: number, y: number, t: number): void {
  const c = T / 2;
  if (!tile.stationCooldown) {
    const a = 0.16 + steps(0.5 + 0.5 * Math.sin(t * 3 + x + y), 3) * 0.14;
    blob(p, c, c, 13, 13, `rgba(110,230,255,${a * 0.55})`);
    blob(p, c, c, 8, 8, `rgba(110,230,255,${a})`);
  }
  blob(p, c, c, 4, 2.5, 'rgba(0,0,0,0.3)');
}

/** 水晶每列的寬度（像素，由上到下）：上面短尖、下面拉長的瘦長晶體 */
const CRYSTAL_ROWS = [1, 3, 5, 5, 5, 5, 3, 3, 3, 1, 1];

/**
 * 能量補充站的浮空水晶（像素風，U 座標，正面朝向鏡頭）：footY＝格子頂面中心，h＝水晶高度，
 * bob＝上下浮動（-1～1，冷卻中給 0），以水晶的像素為單位一格一格跳。左亮右暗、深色外框，冷卻中是灰色
 */
export function drawPixelStationCrystal(ctx: CanvasRenderingContext2D, cx: number, footY: number, h: number, ready: boolean, bob: number): void {
  const rows = CRYSTAL_ROWS.length;
  const k = h / rows;
  const bottom = footY - h * 0.3 - Math.round(bob * 1.5) * k;
  const top = bottom - rows * k;
  const [ink, light, mid, dark] = ready ? ['#0e3a52', '#e8fdff', '#5fd6f5', '#1a7fb0'] : ['#2a2f36', '#b4bcc6', '#7d8690', '#4f5760'];
  const x0 = cx - k / 2;
  const row = (col: number, y: number, w: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(x0 + col * k, top + y * k, w * k, k);
  };
  // 每列以第 0 欄為中線，左半亮、中線中間色、右半暗；先畫外擴一格的深色外框
  CRYSTAL_ROWS.forEach((w, i) => {
    const half = (w - 1) / 2;
    for (const dy of [-1, 0, 1]) row(-half - 1, i + dy, w + 2, ink);
  });
  CRYSTAL_ROWS.forEach((w, i) => {
    const half = (w - 1) / 2;
    row(-half, i, half, light);
    row(0, i, 1, mid);
    row(1, i, half, dark);
  });
}

/** 每幀疊加（像素風）。t＝秒；windLevel＝有效風級（含阻擋衰減），未提供時用地圖基礎風級 */
export function drawPixelTerrainAnim(
  ctx: CanvasRenderingContext2D,
  tile: TileState,
  x: number,
  y: number,
  ts: number,
  px: number,
  py: number,
  t: number,
  windLevel?: number,
): void {
  const p = painter(ctx, px, py, ts);
  switch (tile.terrainId) {
    case 'water': {
      // 慢慢漂過的波紋：中間拱起的一小段，亮暗一段一段跳
      for (let i = 0; i < 3; i++) {
        const wy = Math.round(T * (0.25 + i * 0.25));
        const wx = Math.floor((t * 4.5 + hash2(x, y, i) * T) % (T * 1.4)) - Math.round(T * 0.2);
        const a = 0.12 + steps(0.5 + 0.5 * Math.sin(t * 2 + hash2(x, y, i + 10) * Math.PI * 2), 2) * 0.3;
        const c = `rgba(190,225,255,${a})`;
        p.rect(wx - 4, wy, 2, 1, c);
        p.rect(wx - 2, wy - 1, 4, 1, c);
        p.rect(wx + 2, wy, 2, 1, c);
      }
      if (tile.flow) flowArrows(p, tile.flow.dir, t, 'rgba(225,242,255,0.95)', 'rgba(8,28,52,0.55)');
      break;
    }
    case 'sewage': {
      // 冒上來的氣泡：一點 → 兩點見方 → 一圈 → 破掉
      for (let i = 0; i < 2; i++) {
        const ph = (t * 0.4 + hash2(x, y, i + 50)) % 1;
        const bx = Math.round(T * (0.2 + hash2(x, y, i + 60) * 0.6));
        const by = Math.round(T * (0.2 + hash2(x, y, i + 70) * 0.6));
        const c = `rgba(200,214,140,${Math.sin(ph * Math.PI) > 0.5 ? 0.75 : 0.4})`;
        const stage = Math.floor(ph * 4);
        if (stage === 0) p.rect(bx, by, 1, 1, c);
        else if (stage === 1) p.rect(bx, by, 2, 2, c);
        else if (stage === 2) {
          p.rect(bx, by - 1, 2, 1, c);
          p.rect(bx, by + 2, 2, 1, c);
          p.rect(bx - 1, by, 1, 2, c);
          p.rect(bx + 2, by, 1, 2, c);
        }
      }
      if (tile.flow) flowArrows(p, tile.flow.dir, t, 'rgba(232,240,180,0.95)', 'rgba(20,28,8,0.55)');
      break;
    }
    case 'station':
      station(p, tile, x, y, t);
      break;
  }
  // 霧疊在底下地形的動態之上
  if (tile.fog) mistPuffs(p, x, y, t, 'rgba(225,230,238,0.16)', 'rgba(225,230,238,0.2)');
  if (tile.wind) windStreaks(p, x, y, tile.wind.dir, windLevel ?? tile.wind.level, t);
}
