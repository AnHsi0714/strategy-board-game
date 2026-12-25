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
): void {
  const toTile = (e: MouseEvent): Pos | null => {
    const rect = canvas.getBoundingClientRect();
    const pos = camera.screenToTile(e.clientX - rect.left, e.clientY - rect.top);
    return inBounds(pos, mapSize.width, mapSize.height) ? pos : null;
  };

  canvas.addEventListener('mousemove', (e) => handlers.onHover(toTile(e)));
  canvas.addEventListener('mouseleave', () => handlers.onHover(null));
  canvas.addEventListener('click', (e) => {
    const pos = toTile(e);
    if (pos) handlers.onClick(pos);
  });
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const pos = toTile(e);
    if (pos) handlers.onRightClick?.(pos);
  });
  window.addEventListener('keydown', (e) => handlers.onKey?.(e.key));
}
