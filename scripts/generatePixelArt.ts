// 產生像素風素材：把 src/render/pixelArt 畫的立繪寫成 PNG，放進 src/assets/skins/pixel/。
// 用法：npm run art:pixel -- [預覽圖路徑]
// 給了預覽圖路徑時，另外輸出一張放大 6 倍、襯著隊伍色卡底的總覽圖，方便檢查。

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PIXEL_UNITS, UNIT_H, UNIT_W } from '../src/render/pixelArt/units';
import { encodePng } from '../src/render/pixelArt/png';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'src/assets/skins/pixel/units');
mkdirSync(outDir, { recursive: true });

const sprites = Object.entries(PIXEL_UNITS).map(([id, draw]) => [id, draw()] as const);
for (const [id, grid] of sprites) {
  writeFileSync(join(outDir, `${id}.png`), encodePng(grid.w, grid.h, grid.rgba()));
}
console.log(`已寫入 ${sprites.length} 張立繪到 ${outDir}`);

const preview = process.argv[2];
if (preview) {
  const k = 6;
  const pad = 4;
  const cellW = (UNIT_W + pad * 2) * k;
  const cellH = (UNIT_H + pad * 2) * k;
  const W = cellW * sprites.length;
  const H = cellH * 2;
  const out = new Uint8Array(W * H * 4);
  const backs = [[61, 143, 224], [224, 72, 61]];
  backs.forEach((back, row) => {
    for (let y = row * cellH; y < (row + 1) * cellH; y++) {
      for (let x = 0; x < W; x++) out.set([...back.map((c) => c * (0.55 + 0.35 * (1 - (y % cellH) / cellH))), 255], (y * W + x) * 4);
    }
    sprites.forEach(([, grid], i) => {
      const rgba = grid.rgba();
      for (let y = 0; y < grid.h; y++) {
        for (let x = 0; x < grid.w; x++) {
          const a = rgba[(y * grid.w + x) * 4 + 3];
          if (!a) continue;
          const c = rgba.subarray((y * grid.w + x) * 4, (y * grid.w + x) * 4 + 4);
          for (let dy = 0; dy < k; dy++) {
            for (let dx = 0; dx < k; dx++) {
              const X = i * cellW + (x + pad) * k + dx;
              const Y = row * cellH + (y + pad) * k + dy;
              out.set(c, (Y * W + X) * 4);
            }
          }
        }
      }
    });
  });
  writeFileSync(preview, encodePng(W, H, out));
  console.log(`預覽圖：${preview}`);
}
