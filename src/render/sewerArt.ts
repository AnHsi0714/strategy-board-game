// 地下水道的立體物件：磚牆方塊、管道、鐵柵欄、木橋的橋邊與橋柱。
// 這些東西方正或有方向，圖片轉不了角度，所以形狀依鏡頭角度用程式組出來。各個面（磚牆、管道、鐵柵欄、木橋），
// 素材層有貼圖（例如像素風）就依面的方向仿射貼上去，沒有就整個用程式畫。
// 造型是老舊的城市下水道：發黑的舊磚、青苔與水漬、牆上的排水口往渠道流水。

import { imageSize, type SkinImage } from './skin';
import type { BridgeDeck } from './terrainArt';

type Pt = { x: number; y: number };

/** 調亮／調暗；color 可以是 #rrggbb 或 shade 自己產生的 rgb(r,g,b)，所以可以疊著調（例如記憶畫面再壓暗） */
function shade(color: string, amt: number): string {
  const m = /^rgb\((\d+),(\d+),(\d+)\)$/.exec(color);
  const n = parseInt(color.slice(1), 16);
  const [r0, g0, b0] = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return `rgb(${clamp(r0 + amt)},${clamp(g0 + amt)},${clamp(b0 + amt)})`;
}

function fillPoly(ctx: CanvasRenderingContext2D, pts: Pt[], fill: string | CanvasGradient): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
  ctx.closePath();
  ctx.fill();
}

/** 貼圖整張變暗（迷霧中的記憶），每張圖只做一次 */
const dimmed = new WeakMap<SkinImage, HTMLCanvasElement>();
function dim(img: SkinImage): HTMLCanvasElement {
  let c = dimmed.get(img);
  if (!c) {
    const { w, h } = imageSize(img);
    c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const x = c.getContext('2d');
    if (!x) throw new Error('瀏覽器不支援 Canvas 2D');
    x.drawImage(img, 0, 0);
    x.globalCompositeOperation = 'source-atop';
    x.fillStyle = 'rgba(8,10,14,0.5)';
    x.fillRect(0, 0, w, h);
    dimmed.set(img, c);
  }
  return c;
}

/**
 * 在貼圖的像素座標裡畫東西：o 是貼圖左上角、ux／uy 是貼圖往右／往下一像素的 U 向量。
 * 平行四邊形的面（正投影下的牆面、頂面、管身）都能這樣仿射貼上。
 */
function inTexels(ctx: CanvasRenderingContext2D, o: Pt, ux: Pt, uy: Pt, draw: () => void): void {
  ctx.save();
  ctx.transform(ux.x, ux.y, uy.x, uy.y, o.x, o.y);
  draw();
  ctx.restore();
}

/** 磚牆的貼圖：側面橫向放三面份（每面依格子取一段）、頂面方形、排水口中心在牆高 0.42 處 */
export interface BrickTextures {
  side: SkinImage;
  top: SkinImage;
  outlet: SkinImage;
}

/** 管道的貼圖：管身與法蘭的橫切面由上（亮面）到下貼滿管徑、寬度是沿管子方向；接頭是面向鏡頭的球，圖片四周留 1 像素外框 */
export interface PipeTextures {
  body: SkinImage;
  flange: SkinImage;
  joint: SkinImage;
}

/** 從素材層取一整組貼圖；缺任何一張就回傳 null（整組改用程式繪製） */
export function brickTextures(get: (id: string) => SkinImage | null): BrickTextures | null {
  const side = get('brickWall/side');
  const top = get('brickWall/top');
  const outlet = get('brickWall/outlet');
  return side && top && outlet ? { side, top, outlet } : null;
}

/** 木橋的貼圖：橋面（沿東西向、貼在地面上）、沒接上別座橋那側的縱樑、朝鏡頭的橋邊、橋柱 */
export interface BridgeTextures {
  deck: SkinImage;
  beam: SkinImage;
  side: SkinImage;
  post: SkinImage;
}

export function bridgeTextures(get: (id: string) => SkinImage | null): BridgeTextures | null {
  const deck = get('bridge/deck');
  const beam = get('bridge/beam');
  const side = get('bridge/side');
  const post = get('bridge/post');
  return deck && beam && side && post ? { deck, beam, side, post } : null;
}

export function pipeTextures(get: (id: string) => SkinImage | null): PipeTextures | null {
  const body = get('pipe/body');
  const flange = get('pipe/flange');
  const joint = get('pipe/joint');
  return body && flange && joint ? { body, flange, joint } : null;
}

/** 牆面的裝飾：outlet＝排水口往外流水（面向渠道）。不畫鐵梯：棋子不能爬牆，畫了會讓人以為爬得上去 */
export type WallFace = 'plain' | 'outlet';

export interface BrickBlockOpts {
  /** 依格子固定的亂數（同一格每一幀畫出一樣的磚色與髒汙） */
  rand: (salt: number) => number;
  /** 四個邊的牆面裝飾，依 N、E、S、W 排列 */
  faces: WallFace[];
  /** 一格邊長直立起來的 U 長度（camera.tileUp），用來把圓形排水口畫圓 */
  tileUp: number;
  /** 動畫時間（秒） */
  t: number;
  /** 素材層的貼圖；null＝整個用程式畫 */
  textures: BrickTextures | null;
}

