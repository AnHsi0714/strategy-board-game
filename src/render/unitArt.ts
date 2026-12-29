// 單位美術：棋子（陣營色底盤＋金屬框＋職業圖示）、血條、HUD 用的頭像。
// 職業圖示以向量路徑繪製，新職業只要在 ICONS 加一個繪製函式。

import type { Side } from '../core/unit';
import { type Skin, type SkinImage, imageSize } from './skin';

export interface TeamPalette {
  light: string;
  mid: string;
  dark: string;
  rim: string;
  glow: string;
}

export const TEAM_PALETTES: Record<Side, TeamPalette> = {
  A: { light: '#8fd0ff', mid: '#3d8fe0', dark: '#173f7a', rim: '#cfe6ff', glow: 'rgba(80,170,255,0.55)' },
  B: { light: '#ffa090', mid: '#e0483d', dark: '#7a1a17', rim: '#ffd8cf', glow: 'rgba(255,90,80,0.55)' },
  neutral: { light: '#d8c890', mid: '#8a7a44', dark: '#3e351a', rim: '#efe4c0', glow: 'rgba(220,200,120,0.55)' },
};

export const TEAM_NAMES: Record<Side, string> = { A: '藍方', B: '紅方', neutral: '中立' };

type IconFn = (ctx: CanvasRenderingContext2D, s: number) => void;

