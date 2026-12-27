// 像素風地面貼圖（32×32，正上方俯視、不帶固定光源方向的陰影，鏡頭旋轉時跟著轉）與立起來的岩石（40×30）。
// 細節位置用固定的雜湊決定，每次產生的圖都一樣。

import { hash2 } from '../terrainArt';
import { PixelGrid, ramp, tint } from './grid';

export const GROUND_SIZE = 32;

const INK = '#140c1c';

function ground(base: string): PixelGrid {
  const g = new PixelGrid(GROUND_SIZE, GROUND_SIZE);
  for (let y = 0; y < GROUND_SIZE; y++) for (let x = 0; x < GROUND_SIZE; x++) g.dot(x, y, base);
  return g;
}

/** 散布的雜點：density 為每格出現的機率 */
function speckle(g: PixelGrid, colors: string[], density: number, salt: number): void {
  for (let y = 0; y < g.h; y++) {
    for (let x = 0; x < g.w; x++) {
      const h = hash2(x, y, salt);
      if (h < density) g.dot(x, y, colors[Math.floor((h / density) * colors.length) % colors.length]);
    }
  }
}

/** 在 (x, y) 附近放 n 個小物件，回傳位置（避開邊緣，邊緣要和鄰格拼接） */
function spots(n: number, salt: number, margin = 3): [number, number][] {
  const span = GROUND_SIZE - margin * 2;
  return Array.from({ length: n }, (_, i) => [
    margin + Math.floor(hash2(i, salt, 1) * span),
    margin + Math.floor(hash2(i, salt, 2) * span),
  ]);
}

function plain(): PixelGrid {
  const g = ground('#5f9a45');
  speckle(g, ['#4f8a3a', '#6fae50', '#4a7f36'], 0.22, 11);
  // 草叢：三根往上的草葉
  for (const [x, y] of spots(7, 12)) {
    g.dot(x, y, '#3f7030').dot(x - 1, y - 1, '#7fc060').dot(x + 1, y - 1, '#7fc060').dot(x, y - 2, '#8fd070');
  }
  // 小花
  for (const [x, y] of spots(3, 13, 5)) {
    const c = hash2(x, y, 3) < 0.5 ? '#f0e070' : '#f4f0f8';
    g.dot(x, y, c).dot(x - 1, y, c).dot(x + 1, y, c).dot(x, y - 1, c).dot(x, y + 1, c).dot(x, y, '#e08a3a');
  }
  return g;
}

function water(): PixelGrid {
  const g = ground('#2f6fb0');
  speckle(g, ['#2a64a2', '#3678bc'], 0.25, 21);
  // 波紋：短的淺色弧線
  for (const [x, y] of spots(6, 22)) {
    g.dot(x - 2, y + 1, '#6fb0e8').dot(x - 1, y, '#a8d8ff').dot(x, y, '#a8d8ff').dot(x + 1, y, '#a8d8ff').dot(x + 2, y + 1, '#6fb0e8');
  }
  return g;
}