/**
 * 磚牆方塊：base 是格子頂面的四個角（U 座標，依 N、E、S、W 邊的順序：左上、右上、右下、左下），往上立 height。
 * 看得到的是最下方那個角的兩個側面與頂面；remembered＝迷霧中的記憶，畫成灰暗、不動。
 */
export function drawBrickBlock(ctx: CanvasRenderingContext2D, base: Pt[], height: number, remembered: boolean, opts: BrickBlockOpts): void {
  if (opts.textures) {
    drawTexturedBrickBlock(ctx, base, height, remembered, opts, opts.textures);
    return;
  }
  const tone = (hex: string) => (remembered ? shade(hex, -55) : hex);
  const { rand } = opts;
  let bi = 0;
  for (let i = 1; i < 4; i++) if (base[i].y > base[bi].y) bi = i;
  const bottom = base[bi];
  const up = (p: Pt): Pt => ({ x: p.x, y: p.y - height });

  /** 牆面上的點：u 沿著底邊（0＝from、1＝最下方的角），v 往上（0＝地面、1＝牆頂） */
  const face = (from: Pt, edge: number, baseColor: string) => {
    const fp = (u: number, v: number): Pt => ({ x: from.x + (bottom.x - from.x) * u, y: from.y + (bottom.y - from.y) * u - height * v });
    const quad = (u0: number, v0: number, u1: number, v1: number) => [fp(u0, v0), fp(u1, v0), fp(u1, v1), fp(u0, v1)];
    fillPoly(ctx, quad(0, 0, 1, 1), tone(shade(baseColor, -38)));
    // 一塊塊磚：顏色各自深淺，磚縫是底色
    const rows = 6;
    for (let r = 0; r < rows; r++) {
      const off = r % 2 ? 0.125 : 0;
      for (let c = -1; c < 4; c++) {
        const u0 = Math.max(0, c * 0.25 + off + 0.012);
        const u1 = Math.min(1, (c + 1) * 0.25 + off - 0.012);
        if (u1 <= u0) continue;
        const k = rand(edge * 100 + r * 10 + c + 20);
        fillPoly(ctx, quad(u0, r / rows + 0.02, u1, (r + 1) / rows - 0.02), tone(shade(baseColor, (k - 0.5) * 26 - (k > 0.92 ? 22 : 0))));
      }
    }
    // 牆腳長年泡水，越往下越暗
    const foot0 = fp(0.5, 0);
    const foot1 = fp(0.5, 0.35);
    const damp = ctx.createLinearGradient(foot0.x, foot0.y, foot1.x, foot1.y);
    damp.addColorStop(0, 'rgba(18,22,12,0.6)');
    damp.addColorStop(1, 'rgba(18,22,12,0)');
    fillPoly(ctx, quad(0, 0, 1, 0.35), damp);
    // 從牆頂往下淌的水漬與黏液
    for (let i = 0; i < 3; i++) {
      const u = 0.08 + rand(edge * 7 + i + 300) * 0.84;
      const w = 0.03 + rand(edge * 7 + i + 310) * 0.05;
      const len = 0.3 + rand(edge * 7 + i + 320) * 0.5;
      const a = fp(u, 1);
      const b = fp(u, 1 - len);
      const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
      g.addColorStop(0, remembered ? 'rgba(30,36,20,0.4)' : 'rgba(52,70,30,0.55)');
      g.addColorStop(1, 'rgba(40,50,25,0)');
      fillPoly(ctx, quad(u - w / 2, 1 - len, u + w / 2, 1), g);
    }
    // 牆頂邊緣垂下來的青苔
    for (let i = 0; i < 5; i++) {
      const u = rand(edge * 13 + i + 400);
      const drop = 0.05 + rand(edge * 13 + i + 410) * 0.12;
      fillPoly(ctx, quad(Math.max(0, u - 0.06), 1 - drop, Math.min(1, u + 0.06), 1), tone('#435a26'));
    }
    const decor = opts.faces[edge];
    if (decor === 'outlet') outlet(ctx, fp, tone, height, opts.tileUp, remembered ? null : opts.t, rand(edge + 500));
  };

  const a = base[(bi + 1) % 4];
  const b = base[(bi + 3) % 4];
  // 邊 i 連接 base[i] 與 base[i+1]
  const faces: [Pt, number][] = [
    [a, bi],
    [b, (bi + 3) % 4],
  ];
  faces.sort((p, q) => p[0].x - q[0].x);
  face(faces[0][0], faces[0][1], '#6e3f2e');
  face(faces[1][0], faces[1][1], '#57301f');

  // 牆頂：發黑的石板壓頂，長著青苔
  const top = base.map(up);
  fillPoly(ctx, top, tone('#45403a'));
  const tp = (u: number, v: number): Pt => {
    const l = { x: top[0].x + (top[3].x - top[0].x) * v, y: top[0].y + (top[3].y - top[0].y) * v };
    const r = { x: top[1].x + (top[2].x - top[1].x) * v, y: top[1].y + (top[2].y - top[1].y) * v };
    return { x: l.x + (r.x - l.x) * u, y: l.y + (r.y - l.y) * u };
  };
  for (let i = 0; i < 2; i++) {
    const u = 0.15 + rand(600 + i) * 0.7;
    const v = 0.15 + rand(610 + i) * 0.7;
    const s = 0.05 + rand(620 + i) * 0.07;
    const pts: Pt[] = [];
    for (let k = 0; k < 8; k++) {
      const ang = (k / 8) * Math.PI * 2;
      const rr = s * (0.7 + rand(630 + i * 8 + k) * 0.5);
      pts.push(tp(u + Math.cos(ang) * rr, v + Math.sin(ang) * rr));
    }
    fillPoly(ctx, pts, tone(i === 0 ? '#4b6129' : '#3f5224'));
  }
  ctx.strokeStyle = remembered ? 'rgba(120,110,100,0.25)' : 'rgba(170,160,140,0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(top[(bi + 3) % 4].x, top[(bi + 3) % 4].y);
  ctx.lineTo(top[bi].x, top[bi].y);
  ctx.lineTo(top[(bi + 1) % 4].x, top[(bi + 1) % 4].y);
  ctx.stroke();
}