/** 圖示座標系：原點在棋子中心，s = 棋子半徑 */
const ICONS: Record<string, IconFn> = {
  warrior(ctx, s) {
    ctx.save();
    ctx.rotate(-Math.PI / 4);
    // 劍身
    const bl = s * 1.05;
    const bw = s * 0.15;
    const g = ctx.createLinearGradient(-bw, 0, bw, 0);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.5, '#e6ecf2');
    g.addColorStop(1, '#9aa6b4');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, -bl * 0.72);
    ctx.lineTo(bw, -bl * 0.55);
    ctx.lineTo(bw, bl * 0.18);
    ctx.lineTo(-bw, bl * 0.18);
    ctx.lineTo(-bw, -bl * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 1;
    ctx.stroke();
    // 護手
    ctx.fillStyle = '#f2c94c';
    ctx.fillRect(-s * 0.4, bl * 0.18, s * 0.8, s * 0.13);
    ctx.strokeRect(-s * 0.4, bl * 0.18, s * 0.8, s * 0.13);
    // 握柄＋柄頭
    ctx.fillStyle = '#6b4226';
    ctx.fillRect(-s * 0.07, bl * 0.31, s * 0.14, s * 0.28);
    ctx.fillStyle = '#f2c94c';
    ctx.beginPath();
    ctx.arc(0, bl * 0.31 + s * 0.32, s * 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  },
  archer(ctx, s) {
    ctx.save();
    ctx.rotate(-Math.PI / 4);
    // 弓臂
    ctx.strokeStyle = '#8a5a2b';
    ctx.lineWidth = s * 0.16;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(-s * 0.35, 0, s * 0.72, -Math.PI * 0.42, Math.PI * 0.42);
    ctx.stroke();
    ctx.strokeStyle = '#d9a066';
    ctx.lineWidth = s * 0.06;
    ctx.beginPath();
    ctx.arc(-s * 0.35, 0, s * 0.72, -Math.PI * 0.4, Math.PI * 0.4);
    ctx.stroke();
    // 弦
    const ex = -s * 0.35 + Math.cos(Math.PI * 0.42) * s * 0.72;
    const ey = Math.sin(Math.PI * 0.42) * s * 0.72;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(ex, -ey);
    ctx.lineTo(-s * 0.05, 0);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    // 箭
    ctx.strokeStyle = '#f4f4f4';
    ctx.lineWidth = s * 0.07;
    ctx.beginPath();
    ctx.moveTo(-s * 0.1, 0);
    ctx.lineTo(s * 0.72, 0);
    ctx.stroke();
    ctx.fillStyle = '#dfe6ee';
    ctx.beginPath();
    ctx.moveTo(s * 0.88, 0);
    ctx.lineTo(s * 0.66, -s * 0.13);
    ctx.lineTo(s * 0.66, s * 0.13);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#e8574a';
    ctx.beginPath();
    ctx.moveTo(-s * 0.1, 0);
    ctx.lineTo(-s * 0.3, -s * 0.12);
    ctx.lineTo(-s * 0.18, 0);
    ctx.lineTo(-s * 0.3, s * 0.12);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  },
  scout(ctx, s) {
    // 三叉戟＋水波
    ctx.save();
    ctx.rotate(Math.PI / 6);
    ctx.strokeStyle = '#d8e6f0';
    ctx.fillStyle = '#d8e6f0';
    ctx.lineCap = 'round';
    ctx.lineWidth = s * 0.12;
    ctx.beginPath();
    ctx.moveTo(0, s * 0.9);
    ctx.lineTo(0, -s * 0.45);
    ctx.stroke();
    ctx.lineWidth = s * 0.09;
    ctx.beginPath();
    ctx.moveTo(-s * 0.38, -s * 0.55);
    ctx.quadraticCurveTo(-s * 0.38, -s * 0.18, 0, -s * 0.18);
    ctx.quadraticCurveTo(s * 0.38, -s * 0.18, s * 0.38, -s * 0.55);
    ctx.stroke();
    for (const x of [-s * 0.38, 0, s * 0.38]) {
      ctx.beginPath();
      ctx.moveTo(x, -s * 0.95);
      ctx.lineTo(x + s * 0.11, -s * 0.6);
      ctx.lineTo(x - s * 0.11, -s * 0.6);
      ctx.closePath();
      ctx.fill();
    }
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.6);
    ctx.lineTo(0, -s * 0.4);
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = '#7fe0ff';
    ctx.lineWidth = s * 0.09;
    ctx.beginPath();
    ctx.moveTo(-s * 0.8, s * 0.55);
    ctx.quadraticCurveTo(-s * 0.55, s * 0.35, -s * 0.3, s * 0.55);
    ctx.quadraticCurveTo(-s * 0.05, s * 0.75, s * 0.2, s * 0.55);
    ctx.stroke();
  },
  mage(ctx, s) {
    ctx.save();
    ctx.rotate(Math.PI / 7);
    // 法杖
    ctx.strokeStyle = '#7a4e2a';
    ctx.lineWidth = s * 0.13;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, s * 0.85);
    ctx.lineTo(0, -s * 0.35);
    ctx.stroke();
    // 杖頭托架
    ctx.strokeStyle = '#f2c94c';
    ctx.lineWidth = s * 0.08;
    ctx.beginPath();
    ctx.arc(0, -s * 0.55, s * 0.26, Math.PI * 0.15, Math.PI * 0.85, true);
    ctx.stroke();
    // 寶珠
    const og = ctx.createRadialGradient(-s * 0.08, -s * 0.66, s * 0.02, 0, -s * 0.58, s * 0.24);
    og.addColorStop(0, '#ffffff');
    og.addColorStop(0.4, '#d6a8ff');
    og.addColorStop(1, '#7b3fd1');
    ctx.fillStyle = og;
    ctx.shadowColor = '#c38bff';
    ctx.shadowBlur = s * 0.5;
    ctx.beginPath();
    ctx.arc(0, -s * 0.58, s * 0.21, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // 星點
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    for (const [x, y, r] of [
      [-s * 0.55, -s * 0.25, s * 0.07],
      [s * 0.5, s * 0.1, s * 0.05],
      [-s * 0.35, s * 0.45, s * 0.04],
    ]) {
      ctx.beginPath();
      ctx.moveTo(x, y - r * 2);
      ctx.lineTo(x + r * 0.5, y - r * 0.5);
      ctx.lineTo(x + r * 2, y);
      ctx.lineTo(x + r * 0.5, y + r * 0.5);
      ctx.lineTo(x, y + r * 2);
      ctx.lineTo(x - r * 0.5, y + r * 0.5);
      ctx.lineTo(x - r * 2, y);
      ctx.lineTo(x - r * 0.5, y - r * 0.5);
      ctx.closePath();
      ctx.fill();
    }
  },
};

export interface TokenOptions {
  owner: Side;
  classId?: string;
  /** 沒有對應圖示時顯示的字 */
  fallbackChar: string;
  /** 0–1：受擊白閃強度 */
  flash?: number;
  /** 0–1：整體透明度（陣亡淡出） */
  alpha?: number;
  /** 已行動完畢＝灰階暗化 */
  dimmed?: boolean;
}

