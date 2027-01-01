// M13 美術風格測試頁：同一張地圖、同一批角色，以等角 2.5D 切換四種候選風格比較。
// 獨立於遊戲本體，只讀地圖與地形資料，不建立遊戲狀態。

import { MAPS } from '../data/maps';
import { legendTile } from '../core/state';
import terrains from '../data/terrains.json';
import units from '../data/units.json';
import { type Rot, type V, TH, TW, fromView, project, toView, unproject, viewDims } from './iso';
import { diamondPath, hash2 } from './paint';
import { PROP_TERRAINS, STYLES, type Team } from './styles';

interface PUnit {
  uid: string;
  team: Team;
  pos: V; // 世界座標，移動動畫時是小數
  hp: number; // 0–1
  atkRange: number;
  flash: number; // 受擊閃白剩餘秒數
  lunge: { to: V; t: number } | null;
  path: V[];
}

interface Floater {
  pos: V;
  text: string;
  t: number;
}

const ROSTER: Record<Team, string[]> = {
  A: ['warrior', 'archer', 'mage', 'scout', 'rogan'],
  B: ['darkEmperor', 'lykaen', 'mazoul', 'eres', 'lightEmperor'],
};
const MOVE = 3;
const WATERY = new Set(['water', 'sewage']);

const blocksMove = new Map(terrains.map((t) => [t.id, t.blocksMove]));
const atkRangeOf = new Map(units.map((u) => [u.id, u.stats.atkRange]));

function el<T extends HTMLElement>(id: string, ctor: new () => T): T {
  const e = document.getElementById(id);
  if (!(e instanceof ctor)) throw new Error(`測試頁缺少元素 #${id}`);
  return e;
}

const canvas = el('view', HTMLCanvasElement);
const ctxOrNull = canvas.getContext('2d');
if (!ctxOrNull) throw new Error('瀏覽器不支援 Canvas 2D');
const ctx = ctxOrNull;

let styleIdx = 0;
let rot: Rot = 0;
let mapIdx = Math.max(0, MAPS.findIndex((m) => m.name === '峽谷遭遇戰'));
let zoom = 1.3;
const pan = { x: 0, y: 0 };
let hover: V | null = null;
let selected: PUnit | null = null;
let grid: string[][] = [];
let W = 0;
let H = 0;
let pieces: PUnit[] = [];
const floaters: Floater[] = [];

function loadMap(): void {
  const m = MAPS[mapIdx];
  W = m.width;
  H = m.height;
  grid = m.rows.map((row, y) =>
    [...row].map((ch, x) => {
      if (m.legend[ch] === undefined) throw new Error(`地圖「${m.name}」(${x},${y}) 的字元「${ch}」不在圖例裡`);
      const { terrainId, fog } = legendTile(m, ch);
      // 這頁的各風格把霧當成一種地形畫，霧中的格子沿用那套畫法
      return fog ? 'fog' : terrainId;
    }),
  );
  pieces = [];
  const n = Math.min(m.teamSize ?? 3, 5);
  for (const team of ['A', 'B'] as const) {
    // 擺在靠中央的位置，方便直接點選試動畫；用雜湊決定，換風格時位置不變
    const lo = team === 'A' ? Math.floor(W * 0.12) : Math.ceil(W * 0.55);
    const hi = team === 'A' ? Math.floor(W * 0.45) : Math.ceil(W * 0.88);
    const cands: V[] = [];
    for (let y = 0; y < H; y++) for (let x = lo; x < hi; x++) if (!blocksMove.get(grid[y][x])) cands.push({ x, y });
    cands.sort((a, b) => hash2(a.x, a.y, 7) - hash2(b.x, b.y, 7));
    for (const c of cands) {
      if (pieces.filter((p) => p.team === team).length >= n) break;
      if (pieces.some((p) => Math.abs(p.pos.x - c.x) + Math.abs(p.pos.y - c.y) < 2)) continue;
      const uid = ROSTER[team][pieces.filter((p) => p.team === team).length];
      pieces.push({
        uid,
        team,
        pos: { ...c },
        hp: 0.55 + hash2(c.x, c.y, 3) * 0.45,
        atkRange: atkRangeOf.get(uid) ?? 1,
        flash: 0,
        lunge: null,
        path: [],
      });
    }
  }
  selected = null;
  pan.x = 0;
  pan.y = 0;
  zoom = W > 16 ? 0.7 : 1.3;
}

const key = (p: V) => `${p.x},${p.y}`;
const tileOf = (u: PUnit): V => ({ x: Math.round(u.pos.x), y: Math.round(u.pos.y) });
const unitAt = (p: V) => pieces.find((u) => u.path.length === 0 && key(tileOf(u)) === key(p));