/** 貼圖版的磚牆方塊：兩個側面與頂面各貼一張，裝飾與流水在側面的貼圖像素座標裡畫，和牆面像素對齊 */
function drawTexturedBrickBlock(ctx: CanvasRenderingContext2D, base: Pt[], height: number, remembered: boolean, opts: BrickBlockOpts, tex: BrickTextures): void {
  const pick = (img: SkinImage) => (remembered ? dim(img) : img);
  let bi = 0;
  for (let i = 1; i < 4; i++) if (base[i].y > base[bi].y) bi = i;
  const bottom = base[bi];
  const up = (p: Pt): Pt => ({ x: p.x, y: p.y - height });
  // 貼圖反鋸齒的邊會透出背景，先墊一層深色
  const backing = '#1c120e';
  const side = imageSize(tex.side);
  const faceW = side.w / 3;

  // 邊 i 連接 base[i] 與 base[i+1]；貼圖一律從畫面左邊往右貼，才不會左右顛倒
  const faces = [
    { from: base[(bi + 1) % 4], edge: bi },
    { from: base[(bi + 3) % 4], edge: (bi + 3) % 4 },
  ]
    .sort((p, q) => p.from.x - q.from.x)
    .map(({ from, edge }, i) => {
      const [l, r] = from.x < bottom.x ? [from, bottom] : [bottom, from];
      return { l, r, edge, o: up(l), ux: { x: (r.x - l.x) / faceW, y: (r.y - l.y) / faceW }, uy: { x: 0, y: height / side.h }, shaded: i === 1 };
    });
  for (const f of faces) {
    fillPoly(ctx, [f.l, f.r, up(f.r), up(f.l)], backing);
    const ox = Math.floor(opts.rand(f.edge * 31 + 1) * (side.w - faceW + 1));
    inTexels(ctx, f.o, f.ux, f.uy, () => ctx.drawImage(pick(tex.side), ox, 0, faceW, side.h, 0, 0, faceW, side.h));
  }

  const top = base.map(up);
  const ts = imageSize(tex.top);
  fillPoly(ctx, top, backing);
  inTexels(
    ctx,
    top[0],
    { x: (top[1].x - top[0].x) / ts.w, y: (top[1].y - top[0].y) / ts.w },
    { x: (top[3].x - top[0].x) / ts.h, y: (top[3].y - top[0].y) / ts.h },
    () => ctx.drawImage(pick(tex.top), 0, 0),
  );

  // 排水口與流水畫在側面上；壓暗的那一面最後一起壓暗
  for (const f of faces) {
    const decor = opts.faces[f.edge];
    inTexels(ctx, f.o, f.ux, f.uy, () => {
      if (decor === 'outlet') {
        const s = imageSize(tex.outlet);
        const dy = Math.round(side.h * 0.58 - s.h / 2);
        ctx.drawImage(pick(tex.outlet), Math.round((faceW - s.w) / 2), dy);
        if (!remembered) outletFlow(ctx, faceW / 2, dy + s.h - 1, side.h, opts.t, opts.rand(f.edge + 500));
      }
    });
    if (f.shaded) fillPoly(ctx, [f.l, f.r, up(f.r), up(f.l)], 'rgba(10,6,14,0.24)');
  }
}

