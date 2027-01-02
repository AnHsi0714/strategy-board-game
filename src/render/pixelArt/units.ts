// 像素風立牌立繪（32×40，寬:高＝4:5，透明背景）：每名角色以形狀組合畫成，共用同一套身形、光影與外框。
// 立繪不帶隊伍色（卡框與底座由程式畫成隊伍色）。配色沿用 looks.ts 的角色主色，和程式畫的暫代圖認得出是同一個人。

import { type Mask, PixelGrid, type Ramp, ramp, tint } from './grid';

export const UNIT_W = 32;
export const UNIT_H = 40;

/** 外框：帶紫的近黑色 */
const INK = '#140c1c';
const EYE = '#1a1020';
const STEEL = ramp('#a9b2bd');
const GOLD = ramp('#d9a630');
const WOOD = ramp('#8a5a2b');
const BOOT = ramp('#3a2a26');

type Pt = [number, number];

interface Body {
  g: PixelGrid;
  m: () => Mask;
}

function canvas(): Body {
  const g = new PixelGrid(UNIT_W, UNIT_H);
  return { g, m: () => g.mask() };
}

/** 標準身形：腿、軀幹、手臂、頭；回傳頭部中心，配件依此擺放 */
function humanoid(
  { g, m }: Body,
  o: { body: Ramp; skin: Ramp; legs?: Ramp; arms?: Ramp; robe?: boolean; headY?: number },
): { hx: number; hy: number } {
  const hx = 16;
  const hy = o.headY ?? 13;
  const legs = o.legs ?? BOOT;
  if (o.robe) {
    g.fill(m().poly([[10, 20], [22, 20], [25, 38], [7, 38]]), o.body);
  } else {
    g.fill(m().rect(12, 30, 3, 8), legs);
    g.fill(m().rect(17, 30, 3, 8), legs);
    g.fill(m().rect(11, 36, 4, 2), BOOT);
    g.fill(m().rect(17, 36, 4, 2), BOOT);
    g.fill(m().poly([[10, 19], [22, 19], [21, 31], [11, 31]]), o.body);
  }
  const arms = o.arms ?? o.body;
  g.fill(m().rect(8, 20, 3, 8), arms);
  g.fill(m().rect(21, 20, 3, 8), arms);
  g.fill(m().rect(8, 28, 3, 2), o.skin);
  g.fill(m().rect(21, 28, 3, 2), o.skin);
  g.fill(m().rect(15, hy + 4, 2, 3), o.skin);
  g.fill(m().ellipse(hx, hy, 5, 5.5), o.skin);
  return { hx, hy };
}

function eyes(g: PixelGrid, hy: number, color = EYE, gap = 2): void {
  g.dot(16 - gap, hy, color).dot(15 + gap, hy, color);
}

/** 腳邊冒起的靈焰（闇黑族），像範例那樣往上飄的火舌 */
function wisps(g: PixelGrid, color: string, seeds: Pt[]): void {
  const hi = tint(color, 0.35);
  for (const [x, top] of seeds) {
    for (let y = 38; y >= top; y--) {
      const sway = Math.round(Math.sin(y * 0.9 + x) * 0.8);
      if (g.get(x + sway, y) === null) g.dot(x + sway, y, y < top + 2 ? hi : color);
    }
  }
}

function finish(g: PixelGrid): PixelGrid {
  return g.outline(INK);
}

// ── 角色 ─────────────────────────────────────────

function warrior(): PixelGrid {
  const b = canvas();
  const { g, m } = b;
  // 劍（舉在身側，畫在身體後面）
  g.fill(m().rect(4, 4, 2, 21), STEEL);
  g.flat(m().rect(4, 3, 1, 1), STEEL.hi);
  g.fill(m().rect(2, 24, 6, 2), GOLD);
  g.fill(m().rect(4, 26, 2, 3), WOOD);
  const { hy } = humanoid(b, { body: STEEL, skin: ramp('#f1c7a5') });
  // 胸前紅色罩袍
  g.fill(m().rect(14, 19, 4, 12), ramp('#b8332a'));
  // 頭盔：蓋住頭頂，留一條護目縫
  g.fill(m().ellipse(16, hy - 1, 5.6, 5.2).rect(10, hy - 1, 12, 4), STEEL);
  g.flat(m().rect(12, hy, 8, 1), EYE);
  g.dot(13, hy, '#e8e0ff').dot(18, hy, '#e8e0ff');
  // 紅色盔纓
  g.fill(m().poly([[15, hy - 6], [18, hy - 6], [21, hy - 10], [16, hy - 9]]), ramp('#c0392b'));
  // 盾牌
  g.fill(m().poly([[20, 21], [28, 21], [28, 28], [24, 32], [20, 28]]), ramp('#b8332a'));
  g.fill(m().rect(23, 24, 2, 3), GOLD);
  return finish(g);
}

