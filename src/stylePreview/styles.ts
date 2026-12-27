// 四種候選美術風格。每種風格把地塊、道具、角色各畫成一張離屏圖（暫代之後外部生成的圖片），
// 渲染器只負責依深度排序貼圖，所以換風格＝換一組圖。

import { CH, TH, TW } from './iso';
import { drawAccessory, drawFigure, lookOf } from '../render/looks';
import { type BlockColors, type Sprite, diamondPath, drawBlock, hash2, makeCanvas, mix, pixelate, shade, upscale } from './paint';

export type Team = 'A' | 'B';
export const TEAM: Record<Team, string> = { A: '#3d8fe0', B: '#e0483d' };

type Kind = 'token' | 'poly' | 'minimal' | 'pixel';

export interface Style {
  id: Kind;
  name: string;
  ref: string;
  pros: string;
  cons: string;
  bg: [string, string];
  tile(tid: string, variant: number): Sprite;
  prop(tid: string, variant: number): Sprite | null;
  unit(uid: string, team: Team): Sprite;
  hpBar(ctx: CanvasRenderingContext2D, x: number, y: number, frac: number, team: Team): void;
  marks: { move: string; attack: string; hover: string; select: string };
}

const BASE: Record<string, string> = {
  plain: '#7fb069',
  fog: '#7fb069',
  obstacle: '#7fb069',
  water: '#3f88c5',
  ice: '#bfe3f0',
  snow: '#eef3f7',
  rubble: '#9a8f80',
  station: '#7a8794',
  concrete: '#a3a7ab',
  brickWall: '#a3a7ab',
  pipe: '#a3a7ab',
  sewage: '#6f7d3c',
  bridge: '#6f7d3c',
};
const WATERY = new Set(['water', 'sewage', 'bridge']);
const GRASSY = new Set(['plain', 'fog', 'obstacle']);
export const PROP_TERRAINS = new Set(['obstacle', 'brickWall', 'pipe', 'station']);

function baseOf(tid: string): string {
  const c = BASE[tid];
  if (!c) throw new Error(`風格預覽沒有地形 ${tid} 的顏色`);
  return c;
}

function rng(seed: number) {
  let i = 0;
  return () => hash2(seed, 17, ++i);
}

// ── 地塊 ────────────────────────────────────────────

