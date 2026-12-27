// 地下水道的立體物件：磚牆方塊、管道、鐵柵欄、木橋的橋邊與橋柱。
// 這些東西方正或有方向，圖片轉不了角度，所以依鏡頭角度直接用程式畫（兩種美術風格共用），沒有圖片格位。
// 造型是老舊的城市下水道：發黑的舊磚、青苔與水漬、牆上的排水口往渠道流水、生鏽的鐵梯。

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

/** 牆面的裝飾：outlet＝排水口往外流水（面向渠道）、ladder＝鐵梯（面向走道） */
export type WallFace = 'plain' | 'outlet' | 'ladder';

export interface BrickBlockOpts {
  /** 依格子固定的亂數（同一格每一幀畫出一樣的磚色與髒汙） */
  rand: (salt: number) => number;
  /** 四個邊的牆面裝飾，依 N、E、S、W 排列 */
  faces: WallFace[];
  /** 一格邊長直立起來的 U 長度（camera.tileUp），用來把圓形排水口畫圓 */
  tileUp: number;
  /** 動畫時間（秒） */
  t: number;
}

/**
 * 磚牆方塊：base 是格子頂面的四個角（U 座標，依 N、E、S、W 邊的順序：左上、右上、右下、左下），往上立 height。
 * 看得到的是最下方那個角的兩個側面與頂面；remembered＝迷霧中的記憶，畫成灰暗、不動。
 */
export function drawBrickBlock(ctx: CanvasRenderingContext2D, base: Pt[], height: number, remembered: boolean, opts: BrickBlockOpts): void {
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
    if (decor === 'ladder') ladder(ctx, fp, tone, height, opts.tileUp);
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

type FacePoint = (u: number, v: number) => Pt;

/** 生鏽的鐵梯：兩根直桿加橫檔，伸出牆頂一點（通往地面的人孔） */
function ladder(ctx: CanvasRenderingContext2D, fp: FacePoint, tone: (hex: string) => string, height: number, tileUp: number): void {
  const rung = (0.14 * tileUp) / height;
  ctx.lineCap = 'round';
  ctx.strokeStyle = tone('#3a2418');
  ctx.lineWidth = 2.6;
  const line = (a: Pt, b: Pt) => {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  };
  for (const u of [0.36, 0.64]) line(fp(u, 0), fp(u, 1.08));
  for (let v = rung; v < 1.05; v += rung) line(fp(0.36, v), fp(0.64, v));
  ctx.strokeStyle = tone('#9a5a30');
  ctx.lineWidth = 1.2;
  for (const u of [0.36, 0.64]) line(fp(u, 0), fp(u, 1.08));
  for (let v = rung; v < 1.05; v += rung) line(fp(0.36, v), fp(0.64, v));
  ctx.lineCap = 'butt';
}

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
): void {
  const tone = (hex: string) => (remembered ? shade(hex, -60) : hex);
  const at = (u: number, z: number): Pt => (alongX ? proj(x + u, y + 0.5, z) : proj(x + 0.5, y + u, z));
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

/** 木橋橋面厚度與橋柱露出水面的長度（格邊長單位） */
const DECK_T = 0.1;
const POST_L = 0.24;

/**
 * 木橋的橋邊與橋柱：橋面本身畫在地面貼圖上（實際高度 0，範圍與移動標示照常疊在上面），
 * 這裡往下補出橋面的厚度與插進水裡的木柱，看起來像架在水面上。只畫朝向鏡頭、沒接上別座橋的那一側。
 */
export function drawBridgeSides(ctx: CanvasRenderingContext2D, proj: (x: number, y: number, z: number) => Pt, x: number, y: number, deck: BridgeDeck, remembered: boolean): void {
  const tone = (hex: string) => (remembered ? shade(hex, -60) : hex);
  const edges: { a: [number, number]; b: [number, number]; out: [number, number] }[] = [];
  if (deck.alongX) {
    if (deck.y0 > 0) edges.push({ a: [x, y + deck.y0], b: [x + 1, y + deck.y0], out: [0, -1] });
    if (deck.y1 < 1) edges.push({ a: [x, y + deck.y1], b: [x + 1, y + deck.y1], out: [0, 1] });
  } else {
    if (deck.x0 > 0) edges.push({ a: [x + deck.x0, y], b: [x + deck.x0, y + 1], out: [-1, 0] });
    if (deck.x1 < 1) edges.push({ a: [x + deck.x1, y], b: [x + deck.x1, y + 1], out: [1, 0] });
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
    // 水面上的影子（往外偏一點，看起來橋面離水有段距離），再畫橋柱，橋面的邊壓在最上面
    const off = (u: number, k: number) => proj(e.a[0] + (e.b[0] - e.a[0]) * u + e.out[0] * k, e.a[1] + (e.b[1] - e.a[1]) * u + e.out[1] * k, 0);
    fillPoly(ctx, [off(0, 0), off(1, 0), off(1, 0.14), off(0, 0.14)], 'rgba(0,0,0,0.28)');
    for (const u of [0.18, 0.82]) {
      line(at(u, 0), at(u, -POST_L), tone('#2e1e10'), 5);
      line(at(u, 0), at(u, -POST_L), tone('#6b4a28'), 1.4);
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
export function drawPipe(ctx: CanvasRenderingContext2D, proj: (x: number, y: number, z: number) => Pt, x: number, y: number, ends: PipeEnd[], remembered: boolean): void {
  const tone = (hex: string) => (remembered ? shade(hex, -70) : hex);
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

  /** 從 a 到 b 的一段圓管（a、b 是格座標）：輪廓是兩端截面圓的凸包，依輪廓法線打亮面到暗面的漸層 */
  const tube = (ax: number, ay: number, bx: number, by: number, r: number, metal: string) => {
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
    tube(cx, cy, ex2, ey2, PIPE_R, metal);
    if (!e.mouth) {
      tube(ex2 - e.dx * 0.07, ey2 - e.dy * 0.07, ex2, ey2, PIPE_R * 1.12, '#6b7c7f');
      return;
    }
    tube(ex2 - e.dx * 0.1, ey2 - e.dy * 0.1, ex2, ey2, PIPE_R * 1.14, '#6b7c7f');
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
    const g = ctx.createRadialGradient(c.x - R * 0.35, c.y - R * 0.4, R * 0.1, c.x, c.y, R);
    g.addColorStop(0, tone(shade(metal, 55)));
    g.addColorStop(0.55, tone(shade(metal, -10)));
    g.addColorStop(1, tone(shade(metal, -70)));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(c.x, c.y, R, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const e of front) arm(e);
}