function archer(): PixelGrid {
  const b = canvas();
  const { g, m } = b;
  // 背後的箭袋與箭羽
  g.fill(m().rect(21, 12, 3, 12), WOOD);
  for (const x of [21, 23]) g.flat(m().rect(x, 9, 1, 3), '#e8e4d8');
  const cloak = ramp('#3f7d3a');
  const { hy } = humanoid(b, { body: ramp('#5a8a3a'), skin: ramp('#f1c7a5'), legs: ramp('#4a3a2a') });
  // 兜帽：包住頭，露出臉
  g.fill(m().ellipse(16, hy - 1, 6.2, 6).poly([[10, hy], [22, hy], [23, hy + 7], [9, hy + 7]]).minus(m().ellipse(16, hy + 1, 3.6, 3.6)), cloak);
  g.dot(16, hy - 8, cloak.hi);
  eyes(g, hy + 1);
  // 弓與弦：弓身是往左鼓的弧
  const bow = m();
  for (let y = 7; y <= 33; y++) {
    const t = (y - 20) / 13;
    bow.set(Math.round(7 - 3.5 * (1 - t * t)), y);
  }
  g.fill(bow, WOOD);
  g.flat(m().line(7, 7, 7, 33), '#e8e4d8');
  // 搭在弦上的箭
  g.flat(m().line(5, 21, 12, 21), '#c8b890');
  g.flat(m().rect(3, 20, 2, 3), STEEL.hi);
  return finish(g);
}

function mage(): PixelGrid {
  const b = canvas();
  const { g, m } = b;
  const robe = ramp('#5b3fa0');
  // 法杖與發光的寶珠
  g.fill(m().rect(25, 7, 2, 31), WOOD);
  g.fill(m().ellipse(26, 5, 3, 3), ramp('#c9a6ff', 0.45));
  g.dot(25, 4, '#ffffff');
  const { hy } = humanoid(b, { body: robe, skin: ramp('#f1c7a5'), robe: true });
  // 腰帶與白鬍子
  g.fill(m().rect(10, 26, 13, 2), ramp('#b39ddb'));
  g.fill(m().poly([[13, hy + 2], [19, hy + 2], [17, hy + 8], [15, hy + 8]]), ramp('#e8e4ee'));
  eyes(g, hy);
  // 尖帽
  g.fill(m().poly([[9, hy - 2], [23, hy - 2], [19, hy - 5], [17, hy - 12], [13, hy - 5]]), robe);
  g.fill(m().rect(9, hy - 3, 14, 2), ramp('#b39ddb'));
  g.dot(18, hy - 8, '#f6e27a');
  return finish(g);
}

function scout(): PixelGrid {
  const b = canvas();
  const { g, m } = b;
  // 三叉戟
  g.fill(m().rect(25, 9, 2, 29), STEEL);
  g.fill(m().rect(22, 8, 8, 2), STEEL);
  for (const x of [22, 25, 28]) g.fill(m().rect(x, 3, 2, 5), STEEL);
  for (const x of [22, 25, 28]) g.dot(x, 2, STEEL.hi);
  const skin = ramp('#7fc8c0');
  const { hy } = humanoid(b, { body: ramp('#23867a'), skin, legs: ramp('#1d6a60') });
  // 鰭耳與頭鰭
  const fin = ramp('#3aa89a');
  g.fill(m().poly([[11, hy - 1], [7, hy - 4], [8, hy + 2]]), fin);
  g.fill(m().poly([[21, hy - 1], [25, hy - 4], [24, hy + 2]]), fin);
  g.fill(m().poly([[14, hy - 5], [18, hy - 5], [16, hy - 9]]), fin);
  eyes(g, hy, '#0f3a40');
  // 胸前的鱗片
  for (const [x, y] of [[13, 22], [16, 22], [19, 22], [14, 25], [17, 25]] satisfies Pt[]) g.dot(x, y, '#7fe0d2');
  return finish(g);
}

