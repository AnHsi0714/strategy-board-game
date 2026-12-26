// 地圖選單用的縮圖：地形底圖＋部署區色塊＋目標點（金）與野怪點（土黃）。

import type { MapData } from '../core/state';
import type { PlayerId } from '../core/unit';
import { drawTerrainBase } from './terrainArt';
import { TEAM_PALETTES } from './unitArt';

export function mapPreview(map: MapData, ts = 16): string {
  const c = document.createElement('canvas');
  c.width = map.width * ts;
  c.height = map.height * ts;
  const ctx = c.getContext('2d')!;
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      drawTerrainBase(ctx, map.tiles[y][x], x, y, ts, x * ts, y * ts, (dx, dy) => map.tiles[y + dy]?.[x + dx]);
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
  for (const p of map.objectiveSpawns ?? []) dot(p.x, p.y, '#ffc93a');
  for (const s of map.creepSpawns ?? []) dot(s.pos.x, s.pos.y, TEAM_PALETTES.neutral.mid);
  return c.toDataURL();
}
