import { describe, expect, it } from 'vitest';
import { Camera } from '../src/render/camera';

describe('相機（大地圖捲動與縮放）', () => {
  it('畫布不超過可用空間，地圖邊界不會捲進畫布內', () => {
    const cam = new Camera();
    const view = cam.fit(40, 30, 800, 600);
    expect(view).toEqual({ w: 800, h: 600 });
    cam.panBy(500, 500); // 往右下拖到底
    expect([cam.offsetX, cam.offsetY]).toEqual([0, 0]);
    cam.panBy(-99999, -99999);
    expect(cam.offsetX).toBe(800 - 40 * cam.tileSize);
    expect(cam.offsetY).toBe(600 - 30 * cam.tileSize);
  });

  it('小地圖的畫布就是地圖大小，不能捲動', () => {
    const cam = new Camera();
    expect(cam.fit(5, 4, 2000, 2000)).toEqual({ w: 5 * 56, h: 4 * 56 });
    cam.panBy(-100, -100);
    expect([cam.offsetX, cam.offsetY]).toEqual([0, 0]);
  });

  it('縮放時游標下的格子不動，最小縮放剛好看得到整張地圖', () => {
    const cam = new Camera();
    cam.fit(40, 30, 800, 600);
    cam.centerOn({ x: 20, y: 15 });
    const before = cam.screenToTile(400, 300);
    cam.zoomAt(1.3, 400, 300);
    expect(cam.screenToTile(400, 300)).toEqual(before);
    for (let i = 0; i < 30; i++) cam.zoomAt(0.5, 400, 300);
    expect(40 * cam.tileSize).toBeLessThanOrEqual(800);
    expect(30 * cam.tileSize).toBeLessThanOrEqual(600);
    expect(cam.screenToTile(cam.offsetX + 1, cam.offsetY + 1)).toEqual({ x: 0, y: 0 });
  });

  it('鏡頭帶到遠處的角色：地圖中間置中，靠邊時停在地圖邊界但角色仍在畫面內', () => {
    const cam = new Camera();
    cam.fit(40, 30, 800, 600);
    cam.centerOn({ x: 20, y: 15 });
    expect(cam.screenToTile(400, 300)).toEqual({ x: 20, y: 15 });
    cam.centerOn({ x: 39, y: 29 });
    const { x, y } = cam.tileToScreen({ x: 39, y: 29 });
    expect(x + cam.tileSize).toBe(800);
    expect(y + cam.tileSize).toBe(600);
  });
});