/** 在 (cx, cy) 畫半徑 r 的棋子（不含陰影與血條） */
export function drawToken(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, o: TokenOptions): void {
  const pal = TEAM_PALETTES[o.owner];
  ctx.save();
  ctx.globalAlpha = o.alpha ?? 1;
  ctx.translate(cx, cy);

  // 外框（金屬環）
  const rim = ctx.createLinearGradient(-r, -r, r, r);
  rim.addColorStop(0, '#fff6d8');
  rim.addColorStop(0.45, '#d8b860');
  rim.addColorStop(1, '#6e5420');
  ctx.fillStyle = rim;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // 陣營底盤
  const body = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r * 0.9);
  body.addColorStop(0, pal.light);
  body.addColorStop(0.55, pal.mid);
  body.addColorStop(1, pal.dark);
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.84, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // 圖示
  const icon = o.classId ? ICONS[o.classId] : undefined;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = r * 0.15;
  ctx.shadowOffsetY = r * 0.05;
  if (icon) {
    icon(ctx, r * 0.72);
  } else {
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${Math.floor(r * 0.9)}px 'Microsoft JhengHei', sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(o.fallbackChar, 0, r * 0.05);
  }
  ctx.restore();

  // 玻璃高光
  const gloss = ctx.createLinearGradient(0, -r * 0.84, 0, 0);
  gloss.addColorStop(0, 'rgba(255,255,255,0.45)');
  gloss.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gloss;
  ctx.beginPath();
  ctx.ellipse(0, -r * 0.42, r * 0.62, r * 0.36, 0, 0, Math.PI * 2);
  ctx.fill();

  if (o.dimmed) {
    ctx.fillStyle = 'rgba(20,22,28,0.45)';
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
  }
  if (o.flash && o.flash > 0) {
    ctx.fillStyle = `rgba(255,255,255,${o.flash * 0.85})`;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** 立牌（卡牌加底座）的總高度，以棋子半徑 r 為單位 */
export const STANDEE_H = 2.45;

/**
 * 立牌：隊伍色圓底座上立一張卡牌，卡面印角色立繪（外部圖片，藍紅兩方共用同一張），
 * 卡框與底座用隊伍色區分敵我。(cx, footY) 為落腳點。
 */
export function drawStandee(ctx: CanvasRenderingContext2D, cx: number, footY: number, r: number, img: SkinImage, o: TokenOptions): void {
  const pal = TEAM_PALETTES[o.owner];
  const w = r * 1.7;
  const h = r * (STANDEE_H - 0.15);
  const x = cx - w / 2;
  const y = footY - r * STANDEE_H;
  ctx.save();
  ctx.globalAlpha = o.alpha ?? 1;
  // 底座：圓盤加厚度
  ctx.fillStyle = pal.dark;
  ctx.beginPath();
  ctx.ellipse(cx, footY + r * 0.12, r, r * 0.45, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pal.mid;
  ctx.beginPath();
  ctx.ellipse(cx, footY, r, r * 0.45, 0, 0, Math.PI * 2);
  ctx.fill();
  // 卡牌：白邊、隊伍色漸層底，立繪以 cover 方式填滿、底部對齊
  ctx.fillStyle = '#f6efe0';
  roundRect(ctx, x, y, w, h, r * 0.22);
  ctx.fill();
  const pad = r * 0.12;
  ctx.save();
  roundRect(ctx, x + pad, y + pad, w - pad * 2, h - pad * 2, r * 0.15);
  ctx.clip();
  const bg = ctx.createLinearGradient(0, y, 0, y + h);
  bg.addColorStop(0, pal.light);
  bg.addColorStop(1, pal.dark);
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);
  const iw = w - pad * 2;
  const ih = h - pad * 2;
  const size = imageSize(img);
  const k = Math.max(iw / size.w, ih / size.h);
  const dw = size.w * k;
  const dh = size.h * k;
  ctx.drawImage(img, cx - dw / 2, y + pad + ih - dh, dw, dh);
  if (o.dimmed) {
    ctx.fillStyle = 'rgba(20,22,28,0.45)';
    ctx.fillRect(x, y, w, h);
  }
  if (o.flash && o.flash > 0) {
    ctx.fillStyle = `rgba(255,255,255,${o.flash * 0.85})`;
    ctx.fillRect(x, y, w, h);
  }
  ctx.restore();
  ctx.strokeStyle = pal.mid;
  ctx.lineWidth = Math.max(1.5, r * 0.1);
  roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, r * 0.22);
  ctx.stroke();
  ctx.restore();
}

/** 棋子右上角的狀態標記：增益為綠色上箭頭、減益為紅色下箭頭，由上往下排 */
export function drawStatusPips(ctx: CanvasRenderingContext2D, cx: number, top: number, r: number, kinds: ('buff' | 'debuff')[]): void {
  const s = r * 0.2;
  kinds.forEach((kind, i) => {
    const x = cx + r * 0.95;
    const y = top + s + i * s * 2.3;
    const up = kind === 'buff' ? -1 : 1;
    ctx.fillStyle = kind === 'buff' ? '#2f9a4a' : '#b8322a';
    ctx.strokeStyle = 'rgba(10,12,16,0.85)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x, y, s, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(x, y + up * s * 0.6);
    ctx.lineTo(x - s * 0.55, y - up * s * 0.35);
    ctx.lineTo(x + s * 0.55, y - up * s * 0.35);
    ctx.closePath();
    ctx.fill();
  });
}

