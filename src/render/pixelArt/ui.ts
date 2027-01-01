// 像素風介面圖：石板面板的鐵框、石牆底圖、屬性小圖示、下拉箭頭、旗子、模式圖案與手機轉向圖。
// 尺寸小、每一格都要講究的用字元點陣直接畫；較大的圖案用形狀組合，和 HUD 圖示同一套明暗。

import { PixelGrid, ramp } from './grid';

/** 外框：和立繪同一個帶紫的近黑色 */
const INK = '#140c1c';

/** 字元點陣 → 像素圖；'.'＝透明，其他字元查色票 */
function bitmap(rows: string[], palette: Record<string, string>): PixelGrid {
  const g = new PixelGrid(rows[0].length, rows.length);
  rows.forEach((row, y) => {
    if (row.length !== g.w) throw new Error(`點陣第 ${y} 列寬度不一致：${row}`);
    [...row].forEach((ch, x) => {
      if (ch === '.') return;
      const c = palette[ch];
      if (!c) throw new Error(`色票沒有 ${ch}`);
      g.dot(x, y, c);
    });
  });
  return g;
}

/** 面板外框（九宮格）：四邊各 5 格、中間填滿石板底色；角上是黃銅鉚釘 */
const FRAME = [
  '.KKKKKKKKKKKK.',
  'KHHHHHHHHHHHLK',
  'KHGgFFFFFFGgLK',
  'KHggFFFFFFggLK',
  'KHFFKKKKKKFFLK',
  'KHFFKPPPPKFFLK',
  'KHFFKPPPPKFFLK',
  'KHFFKPPPPKFFLK',
  'KHFFKPPPPKFFLK',
  'KHFFKKKKKKFFLK',
  'KHGgFFFFFFGgLK',
  'KHggFFFFFFggLK',
  'KLLLLLLLLLLLLK',
  '.KKKKKKKKKKKK.',
];

const SHIELD = ['BBBBBBBB', 'BhhBBBBD', 'BhBBBBBD', 'BhBBBBBD', 'BBBBBBBD', '.BBBBBD.', '..BBBD..', '...BD...'];

/** 屬性小圖示（8×8），鍵名與 core 的屬性欄位一致 */
const STATS: Record<string, [string[], Record<string, string>]> = {
  maxHp: [
    ['.RR..RR.', 'RhRRRRRR', 'RhRRRRRD', 'RRRRRRRD', '.RRRRRD.', '..RRRD..', '...RD...', '........'],
    { R: '#e0483d', h: '#ffb0a0', D: '#9a2420' },
  ],
  energy: [
    ['....YYY.', '...YYY..', '..YYY...', '.YYYYYY.', '....YY..', '...YY...', '..YY....', '..Y.....'],
    { Y: '#f0b020' },
  ],
  pAtk: [
    ['......WW', '.....WWs', '....WWs.', 'g..WWs..', 'gg.Ws...', '.gg.....', '.bgg....', 'b..g....'],
    { W: '#dfe6ee', s: '#8a94a4', g: '#d9a630', b: '#a8713a' },
  ],
  mAtk: [
    ['...M....', '...M....', '..MhM...', 'MMhhhMM.', '..MhM...', '...M....', '...M..M.', '......M.'],
    { M: '#b478f0', h: '#f4e4ff' },
  ],
  pDef: [SHIELD, { B: '#5a9ae0', h: '#d0e8ff', D: '#2f5a94' }],
  mDef: [SHIELD, { B: '#9a6ae0', h: '#e4d0ff', D: '#5a2f96' }],
  speed: [
    ['S..S....', 'SS.SS...', '.SS.SS..', '..SS.SS.', '.SS.SS..', 'SS.SS...', 'S..S....', '........'],
    { S: '#3ab08a' },
  ],
  atkRange: [
    ['.....AAA', '......AA', '.....A.A', '....A...', '...A....', 'f.A.....', 'ff......', 'fff.....'],
    { A: '#c88a3a', f: '#e0483d' },
  ],
  vision: [
    ['........', '..EEEE..', '.EwwwwE.', 'EwwPPwwE', 'EwwPPwwE', '.EwwwwE.', '..EEEE..', '........'],
    { E: '#7f97ae', w: '#f4f8ff', P: '#2a7ac0' },
  ],
  gold: [
    ['..GGGG..', '.GhhGGg.', 'GhGGGGgg', 'GhGggGgg', 'GhGggGgg', 'GGGGGGgg', '.GGGGgg.', '..gggg..'],
    { G: '#f0b93a', h: '#fff0b0', g: '#a87412' },
  ],
};

/** 下拉選單的箭頭 */
const ARROW = ['........', '........', 'PPPPPPP.', '.PPPPP..', '..PPP...', '...P....', '........', '........'];