function darkEmperor(): PixelGrid {
  const b = canvas();
  const { g, m } = b;
  const cloak = ramp('#2b2140', 0.22);
  // 披風（在身後往兩側張開）
  g.fill(m().poly([[9, 19], [23, 19], [27, 38], [5, 38]]), cloak);
  const { hy } = humanoid(b, { body: ramp('#3a2c55'), skin: ramp('#cdbcdc'), legs: ramp('#241a33') });
  g.fill(m().rect(15, 19, 2, 12), ramp('#9b59b6'));
  // 王冠
  g.fill(m().rect(11, hy - 5, 10, 2), ramp('#9b59b6'));
  for (const x of [11, 15, 19]) g.fill(m().rect(x, hy - 8, 2, 3), ramp('#9b59b6'));
  for (const x of [11, 15, 19]) g.dot(x, hy - 8, '#e0b8ff');
  // 刺客面罩遮住下半臉，只露出發紫光的眼睛
  g.fill(m().rect(11, hy + 1, 10, 4).ellipse(16, hy + 3, 5, 2.5), ramp('#3a2c55', 0.2));
  g.flat(m().rect(12, hy - 1, 8, 2), '#2a1a3a');
  g.dot(13, hy - 1, '#f0b0ff').dot(14, hy - 1, '#c060ff').dot(17, hy - 1, '#c060ff').dot(18, hy - 1, '#f0b0ff');
  // 雙短刀
  g.fill(m().line(9, 29, 4, 21, 2), STEEL);
  g.fill(m().line(23, 29, 28, 21, 2), STEEL);
  wisps(g, '#7a3fa0', [[4, 30], [7, 33], [25, 32], [28, 29], [12, 35], [20, 35]]);
  return finish(g);
}

function lykaen(): PixelGrid {
  const b = canvas();
  const { g, m } = b;
  // 靈焰巨劍：斜舉在身後，劍身是幽綠的魂火
  const blade = m().line(6, 33, 25, 3, 3);
  g.fill(blade, ramp('#5fd0b0', 0.4));
  g.fill(m().rect(5, 30, 5, 2), GOLD);
  const skin = ramp('#b08a6a');
  const { hy } = humanoid(b, { body: ramp('#5a4632'), skin, legs: ramp('#3a2e24') });
  // 狼耳
  g.fill(m().poly([[11, hy - 3], [10, hy - 10], [14, hy - 5]]), skin);
  g.fill(m().poly([[21, hy - 3], [22, hy - 10], [18, hy - 5]]), skin);
  g.dot(11, hy - 6, '#6a4a3a').dot(21, hy - 6, '#6a4a3a');
  // 頭髮與發光的眼
  g.fill(m().ellipse(16, hy - 3, 5, 2.5), ramp('#8a8070'));
  g.dot(14, hy, '#7fffd8').dot(17, hy, '#7fffd8');
  // 肩甲
  g.fill(m().rect(7, 18, 5, 3), ramp('#a1887f'));
  g.fill(m().rect(20, 18, 5, 3), ramp('#a1887f'));
  wisps(g, '#3f9a80', [[5, 32], [27, 31], [10, 35], [23, 35]]);
  return finish(g);
}

function mazoul(): PixelGrid {
  const b = canvas();
  const { g, m } = b;
  const robe = ramp('#3b1f2b', 0.25);
  // 骷髏杖
  g.fill(m().rect(4, 9, 2, 29), WOOD);
  g.fill(m().ellipse(5, 7, 3, 3), ramp('#e6dcc8'));
  g.dot(4, 7, EYE).dot(6, 7, EYE);
  const { hy } = humanoid(b, { body: robe, skin: ramp('#d8c4c8'), robe: true });
  g.fill(m().rect(15, 19, 2, 19), ramp('#a0344f'));
  // 兜帽：臉藏在陰影裡，只看得到兩點紅光
  g.fill(m().ellipse(16, hy - 1, 6.5, 6.5).poly([[9, hy], [23, hy], [24, hy + 7], [8, hy + 7]]), robe);
  g.flat(m().ellipse(16, hy + 1, 3.6, 3.4), '#120a10');
  g.dot(14, hy + 1, '#ff5a6a').dot(18, hy + 1, '#ff5a6a');
  // 飄在身邊的魂火
  for (const [x, y] of [[26, 14], [27, 20], [25, 26]] satisfies Pt[]) {
    g.fill(m().ellipse(x, y, 1.6, 2), ramp('#c8f0d8', 0.3));
  }
  return finish(g);
}