/** 棋子下方的橢圓投影 */
export function drawTokenShadow(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, lift: number): void {
  ctx.fillStyle = `rgba(0,0,0,${0.38 - lift * 0.01})`;
  ctx.beginPath();
  ctx.ellipse(cx, cy + r * 0.9, r * (0.95 - lift * 0.01), r * 0.32, 0, 0, Math.PI * 2);
  ctx.fill();
}

/** 血條＋能量條（棋子下方） */
export function drawUnitBars(
  ctx: CanvasRenderingContext2D,
  cx: number,
  top: number,
  w: number,
  hpRatio: number,
  energyRatio: number,
  shieldRatio: number,
): void {
  const h = Math.max(4, w * 0.12);
  const x = cx - w / 2;
  ctx.fillStyle = 'rgba(10,12,16,0.8)';
  roundRect(ctx, x - 1.5, top - 1.5, w + 3, h + 6, 2.5);
  ctx.fill();
  // 生命
  const hp = Math.max(0, Math.min(1, hpRatio));
  const hpColor = hp > 0.5 ? ['#7be37b', '#2f9a3f'] : hp > 0.25 ? ['#ffd36b', '#d08a1a'] : ['#ff7b6b', '#b8241a'];
  const g = ctx.createLinearGradient(0, top, 0, top + h);
  g.addColorStop(0, hpColor[0]);
  g.addColorStop(1, hpColor[1]);
  ctx.fillStyle = g;
  ctx.fillRect(x, top, w * hp, h);
  // 護盾（疊在血條上緣的亮條）
  if (shieldRatio > 0) {
    ctx.fillStyle = 'rgba(200,225,255,0.85)';
    ctx.fillRect(x, top, w * Math.min(1, shieldRatio), Math.max(1, h * 0.3));
  }
  // 刻度
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  for (let i = 1; i < 4; i++) ctx.fillRect(x + (w * i) / 4, top, 1, h);
  // 能量
  ctx.fillStyle = 'rgba(40,40,30,0.9)';
  ctx.fillRect(x, top + h + 1.5, w, 2.5);
  ctx.fillStyle = '#f2d13c';
  ctx.fillRect(x, top + h + 1.5, w * Math.max(0, Math.min(1, energyRatio)), 2.5);
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ── HUD 頭像 ─────────────────────────────────────

const portraitCache = new Map<string, string>();

/**
 * HUD、選角等處的頭像（data URL，size 為顯示大小）：風格有頭像圖時放進隊伍色的方框；
 * 沒有就畫棋子圓盤（陣營底盤加角色圖示）
 */
export function unitPortrait(skin: Skin, owner: Side, classId: string | undefined, fallbackChar: string, size = 40): string {
  const key = `${skin.id}|${owner}|${classId}|${fallbackChar}|${size}`;
  const hit = portraitCache.get(key);
  if (hit) return hit;
  const avatar = skin.avatar(classId);
  const url = avatar ? framedAvatar(avatar, owner, size, skin.pixelated) : tokenPortrait(owner, classId, fallbackChar, size);
  portraitCache.set(key, url);
  return url;
}

function tokenPortrait(owner: Side, classId: string | undefined, fallbackChar: string, size: number): string {
  const scale = 2;
  const c = document.createElement('canvas');
  c.width = c.height = size * scale;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('瀏覽器不支援 Canvas 2D');
  ctx.scale(scale, scale);
  drawToken(ctx, size / 2, size / 2, size / 2 - 1, { owner, classId, fallbackChar });
  return c.toDataURL();
}

/** 頭像圖外圍一圈深色外框與隊伍色邊，以頭像的像素為單位畫，像素風放大後框和圖的顆粒一樣大 */
function framedAvatar(img: SkinImage, owner: Side, size: number, pixelated: boolean): string {
  const pal = TEAM_PALETTES[owner];
  const { w, h } = imageSize(img);
  const border = 2;
  const W = w + border * 2;
  const H = h + border * 2;
  // 放大成整數倍，至少到顯示大小的兩倍（高解析度螢幕）
  const k = Math.max(1, Math.ceil((size * 2) / Math.max(W, H)));
  const c = document.createElement('canvas');
  c.width = W * k;
  c.height = H * k;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('瀏覽器不支援 Canvas 2D');
  ctx.imageSmoothingEnabled = !pixelated;
  ctx.scale(k, k);
  ctx.fillStyle = '#1b120a';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = pal.mid;
  ctx.fillRect(1, 1, W - 2, H - 2);
  ctx.fillStyle = pal.dark;
  ctx.fillRect(border, border, w, h);
  // 底色上半亮一點，頭像才不會悶在一片深色裡
  ctx.fillStyle = pal.mid;
  ctx.globalAlpha = 0.45;
  ctx.fillRect(border, border, w, Math.round(h / 2));
  ctx.globalAlpha = 1;
  ctx.drawImage(img, border, border);
  return c.toDataURL();
}
