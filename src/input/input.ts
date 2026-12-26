// 滑鼠/鍵盤 → 格座標事件。只做座標轉換，指令組裝在 main.ts 的控制器。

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

  const move = (e: MouseEvent) => handlers.onHover(toTile(e));
  const leave = () => handlers.onHover(null);
  const click = (e: MouseEvent) => {
    const pos = toTile(e);
    if (pos) handlers.onClick(pos);
  };
  const context = (e: MouseEvent) => {
    e.preventDefault();
    const pos = toTile(e);
    if (pos) handlers.onRightClick?.(pos);
  };
  const key = (e: KeyboardEvent) => handlers.onKey?.(e.key);
  canvas.addEventListener('mousemove', move);
  canvas.addEventListener('mouseleave', leave);
  canvas.addEventListener('click', click);
  canvas.addEventListener('contextmenu', context);
  window.addEventListener('keydown', key);
  // 部署階段用完要拆掉，否則會和對戰的輸入同時觸發
  return () => {
    canvas.removeEventListener('mousemove', move);
    canvas.removeEventListener('mouseleave', leave);
    canvas.removeEventListener('click', click);
    canvas.removeEventListener('contextmenu', context);
    window.removeEventListener('keydown', key);
  };
}
