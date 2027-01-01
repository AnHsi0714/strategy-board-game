// 滑鼠/鍵盤 → 格座標事件，以及操作相機：左鍵或中鍵拖曳捲動（像手機拖地圖），右鍵左右拖曳旋轉、上下拖曳調俯角，
// 方向鍵／WASD 捲動，滾輪縮放，Q／E 轉 90°，R／F 調俯角。
// 只做座標轉換與視角操作，指令組裝在 main.ts 的控制器。

import type { Pos } from '../core/grid';
import type { Camera } from '../render/camera';

export interface InputHandlers {
  onHover(pos: Pos | null): void;
  onClick(pos: Pos): void;
  onRightClick?(pos: Pos): void;
  onKey?(key: string): void;
}

export function attachInput(
  canvas: HTMLCanvasElement,
  camera: Camera,
  handlers: InputHandlers,
): () => void {
  const toTile = (e: MouseEvent): Pos | null => {
    const rect = canvas.getBoundingClientRect();
    return camera.screenToTile(e.clientX - rect.left, e.clientY - rect.top);
  };

  // 按住拖超過幾像素才算拖曳，放開時不當成點擊（右鍵拖完也不攻擊）
  const DRAG_THRESHOLD = 5;
  /** 右鍵橫向每拖 200 像素轉 90°；縱向同樣的比例調俯角 */
  const ROTATE_PER_PX = Math.PI / 400;
  /** R／F 每按一次調整的俯角 */
  const TILT_STEP = Math.PI / 36;
  let press: { x: number; y: number; button: number } | null = null;
  let dragged = false;
  const down = (e: MouseEvent) => {
    if (e.button > 2) return;
    if (e.button === 1) e.preventDefault(); // 中鍵預設會進入自動捲動
    press = { x: e.clientX, y: e.clientY, button: e.button };
    dragged = false;
  };
  const up = () => {
    press = null;
  };
  const move = (e: MouseEvent) => {
    if (press && (e.buttons & 0b111) !== 0) {
      const dx = e.clientX - press.x;
      const dy = e.clientY - press.y;
      if (dragged || Math.hypot(dx, dy) > DRAG_THRESHOLD) {
        dragged = true;
        // 往右拖＝把棋盤往右轉、往下拖＝把棋盤前緣往下壓（看得更接近正上方），像抓著桌上的棋盤轉
        if (press.button === 2) {
          camera.rotateBy(-dx * ROTATE_PER_PX);
          camera.tiltBy(dy * ROTATE_PER_PX);
        } else camera.panBy(dx, dy);
        press = { ...press, x: e.clientX, y: e.clientY };
      }
    }
    handlers.onHover(toTile(e));
  };
  const leave = () => handlers.onHover(null);
  const click = (e: MouseEvent) => {
    if (dragged) {
      dragged = false;
      return;
    }
    const pos = toTile(e);
    if (pos) handlers.onClick(pos);
  };
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    camera.zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - rect.left, e.clientY - rect.top);
    handlers.onHover(toTile(e));
  };
  const context = (e: MouseEvent) => {
    e.preventDefault();
    if (dragged) return;
    const pos = toTile(e);
    if (pos) handlers.onRightClick?.(pos);
  };
  const PAN_KEYS: Record<string, [number, number]> = {
    ArrowUp: [0, 1], w: [0, 1], W: [0, 1],
    ArrowDown: [0, -1], s: [0, -1], S: [0, -1],
    ArrowLeft: [1, 0], a: [1, 0], A: [1, 0],
    ArrowRight: [-1, 0], d: [-1, 0], D: [-1, 0],
  };
  const key = (e: KeyboardEvent) => {
    const pan = PAN_KEYS[e.key];
    if (pan) {
      e.preventDefault(); // 方向鍵預設會捲動整個頁面
      camera.panBy(pan[0] * camera.panStep * 2, pan[1] * camera.panStep);
      return;
    }
    if (e.key === 'q' || e.key === 'Q' || e.key === 'e' || e.key === 'E') {
      camera.rotate(e.key.toLowerCase() === 'e' ? 1 : -1);
      return;
    }
    if (e.key === 'r' || e.key === 'R' || e.key === 'f' || e.key === 'F') {
      camera.tiltBy(e.key.toLowerCase() === 'r' ? TILT_STEP : -TILT_STEP);
      return;
    }
    handlers.onKey?.(e.key);
  };
  canvas.addEventListener('mousedown', down);
  window.addEventListener('mouseup', up);
  canvas.addEventListener('wheel', wheel, { passive: false });
  canvas.addEventListener('mousemove', move);
  canvas.addEventListener('mouseleave', leave);
  canvas.addEventListener('click', click);
  canvas.addEventListener('contextmenu', context);
  window.addEventListener('keydown', key);
  // 部署階段用完要拆掉，否則會和對戰的輸入同時觸發
  return () => {
    canvas.removeEventListener('mousedown', down);
    window.removeEventListener('mouseup', up);
    canvas.removeEventListener('wheel', wheel);
    canvas.removeEventListener('mousemove', move);
    canvas.removeEventListener('mouseleave', leave);
    canvas.removeEventListener('click', click);
    canvas.removeEventListener('contextmenu', context);
    window.removeEventListener('keydown', key);
  };
}
