// 像素風的地下水道立體物件貼圖：磚牆的側面、頂面、鐵梯、排水口，管道的管身、法蘭與球形接頭。
// 方塊與管子依鏡頭角度由程式組出立體形狀（sewerArt），這裡只畫貼在各個面上的貼圖，
// 所以側面貼圖只帶「光從上方來」的明暗（不管怎麼轉，上方永遠是上方），頂面貼圖不帶方向。
// 貼圖密度和地面貼圖一致：一格邊長 32 像素。

import { ISO_W, LEVEL_H } from '../camera';
import { hash2 } from '../terrainArt';
import { PixelGrid, ramp, tint } from './grid';

const INK = '#140c1c';

/** 一格邊長的像素數（和地面貼圖相同） */
export const BLOCK_TEXELS = 32;
/**
 * 磚牆側面的像素高度：牆高 2 層，預設俯角下一層 LEVEL_H、一格邊長直立起來是 ISO_W/√2·cos30°；
 * 俯角改變時兩者等比例縮放，所以像素維持方形。
 */
export const WALL_TEXEL_H = Math.round((BLOCK_TEXELS * 2 * LEVEL_H) / ((ISO_W / Math.SQRT2) * Math.cos(Math.PI / 6)));
/** 側面貼圖橫向放三面份：每面依格子取不同的一段，長牆才不會一格一格重複 */
export const WALL_SIDE_W = BLOCK_TEXELS * 3;

const BRICK = '#6e3f2e';
const MOSS = '#435a26';
const CAP = '#45403a';