function ice(): PixelGrid {
  const g = ground('#bfe3f0');
  speckle(g, ['#b0d8ea', '#cdeaf4'], 0.3, 31);
  // 裂紋
  const crack = (pts: [number, number][]) => {
    for (let i = 1; i < pts.length; i++) {
      const m = g.mask().line(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
      g.flat(m, '#8ab8cc');
    }
  };
  crack([[4, 9], [10, 12], [13, 18], [20, 20]]);
  crack([[10, 12], [14, 7], [18, 5]]);
  crack([[22, 24], [26, 21], [28, 26]]);
  // 反光：斜的白色短線
  for (const [x, y] of spots(3, 32, 6)) for (let i = 0; i < 4; i++) g.dot(x + i, y - i, '#f4fbff');
  return g;
}

function snow(): PixelGrid {
  const g = ground('#e8eef4');
  speckle(g, ['#d8e2ec', '#f4f8fc', '#ccd8e4'], 0.25, 41);
  for (const [x, y] of spots(5, 42)) {
    g.flat(g.mask().ellipse(x + 0.5, y + 0.5, 2.5, 1.5), '#d0dce8');
    g.dot(x, y - 1, '#ffffff');
  }
  return g;
}

function rubble(): PixelGrid {
  const g = ground('#8a7f70');
  speckle(g, ['#7a7062', '#9a8f80', '#6e655a'], 0.3, 51);
  for (const [x, y] of spots(9, 52, 4)) {
    const r = 1.5 + hash2(x, y, 4) * 1.5;
    const stone = ramp(hash2(x, y, 5) < 0.5 ? '#a8a090' : '#9a9488');
    g.fill(g.mask().ellipse(x + 0.5, y + 0.5, r, r * 0.8), stone);
  }
  return g;
}

function station(): PixelGrid {
  const g = ground('#4d5862');
  // 金屬底板的接縫與鉚釘
  const seam = '#3a434c';
  for (let i = 0; i < GROUND_SIZE; i++) g.dot(i, 15, seam).dot(15, i, seam);
  for (const [x, y] of [[3, 3], [28, 3], [3, 28], [28, 28]] as const) g.dot(x, y, '#8a96a0');
  // 中央發光的能量環
  g.fill(g.mask().ellipse(16, 16, 9, 9).minus(g.mask().ellipse(16, 16, 6, 6)), ramp('#5c6a76'));
  g.flat(g.mask().ellipse(16, 16, 6, 6), '#1d2a34');
  g.fill(g.mask().poly([[16, 11], [20, 16], [16, 21], [12, 16]]), ramp('#5ee0ff', 0.45));
  g.dot(15, 13, '#ffffff');
  return g;
}

/** 下水道走道：潮濕發黑的舊石板，接縫長青苔，地上一灘積水 */
function concrete(): PixelGrid {
  const g = ground('#4d5153');
  speckle(g, ['#45494b', '#55595b', '#3f4345'], 0.3, 61);
  // 下半塊石板稍暗；石板縫與縫裡的青苔
  for (let y = 16; y < GROUND_SIZE; y++) for (let x = 0; x < GROUND_SIZE; x++) if (hash2(x, y, 62) < 0.5) g.dot(x, y, '#474b4d');
  for (let i = 0; i < GROUND_SIZE; i++) g.dot(i, 0, '#2c3030').dot(0, i, '#2c3030').dot(i, 15, '#2c3030');
  for (const x of [4, 5, 11, 22, 23, 24]) g.dot(x, 15, '#4a6229');
  for (const y of [7, 8, 26]) g.dot(0, y, '#4a6229');
  // 積水與反光
  g.flat(g.mask().ellipse(21, 24, 5, 2.6), '#2e3534');
  g.dot(19, 23, '#7f918c').dot(20, 23, '#7f918c').dot(23, 25, '#5d6b68');
  const crack = g.mask().line(8, 4, 11, 8).line(11, 8, 10, 12);
  g.flat(crack, '#33373a');
  return g;
}

/** 汙水：混濁發綠、帶螢光的水面與浮渣 */
function sewage(): PixelGrid {
  const g = ground('#3a4719');
  speckle(g, ['#33401a', '#435222', '#2e3a14'], 0.35, 71);
  // 水面下透出來的螢光綠
  g.flat(g.mask().ellipse(10, 11, 6, 4), '#4c6420');
  g.flat(g.mask().ellipse(10, 11, 3, 2), '#5f7d26');
  g.flat(g.mask().ellipse(24, 23, 5, 3.4), '#4c6420');
  g.dot(24, 23, '#7fa232');
  // 浮渣與氣泡
  for (const [x, y] of spots(4, 72)) {
    g.flat(g.mask().ellipse(x + 0.5, y + 0.5, 1.6, 1.1), '#7a7a48');
    g.dot(x, y, '#a8a870');
  }
  g.dot(18, 8, '#b8d070').dot(6, 25, '#b8d070');
  return g;
}

export const PIXEL_GROUNDS: Record<string, () => PixelGrid> = { plain, water, ice, snow, rubble, station, concrete, sewage };

export const ROCK_W = 40;
export const ROCK_H = 30;

/** 立起來的岩石：圓潤、從哪個方向看都說得通的形狀，頂上長青苔 */
function obstacle(): PixelGrid {
  const g = new PixelGrid(ROCK_W, ROCK_H);
  const stone = ramp('#8e8a84', 0.3, 0.38);
  g.fill(g.mask().ellipse(20, 18, 17, 10.5).ellipse(15, 13, 10, 9).ellipse(26, 15, 9, 8), stone);
  // 石面的裂縫與斑點
  g.flat(g.mask().line(14, 15, 18, 20).line(18, 20, 17, 25), tint('#8e8a84', -0.35));
  g.flat(g.mask().line(27, 12, 29, 17), tint('#8e8a84', -0.35));
  for (const [x, y] of [[10, 20], [24, 22], [31, 19], [20, 12]] as const) g.dot(x, y, tint('#8e8a84', 0.25));
  // 青苔
  g.fill(g.mask().ellipse(15, 6, 6, 2.5).ellipse(22, 7, 5, 2), ramp('#6f9a4f'));
  return g.outline(INK);
}

export const PIXEL_PROPS: Record<string, () => PixelGrid> = { obstacle };
