// 縮圖：HUD 格子資訊的地形縮圖，以及地圖選單用的地形底圖＋部署區色塊＋雙方的旗座（隊伍色的小旗）與野怪點（土黃）。

import type { MapData, TileState } from '../core/state';
import type { PlayerId } from '../core/unit';
import { drawPixelTerrainAnim } from './pixelAnim';
import { drawFogTint, drawTerrainBase } from './terrainArt';
import { TEAM_PALETTES } from './unitArt';

/** ts＝一格的邊長（像素） */
export function mapPreview(map: MapData, ts: number): string {
  const c = document.createElement('canvas');
  c.width = map.width * ts;
  c.height = map.height * ts;
  const ctx = c.getContext('2d')!;
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      drawTerrainBase(ctx, map.tiles[y][x], x, y, ts, x * ts, y * ts, (dx, dy) => map.tiles[y + dy]?.[x + dx]);
      if (map.tiles[y][x].fog) drawFogTint(ctx, ts, x * ts, y * ts);
    }
  }
  for (const side of ['A', 'B'] satisfies PlayerId[]) {
    ctx.fillStyle = TEAM_PALETTES[side].glow.replace('0.55', '0.35');
    for (const p of map.deployZones[side]) ctx.fillRect(p.x * ts, p.y * ts, ts, ts);
  }
  const dot = (x: number, y: number, color: string) => {
    ctx.beginPath();
    ctx.arc((x + 0.5) * ts, (y + 0.5) * ts, ts * 0.28, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.stroke();
  };
  for (const side of ['A', 'B'] satisfies PlayerId[]) {
    for (const p of map.flagBases?.[side] ?? []) {
      // 小旗：深色旗桿加隊伍色三角旗面
      const x = p.x * ts;
      const y = p.y * ts;
      ctx.fillStyle = '#2a1a0c';
      ctx.fillRect(x + ts * 0.28, y + ts * 0.12, Math.max(1.5, ts * 0.1), ts * 0.78);
      ctx.beginPath();
      ctx.moveTo(x + ts * 0.36, y + ts * 0.12);
      ctx.lineTo(x + ts * 0.86, y + ts * 0.3);
      ctx.lineTo(x + ts * 0.36, y + ts * 0.5);
      ctx.closePath();
      ctx.fillStyle = TEAM_PALETTES[side].mid;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.stroke();
    }
  }
  for (const s of map.creepSpawns ?? []) dot(s.pos.x, s.pos.y, TEAM_PALETTES.neutral.mid);
  return c.toDataURL();
}

// ── 圖例縮圖（HUD 用） ─────────────────────────────

const thumbCache = new Map<string, string>();

export function terrainThumb(terrainId: string, fog = false, size = 18): string {
  const key = `${terrainId}${fog ? '+fog' : ''}@${size}`;
  const hit = thumbCache.get(key);
  if (hit) return hit;
  const scale = 3; // 以較大尺寸繪製後縮小，細節較清楚
  const c = document.createElement('canvas');
  c.width = c.height = size * scale;
  const ctx = c.getContext('2d')!;
  const ts = size * scale;
  const tile: TileState = { terrainId, obstacleHp: undefined, fog };
  drawTerrainBase(ctx, tile, 3, 5, ts, 0, 0, () => undefined);
  if (fog) drawFogTint(ctx, ts, 0, 0);
  drawPixelTerrainAnim(ctx, tile, 3, 5, ts, 0, 0, 0.6);
  const url = c.toDataURL();
  thumbCache.set(key, url);
  return url;
}