/** 排水口流出的汙水（貼圖像素座標）：一像素一像素往下移的亮紋，牆腳的水花一閃一閃 */
function outletFlow(ctx: CanvasRenderingContext2D, cx: number, lip: number, footY: number, t: number, phase: number): void {
  const len = footY - lip;
  const shift = Math.floor(t * 14 + phase * 8);
  for (let y = lip; y < footY; y++) {
    const half = 2 + Math.floor(((y - lip) / len) * 1.6);
    ctx.fillStyle = (y - shift) % 4 === 0 ? 'rgba(200,222,140,0.8)' : 'rgba(111,138,54,0.72)';
    ctx.fillRect(Math.round(cx - half), y, half * 2, 1);
  }
  ctx.fillStyle = 'rgba(200,222,140,0.7)';
  const k = Math.floor(t * 8 + phase * 5) % 2;
  for (const dx of [-5 - k, -4 + k, 3 - k, 4 + k]) ctx.fillRect(Math.round(cx + dx), footY - 2 + (dx < 0 ? k : 1 - k), 1, 1);
}

type FacePoint = (u: number, v: number) => Pt;

/** 排水口：牆上的圓形管口，汙水不停往下流到渠道裡；t 為 null＝記憶畫面，不畫流動 */
function outlet(ctx: CanvasRenderingContext2D, fp: FacePoint, tone: (hex: string) => string, height: number, tileUp: number, t: number | null, phase: number): void {
  const cu = 0.5;
  const cv = 0.42;
  const ring = (r: number): Pt[] => {
    const rv = (r * tileUp) / height;
    const pts: Pt[] = [];
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      pts.push(fp(cu + Math.cos(a) * r, cv + Math.sin(a) * rv));
    }
    return pts;
  };
  fillPoly(ctx, ring(0.2), tone('#3b3630'));
  fillPoly(ctx, ring(0.17), tone('#6d655a'));
  fillPoly(ctx, ring(0.13), tone('#0e110c'));
  // 鐵柵條
  ctx.strokeStyle = tone('#5c5348');
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  for (const du of [-0.06, 0, 0.06]) {
    const half = Math.sqrt(0.13 * 0.13 - du * du) * (tileUp / height);
    const a = fp(cu + du, cv - half);
    const b = fp(cu + du, cv + half);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();
  if (t === null) return;
  // 流水：從管口下緣往下流到牆腳，水面上的條紋往下移動
  const lip = cv - (0.12 * tileUp) / height;
  const w = 0.07;
  const sheet = [fp(cu - w, lip), fp(cu + w, lip), fp(cu + w * 1.4, 0), fp(cu - w * 1.4, 0)];
  fillPoly(ctx, sheet, 'rgba(120,150,60,0.62)');
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(sheet[0].x, sheet[0].y);
  for (const p of sheet.slice(1)) ctx.lineTo(p.x, p.y);
  ctx.closePath();
  ctx.clip();
  ctx.strokeStyle = 'rgba(210,230,150,0.55)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 4; i++) {
    const v = lip * (1 - ((t * 1.6 + phase + i / 4) % 1));
    const a = fp(cu - w * 1.4, v);
    const b = fp(cu + w * 1.4, v);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.restore();
  // 牆腳濺起的水花
  const foot = fp(cu, 0);
  const s = 1 + Math.sin(t * 9 + phase * 6) * 0.15;
  ctx.fillStyle = 'rgba(200,220,150,0.45)';
  ctx.beginPath();
  ctx.ellipse(foot.x, foot.y, 7 * s, 2.6 * s, 0, 0, Math.PI * 2);
  ctx.fill();
}

/** 鐵柵欄離地高度（格邊長單位） */
const FENCE_H = 0.72;

/**
 * 鐵柵欄：沿著格子中線立起的一片鐵絲網，兩端與中間有鐵柱、頂上一圈刺網。
 * alongX＝柵欄沿東西向（擋住南北向的通道）；damage 0–1，越破越凹。
 */