function tileSprite(kind: Kind, tid: string, v: number): Sprite {
  const k = kind === 'pixel' ? 0.5 : 1;
  const w = TW * k;
  const h = TH * k;
  const depth = (kind === 'minimal' ? 6 : CH) * k;
  const [c, ctx] = makeCanvas(w + 2, h + depth + 2);
  const ox = w / 2 + 1;
  const oy = 1;
  let top = baseOf(tid);
  if (kind === 'token') top = mix(top, '#d9b07a', 0.18);
  if (kind === 'minimal') top = mix(top, '#eef0f2', 0.55);
  const earth = GRASSY.has(tid) ? '#8b6a45' : shade(baseOf(tid), -30);
  let cols: BlockColors;
  if (kind === 'token') cols = { top, left: '#8a5a34', right: '#6b4325' };
  else if (kind === 'minimal') cols = { top, left: shade(top, -22), right: shade(top, -36) };
  else cols = { top, left: shade(earth, 8), right: shade(earth, -18) };
  const sink = WATERY.has(tid) ? 5 * k : 0;
  // 桌遊風的格子之間留縫，像一塊塊拼在棋盤上的地形板
  const gap = kind === 'token' ? 3 * k : 0;
  const tw = w - gap * 2;
  const th = h - gap;
  const ty = oy + gap / 2;
  drawBlock(ctx, ox, ty, cols, depth, sink, tw, th);

  ctx.save();
  diamondPath(ctx, ox, ty + sink, tw - sink * 1.2, th - sink * 0.6);
  ctx.clip();
  const r = rng(v * 31 + tid.length);
  const pt = () => {
    const u = r();
    const q = r();
    return { x: ox + ((u - q) * tw) / 2, y: ty + sink + ((u + q) * th) / 2 };
  };
  if (kind === 'poly') {
    ctx.fillStyle = 'rgba(0,0,0,0.08)';
    ctx.beginPath();
    ctx.moveTo(ox, ty);
    ctx.lineTo(ox + tw / 2, ty + th / 2);
    ctx.lineTo(ox, ty + th);
    ctx.closePath();
    ctx.fill();
  }
  const dots = (color: string, n: number, size: number) => {
    ctx.fillStyle = color;
    for (let i = 0; i < n; i++) {
      const p = pt();
      ctx.fillRect(Math.round(p.x), Math.round(p.y), size, size);
    }
  };
  const lines = (color: string, n: number, len: number, lw: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    for (let i = 0; i < n; i++) {
      const p = pt();
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + len, p.y - len / 2);
      ctx.stroke();
    }
  };
  const detailed = kind === 'token' || kind === 'pixel';
  switch (tid) {
    case 'plain':
    case 'fog':
    case 'obstacle':
      if (detailed) {
        dots(shade(top, -22), 10, 2 * k * (kind === 'pixel' ? 2 : 1));
        dots(shade(top, 18), 6, 2 * k * (kind === 'pixel' ? 2 : 1));
      } else if (kind === 'poly' && v % 3 === 0) {
        // 低多邊形的草叢
        const p = pt();
        ctx.fillStyle = shade(top, -25);
        ctx.beginPath();
        ctx.moveTo(p.x - 5, p.y + 2);
        ctx.lineTo(p.x, p.y - 7);
        ctx.lineTo(p.x + 5, p.y + 2);
        ctx.fill();
      }
      break;
    case 'ice':
      lines('rgba(255,255,255,0.85)', 3, 9 * k, 1.5 * k);
      break;
    case 'snow':
      if (kind !== 'minimal') dots('#c9d6e2', 8, 2);
      break;
    case 'rubble':
      for (let i = 0; i < 5; i++) {
        const p = pt();
        ctx.fillStyle = shade(top, i % 2 ? -28 : 14);
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, 3.5 * k, 2.2 * k, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    case 'concrete':
    case 'brickWall':
    case 'pipe':
      ctx.strokeStyle = 'rgba(0,0,0,0.12)';
      ctx.lineWidth = k;
      ctx.beginPath();
      ctx.moveTo(ox - tw / 4, ty + th / 4);
      ctx.lineTo(ox + tw / 4, ty + (th * 3) / 4);
      ctx.stroke();
      break;
    case 'water':
    case 'sewage':
      if (kind !== 'minimal') lines('rgba(255,255,255,0.35)', 3, 7 * k, 1.2 * k);
      break;
    case 'bridge': {
      // 獨木橋：從左上邊鋪到右下邊的一條窄木板（不畫在下沉的水面裡，橋面與岸齊平）
      ctx.restore();
      ctx.save();
      // 橋的方向會隨鏡頭旋轉改變，由渲染器以 variant 的奇偶傳入（偶＝沿視圖 x、奇＝沿視圖 y）
      const alongX = v % 2 === 0;
      const nw = alongX ? { x: ox - tw / 4, y: ty + th / 4 } : { x: ox + tw / 4, y: ty + th / 4 };
      const d = alongX ? { x: tw / 2, y: th / 2 } : { x: -tw / 2, y: th / 2 };
      const e = alongX ? { x: (tw / 2) * 0.2, y: (-th / 2) * 0.2 } : { x: (tw / 2) * 0.2, y: (th / 2) * 0.2 };
      ctx.fillStyle = kind === 'minimal' ? '#c8b59a' : '#9a6a3c';
      ctx.beginPath();
      ctx.moveTo(nw.x - e.x, nw.y - e.y);
      ctx.lineTo(nw.x + e.x, nw.y + e.y);
      ctx.lineTo(nw.x + d.x + e.x, nw.y + d.y + e.y);
      ctx.lineTo(nw.x + d.x - e.x, nw.y + d.y - e.y);
      ctx.closePath();
      ctx.fill();
      if (kind !== 'minimal') {
        ctx.strokeStyle = '#6b4325';
        ctx.lineWidth = k;
        for (let i = 1; i < 6; i++) {
          const t = i / 6;
          ctx.beginPath();
          ctx.moveTo(nw.x + d.x * t - e.x, nw.y + d.y * t - e.y);
          ctx.lineTo(nw.x + d.x * t + e.x, nw.y + d.y * t + e.y);
          ctx.stroke();
        }
      }
      break;
    }
    case 'station':
      ctx.strokeStyle = kind === 'minimal' ? '#4aa8d8' : '#6fe7ff';
      ctx.lineWidth = 2 * k;
      ctx.beginPath();
      ctx.ellipse(ox, ty + th / 2, tw * 0.3, th * 0.3, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
  }
  ctx.restore();
  if (kind === 'minimal') {
    ctx.strokeStyle = 'rgba(0,0,0,0.10)';
    ctx.lineWidth = 1;
    diamondPath(ctx, ox, oy, w, h);
    ctx.stroke();
  }
  if (kind === 'pixel') {
    pixelate(c, null);
    return { img: upscale(c, 2), ax: ox * 2, ay: oy * 2 };
  }
  return { img: c, ax: ox, ay: oy };
}

// ── 道具（障礙物、磚牆、管道、補充站）──────────────────

function propSprite(kind: Kind, tid: string, v: number): Sprite | null {
  if (!PROP_TERRAINS.has(tid)) return null;
  const k = kind === 'pixel' ? 0.5 : 1;
  const W = (TW + 4) * k;
  const H = (TH + 72) * k;
  const [c, ctx] = makeCanvas(W, H);
  const cx = W / 2;
  const gy = H - (TH * k) / 2 - 2 * k;
  const w = TW * k;
  const h = TH * k;
  const box = (scale: number, height: number, cols: BlockColors) => {
    drawBlock(ctx, cx, gy - (h * scale) / 2 - height, cols, height, 0, w * scale, h * scale);
    return { top: gy - (h * scale) / 2 - height, hw: (w * scale) / 2, hh: (h * scale) / 2 };
  };
  switch (tid) {
    case 'obstacle': {
      if (kind === 'minimal') {
        box(0.7, 22, { top: '#c4c8cd', left: '#a5aab0', right: '#8d9298' });
        break;
      }
      const tall = (30 + (v % 3) * 4) * k;
      if (kind === 'poly') {
        const L = { x: cx - 22 * k, y: gy };
        const R = { x: cx + 22 * k, y: gy - 2 * k };
        const F = { x: cx + 2 * k, y: gy + 9 * k };
        const T = { x: cx - 3 * k, y: gy - tall };
        const SL = { x: cx - 15 * k, y: gy - tall * 0.55 };
        const SR = { x: cx + 15 * k, y: gy - tall * 0.7 };
        const face = (pts: { x: number; y: number }[], col: string) => {
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
          ctx.closePath();
          ctx.fill();
        };
        face([L, SL, T, F], '#9da3a8');
        face([F, T, SR, R], '#6f767c');
        face([SL, T, { x: cx - 8 * k, y: gy - tall * 0.95 }], '#b8bec3');
        break;
      }
      // 桌遊與像素：圓潤的大石塊
      const g = ctx.createRadialGradient(cx - 8 * k, gy - tall * 0.7, 2 * k, cx, gy - tall * 0.4, 28 * k);
      g.addColorStop(0, '#c2bcb2');
      g.addColorStop(1, '#5e5850');
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath();
      ctx.ellipse(cx, gy + 2 * k, 22 * k, 9 * k, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(cx - 21 * k, gy + 2 * k);
      ctx.quadraticCurveTo(cx - 24 * k, gy - tall * 0.6, cx - 6 * k, gy - tall);
      ctx.quadraticCurveTo(cx + 18 * k, gy - tall * 0.95, cx + 22 * k, gy - 2 * k);
      ctx.quadraticCurveTo(cx, gy + 9 * k, cx - 21 * k, gy + 2 * k);
      ctx.fill();
      if (kind === 'token') {
        ctx.fillStyle = '#6f9a4f';
        ctx.beginPath();
        ctx.ellipse(cx - 8 * k, gy - tall * 0.8, 6 * k, 3 * k, -0.3, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'brickWall': {
      const height = 30 * k;
      const brick = kind === 'minimal' ? '#cbbfb6' : '#a5553a';
      const b = box(0.96, height, { top: shade(brick, 22), left: brick, right: shade(brick, -28) });
      if (kind !== 'minimal') {
        ctx.strokeStyle = 'rgba(40,20,10,0.45)';
        ctx.lineWidth = k;
        for (let i = 1; i < 5; i++) {
          const dy = b.top + b.hh * 2 + (height * i) / 5;
          ctx.beginPath();
          ctx.moveTo(cx - b.hw, dy - b.hh);
          ctx.lineTo(cx, dy);
          ctx.lineTo(cx + b.hw, dy - b.hh);
          ctx.stroke();
        }
      }
      break;
    }
    case 'pipe': {
      const col = kind === 'minimal' ? '#b3bcc4' : '#5c6670';
      box(0.8, 14 * k, { top: shade(col, 25), left: col, right: shade(col, -22) });
      ctx.fillStyle = '#1d2226';
      ctx.beginPath();
      ctx.ellipse(cx - 13 * k, gy - 6 * k, 5 * k, 4 * k, 0.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'station': {
      const glow = kind === 'minimal' ? '#4aa8d8' : '#5ee0ff';
      ctx.fillStyle = kind === 'minimal' ? '#9aa3ab' : '#4d5862';
      ctx.beginPath();
      ctx.ellipse(cx, gy, 12 * k, 6 * k, 0, 0, Math.PI * 2);
      ctx.fill();
      const top = gy - 40 * k;
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.moveTo(cx, top);
      ctx.lineTo(cx + 8 * k, gy - 22 * k);
      ctx.lineTo(cx, gy - 6 * k);
      ctx.lineTo(cx - 8 * k, gy - 22 * k);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      ctx.moveTo(cx, top);
      ctx.lineTo(cx - 8 * k, gy - 22 * k);
      ctx.lineTo(cx, gy - 18 * k);
      ctx.closePath();
      ctx.fill();
      break;
    }
  }
  if (kind === 'pixel') {
    pixelate(c, '#1a1a22');
    return { img: upscale(c, 2), ax: cx * 2, ay: gy * 2 };
  }
  return { img: c, ax: cx, ay: gy };
}

// ── 角色 ────────────────────────────────────────────

const UW = 80;
const UH = 96;
const UFY = 84;

function initialOf(uid: string): string {
  const names: Record<string, string> = {
    warrior: '戰', archer: '弓', mage: '法', scout: '斥', darkEmperor: '黯',
    lykaen: '萊', mazoul: '瑪', rogan: '羅', lightEmperor: '光', eres: '艾',
  };
  return names[uid] ?? '?';
}

function unitSprite(kind: Kind, uid: string, team: Team): Sprite {
  const l = lookOf(uid);
  const tc = TEAM[team];
  if (kind === 'pixel') {
    const [c, ctx] = makeCanvas(UW / 2, UH / 2);
    const fx = UW / 4;
    const fy = UFY / 2;
    ctx.fillStyle = tc;
    ctx.fillRect(fx - 7, fy - 1, 14, 3);
    drawFigure(ctx, l, fx, fy, 0.55, tc);
    pixelate(c, '#16161e');
    return { img: upscale(c, 2), ax: UW / 2, ay: UFY };
  }
  const [c, ctx] = makeCanvas(UW, UH);
  const cx = UW / 2;
  const fy = UFY;
  if (kind === 'token') {
    // 立牌：隊伍色的圓底座＋印著角色的卡牌
    ctx.fillStyle = shade(tc, -45);
    ctx.beginPath();
    ctx.ellipse(cx, fy + 3, 17, 8.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = tc;
    ctx.beginPath();
    ctx.ellipse(cx, fy, 17, 8.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = shade(tc, -25);
    ctx.fillRect(cx - 9, fy - 4, 18, 4);
    const x0 = cx - 15;
    const y0 = fy - 58;
    ctx.fillStyle = '#f6efe0';
    ctx.beginPath();
    ctx.roundRect(x0, y0, 30, 56, 5);
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x0 + 3, y0 + 3, 24, 50, 3);
    ctx.clip();
    const g = ctx.createLinearGradient(0, y0, 0, y0 + 50);
    g.addColorStop(0, mix(l.accent, '#ffffff', 0.35));
    g.addColorStop(1, l.body);
    ctx.fillStyle = g;
    ctx.fillRect(x0, y0, 30, 56);
    drawFigure(ctx, l, cx, fy + 8, 1.05, tc);
    ctx.restore();
    ctx.strokeStyle = tc;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x0 + 1, y0 + 1, 28, 54, 5);
    ctx.stroke();
    return { img: c, ax: cx, ay: fy };
  }
  if (kind === 'poly') {
    const hex = (y: number, rx: number, ry: number) => {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i;
        ctx.lineTo(cx + Math.cos(a) * rx, y + Math.sin(a) * ry);
      }
      ctx.closePath();
    };
    ctx.fillStyle = shade(tc, -40);
    hex(fy + 3, 16, 8);
    ctx.fill();
    ctx.fillStyle = tc;
    hex(fy, 16, 8);
    ctx.fill();
    // 圓錐身體：左亮右暗兩片
    const top = fy - 34;
    ctx.fillStyle = shade(l.body, 22);
    ctx.beginPath();
    ctx.moveTo(cx, top);
    ctx.lineTo(cx - 11, fy - 2);
    ctx.lineTo(cx, fy + 1);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = shade(l.body, -18);
    ctx.beginPath();
    ctx.moveTo(cx, top);
    ctx.lineTo(cx + 11, fy - 2);
    ctx.lineTo(cx, fy + 1);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = l.accent;
    ctx.beginPath();
    ctx.moveTo(cx - 6, fy - 16);
    ctx.lineTo(cx + 6, fy - 16);
    ctx.lineTo(cx + 7, fy - 12);
    ctx.lineTo(cx - 7, fy - 12);
    ctx.closePath();
    ctx.fill();
    const hy = fy - 40;
    ctx.fillStyle = l.skin;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i + Math.PI / 6;
      ctx.lineTo(cx + Math.cos(a) * 7.5, hy + Math.sin(a) * 7.5);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.beginPath();
    ctx.moveTo(cx, hy - 7.5);
    ctx.lineTo(cx + 6.5, hy - 3.75);
    ctx.lineTo(cx + 6.5, hy + 3.75);
    ctx.lineTo(cx, hy + 7.5);
    ctx.closePath();
    ctx.fill();
    drawAccessory(ctx, l, cx, hy, 7);
    return { img: c, ax: cx, ay: fy };
  }
  // 極簡：隊伍色棋子＋角色字，資訊一眼可讀
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  ctx.beginPath();
  ctx.ellipse(cx, fy, 15, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = tc;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.ellipse(cx, fy, 15, 7, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = tc;
  ctx.beginPath();
  ctx.moveTo(cx - 11, fy);
  ctx.quadraticCurveTo(cx - 9, fy - 20, cx - 5, fy - 26);
  ctx.lineTo(cx + 5, fy - 26);
  ctx.quadraticCurveTo(cx + 9, fy - 20, cx + 11, fy);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, fy - 33, 8.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 11px "Microsoft JhengHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(initialOf(uid), cx, fy - 32);
  ctx.fillStyle = l.accent;
  ctx.fillRect(cx - 7, fy - 14, 14, 3);
  return { img: c, ax: cx, ay: fy };
}

// ── 血條 ────────────────────────────────────────────

function hpColor(frac: number): string {
  return frac > 0.5 ? '#5cc45c' : frac > 0.25 ? '#e8b931' : '#e0483d';
}

function memo<T>(make: (key: string) => T): (key: string) => T {
  const cache = new Map<string, T>();
  return (key) => {
    let v = cache.get(key);
    if (v === undefined) {
      v = make(key);
      cache.set(key, v);
    }
    return v;
  };
}

function makeStyle(
  base: Omit<Style, 'tile' | 'prop' | 'unit'>,
): Style {
  const tiles = memo((key) => {
    const [tid, v] = key.split('|');
    return tileSprite(base.id, tid, Number(v));
  });
  const props = memo((key) => {
    const [tid, v] = key.split('|');
    return propSprite(base.id, tid, Number(v));
  });
  const units = memo((key) => {
    const [uid, team] = key.split('|');
    return unitSprite(base.id, uid, team === 'A' ? 'A' : 'B');
  });
  return {
    ...base,
    tile: (tid, v) => tiles(`${tid}|${v % 4}`),
    prop: (tid, v) => props(`${tid}|${v % 3}`),
    unit: (uid, team) => units(`${uid}|${team}`),
  };
}

export const STYLES: Style[] = [
  makeStyle({
    id: 'token',
    name: '桌遊棋子風',
    ref: '參考 Battle Tokens',
    pros: '像擺在桌上的實體桌遊：地形板之間有縫、角色是印著立繪的立牌，溫暖好親近；立牌正面就是放角色圖的位置，換成外部生成的立繪最容易。',
    cons: '立牌是平面的，旋轉視角時角色不會轉身；畫面偏可愛，史詩感較弱。',
    bg: ['#4a3424', '#1f150e'],
    marks: { move: 'rgba(255,236,160,0.45)', attack: 'rgba(230,80,60,0.40)', hover: 'rgba(255,255,255,0.35)', select: '#ffe08a' },
    hpBar(ctx, x, y, frac) {
      ctx.fillStyle = '#2a1d12';
      ctx.beginPath();
      ctx.roundRect(x - 17, y - 4, 34, 8, 4);
      ctx.fill();
      ctx.fillStyle = hpColor(frac);
      ctx.beginPath();
      ctx.roundRect(x - 15, y - 2, 30 * frac, 4, 2);
      ctx.fill();
    },
  }),
  makeStyle({
    id: 'poly',
    name: '低多邊形平塗',
    ref: '參考 The Battle of Polytopia',
    pros: '幾何色塊、明亮配色，最能程式產生、也最容易做成真 3D；地形高低與遮擋一看就懂，小螢幕上也清楚。',
    cons: '角色細節少，十名角色要靠配色與配件分辨；整體偏簡潔休閒。',
    bg: ['#cdeaff', '#7fb7e6'],
    marks: { move: 'rgba(255,255,255,0.45)', attack: 'rgba(255,90,70,0.40)', hover: 'rgba(255,255,255,0.30)', select: '#ffffff' },
    hpBar(ctx, x, y, frac, team) {
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(x - 15, y - 2, 30, 4);
      ctx.fillStyle = TEAM[team];
      ctx.fillRect(x - 15, y - 2, 30 * frac, 4);
    },
  }),
  makeStyle({
    id: 'minimal',
    name: '極簡資訊優先',
    ref: '參考 Into the Breach',
    pros: '畫面乾淨，敵我、範圍、血量最清楚，戰術判斷最快；工作量最小、手機版也最好讀。',
    cons: '最不華麗，角色辨識靠文字與顏色，缺少角色魅力。',
    bg: ['#f4f5f7', '#dfe3e8'],
    marks: { move: 'rgba(40,120,255,0.25)', attack: 'rgba(230,60,50,0.28)', hover: 'rgba(0,0,0,0.10)', select: '#1f6feb' },
    hpBar(ctx, x, y, frac, team) {
      const segs = 5;
      for (let i = 0; i < segs; i++) {
        const filled = frac * segs > i;
        ctx.fillStyle = filled ? TEAM[team] : 'rgba(0,0,0,0.15)';
        ctx.fillRect(x - 17 + i * 7, y - 3, 6, 5);
      }
    },
  }),
  makeStyle({
    id: 'pixel',
    name: '精緻像素',
    ref: '參考 Wargroove、Triangle Strategy（HD-2D）',
    pros: '經典戰棋味最重，角色有描邊的小人偶、辨識度高；正式版可換成外部生成的像素精靈圖，再加景深與光暈就接近 HD-2D。',
    cons: '要好看高度依賴素材品質，每名角色要畫多個方向與動作，素材量最大；這裡只是暫代。',
    bg: ['#252a4a', '#0d0f1e'],
    marks: { move: 'rgba(255,255,255,0.30)', attack: 'rgba(255,70,70,0.40)', hover: 'rgba(255,255,160,0.30)', select: '#fff27a' },
    hpBar(ctx, x, y, frac) {
      const X = Math.round(x - 16);
      const Y = Math.round(y - 3);
      ctx.fillStyle = '#16161e';
      ctx.fillRect(X, Y, 32, 6);
      ctx.fillStyle = '#3a3a4a';
      ctx.fillRect(X + 2, Y + 2, 28, 2);
      ctx.fillStyle = hpColor(frac);
      ctx.fillRect(X + 2, Y + 2, Math.round(28 * frac / 2) * 2, 2);
    },
  }),
];
