// 滑鼠/鍵盤 → 格座標事件，以及捲動／縮放相機（拖曳、滾輪、方向鍵或 WASD）。
// 只做座標轉換與視角操作，指令組裝在 main.ts 的控制器。

import type { Pos } from '../core/grid';
import { inBounds } from '../core/grid';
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
  mapSize: { width: number; height: number },
  handlers: InputHandlers,
): () => void {
  const toTile = (e: MouseEvent): Pos | null => {
    const rect = canvas.getBoundingClientRect();
    const pos = camera.screenToTile(e.clientX - rect.left, e.clientY - rect.top);
    return inBounds(pos, mapSize.width, mapSize.height) ? pos : null;
  };

  // 左鍵或中鍵按住拖超過幾像素就算捲動地圖，放開時不當成點擊
  const DRAG_THRESHOLD = 5;
  let press: { x: number; y: number } | null = null;
  let dragged = false;
  const down = (e: MouseEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    if (e.button === 1) e.preventDefault(); // 中鍵預設會進入自動捲動
    press = { x: e.clientX, y: e.clientY };
    dragged = false;
  };
  const up = () => {
    press = null;
  };
  const move = (e: MouseEvent) => {
    if (press && (e.buttons & 0b101) !== 0) {
      const dx = e.clientX - press.x;
      const dy = e.clientY - press.y;
      if (dragged || Math.hypot(dx, dy) > DRAG_THRESHOLD) {
        dragged = true;
        camera.panBy(dx, dy);
        press = { x: e.clientX, y: e.clientY };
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
      camera.panBy(pan[0] * camera.tileSize * 2, pan[1] * camera.tileSize * 2);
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