/** 可移動格與回推路徑用的前一格 */
function reach(u: PUnit): Map<string, V | null> {
  const start = tileOf(u);
  const prev = new Map<string, V | null>([[key(start), null]]);
  let frontier = [start];
  for (let step = 0; step < MOVE; step++) {
    const next: V[] = [];
    for (const p of frontier) {
      for (const d of [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }]) {
        const q = { x: p.x + d.x, y: p.y + d.y };
        if (q.x < 0 || q.y < 0 || q.x >= W || q.y >= H || prev.has(key(q))) continue;
        if (blocksMove.get(grid[q.y][q.x]) || unitAt(q)) continue;
        prev.set(key(q), p);
        next.push(q);
      }
    }
    frontier = next;
  }
  return prev;
}

const dist = (a: V, b: V) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

// ── 座標換算 ────────────────────────────────────────

function viewOrigin(): V {
  const vd = viewDims(W, H, rot);
  const c = project(vd.x / 2, vd.y / 2);
  return { x: c.x, y: c.y };
}

function screenToTile(sx: number, sy: number): V | null {
  const o = viewOrigin();
  const wx = (sx - canvas.clientWidth / 2 - pan.x) / zoom + o.x;
  const wy = (sy - canvas.clientHeight / 2 - pan.y) / zoom + o.y;
  const v = unproject(wx, wy);
  const vd = viewDims(W, H, rot);
  if (v.x < 0 || v.y < 0 || v.x >= vd.x || v.y >= vd.y) return null;
  return fromView(v.x, v.y, W, H, rot);
}

// ── 繪製 ────────────────────────────────────────────

function fillDiamond(p: V, color: string, inset = 0): void {
  diamondPath(ctx, p.x, p.y + inset / 2, TW - inset * 2, TH - inset);
  ctx.fillStyle = color;
  ctx.fill();
}

function bridgeAxisInView(x: number, y: number): number {
  // 兩側是岸（非水）的那條軸就是橋的方向
  const land = (q: V) => q.x >= 0 && q.y >= 0 && q.x < W && q.y < H && !WATERY.has(grid[q.y][q.x]) && grid[q.y][q.x] !== 'bridge';
  const worldAlongX = land({ x: x - 1, y }) || land({ x: x + 1, y }) || !(land({ x, y: y - 1 }) || land({ x, y: y + 1 }));
  // 旋轉 90° 或 270° 時世界的 x 軸對應到視圖的 y 軸
  const alongViewX = rot % 2 === 0 ? worldAlongX : !worldAlongX;
  return alongViewX ? 0 : 1;
}