/** 瑪咒的靈獸型態（狂化變形）：駝背的靈獸，骷髏面具與角、骨爪，鬃毛沿用祭司袍的暗紅 */
function mazoulBeast(): PixelGrid {
  const { g, m } = canvas();
  const fur = ramp('#4a1f2e', 0.25);
  const mane = ramp('#7a2a40', 0.3);
  const bone = ramp('#e6dcc8');
  // 反曲的後腿
  g.fill(m().poly([[9, 27], [15, 27], [13, 33], [12, 38], [7, 38], [9, 33]]), fur);
  g.fill(m().poly([[17, 27], [23, 27], [23, 33], [25, 38], [20, 38], [19, 33]]), fur);
  // 往前弓起的軀幹
  g.fill(m().ellipse(16, 23, 8.5, 7.5), fur);
  g.flat(m().rect(15, 21, 2, 4).rect(14, 22, 4, 2), '#ff5a6a');
  // 垂到膝邊的長臂與骨爪
  g.fill(m().line(8, 18, 4, 31, 3), fur);
  g.fill(m().line(24, 18, 28, 31, 3), fur);
  for (const x of [2, 4, 6]) g.flat(m().line(x + 1, 32, x, 35), bone.base);
  for (const x of [26, 28, 30]) g.flat(m().line(x - 1, 32, x, 35), bone.base);
  // 肩上蓬起的鬃毛
  g.fill(m().ellipse(16, 17, 10.5, 5).poly([[6, 17], [3, 12], [9, 15]]).poly([[26, 17], [29, 12], [23, 15]]), mane);
  // 骷髏面具、彎角、紅色眼光與獠牙
  g.fill(m().poly([[12, 9], [8, 2], [9, 7], [11, 11]]).poly([[20, 9], [24, 2], [23, 7], [21, 11]]), bone);
  g.fill(m().ellipse(16, 11, 5, 4.5), bone);
  g.flat(m().ellipse(14, 11, 1.2, 1.2).ellipse(18, 11, 1.2, 1.2), '#120a10');
  g.dot(14, 11, '#ff5a6a').dot(18, 11, '#ff5a6a');
  g.flat(m().rect(13, 14, 6, 2), '#120a10');
  g.dot(14, 15, '#f0ece4').dot(17, 15, '#f0ece4');
  // 身邊的魂火
  wisps(g, '#a0344f', [[4, 30], [28, 30], [10, 35], [22, 35]]);
  for (const [x, y] of [[4, 8], [28, 7]] satisfies Pt[]) g.fill(m().ellipse(x, y, 1.6, 2), ramp('#c8f0d8', 0.3));
  return finish(g);
}

function rogan(): PixelGrid {
  const b = canvas();
  const { g, m } = b;
  // 紅色大斧（扛在身側）
  g.fill(m().rect(25, 6, 2, 30), WOOD);
  g.fill(m().poly([[24, 4], [31, 2], [31, 13], [24, 11]]), ramp('#c0392b'));
  g.flat(m().line(30, 3, 30, 12), '#e8e0e0');
  const metal = ramp('#66737e');
  const { hy } = humanoid(b, { body: ramp('#4a5560'), skin: ramp('#c8a080'), legs: ramp('#3a3a40'), arms: metal });
  // 機械左臂：比較粗，關節有橘燈
  g.fill(m().rect(6, 19, 5, 11), metal);
  g.fill(m().rect(6, 29, 5, 3), ramp('#8a96a0'));
  g.dot(8, 23, '#f39c12').dot(8, 24, '#ffd080');
  // 橘色胸帶
  g.fill(m().line(11, 19, 20, 30, 2), ramp('#f39c12'));
  // 護目鏡與短鬍
  g.fill(m().rect(11, hy - 1, 10, 2), ramp('#3a3a40'));
  g.dot(13, hy - 1, '#ffb040').dot(18, hy - 1, '#ffb040');
  g.fill(m().rect(13, hy + 3, 6, 2), ramp('#5a3a2a'));
  g.fill(m().rect(11, hy - 6, 10, 2), ramp('#5a3a2a'));
  return finish(g);
}

function lightEmperor(): PixelGrid {
  const b = canvas();
  const { g, m } = b;
  const gold = ramp('#f1c40f', 0.4);
  // 白色披風
  g.fill(m().poly([[9, 19], [23, 19], [26, 38], [6, 38]]), ramp('#e8e4f0'));
  // 光之權杖
  g.fill(m().rect(25, 8, 2, 30), gold);
  g.fill(m().poly([[26, 1], [29, 5], [26, 9], [23, 5]]), ramp('#fff2a0', 0.5));
  const { hy } = humanoid(b, { body: ramp('#efe2b4'), skin: ramp('#fbe3c8'), legs: ramp('#d8c890') });
  g.fill(m().rect(10, 24, 12, 2), gold);
  g.fill(m().rect(15, 19, 2, 5), gold);
  eyes(g, hy, '#5a4020');
  // 金髮與光環
  g.fill(m().ellipse(16, hy - 3, 5.5, 3), ramp('#f6d87a'));
  const halo = m().ellipse(16, hy - 8, 6, 2).minus(m().ellipse(16, hy - 8, 4, 1));
  g.flat(halo, '#fff2a0');
  return finish(g);
}

