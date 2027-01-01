// 畫布上的像素字：「俐方體11號」的點陣以 12 為一個字高，換算成實體像素後要是 12 的整數倍、落在整數像素上，筆畫才會銳利。
// 所以先把目前座標系的位置與字高換成實體像素，再以實體像素繪製；字高取最接近的倍數，鏡頭縮放時字會一級一級變大。

const FONT = `'Cubic 11', 'Microsoft JhengHei', sans-serif`;
const GRID = 12;
/** 中文字的筆畫中心在基線上方 3.5 格 */
const MIDDLE = 3.5;
const INK = '#140c1c';

interface PlacedText {
  /** 左緣、中線與寬度（實體像素） */
  left: number;
  middle: number;
  width: number;
  /** 一格點陣佔幾個實體像素 */
  k: number;
}

/** 切到實體像素座標並設定字型；只支援沒有旋轉的座標系（立面座標、螢幕座標） */
function place(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number): PlacedText {
  const m = ctx.getTransform();
  const k = Math.max(1, Math.round((size * m.a) / GRID));
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.font = `${GRID * k}px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const width = Math.round(ctx.measureText(text).width);
  return { left: Math.round(m.a * x + m.e - width / 2), middle: Math.round(m.d * y + m.f), width, k };
}

/** 以 (x, y) 為中心的文字；outline＝外框色（畫一格寬），省略＝不描邊 */
export function drawPixelText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: string, outline?: string): void {
  ctx.save();
  const { left, middle, k } = place(ctx, text, x, y, size);
  const baseline = Math.round(middle + MIDDLE * k);
  if (outline) {
    ctx.fillStyle = outline;
    // 往八個方向各移一格，描出來的邊和字的筆畫一樣方正
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (dx || dy) ctx.fillText(text, left + dx * k, baseline + dy * k);
  }
  ctx.fillStyle = color;
  ctx.fillText(text, left, baseline);
  ctx.restore();
}

/** 以 (x, y) 為中心的小標籤：深色底板加文字；太靠邊時往內移，不超出畫布左右邊 */
export function drawPixelLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: string): void {
  ctx.save();
  const t = place(ctx, text, x, y, size);
  const padX = 3 * t.k;
  const w = t.width + padX * 2;
  const h = 15 * t.k;
  const bx = Math.max(t.k, Math.min(ctx.canvas.width - w - t.k, t.left - padX));
  const by = Math.round(t.middle - h / 2);
  ctx.fillStyle = INK;
  // 四個角各缺一格
  ctx.fillRect(bx + t.k, by, w - t.k * 2, h);
  ctx.fillRect(bx, by + t.k, w, h - t.k * 2);
  ctx.fillStyle = color;
  ctx.fillText(text, bx + padX, Math.round(t.middle + MIDDLE * t.k));
  ctx.restore();
}
