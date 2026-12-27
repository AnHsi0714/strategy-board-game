import { describe, expect, it } from 'vitest';
import type { Pos } from '../src/core/grid';
import { Camera, type Rot } from '../src/render/camera';

/** 格子頂面中心在螢幕上的位置 */
function screenOf(cam: Camera, p: Pos): { x: number; y: number } {
  const u = cam.tileCenter(p);
  return { x: cam.offsetX + u.x * cam.zoom, y: cam.offsetY + u.y * cam.zoom };
}

function rotateTo(cam: Camera, rot: Rot): void {
  while (cam.rot !== rot) cam.rotate(1);
}

describe('相機（等角投影、旋轉、捲動與縮放）', () => {
  it('四個旋轉角度下，點每一格的中心都點到那一格', () => {
    const cam = new Camera();
    cam.fit(7, 5, 2000, 2000);
    for (const rot of [0, 1, 2, 3] as const) {
      rotateTo(cam, rot);
      for (let y = 0; y < 5; y++) {
        for (let x = 0; x < 7; x++) {
          const s = screenOf(cam, { x, y });
          expect(cam.screenToTile(s.x, s.y)).toEqual({ x, y });
        }
      }
    }
  });

  it('高地依高度抬起：點抬起後的頂面點到高地；被前方高地擋住的位置點到前方那格', () => {
    const cam = new Camera();
    const heights = new Map([['2,2', 2]]);
    cam.fit(5, 5, 2000, 2000);
    cam.heightAt = (x, y) => heights.get(`${x},${y}`) ?? 0;
    const top = screenOf(cam, { x: 2, y: 2 });
    expect(cam.screenToTile(top.x, top.y)).toEqual({ x: 2, y: 2 });
    // 正後方的 (1,1) 中心在畫面上正好落在高 2 的 (2,2) 側面後面
    const behind = cam.project(1.5, 1.5, 0);
    const p = { x: cam.offsetX + behind.x * cam.zoom, y: cam.offsetY + behind.y * cam.zoom };
    expect(cam.screenToTile(p.x, p.y)).toEqual({ x: 2, y: 2 });
  });

  it('點在立起來的棋子身上選到棋子所在的格子，即使那個位置在畫面上屬於後方的格子', () => {
    const cam = new Camera();
    cam.fit(5, 5, 2000, 2000);
    const behind = screenOf(cam, { x: 1, y: 1 });
    expect(cam.screenToTile(behind.x, behind.y)).toEqual({ x: 1, y: 1 });
    cam.pickFigure = () => ({ x: 2, y: 2 });
    expect(cam.screenToTile(behind.x, behind.y)).toEqual({ x: 2, y: 2 });
  });

  it('地圖外點不到格子', () => {
    const cam = new Camera();
    cam.fit(5, 5, 2000, 2000);
    expect(cam.screenToTile(1, 1)).toBeNull();
  });

  it('小地圖置中，不能捲動', () => {
    const cam = new Camera();
    cam.fit(5, 4, 2000, 2000);
    const before = [cam.offsetX, cam.offsetY];
    cam.panBy(-100, -100);
    expect([cam.offsetX, cam.offsetY]).toEqual(before);
  });

  it('縮放時游標下的格子不動，縮到最小時整張地圖都在畫布內', () => {
    const cam = new Camera();
    cam.fit(40, 30, 800, 600);
    cam.centerOn({ x: 20, y: 15 });
    const before = cam.screenToTile(400, 300);
    cam.zoomAt(1.3, 400, 300);
    expect(cam.screenToTile(400, 300)).toEqual(before);
    for (let i = 0; i < 30; i++) cam.zoomAt(0.5, 400, 300);
    for (const corner of [{ x: 0, y: 0 }, { x: 39, y: 0 }, { x: 0, y: 29 }, { x: 39, y: 29 }]) {
      const s = screenOf(cam, corner);
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThanOrEqual(800);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeLessThanOrEqual(600);
    }
  });

  it('鏡頭帶到角色：地圖中間置中，靠邊時角色仍在畫面內', () => {
    const cam = new Camera();
    cam.fit(40, 30, 800, 600);
    cam.centerOn({ x: 20, y: 15 });
    expect(cam.screenToTile(400, 300)).toEqual({ x: 20, y: 15 });
    cam.centerOn({ x: 39, y: 29 });
    const s = screenOf(cam, { x: 39, y: 29 });
    expect(s.x).toBeGreaterThan(0);
    expect(s.x).toBeLessThan(800);
    expect(s.y).toBeGreaterThan(0);
    expect(s.y).toBeLessThan(600);
  });

  it('旋轉時畫面中央看的格子維持在中央', () => {
    const cam = new Camera();
    cam.fit(40, 30, 800, 600);
    cam.centerOn({ x: 20, y: 12 });
    for (let i = 0; i < 4; i++) {
      cam.rotate(1);
      const center = cam.screenToTile(400, 300);
      expect(center).not.toBeNull();
      if (!center) return;
      expect(Math.abs(center.x - 20) + Math.abs(center.y - 12)).toBeLessThanOrEqual(1);
    }
    expect(cam.rot).toBe(0);
  });
});