function eres(): PixelGrid {
  const b = canvas();
  const { g, m } = b;
  const robe = ramp('#3a2a2a', 0.25);
  const { hy } = humanoid(b, { body: robe, skin: ramp('#d9b8a8'), robe: true });
  g.fill(m().rect(9, 22, 15, 2), ramp('#d0402e'));
  // 往外再往下捲的羊角
  const horn = ramp('#d8c8b0');
  const curl: Pt[] = [[11, hy - 3], [8, hy - 5], [6, hy - 4], [5, hy - 1], [6, hy + 1]];
  for (const side of [1, -1]) {
    const pts = curl.map(([x, y]): Pt => [side === 1 ? x : 31 - x, y]);
    const hornMask = m();
    for (let i = 1; i < pts.length; i++) hornMask.line(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], 2);
    g.fill(hornMask, horn);
  }
  // 額頭的第三隻眼與兩眼
  g.fill(m().ellipse(16, hy - 3, 1.6, 1.2), ramp('#ff4a3a', 0.4));
  g.dot(16, hy - 3, '#fff0a0');
  eyes(g, hy + 1);
  // 一手托著的紅光，腳邊冒出靈霧
  g.fill(m().ellipse(25, 27, 2.5, 2.5), ramp('#ff6a4a', 0.45));
  wisps(g, '#7a5a90', [[5, 30], [8, 34], [26, 33], [28, 31]]);
  return finish(g);
}

/** 四足獸側面（面向左），佔卡面下半 */
function boar(): PixelGrid {
  const { g, m } = canvas();
  const fur = ramp('#6b4a2e');
  for (const x of [8, 12, 19, 23]) g.fill(m().rect(x, 30, 3, 8), ramp('#3a2a20'));
  g.fill(m().ellipse(17, 26, 11, 7), fur);
  g.fill(m().ellipse(8, 25, 6, 5), fur);
  g.fill(m().poly([[13, 18], [24, 18], [20, 21]]), ramp('#3a2a20'));
  g.fill(m().rect(1, 25, 4, 4), ramp('#a07858'));
  g.dot(2, 26, EYE).dot(2, 28, EYE);
  g.flat(m().poly([[4, 29], [2, 24], [5, 27]]), '#f0e8d8');
  g.dot(7, 23, '#ffd040');
  g.fill(m().poly([[9, 19], [12, 17], [12, 21]]), fur);
  return finish(g);
}

function sewerRat(): PixelGrid {
  const { g, m } = canvas();
  const fur = ramp('#76767e');
  // 長尾巴往後捲起
  const tail = m();
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    tail.set(Math.round(23 + t * 7), Math.round(34 - Math.sin(t * Math.PI) * 10 - t * 4));
  }
  g.flat(tail, '#d8a0a8');
  for (const x of [9, 13, 18, 21]) g.fill(m().rect(x, 34, 2, 4), ramp('#5a5a62'));
  g.fill(m().ellipse(16, 31, 9, 5.5), fur);
  g.fill(m().poly([[3, 31], [10, 26], [12, 34]]), fur);
  g.fill(m().ellipse(10, 25, 2.5, 2.5), ramp('#d8a0a8'));
  g.dot(7, 29, '#ff4040');
  g.dot(2, 31, '#2a1a20');
  return finish(g);
}

export const PIXEL_UNITS: Record<string, () => PixelGrid> = {
  warrior,
  archer,
  mage,
  scout,
  darkEmperor,
  lykaen,
  mazoul,
  mazoulBeast,
  rogan,
  lightEmperor,
  eres,
  boar,
  sewerRat,
};

/** HUD 頭像（方形）：從立繪裁出頭到肩膀，和立繪是同一張圖、同樣的像素密度 */
export const AVATAR_SIZE = 24;

/** 裁切範圍的左上角（立繪像素座標）；人形角色的頭都在同一處，野怪是橫著的，改取頭部那一側 */
const AVATAR_ORIGIN: Record<string, [number, number]> = {
  boar: [0, 13],
  sewerRat: [0, 16],
};
const HUMANOID_ORIGIN: [number, number] = [4, 1];

export const PIXEL_AVATARS: Record<string, () => PixelGrid> = Object.fromEntries(
  Object.entries(PIXEL_UNITS).map(([id, draw]) => {
    const [x, y] = AVATAR_ORIGIN[id] ?? HUMANOID_ORIGIN;
    return [id, () => new PixelGrid(AVATAR_SIZE, AVATAR_SIZE).paste(draw(), -x, -y)];
  }),
);