function draw(t: number): void {
  const style = STYLES[styleIdx];
  const dpr = window.devicePixelRatio || 1;
  const cw = canvas.clientWidth;
  const ch = canvas.clientHeight;
  if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const bg = ctx.createLinearGradient(0, 0, 0, canvas.height);
  bg.addColorStop(0, style.bg[0]);
  bg.addColorStop(1, style.bg[1]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const o = viewOrigin();
  ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * (cw / 2 + pan.x) - dpr * zoom * o.x, dpr * (ch / 2 + pan.y) - dpr * zoom * o.y);
  ctx.imageSmoothingEnabled = style.id !== 'pixel';

  const moves = selected && selected.path.length === 0 ? reach(selected) : null;
  const selTile = selected ? tileOf(selected) : null;
  const vd = viewDims(W, H, rot);

  // 依 vx+vy 由後往前畫，同一條斜線再依 vx，後面的格子就會被前面的地形與角色擋住
  for (let s = 0; s <= vd.x + vd.y - 2; s++) {
    for (let vx = 0; vx < vd.x; vx++) {
      const vy = s - vx;
      if (vy < 0 || vy >= vd.y) continue;
      const w = fromView(vx, vy, W, H, rot);
      const tid = grid[w.y][w.x];
      const p = project(vx, vy);
      const variant = tid === 'bridge' ? bridgeAxisInView(w.x, w.y) : Math.floor(hash2(w.x, w.y) * 12);
      const spr = style.tile(tid, variant);
      ctx.drawImage(spr.img, p.x - spr.ax, p.y - spr.ay);

      if (WATERY.has(tid) || tid === 'bridge') {
        const a = 0.06 + 0.06 * Math.sin(t * 1.6 + w.x * 0.9 + w.y * 0.6);
        fillDiamond({ x: p.x, y: p.y + 4 }, `rgba(255,255,255,${a.toFixed(3)})`, 6);
      }
      const k = key(w);
      if (moves?.has(k) && k !== key(selTile ?? { x: -1, y: -1 })) fillDiamond(p, style.marks.move, 2);
      else if (selected && selTile && selected.path.length === 0 && dist(w, selTile) <= selected.atkRange && k !== key(selTile))
        fillDiamond(p, style.marks.attack, 6);
      if (hover && key(hover) === k) fillDiamond(p, style.marks.hover, 1);
      if (selTile && key(selTile) === k) {
        diamondPath(ctx, p.x, p.y + 2, TW - 6, TH - 4);
        ctx.strokeStyle = style.marks.select;
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }

      if (PROP_TERRAINS.has(tid)) {
        const ps = style.prop(tid, Math.floor(hash2(w.x, w.y, 5) * 9));
        if (ps) ctx.drawImage(ps.img, p.x - ps.ax, p.y + TH / 2 - ps.ay);
        if (tid === 'station') {
          const g = ctx.createRadialGradient(p.x, p.y - 10, 2, p.x, p.y - 10, 30);
          g.addColorStop(0, `rgba(110,230,255,${(0.35 + 0.2 * Math.sin(t * 3)).toFixed(3)})`);
          g.addColorStop(1, 'rgba(110,230,255,0)');
          ctx.fillStyle = g;
          ctx.fillRect(p.x - 30, p.y - 40, 60, 60);
        }
      }

      for (const u of pieces) {
        if (key(tileOf(u)) !== k) continue;
        drawUnit(u, t);
      }

      if (tid === 'fog') {
        for (let i = 0; i < 3; i++) {
          const dx = Math.sin(t * 0.5 + i * 2.1 + w.x) * 10;
          ctx.fillStyle = `rgba(235,240,245,${style.id === 'minimal' ? 0.35 : 0.28})`;
          ctx.beginPath();
          ctx.ellipse(p.x + dx, p.y + TH / 2 - 6 - i * 7, 22 - i * 4, 9 - i, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  for (const f of floaters) {
    const v = toView(f.pos.x, f.pos.y, W, H, rot);
    const p = project(v.x + 0.5, v.y + 0.5);
    const a = Math.min(1, f.t * 2);
    ctx.globalAlpha = a;
    ctx.font = style.id === 'pixel' ? 'bold 16px monospace' : 'bold 15px "Microsoft JhengHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#1a1a1a';
    const y = p.y - 70 - (1 - f.t) * 24;
    ctx.strokeText(f.text, p.x, y);
    ctx.fillStyle = '#ffd24a';
    ctx.fillText(f.text, p.x, y);
    ctx.globalAlpha = 1;
  }
}

function drawUnit(u: PUnit, t: number): void {
  const style = STYLES[styleIdx];
  let pos = u.pos;
  if (u.lunge) {
    // 撲向目標再彈回
    const k = Math.sin(Math.min(1, u.lunge.t) * Math.PI) * 0.35;
    pos = { x: pos.x + (u.lunge.to.x - pos.x) * k, y: pos.y + (u.lunge.to.y - pos.y) * k };
  }
  const v = toView(pos.x, pos.y, W, H, rot);
  const c = project(v.x + 0.5, v.y + 0.5);
  let bob = u.path.length > 0 ? -Math.abs(Math.sin(t * 14)) * 4 : Math.sin(t * 2 + u.pos.x * 1.3) * 1.2;
  if (style.id === 'pixel') bob = Math.round(bob / 2) * 2;
  const shake = u.flash > 0 ? Math.sin(u.flash * 60) * 2 : 0;
  const spr = style.unit(u.uid, u.team);
  if (u.flash > 0) ctx.filter = 'brightness(2.2)';
  ctx.drawImage(spr.img, c.x - spr.ax + shake, c.y - spr.ay + bob);
  ctx.filter = 'none';
  style.hpBar(ctx, c.x, c.y - 64 + bob, u.hp, u.team);
}

// ── 更新與輸入 ─────────────────────────────────────

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  for (const u of pieces) {
    u.flash = Math.max(0, u.flash - dt);
    if (u.lunge) {
      u.lunge.t += dt * 3;
      if (u.lunge.t >= 1) u.lunge = null;
    }
    if (u.path.length > 0) {
      const target = u.path[0];
      const dx = target.x - u.pos.x;
      const dy = target.y - u.pos.y;
      const d = Math.hypot(dx, dy);
      const stepLen = dt * 5;
      if (d <= stepLen) {
        u.pos = { ...target };
        u.path.shift();
      } else {
        u.pos = { x: u.pos.x + (dx / d) * stepLen, y: u.pos.y + (dy / d) * stepLen };
      }
    }
  }
  for (const f of floaters) f.t -= dt;
  while (floaters.length && floaters[0].t <= 0) floaters.shift();
  draw(now / 1000);
  requestAnimationFrame(frame);
}

function onClick(tile: V | null): void {
  if (!tile) {
    selected = null;
    return;
  }
  const there = unitAt(tile);
  if (selected && selected.path.length === 0) {
    const from = tileOf(selected);
    if (there && there.team !== selected.team && dist(from, tile) <= selected.atkRange) {
      selected.lunge = { to: tile, t: 0 };
      const target = there;
      setTimeout(() => {
        target.flash = 0.25;
        target.hp = target.hp <= 0.25 ? 1 : target.hp - 0.18;
        floaters.push({ pos: tile, text: String(150 + Math.floor(Math.random() * 120)), t: 1 });
      }, 160);
      return;
    }
    const moves = reach(selected);
    if (!there && moves.has(key(tile))) {
      const path: V[] = [];
      let cur: V | null | undefined = tile;
      while (cur && key(cur) !== key(from)) {
        path.unshift(cur);
        cur = moves.get(key(cur));
      }
      selected.path = path;
      return;
    }
  }
  selected = there ?? null;
}

let drag: { x: number; y: number; px: number; py: number; moved: boolean } | null = null;
canvas.addEventListener('pointerdown', (e) => {
  drag = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y, moved: false };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  const r = canvas.getBoundingClientRect();
  hover = screenToTile(e.clientX - r.left, e.clientY - r.top);
  if (!drag) return;
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5) drag.moved = true;
  if (drag.moved) {
    pan.x = drag.px + e.clientX - drag.x;
    pan.y = drag.py + e.clientY - drag.y;
  }
});
canvas.addEventListener('pointerup', (e) => {
  if (drag && !drag.moved) {
    const r = canvas.getBoundingClientRect();
    onClick(screenToTile(e.clientX - r.left, e.clientY - r.top));
  }
  drag = null;
});
canvas.addEventListener('pointerleave', () => (hover = null));
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    zoom = Math.max(0.4, Math.min(3, zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
  },
  { passive: false },
);

function rotate(d: 1 | -1): void {
  rot = ((rot + d + 4) % 4) as Rot;
  updateUi();
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'q' || e.key === 'Q') rotate(-1);
  else if (e.key === 'e' || e.key === 'E') rotate(1);
  else if (e.key >= '1' && e.key <= String(STYLES.length)) {
    styleIdx = Number(e.key) - 1;
    updateUi();
  }
});