export function drawFence(
  ctx: CanvasRenderingContext2D,
  proj: (x: number, y: number, z: number) => Pt,
  x: number,
  y: number,
  alongX: boolean,
  remembered: boolean,
  damage: number,
  tex: SkinImage | null,
): void {
  const tone = (hex: string) => (remembered ? shade(hex, -60) : hex);
  const at = (u: number, z: number): Pt => (alongX ? proj(x + u, y + 0.5, z) : proj(x + 0.5, y + u, z));
  if (tex) {
    drawTexturedFence(ctx, at, remembered ? dim(tex) : tex, damage);
    return;
  }
  // 破損時中間往下凹
  const topZ = (u: number) => FENCE_H * (1 - damage * 0.45 * Math.sin(Math.PI * u));
  const line = (a: Pt, b: Pt, color: string, width: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  };
  // 地上的影子
  line(at(0, 0), at(1, 0), 'rgba(0,0,0,0.35)', 3);
  // 鐵絲網：斜向交叉的菱形網格，夾在網面輪廓裡
  const N = 24;
  const outline: Pt[] = [];
  for (let i = 0; i <= N; i++) outline.push(at(i / N, topZ(i / N)));
  for (let i = N; i >= 0; i--) outline.push(at(i / N, 0.03));
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(outline[0].x, outline[0].y);
  for (const p of outline.slice(1)) ctx.lineTo(p.x, p.y);
  ctx.closePath();
  ctx.fillStyle = remembered ? 'rgba(40,44,46,0.18)' : 'rgba(150,160,165,0.12)';
  ctx.fill();
  ctx.clip();
  const step = 0.09;
  const mesh = remembered ? 'rgba(110,115,118,0.55)' : 'rgba(185,195,198,0.75)';
  for (let k = -FENCE_H; k < 1 + FENCE_H; k += step) {
    line(at(k, 0), at(k + FENCE_H, FENCE_H), mesh, 0.7);
    line(at(k + FENCE_H, 0), at(k, FENCE_H), mesh, 0.7);
  }
  ctx.restore();
  // 上下橫桿與鐵柱
  for (let i = 0; i < N; i++) line(at(i / N, topZ(i / N)), at((i + 1) / N, topZ((i + 1) / N)), tone('#5f676b'), 2);
  line(at(0, 0.05), at(1, 0.05), tone('#4a5054'), 1.6);
  for (const u of [0.04, 0.5, 0.96]) {
    line(at(u, 0), at(u, topZ(u) + 0.08), tone('#2b3033'), 3.4);
    line(at(u, 0), at(u, topZ(u) + 0.08), tone('#7c868b'), 1.2);
  }
  // 頂上的刺網：一圈圈小線圈
  ctx.strokeStyle = tone('#8d9599');
  ctx.lineWidth = 0.9;
  for (let i = 0; i < 9; i++) {
    const u = (i + 0.5) / 9;
    const c = at(u, topZ(u) + 0.06);
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, 2.6, 2.2, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  // 中間掛一塊黃色警告牌
  const s0 = at(0.36, FENCE_H * 0.62);
  const s1 = at(0.64, FENCE_H * 0.62);
  const s2 = at(0.64, FENCE_H * 0.34);
  const s3 = at(0.36, FENCE_H * 0.34);
  fillPoly(ctx, [s0, s1, s2, s3], tone('#c9a227'));
  ctx.strokeStyle = tone('#2a2210');
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(s0.x, s0.y);
  for (const p of [s1, s2, s3]) ctx.lineTo(p.x, p.y);
  ctx.closePath();
  ctx.stroke();
  const m0 = at(0.44, FENCE_H * 0.48);
  const m1 = at(0.56, FENCE_H * 0.48);
  line(m0, m1, tone('#2a2210'), 1.6);
}

/**
 * 貼圖版的鐵柵欄：一欄一欄貼上去，破損時每欄依凹陷的高度壓矮，凹下去的地方是階梯狀的像素。
 * 貼圖的像素是方形：一格寬＝貼圖寬，往上一像素＝一格邊長直立起來的 1/貼圖寬
 */
function drawTexturedFence(ctx: CanvasRenderingContext2D, at: (u: number, z: number) => Pt, img: SkinImage, damage: number): void {
  const { w, h } = imageSize(img);
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  const s0 = at(0, 0);
  const s1 = at(1, 0);
  ctx.moveTo(s0.x, s0.y);
  ctx.lineTo(s1.x, s1.y);
  ctx.stroke();
  for (let i = 0; i < w; i++) {
    const u0 = i / w;
    const u1 = (i + 1) / w;
    const k = 1 - damage * 0.45 * Math.sin(Math.PI * (u0 + u1) * 0.5);
    const zTop = (h / w) * k;
    const o = at(u0, zTop);
    const right = at(u1, zTop);
    const foot = at(u0, 0);
    inTexels(ctx, o, { x: right.x - o.x, y: right.y - o.y }, { x: (foot.x - o.x) / h, y: (foot.y - o.y) / h }, () => ctx.drawImage(img, i, 0, 1, h, 0, 0, 1, h));
  }
}

/**
 * 貼圖版的木橋橋面（地圖像素座標，(sx, sy) 為格子左上角、ts 為格邊長），由渲染層抬高一點貼在水面上方：
 * 貼圖畫成沿東西向，南北向的橋把兩軸對調貼上；只取橋面範圍內的列，沒接上別座橋的那側壓一根縱樑
 */
export function drawBridgeDeck(ctx: CanvasRenderingContext2D, deck: BridgeDeck, tex: BridgeTextures, sx: number, sy: number, ts: number): void {
  const { w, h } = imageSize(tex.deck);
  const beam = imageSize(tex.beam);
  const k = ts / w;
  // 本地座標：a 沿著走向、b 橫過橋面，單位是貼圖像素
  const ux = deck.alongX ? { x: k, y: 0 } : { x: 0, y: k };
  const uy = deck.alongX ? { x: 0, y: k } : { x: k, y: 0 };
  const b0 = Math.round((deck.alongX ? deck.y0 : deck.x0) * h);
  const b1 = Math.round((deck.alongX ? deck.y1 : deck.x1) * h);
  inTexels(ctx, { x: sx, y: sy }, ux, uy, () => {
    ctx.drawImage(tex.deck, 0, b0, w, b1 - b0, 0, b0, w, b1 - b0);
    if (b0 > 0) ctx.drawImage(tex.beam, 0, b0);
    if (b1 < h) ctx.drawImage(tex.beam, 0, b1 - beam.h);
  });
}

/** 程式繪製時的橋面厚度（格邊長單位） */
const DECK_T = 0.1;

/**
 * 木橋的橋邊、橋頭與橋柱：橋面在畫面上抬高了 drop（格邊長單位，實際高度仍是 0），
 * 這裡從橋面的邊往下補出厚度，橋柱一路插到水面，橋頭往下接到岸上。
 * proj 以橋面為 z＝0；只畫朝向鏡頭的面。bankEnds＝沿走向的兩端（往負、往正）是不是接到岸上
 */
export function drawBridgeSides(
  ctx: CanvasRenderingContext2D,
  proj: (x: number, y: number, z: number) => Pt,
  x: number,
  y: number,
  deck: BridgeDeck,
  remembered: boolean,
  tex: BridgeTextures | null,
  drop: number,
  bankEnds: [boolean, boolean],
): void {
  const tone = (hex: string) => (remembered ? shade(hex, -60) : hex);
  const pick = (img: SkinImage) => (remembered ? dim(img) : img);
  type Edge = { a: [number, number]; b: [number, number]; out: [number, number]; posts: boolean };
  const edges: Edge[] = [];
  if (deck.alongX) {
    if (deck.y0 > 0) edges.push({ a: [x, y + deck.y0], b: [x + 1, y + deck.y0], out: [0, -1], posts: true });
    if (deck.y1 < 1) edges.push({ a: [x, y + deck.y1], b: [x + 1, y + deck.y1], out: [0, 1], posts: true });
    if (bankEnds[0]) edges.push({ a: [x, y + deck.y0], b: [x, y + deck.y1], out: [-1, 0], posts: false });
    if (bankEnds[1]) edges.push({ a: [x + 1, y + deck.y0], b: [x + 1, y + deck.y1], out: [1, 0], posts: false });
  } else {
    if (deck.x0 > 0) edges.push({ a: [x + deck.x0, y], b: [x + deck.x0, y + 1], out: [-1, 0], posts: true });
    if (deck.x1 < 1) edges.push({ a: [x + deck.x1, y], b: [x + deck.x1, y + 1], out: [1, 0], posts: true });
    if (bankEnds[0]) edges.push({ a: [x + deck.x0, y], b: [x + deck.x1, y], out: [0, -1], posts: false });
    if (bankEnds[1]) edges.push({ a: [x + deck.x0, y + 1], b: [x + deck.x1, y + 1], out: [0, 1], posts: false });
  }
  const line = (p: Pt, q: Pt, color: string, width: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
    ctx.stroke();
  };
  for (const e of edges) {
    const mx = (e.a[0] + e.b[0]) / 2;
    const my = (e.a[1] + e.b[1]) / 2;
    if (proj(mx + e.out[0] * 0.1, my + e.out[1] * 0.1, 0).y <= proj(mx, my, 0).y) continue;
    const at = (u: number, z: number) => proj(e.a[0] + (e.b[0] - e.a[0]) * u, e.a[1] + (e.b[1] - e.a[1]) * u, z);
    if (!e.posts) {
      // 橋頭：從橋面一路往下接到岸上的一塊木頭，上緣是橋面的板頭
      fillPoly(ctx, [at(0, 0), at(1, 0), at(1, -drop), at(0, -drop)], tone('#3a2614'));
      if (tex) {
        const side = imageSize(tex.side);
        const deckW = imageSize(tex.deck).w;
        const o = at(0, 0);
        const r = at(1, 0);
        const d = at(0, -side.h / deckW);
        inTexels(ctx, o, { x: (r.x - o.x) / side.w, y: (r.y - o.y) / side.w }, { x: (d.x - o.x) / side.h, y: (d.y - o.y) / side.h }, () => ctx.drawImage(pick(tex.side), 0, 0));
      } else line(at(0, 0), at(1, 0), tone('#a07a4c'), 1);
      continue;
    }
    if (tex) {
      // 橋柱面向鏡頭、像素是方形（一像素＝一格邊長直立起來的 1/橋面貼圖寬），只露出橋面到水面這一段；橋邊依這一側的方向貼
      const deckW = imageSize(tex.deck).w;
      const post = imageSize(tex.post);
      const side = imageSize(tex.side);
      const rows = Math.min(post.h, Math.round(drop * deckW) + 1);
      for (const u of [0.18, 0.82]) {
        const top = at(u, 0);
        const texel = (at(u, -1).y - top.y) / deckW;
        const foot = at(u, -drop);
        ctx.drawImage(pick(tex.post), 0, post.h - rows, post.w, rows, foot.x - (post.w * texel) / 2, foot.y - (rows - 1) * texel, post.w * texel, rows * texel);
      }
      const o = at(0, 0);
      const r = at(1, 0);
      const d = at(0, -side.h / deckW);
      inTexels(ctx, o, { x: (r.x - o.x) / side.w, y: (r.y - o.y) / side.w }, { x: (d.x - o.x) / side.h, y: (d.y - o.y) / side.h }, () => ctx.drawImage(pick(tex.side), 0, 0));
      continue;
    }
    for (const u of [0.18, 0.82]) {
      line(at(u, 0), at(u, -drop), tone('#2e1e10'), 5);
      line(at(u, 0), at(u, -drop), tone('#6b4a28'), 1.4);
    }
    fillPoly(ctx, [at(0, 0), at(1, 0), at(1, -DECK_T), at(0, -DECK_T)], tone('#4a3018'));
    line(at(0, 0), at(1, 0), tone('#a07a4c'), 1);
  }
}

/** 管子半徑與中心軸離地高度（格邊長單位）：管子平躺在地上，粗到看得出人能鑽進去 */
const PIPE_R = 0.3;
const PIPE_Z = 0.31;

export interface PipeEnd {
  /** 往這個方向伸到格邊（格座標的單位向量） */
  dx: number;
  dy: number;
  /** 沒接到其他管子：畫出黑色管口 */
  mouth: boolean;
}

/**
 * 管道：以格子 (x, y) 中心為接頭，往每個開口伸出一段平躺的圓管（依鏡頭角度正投影）。
 * proj 把格座標與離地高度 z（格邊長單位）換成 U 座標；remembered＝迷霧中的記憶，畫成灰暗。
 */
export function drawPipe(
  ctx: CanvasRenderingContext2D,
  proj: (x: number, y: number, z: number) => Pt,
  x: number,
  y: number,
  ends: PipeEnd[],
  remembered: boolean,
  tex: PipeTextures | null,
): void {
  const tone = (hex: string) => (remembered ? shade(hex, -70) : hex);
  const pick = (img: SkinImage) => (remembered ? dim(img) : img);
  const cx = x + 0.5;
  const cy = y + 0.5;
  const o = proj(0, 0, 0);
  const vec = (wx: number, wy: number, wz: number): Pt => {
    const p = proj(wx, wy, wz);
    return { x: p.x - o.x, y: p.y - o.y };
  };
  const up = vec(0, 0, 1);
  // 正投影下球的輪廓是圓，半徑＝投影矩陣的最大奇異值 × r
  const ex = vec(1, 0, 0);
  const ey = vec(0, 1, 0);
  const sq = ex.x * ex.x + ex.y * ex.y + ey.x * ey.x + ey.y * ey.y;
  const det = Math.abs(ex.x * ey.y - ex.y * ey.x);
  const scale = Math.sqrt((sq + Math.sqrt(Math.max(0, sq * sq - 4 * det * det))) / 2);

  /** 截面圓：中心 c、圓面垂直於水平方向 (dx, dy) */
  const ring = (c: Pt, dx: number, dy: number, r: number): Pt[] => {
    const side = vec(-dy, dx, 0);
    const pts: Pt[] = [];
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      pts.push({ x: c.x + r * (Math.cos(a) * side.x + Math.sin(a) * up.x), y: c.y + r * (Math.cos(a) * side.y + Math.sin(a) * up.y) });
    }
    return pts;
  };
  const fillPts = (pts: Pt[]) => {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
    ctx.closePath();
    ctx.fill();
  };

  /**
   * 從 a 到 b 的一段圓管（a、b 是格座標）：輪廓是兩端截面圓的凸包，依輪廓法線打亮面到暗面的漸層。
   * 有貼圖時把貼圖的橫切面貼滿管徑；法蘭（flange）另外補上兩端的截面，管口（mouth）的外緣再描一圈外框
   */
  const tube = (ax: number, ay: number, bx: number, by: number, r: number, metal: string, img?: SkinImage, flange?: 'seam' | 'mouth') => {
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    const A = proj(ax, ay, PIPE_Z);
    const B = proj(bx, by, PIPE_Z);
    const side = vec(-dy / len, dx / len, 0);
    let nx = -(B.y - A.y);
    let ny = B.x - A.x;
    const nl = Math.hypot(nx, ny);
    if (nl < 1e-6) {
      nx = 0;
      ny = -1;
    } else {
      nx /= nl;
      ny /= nl;
    }
    // 亮面朝畫面上方（光從上方來）
    if (ny > 0 || (Math.abs(ny) < 1e-6 && nx > 0)) {
      nx = -nx;
      ny = -ny;
    }
    const w = r * Math.hypot(side.x * nx + side.y * ny, up.x * nx + up.y * ny);
    if (img) {
      const s = imageSize(img);
      const o = { x: A.x + nx * w, y: A.y + ny * w };
      const ux = { x: (B.x - A.x) / s.w, y: (B.y - A.y) / s.w };
      const uy = { x: (-2 * nx * w) / s.h, y: (-2 * ny * w) / s.h };
      inTexels(ctx, o, ux, uy, () => ctx.drawImage(pick(img), 0, 0));
      if (!flange) return;
      // 截面圓裡貼同一張圖拉長的一欄，明暗才和管身接得上；截面比管身長很多時也蓋得滿
      const reach = Math.ceil((r * scale) / Math.max(1e-3, Math.hypot(B.x - A.x, B.y - A.y))) * s.w;
      for (const c of [A, B]) {
        if (c === B && flange === 'mouth') {
          ctx.fillStyle = tone('#140c1c');
          fillPts(ring(c, dx / len, dy / len, r * (1 + 2 / s.h)));
        }
        ctx.save();
        const edge = ring(c, dx / len, dy / len, r);
        ctx.beginPath();
        ctx.moveTo(edge[0].x, edge[0].y);
        for (const p of edge.slice(1)) ctx.lineTo(p.x, p.y);
        ctx.closePath();
        ctx.clip();
        inTexels(ctx, o, ux, uy, () => ctx.drawImage(pick(img), 1, 0, 1, s.h, -reach, 0, reach * 2 + s.w, s.h));
        ctx.restore();
      }
      return;
    }
    const g = ctx.createLinearGradient(A.x + nx * w, A.y + ny * w, A.x - nx * w, A.y - ny * w);
    g.addColorStop(0, tone(shade(metal, 45)));
    g.addColorStop(0.3, tone(metal));
    g.addColorStop(0.75, tone(shade(metal, -45)));
    g.addColorStop(1, tone(shade(metal, -75)));
    ctx.fillStyle = g;
    fillPts([
      { x: A.x + nx * w, y: A.y + ny * w },
      { x: B.x + nx * w, y: B.y + ny * w },
      { x: B.x - nx * w, y: B.y - ny * w },
      { x: A.x - nx * w, y: A.y - ny * w },
    ]);
    fillPts(ring(A, dx / len, dy / len, r));
    fillPts(ring(B, dx / len, dy / len, r));
  };

  const center = proj(cx, cy, 0);
  const depth = (e: PipeEnd) => proj(cx + e.dx, cy + e.dy, 0).y - center.y;
  const straight = ends.length === 2 && ends[0].dx === -ends[1].dx && ends[0].dy === -ends[1].dy;
  const metal = '#7f9396';

  // 影子：先畫在地上，管子壓在上面
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  for (const e of ends) {
    const a = proj(cx, cy, 0);
    const b = proj(cx + e.dx * 0.5, cy + e.dy * 0.5, 0);
    const s = vec(-e.dy * PIPE_R, e.dx * PIPE_R, 0);
    fillPts([
      { x: a.x + s.x, y: a.y + s.y },
      { x: b.x + s.x, y: b.y + s.y },
      { x: b.x - s.x, y: b.y - s.y },
      { x: a.x - s.x, y: a.y - s.y },
    ]);
  }
  const blob: Pt[] = [];
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    blob.push({ x: center.x + PIPE_R * (Math.cos(a) * ex.x + Math.sin(a) * ey.x), y: center.y + PIPE_R * (Math.cos(a) * ex.y + Math.sin(a) * ey.y) });
  }
  fillPts(blob);

  /** 一段從中心伸到格邊；接到鄰格的那端加一圈法蘭，沒接到的那端畫管口 */
  const arm = (e: PipeEnd) => {
    const ex2 = cx + e.dx * 0.5;
    const ey2 = cy + e.dy * 0.5;
    tube(cx, cy, ex2, ey2, PIPE_R, metal, tex?.body);
    if (!e.mouth) {
      tube(ex2 - e.dx * 0.07, ey2 - e.dy * 0.07, ex2, ey2, PIPE_R * 1.12, '#6b7c7f', tex?.flange, 'seam');
      return;
    }
    tube(ex2 - e.dx * 0.1, ey2 - e.dy * 0.1, ex2, ey2, PIPE_R * 1.14, '#6b7c7f', tex?.flange, 'mouth');
    // 管口朝鏡頭才看得到洞
    if (depth(e) <= 0) return;
    const c = proj(ex2, ey2, PIPE_Z);
    ctx.fillStyle = tone('#0b0e0f');
    fillPts(ring(c, e.dx, e.dy, PIPE_R * 0.86));
  };

  const back = ends.filter((e) => depth(e) <= 0);
  const front = ends.filter((e) => depth(e) > 0);
  for (const e of back) arm(e);
  if (!straight) {
    // 轉角、三通、死路：中心是一顆球形接頭
    const c = proj(cx, cy, PIPE_Z);
    const R = PIPE_R * 1.08 * scale;
    if (tex) {
      // 球佔滿圖片、四周留 1 像素外框
      const s = imageSize(tex.joint);
      const half = (R * s.w) / (s.w - 2);
      ctx.drawImage(pick(tex.joint), c.x - half, c.y - half, half * 2, half * 2);
    } else {
      const g = ctx.createRadialGradient(c.x - R * 0.35, c.y - R * 0.4, R * 0.1, c.x, c.y, R);
      g.addColorStop(0, tone(shade(metal, 55)));
      g.addColorStop(0.55, tone(shade(metal, -10)));
      g.addColorStop(1, tone(shade(metal, -70)));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(c.x, c.y, R, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  for (const e of front) arm(e);
}

