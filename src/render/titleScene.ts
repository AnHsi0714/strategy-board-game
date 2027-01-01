// 主選單背景：黃昏時兩隊隔著一條河對峙。先在低解析度的畫布上畫好，再放大整數倍，天空、地面與角色的像素一樣大。

import { imageSize, type Skin } from './skin';

const LEFT_TEAM = ['warrior', 'archer', 'mage', 'rogan', 'lightEmperor'];
const RIGHT_TEAM = ['darkEmperor', 'scout', 'mazoul', 'lykaen', 'eres'];
/** 站位：離畫面中線的距離、腳底離畫面底端的高度；後排在前，先畫才會被前排擋住 */
const SPOTS = [
  { member: 3, dist: 82, up: 34 },
  { member: 4, dist: 124, up: 33 },
  { member: 0, dist: 62, up: 6 },
  { member: 1, dist: 104, up: 7 },
  { member: 2, dist: 142, up: 5 },
];

const SKY = ['#1b1430', '#2a1c48', '#47275a', '#7a3858', '#b85a50', '#e8964e'];
/** 4×4 網點：兩個色階之間用疏密不同的點過渡，不用漸層 */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const TILE = 32;
/** 立繪的原始大小；暫代圖比較大，也縮成這個尺寸 */
const SPRITE_W = 32;
const SPRITE_H = 40;

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};

function drawSky(ctx: CanvasRenderingContext2D, w: number, horizon: number): void {
  const img = ctx.createImageData(w, horizon);
  const colors = SKY.map(rgb);
  for (let y = 0; y < horizon; y++) {
    const t = Math.pow(y / horizon, 1.25) * (SKY.length - 1);
    for (let x = 0; x < w; x++) {
      const level = Math.min(SKY.length - 1, Math.floor(t + (BAYER[(y % 4) * 4 + (x % 4)] + 0.5) / 16));
      img.data.set([...colors[level], 255], (y * w + x) * 4);
    }
  }
  ctx.putImageData(img, 0, 0);
}

/** 河：越遠越窄，兩岸各一排土與一條亮邊；沒有水的貼圖時只塗底色 */
function drawRiver(ctx: CanvasRenderingContext2D, w: number, h: number, horizon: number, water: HTMLImageElement | null): void {
  const cx = Math.round(w / 2);
  for (let y = horizon; y < h; y++) {
    const half = Math.round(9 + (28 * (y - horizon)) / (h - horizon));
    ctx.fillStyle = '#c8a878';
    ctx.fillRect(cx - half - 3, y, half * 2 + 6, 1);
    ctx.fillStyle = '#3a2414';
    ctx.fillRect(cx - half - 2, y, half * 2 + 4, 1);
    ctx.fillStyle = '#2a5a9a';
    ctx.fillRect(cx - half, y, half * 2, 1);
    if (!water) continue;
    for (let x = -half; x < half; ) {
      // 貼圖以河中線為準往兩邊鋪，河道變寬時水波不會跟著橫移
      const sx = (((x + TILE * 4) % TILE) + TILE) % TILE;
      const n = Math.min(TILE - sx, half - x);
      ctx.drawImage(water, sx, (y - horizon) % TILE, n, 1, cx + x, y, n, 1);
      x += n;
    }
  }
}

function drawScene(ctx: CanvasRenderingContext2D, w: number, h: number, skin: Skin): void {
  ctx.imageSmoothingEnabled = false;
  const horizon = Math.round(h * 0.6);
  // 固定種子：視窗改變大小時星星與山不會整個換掉
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  drawSky(ctx, w, horizon);
  for (let i = 0; i < 60; i++) {
    ctx.fillStyle = rnd() > 0.7 ? '#fff3c0' : '#a890c8';
    ctx.fillRect(Math.floor(rnd() * w), Math.floor(rnd() * horizon * 0.5), 1, 1);
  }
  const ridge = (base: number, amp: number, color: string, step: number) => {
    ctx.fillStyle = color;
    let y = base;
    let dir = 1;
    for (let x = 0; x < w; x++) {
      if (x % step === 0) dir = rnd() > 0.5 ? 1 : -1;
      if (rnd() > 0.35) y = Math.max(base - amp, Math.min(base + amp, y + dir));
      ctx.fillRect(x, y, 1, horizon - y);
    }
  };
  ridge(horizon - 26, 12, '#5a2c52', 9);
  ridge(horizon - 11, 7, '#34203f', 6);

  const grass = skin.ground('plain');
  ctx.fillStyle = '#4a7a3a';
  ctx.fillRect(0, horizon, w, h - horizon);
  if (grass) for (let y = horizon; y < h; y += TILE) for (let x = 0; x < w; x += TILE) ctx.drawImage(grass, x, y);
  drawRiver(ctx, w, h, horizon, skin.ground('water'));
  // 黃昏的光：地面整片偏紫、壓暗一點，角色才跳得出來
  ctx.fillStyle = '#1e3a22';
  ctx.fillRect(0, horizon, w, 1);
  ctx.fillStyle = 'rgba(38, 18, 66, 0.34)';
  ctx.fillRect(0, horizon, w, h - horizon);

  const stand = (classId: string, cx: number, footY: number, mirror: boolean) => {
    const img = skin.portrait(classId);
    if (!img) return;
    ctx.fillStyle = 'rgba(20, 12, 28, 0.45)';
    ctx.fillRect(cx - 9, footY - 2, 18, 3);
    ctx.fillRect(cx - 7, footY - 3, 14, 5);
    ctx.save();
    ctx.translate(cx, footY - SPRITE_H);
    if (mirror) ctx.scale(-1, 1);
    const size = imageSize(img);
    ctx.drawImage(img, 0, 0, size.w, size.h, -SPRITE_W / 2, 0, SPRITE_W, SPRITE_H);
    ctx.restore();
  };
  for (const s of SPOTS) {
    stand(LEFT_TEAM[s.member], Math.round(w / 2) - s.dist, h - s.up, false);
    stand(RIGHT_TEAM[s.member], Math.round(w / 2) + s.dist, h - s.up, true);
  }
}

/** 畫在 canvas 上並跟著視窗大小重畫；回傳拆掉監聽的函式 */
export function mountTitleScene(canvas: HTMLCanvasElement, skin: Skin): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('瀏覽器不支援 Canvas 2D');
  const draw = () => {
    const { innerWidth: vw, innerHeight: vh } = window;
    // 一格放大幾倍：兩隊剛好站得下、高度約 200 格
    const k = Math.max(2, Math.round(Math.min(vh / 200, vw / 330)));
    canvas.width = Math.ceil(vw / k);
    canvas.height = Math.ceil(vh / k);
    canvas.style.width = `${canvas.width * k}px`;
    canvas.style.height = `${canvas.height * k}px`;
    drawScene(ctx, canvas.width, canvas.height, skin);
  };
  draw();
  window.addEventListener('resize', draw);
  return () => window.removeEventListener('resize', draw);
}