const FLAG = [
  'K...........',
  'KCCCCCCCC...',
  'KCcCCCCCCCC.',
  'KCCCCCCCCCC.',
  'KCCCCCCCCC..',
  'KDDDDDDDD...',
  'K...........',
  'K...........',
  'K...........',
  'K...........',
  'K...........',
  'KK..........',
];

/** 石牆底圖（32×32，上下左右接得起來）：兩排錯開的石磚，明暗壓得很低，才不會搶走前面的面板 */
function wall(): PixelGrid {
  const g = new PixelGrid(32, 32);
  const all = g.mask().rect(0, 0, 32, 32);
  g.flat(all, '#1c1d26');
  for (const [y, joint] of [[0, 31], [16, 15]]) {
    g.flat(g.mask().rect(0, y + 15, 32, 1).rect(joint, y, 1, 16), '#12131a');
    g.flat(g.mask().rect(0, y, 32, 1).rect((joint + 1) % 32, y, 1, 15), '#23242f');
    g.dot(joint, y, '#12131a');
  }
  // 零星的坑洞，免得整片牆像格線
  for (const [x, y] of [[6, 5], [7, 5], [21, 9], [25, 22], [4, 27], [5, 27], [11, 20]]) g.dot(x, y, '#181921');
  for (const [x, y] of [[13, 7], [14, 7], [27, 4], [20, 26], [8, 23]]) g.dot(x, y, '#20212b');
  return g;
}

/** 一把斜放的劍，劍尖朝右上；mirror＝左右相反。線條只有兩格寬，用平塗加一條亮邊，套三階明暗會整把變暗 */
function swordShape(g: PixelGrid, mirror: boolean): void {
  const stroke = (x0: number, y0: number, x1: number, y1: number, thick: number, color: string) => {
    const x = (v: number) => (mirror ? 23 - v : v);
    g.flat(g.mask().line(x(x0), y0, x(x1), y1, thick), color);
  };
  stroke(7, 16, 20, 3, 3, '#9aa6b6');
  stroke(7, 16, 20, 3, 2, '#dfe6ee');
  stroke(4, 13, 10, 19, 2, '#d9a630');
  stroke(2, 21, 5, 18, 2, '#a8713a');
}

function annihilation(): PixelGrid {
  const g = new PixelGrid(24, 24);
  swordShape(g, false);
  swordShape(g, true);
  return g.outline(INK);
}

/** 搶奪戰：藍、紅兩支旗背對背插在旗座上 */
function ctf(): PixelGrid {
  const g = new PixelGrid(24, 24);
  g.fill(g.mask().rect(3, 19, 18, 3), ramp('#6a7284'));
  for (const [pole, dir, color] of [[10, -1, '#3d8fe0'], [13, 1, '#e0483d']] as const) {
    g.fill(g.mask().rect(pole, 3, 1, 16), ramp('#8a5a2b'));
    const cloth = g.mask();
    for (let i = 1; i <= 8; i++) cloth.rect(pole + dir * i, 4 + (i > 5 ? 1 : 0), 1, i === 8 ? 5 : 7);
    g.fill(cloth, ramp(color));
    g.dot(pole, 2, '#f0b93a');
  }
  return g.outline(INK);
}

/** 手機由直轉橫：直立的手機（暗）、轉向箭頭、橫放的手機（亮） */
function rotate(): PixelGrid {
  const g = new PixelGrid(24, 24);
  g.fill(g.mask().rect(2, 2, 8, 14), ramp('#565c6b'));
  g.flat(g.mask().rect(3, 4, 6, 10), '#22242d');
  g.fill(g.mask().rect(8, 14, 14, 8), ramp('#c8d2de'));
  g.flat(g.mask().rect(10, 15, 10, 6), '#3d8fe0');
  g.flat(g.mask().line(13, 4, 16, 4).line(17, 5, 18, 6).line(18, 6, 18, 9), '#f0b93a');
  g.flat(g.mask().rect(16, 9, 5, 1).rect(17, 10, 3, 1).rect(18, 11, 1, 1), '#f0b93a');
  return g.outline(INK);
}

/** 介面圖：檔名（不含副檔名）→ 產生像素圖 */
export const PIXEL_UI: Record<string, () => PixelGrid> = {
  frame: () => bitmap(FRAME, { K: INK, H: '#8a92a3', F: '#565c6b', L: '#383c48', G: '#ffe08a', g: '#a87412', P: '#2d303b' }),
  wall,
  ...Object.fromEntries(Object.entries(STATS).map(([id, [rows, palette]]) => [id, () => bitmap(rows, palette)])),
  arrow: () => bitmap(ARROW, { P: '#b4b6bd' }),
  flagA: () => bitmap(FLAG, { K: '#a8713a', C: '#3d8fe0', c: '#cfe6ff', D: '#1f5aa0' }),
  flagB: () => bitmap(FLAG, { K: '#a8713a', C: '#e0483d', c: '#ffd8cf', D: '#94241e' }),
  annihilation,
  ctf,
  rotate,
};