/** 往 target 混色，k 為 0–1 */
function mix(hex: string, target: string, k: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const a = p(hex);
  const b = p(target);
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * k).toString(16).padStart(2, '0')).join('')}`;
}

/** 磚牆側面：一層層錯縫的舊磚，牆頂壓一條石板、垂著青苔，水漬往下淌，牆腳泡水發黑 */
function wallSide(): PixelGrid {
  const W = WALL_SIDE_W;
  const H = WALL_TEXEL_H;
  const g = new PixelGrid(W, H);
  const mortar = tint(BRICK, -0.5);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g.dot(x, y, mortar);
  // 牆頂的石板壓頂（兩列），下緣是陰影
  for (let x = 0; x < W; x++) g.dot(x, 0, tint(CAP, 0.18)).dot(x, 1, CAP).dot(x, 2, tint(CAP, -0.35));
  // 磚：每層 4 列（3 列磚＋1 列磚縫），每塊 8 寬（7＋1 縫），隔層錯開半塊
  for (let row = 0; 3 + row * 4 < H; row++) {
    const y0 = 3 + row * 4;
    const off = row % 2 ? 4 : 0;
    for (let c = -1; c * 8 + off < W; c++) {
      const k = hash2(c, row, 91);
      const base = k > 0.9 ? tint(BRICK, -0.22) : k < 0.15 ? tint(BRICK, 0.08) : tint(BRICK, (k - 0.5) * 0.14);
      const r = ramp(base, 0.14, 0.18);
      for (let dy = 0; dy < 3 && y0 + dy < H; dy++) {
        for (let dx = 0; dx < 7; dx++) {
          const x = c * 8 + off + dx;
          g.dot(x, y0 + dy, dy === 0 ? r.hi : dy === 2 ? r.lo : base);
        }
      }
      // 缺角的舊磚
      if (hash2(c, row, 92) < 0.18) g.dot(c * 8 + off + 6, y0, mortar);
    }
  }
  // 從牆頂往下淌的水漬：發綠、越往下越淡
  for (let i = 0; i < 9; i++) {
    const x0 = Math.floor(hash2(i, 0, 93) * W);
    const w = 1 + Math.floor(hash2(i, 1, 93) * 2);
    const len = 5 + Math.floor(hash2(i, 2, 93) * (H - 8));
    for (let y = 3; y < 3 + len; y++) {
      for (let x = x0; x < x0 + w; x++) {
        const c = g.get(x, y);
        if (c) g.dot(x, y, mix(c, '#34461e', 0.55 * (1 - (y - 3) / len)));
      }
    }
  }
  // 牆腳長年泡水，越往下越暗
  for (let y = H - 6; y < H; y++) {
    const k = ((y - (H - 6) + 1) / 6) * 0.6;
    for (let x = 0; x < W; x++) {
      const c = g.get(x, y);
      if (c) g.dot(x, y, mix(c, '#12160c', k));
    }
  }
  // 牆頂垂下來的青苔
  const moss = ramp(MOSS, 0.2, 0.3);
  for (let x = 0; x < W; x++) {
    const h = hash2(x >> 1, 7, 94);
    const drop = h < 0.45 ? 0 : h < 0.75 ? 1 : h < 0.92 ? 2 : 4;
    for (let y = 2; y < 3 + drop; y++) g.dot(x, y, y === 2 ? moss.hi : y === 2 + drop ? moss.lo : MOSS);
  }
  for (let x = 0; x < W; x++) g.dot(x, H - 1, INK);
  return g;
}

/** 牆頂：發黑的石板，四邊一圈壓頂的邊，長著青苔 */
function wallTop(): PixelGrid {
  const S = BLOCK_TEXELS;
  const g = new PixelGrid(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const h = hash2(x, y, 95);
      g.dot(x, y, h < 0.18 ? tint(CAP, -0.12) : h > 0.86 ? tint(CAP, 0.1) : CAP);
    }
  }
  // 石板接縫
  const seam = tint(CAP, -0.3);
  g.flat(g.mask().rect(1, 15, S - 2, 1).rect(11, 1, 1, 14).rect(21, 16, 1, S - 17), seam);
  // 邊緣
  for (let i = 0; i < S; i++) g.dot(i, 0, tint(CAP, 0.2)).dot(0, i, tint(CAP, 0.2)).dot(i, S - 1, tint(CAP, 0.2)).dot(S - 1, i, tint(CAP, 0.2));
  // 青苔
  g.fill(g.mask().ellipse(8, 22, 5, 3.5).ellipse(11, 25, 3, 2.5), ramp('#4b6129', 0.18, 0.25));
  g.fill(g.mask().ellipse(24, 8, 3.5, 2.5), ramp('#3f5224', 0.18, 0.25));
  return g;
}

/** 生鏽的鐵梯：伸出牆頂 3 像素（通往地面的人孔）；貼在牆面中間 */
export const LADDER_OVERHANG = 3;
function ladder(): PixelGrid {
  const w = 9;
  const h = WALL_TEXEL_H + LADDER_OVERHANG - 1;
  const g = new PixelGrid(w + 2, h + 2);
  const rust = ramp('#9a5a30', 0.25, 0.35);
  for (let y = 1; y <= h; y++) g.dot(1, y, rust.hi).dot(w, y, rust.lo);
  for (let y = 4; y <= h - 2; y += 4) for (let x = 2; x < w; x++) g.dot(x, y, x === 2 ? rust.hi : rust.base);
  // 鏽斑
  for (const [x, y] of [[1, 9], [w, 14], [5, 8]] as const) g.dot(x, y, '#5a3420');
  return g.outline('#3a2418');
}

/** 排水口：圓形管口與鐵柵條；中心貼在牆面高度 0.42 處，汙水從下緣流出由程式畫 */
export const OUTLET_SIZE = 13;
function outlet(): PixelGrid {
  const S = OUTLET_SIZE;
  const c = S / 2;
  const g = new PixelGrid(S, S);
  g.flat(g.mask().ellipse(c, c, 6.5, 6.5), '#3b3630');
  g.fill(g.mask().ellipse(c, c, 5.5, 5.5), ramp('#6d655a', 0.25, 0.3));
  g.flat(g.mask().ellipse(c, c, 4.2, 4.2), '#0e110c');
  for (const x of [4, 6, 8]) for (let y = 3; y < 10; y++) if (g.get(x, y) === '#0e110c') g.dot(x, y, y === 3 ? '#7a7062' : '#5c5348');
  // 管口下緣長著黏液
  g.dot(5, 11, '#4b6129').dot(6, 11, '#5f7d26').dot(7, 11, '#4b6129');
  return g;
}

const METAL = '#6f8386';
const FLANGE = '#5d6d70';

/** 橫切面由上到下的明暗：亮面在上（光從上方來），上下緣描外框 */
function bands(base: string, rows: number): string[] {
  return Array.from({ length: rows }, (_, i) => {
    if (i === 0 || i === rows - 1) return INK;
    const t = i / (rows - 1);
    if (t < 0.12) return tint(base, 0.3);
    if (t < 0.25) return tint(base, 0.15);
    if (t < 0.55) return base;
    if (t < 0.78) return tint(base, -0.3);
    return tint(base, -0.5);
  });
}

/** 管身：半格長、橫切面 20 像素（管子直徑約 0.6 格），貼成沿著管子方向；帶一點鏽斑與一排鉚釘 */
export const PIPE_BODY_W = BLOCK_TEXELS / 2;
function pipeBody(): PixelGrid {
  const H = 20;
  const g = new PixelGrid(PIPE_BODY_W, H);
  const col = bands(METAL, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < PIPE_BODY_W; x++) g.dot(x, y, col[y]);
  // 頂上的反光是一條斷斷續續的白線
  for (let x = 0; x < PIPE_BODY_W; x++) if (hash2(x, 0, 96) < 0.7) g.dot(x, 2, tint(METAL, 0.5));
  for (let y = 1; y < H - 1; y++) {
    for (let x = 0; x < PIPE_BODY_W; x++) {
      const c = g.get(x, y);
      if (c && hash2(x, y, 97) < 0.1) g.dot(x, y, mix(c, '#7a4a2a', 0.5));
    }
  }
  for (let x = 1; x < PIPE_BODY_W; x += 4) g.dot(x, 6, tint(METAL, 0.35)).dot(x, 7, tint(METAL, -0.35));
  return g;
}

/** 法蘭：比管子粗一圈的短套環，橫切面 22 像素，上面一排螺栓 */
function pipeFlange(): PixelGrid {
  const H = 22;
  const W = 3;
  const g = new PixelGrid(W, H);
  const col = bands(FLANGE, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g.dot(x, y, col[y] === INK ? INK : x === 0 ? tint(col[y], 0.15) : x === W - 1 ? tint(col[y], -0.2) : col[y]);
  for (const y of [4, 10, 16]) g.dot(1, y, '#c8d2d4');
  return g;
}

/** 球形接頭：轉角與三通中間的圓球，從哪個方向看都一樣，所以直接面向鏡頭貼 */
function pipeJoint(): PixelGrid {
  const S = 21;
  const c = S / 2;
  const g = new PixelGrid(S + 2, S + 2);
  const at = (dx: number, dy: number, r: number) => g.mask().ellipse(c + 1 + dx, c + 1 + dy, r, r);
  g.flat(at(0, 0, c), tint(METAL, -0.5));
  g.flat(at(-1, -1, c - 1.5), tint(METAL, -0.25));
  g.flat(at(-2, -2.5, c - 3.5), METAL);
  g.flat(at(-3, -4, c - 6.5), tint(METAL, 0.3));
  g.flat(at(-4.5, -5, 1.6), tint(METAL, 0.7));
  return g.outline(INK);
}

/** 依路徑（blocks/ 底下）列出的貼圖 */
export const PIXEL_BLOCKS: Record<string, () => PixelGrid> = {
  'brickWall/side': wallSide,
  'brickWall/top': wallTop,
  'brickWall/ladder': ladder,
  'brickWall/outlet': outlet,
  'pipe/body': pipeBody,
  'pipe/flange': pipeFlange,
  'pipe/joint': pipeJoint,
};
