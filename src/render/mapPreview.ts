// 地圖選單用的縮圖：地形底圖＋部署區色塊＋雙方的旗座（隊伍色的小旗）與野怪點（土黃）。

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
