// 產生像素風素材：把 src/render/pixelArt 畫的立繪、HUD 頭像、地面貼圖、岩石、磚牆與管道的貼圖、HUD 圖示、介面圖寫成 PNG，放進 src/assets/skins/pixel/。
// 用法：npm run art:pixel -- [預覽圖資料夾]
// 給了預覽圖資料夾時，另外輸出放大的總覽圖（units.png、avatars.png、terrain.png、blocks.png、icons.png、ui.png），方便檢查。

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import skills from '../src/data/skills.json';
import type { PixelGrid } from '../src/render/pixelArt/grid';
import { PIXEL_AVATARS, PIXEL_UNITS } from '../src/render/pixelArt/units';
import { PIXEL_GROUNDS, PIXEL_PROPS } from '../src/render/pixelArt/terrain';
import { pixelIcons } from '../src/render/pixelArt/icons';
import { PIXEL_BLOCKS } from '../src/render/pixelArt/sewer';
import { PIXEL_UI } from '../src/render/pixelArt/ui';
import { encodePng } from '../src/render/pixelArt/png';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const skinDir = join(root, 'src/assets/skins/pixel');

const files: [string, PixelGrid][] = [
  ...Object.entries(PIXEL_UNITS).map(([id, draw]): [string, PixelGrid] => [`units/${id}`, draw()]),
  ...Object.entries(PIXEL_AVATARS).map(([id, draw]): [string, PixelGrid] => [`avatars/${id}`, draw()]),
  ...Object.entries(PIXEL_GROUNDS).map(([id, draw]): [string, PixelGrid] => [`ground/${id}`, draw()]),
  ...Object.entries(PIXEL_PROPS).map(([id, draw]): [string, PixelGrid] => [`props/${id}`, draw()]),
  ...Object.entries(PIXEL_BLOCKS).map(([id, draw]): [string, PixelGrid] => [`blocks/${id}`, draw()]),
  ...Object.entries(pixelIcons(skills)).map(([path, grid]): [string, PixelGrid] => [`icons/${path}`, grid]),
  ...Object.entries(PIXEL_UI).map(([id, draw]): [string, PixelGrid] => [`ui/${id}`, draw()]),
];
for (const [path, grid] of files) {
  const file = join(skinDir, `${path}.png`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, encodePng(grid.w, grid.h, grid.rgba()));
}
console.log(`已寫入 ${files.length} 張圖到 ${skinDir}`);

/** 把一組圖排成一列一列、放大 k 倍，襯在 back 色的底上 */
function sheet(grids: PixelGrid[], k: number, perRow: number, back: [number, number, number]): Uint8Array & { w: number; h: number } {
  const pad = 2;
  const cw = Math.max(...grids.map((g) => g.w)) + pad * 2;
  const ch = Math.max(...grids.map((g) => g.h)) + pad * 2;
  const cols = Math.min(perRow, grids.length);
  const rows = Math.ceil(grids.length / perRow);
  const W = cw * cols * k;
  const H = ch * rows * k;
  const out = Object.assign(new Uint8Array(W * H * 4), { w: W, h: H });
  for (let i = 0; i < W * H; i++) out.set([...back, 255], i * 4);
  grids.forEach((g, n) => {
    const ox = (n % perRow) * cw + pad;
    const oy = Math.floor(n / perRow) * ch + pad;
    const rgba = g.rgba();
    for (let y = 0; y < g.h; y++) {
      for (let x = 0; x < g.w; x++) {
        const c = rgba.subarray((y * g.w + x) * 4, (y * g.w + x) * 4 + 4);
        if (!c[3]) continue;
        for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) out.set(c, (((oy + y) * k + dy) * W + (ox + x) * k + dx) * 4);
      }
    }
  });
  return out;
}

const previewDir = process.argv[2];
if (previewDir) {
  mkdirSync(previewDir, { recursive: true });
  const pick = (prefix: string) => files.filter(([p]) => p.startsWith(prefix)).map(([, g]) => g);
  const groups: [string, PixelGrid[], number, number][] = [
    ['units', pick('units/'), 6, 12],
    ['avatars', pick('avatars/'), 6, 12],
    ['terrain', [...pick('ground/'), ...pick('props/')], 5, 9],
    ['blocks', pick('blocks/'), 6, 4],
    ['icons', pick('icons/'), 4, 15],
    ['ui', pick('ui/'), 8, 6],
  ];
  for (const [name, grids, k, perRow] of groups) {
    const img = sheet(grids, k, perRow, [42, 30, 24]);
    writeFileSync(join(previewDir, `${name}.png`), encodePng(img.w, img.h, img));
  }
  console.log(`預覽圖：${previewDir}`);
}