// ── 工具列 ──────────────────────────────────────────

const styleBar = el('styles', HTMLDivElement);
const info = el('info', HTMLDivElement);
const mapSel = el('map', HTMLSelectElement);
const rotLabel = el('rot', HTMLSpanElement);

STYLES.forEach((s, i) => {
  const b = document.createElement('button');
  b.textContent = `${i + 1}. ${s.name}`;
  b.addEventListener('click', () => {
    styleIdx = i;
    updateUi();
  });
  styleBar.appendChild(b);
});
MAPS.forEach((m, i) => {
  const o = document.createElement('option');
  o.value = String(i);
  o.textContent = `${m.name}（${m.width}×${m.height}）`;
  mapSel.appendChild(o);
});
mapSel.value = String(mapIdx);
mapSel.addEventListener('change', () => {
  mapIdx = Number(mapSel.value);
  loadMap();
});
el('rotL', HTMLButtonElement).addEventListener('click', () => rotate(-1));
el('rotR', HTMLButtonElement).addEventListener('click', () => rotate(1));

function updateUi(): void {
  const s = STYLES[styleIdx];
  [...styleBar.children].forEach((b, i) => b.classList.toggle('on', i === styleIdx));
  info.replaceChildren();
  const h = document.createElement('h2');
  h.textContent = s.name;
  const ref = document.createElement('p');
  ref.className = 'ref';
  ref.textContent = s.ref;
  const pros = document.createElement('p');
  pros.textContent = `優點：${s.pros}`;
  const cons = document.createElement('p');
  cons.textContent = `缺點：${s.cons}`;
  info.append(h, ref, pros, cons);
  rotLabel.textContent = `${rot * 90}°`;
}

// 網址可帶 ?style=2&rot=1&map=3，方便直接分享某個組合
const q = new URLSearchParams(location.search);
const qi = (name: string, max: number): number | null => {
  const v = Number(q.get(name));
  return q.has(name) && Number.isInteger(v) && v >= 0 && v < max ? v : null;
};
styleIdx = qi('style', STYLES.length) ?? styleIdx;
rot = ((qi('rot', 4) ?? 0) % 4) as Rot;
mapIdx = qi('map', MAPS.length) ?? mapIdx;
mapSel.value = String(mapIdx);
loadMap();
updateUi();
requestAnimationFrame(frame);
