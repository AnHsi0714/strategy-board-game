// 角色外觀設定（暫代用）：主色、點綴色、膚色與招牌配件。沒有外部立繪時，素材層用它畫立牌上的人物；
// 風格測試頁也共用。

export type Accessory = 'sword' | 'bow' | 'staff' | 'spear' | 'crown' | 'ears' | 'hood' | 'mech' | 'halo' | 'horns';

export interface Look {
  body: string;
  accent: string;
  skin: string;
  acc: Accessory;
}

const LOOKS: Record<string, Look> = {
  warrior: { body: '#8a929e', accent: '#c0392b', skin: '#f1c7a5', acc: 'sword' },
  archer: { body: '#3f7d3a', accent: '#a0d468', skin: '#f1c7a5', acc: 'bow' },
  mage: { body: '#5b3fa0', accent: '#b39ddb', skin: '#f1c7a5', acc: 'staff' },
  scout: { body: '#23867a', accent: '#7fe0d2', skin: '#a9dcd4', acc: 'spear' },
  darkEmperor: { body: '#2b2140', accent: '#9b59b6', skin: '#cdbcdc', acc: 'crown' },
  lykaen: { body: '#5a4632', accent: '#a1887f', skin: '#b08a6a', acc: 'ears' },
  mazoul: { body: '#3b1f2b', accent: '#a0344f', skin: '#d8c4c8', acc: 'hood' },
  rogan: { body: '#66737e', accent: '#f39c12', skin: '#a5b1bb', acc: 'mech' },
  lightEmperor: { body: '#efe2b4', accent: '#f1c40f', skin: '#fbe3c8', acc: 'halo' },
  eres: { body: '#3a2a2a', accent: '#d0402e', skin: '#d9b8a8', acc: 'horns' },
};

export function lookOf(unitId: string): Look {
  const l = LOOKS[unitId];
  if (!l) throw new Error(`沒有角色 ${unitId} 的外觀設定`);
  return l;
}

/** 沒有設定時回傳 undefined（新角色還沒配外觀時，渲染器改畫圓形棋子） */
export function findLook(unitId: string): Look | undefined {
  return LOOKS[unitId];
}

// ── 野怪：四足獸的側面剪影 ──────────────────────────

interface BeastLook {
  body: string;
  belly: string;
  /** 野豬的獠牙、溝鼠的長尾 */
  feature: 'tusks' | 'tail';
}

const BEASTS: Record<string, BeastLook> = {
  boar: { body: '#6b4a2e', belly: '#8a6a48', feature: 'tusks' },
  sewerRat: { body: '#76767e', belly: '#a8a8b0', feature: 'tail' },
};

export function hasBeast(id: string): boolean {
  return id in BEASTS;
}

/** 四足獸（面向左），(cx, fy) 為落腳點、s 為縮放（身長約 44s） */
export function drawBeast(ctx: CanvasRenderingContext2D, id: string, cx: number, fy: number, s: number): void {
  const b = BEASTS[id];
  if (!b) throw new Error(`沒有野怪 ${id} 的外觀設定`);
  ctx.fillStyle = '#2a2420';
  for (const lx of [-13, -5, 7, 14]) ctx.fillRect(cx + lx * s, fy - 10 * s, 4 * s, 10 * s);
  if (b.feature === 'tail') {
    ctx.strokeStyle = '#d8a0a8';
    ctx.lineWidth = 2 * s;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx + 18 * s, fy - 16 * s);
    ctx.quadraticCurveTo(cx + 32 * s, fy - 30 * s, cx + 28 * s, fy - 6 * s);
    ctx.stroke();
  }
  ctx.fillStyle = b.body;
  ctx.beginPath();
  ctx.ellipse(cx + 2 * s, fy - 18 * s, 19 * s, 11 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = b.belly;
  ctx.beginPath();
  ctx.ellipse(cx + 2 * s, fy - 12 * s, 14 * s, 4 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  // 頭
  ctx.fillStyle = b.body;
  ctx.beginPath();
  ctx.moveTo(cx - 12 * s, fy - 27 * s);
  ctx.lineTo(cx - 28 * s, fy - 16 * s);
  ctx.lineTo(cx - 26 * s, fy - 11 * s);
  ctx.lineTo(cx - 10 * s, fy - 11 * s);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#d8a0a8';
  ctx.beginPath();
  ctx.ellipse(cx - 13 * s, fy - 28 * s, 3 * s, 4 * s, -0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#111';
  ctx.fillRect(cx - 19 * s, fy - 22 * s, 2.5 * s, 2.5 * s);
  if (b.feature === 'tusks') {
    ctx.strokeStyle = '#efe6d2';
    ctx.lineWidth = 2 * s;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 24 * s, fy - 13 * s);
    ctx.quadraticCurveTo(cx - 29 * s, fy - 16 * s, cx - 27 * s, fy - 21 * s);
    ctx.stroke();
  }
}

/** 頭部配件與武器；(hx, hy) 為頭心、r 為頭半徑 */
export function drawAccessory(ctx: CanvasRenderingContext2D, l: Look, hx: number, hy: number, r: number): void {
  const s = r / 7;
  ctx.lineCap = 'round';
  switch (l.acc) {
    case 'sword':
      ctx.strokeStyle = '#e8edf2';
      ctx.lineWidth = 2.4 * s;
      ctx.beginPath();
      ctx.moveTo(hx + r * 1.7, hy + r * 2.6);
      ctx.lineTo(hx + r * 2.3, hy - r * 0.6);
      ctx.stroke();
      ctx.strokeStyle = '#c9a227';
      ctx.beginPath();
      ctx.moveTo(hx + r * 1.2, hy + r * 2.3);
      ctx.lineTo(hx + r * 2.2, hy + r * 2.5);
      ctx.stroke();
      break;
    case 'bow':
      ctx.strokeStyle = '#8a5a2b';
      ctx.lineWidth = 2.2 * s;
      ctx.beginPath();
      ctx.arc(hx - r * 1.6, hy + r * 1.8, r * 1.9, -Math.PI / 2.4, Math.PI / 2.4);
      ctx.stroke();
      ctx.strokeStyle = '#eee';
      ctx.lineWidth = 0.8 * s;
      ctx.beginPath();
      ctx.moveTo(hx - r * 0.95, hy + r * 0.05);
      ctx.lineTo(hx - r * 0.95, hy + r * 3.55);
      ctx.stroke();
      break;
    case 'staff':
      ctx.strokeStyle = '#7a5230';
      ctx.lineWidth = 2 * s;
      ctx.beginPath();
      ctx.moveTo(hx + r * 1.9, hy + r * 3.6);
      ctx.lineTo(hx + r * 1.9, hy - r * 1.2);
      ctx.stroke();
      ctx.fillStyle = l.accent;
      ctx.beginPath();
      ctx.arc(hx + r * 1.9, hy - r * 1.5, r * 0.55, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'spear':
      ctx.strokeStyle = '#9b7a4a';
      ctx.lineWidth = 1.8 * s;
      ctx.beginPath();
      ctx.moveTo(hx + r * 1.4, hy + r * 3.8);
      ctx.lineTo(hx + r * 2.2, hy - r * 1.8);
      ctx.stroke();
      ctx.fillStyle = l.accent;
      ctx.beginPath();
      ctx.moveTo(hx + r * 2.3, hy - r * 2.6);
      ctx.lineTo(hx + r * 2.6, hy - r * 1.6);
      ctx.lineTo(hx + r * 1.9, hy - r * 1.7);
      ctx.closePath();
      ctx.fill();
      break;
    case 'crown':
      ctx.fillStyle = '#e0b83a';
      ctx.beginPath();
      ctx.moveTo(hx - r * 0.8, hy - r * 0.6);
      ctx.lineTo(hx - r * 0.85, hy - r * 1.5);
      ctx.lineTo(hx - r * 0.4, hy - r * 1.0);
      ctx.lineTo(hx, hy - r * 1.7);
      ctx.lineTo(hx + r * 0.4, hy - r * 1.0);
      ctx.lineTo(hx + r * 0.85, hy - r * 1.5);
      ctx.lineTo(hx + r * 0.8, hy - r * 0.6);
      ctx.closePath();
      ctx.fill();
      break;
    case 'ears':
      ctx.fillStyle = l.body;
      for (const d of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(hx + d * r * 0.3, hy - r * 0.8);
        ctx.lineTo(hx + d * r * 0.9, hy - r * 1.9);
        ctx.lineTo(hx + d * r * 1.0, hy - r * 0.4);
        ctx.closePath();
        ctx.fill();
      }
      break;
    case 'hood':
      ctx.fillStyle = l.body;
      ctx.beginPath();
      ctx.moveTo(hx, hy - r * 1.9);
      ctx.quadraticCurveTo(hx + r * 1.4, hy - r * 0.4, hx + r * 1.15, hy + r * 0.9);
      ctx.lineTo(hx + r * 0.7, hy + r * 0.1);
      ctx.quadraticCurveTo(hx, hy - r * 0.9, hx - r * 0.7, hy + r * 0.1);
      ctx.lineTo(hx - r * 1.15, hy + r * 0.9);
      ctx.quadraticCurveTo(hx - r * 1.4, hy - r * 0.4, hx, hy - r * 1.9);
      ctx.fill();
      break;
    case 'mech':
      ctx.fillStyle = l.accent;
      ctx.fillRect(hx - r * 0.8, hy - r * 0.25, r * 1.6, r * 0.45);
      ctx.strokeStyle = '#333';
      ctx.lineWidth = 1.2 * s;
      ctx.beginPath();
      ctx.moveTo(hx + r * 0.4, hy - r * 0.9);
      ctx.lineTo(hx + r * 0.7, hy - r * 1.8);
      ctx.stroke();
      ctx.fillStyle = '#e74c3c';
      ctx.beginPath();
      ctx.arc(hx + r * 0.7, hy - r * 1.9, r * 0.25, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'halo':
      ctx.strokeStyle = '#f7d65a';
      ctx.lineWidth = 1.8 * s;
      ctx.beginPath();
      ctx.ellipse(hx, hy - r * 1.55, r * 0.95, r * 0.35, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    case 'horns':
      ctx.strokeStyle = '#e8dcc8';
      ctx.lineWidth = 2 * s;
      for (const d of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(hx + d * r * 0.55, hy - r * 0.6);
        ctx.quadraticCurveTo(hx + d * r * 1.5, hy - r * 1.0, hx + d * r * 1.2, hy - r * 2.0);
        ctx.stroke();
      }
      break;
  }
}

/** 平滑風格的全身人偶，(cx, fy) 為落腳點、s 為縮放 */
export function drawFigure(ctx: CanvasRenderingContext2D, l: Look, cx: number, fy: number, s: number, cape: string): void {
  // 披風用隊伍色，一眼分得出敵我
  ctx.fillStyle = cape;
  ctx.beginPath();
  ctx.moveTo(cx - 8 * s, fy - 30 * s);
  ctx.lineTo(cx + 8 * s, fy - 30 * s);
  ctx.lineTo(cx + 11 * s, fy - 4 * s);
  ctx.lineTo(cx - 11 * s, fy - 4 * s);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#2a2a2e';
  ctx.fillRect(cx - 5 * s, fy - 12 * s, 4 * s, 12 * s);
  ctx.fillRect(cx + 1 * s, fy - 12 * s, 4 * s, 12 * s);
  ctx.fillStyle = l.body;
  ctx.beginPath();
  ctx.moveTo(cx - 7 * s, fy - 31 * s);
  ctx.lineTo(cx + 7 * s, fy - 31 * s);
  ctx.lineTo(cx + 8.5 * s, fy - 10 * s);
  ctx.lineTo(cx - 8.5 * s, fy - 10 * s);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = l.accent;
  ctx.fillRect(cx - 8 * s, fy - 17 * s, 16 * s, 3 * s);
  ctx.fillStyle = l.skin;
  ctx.beginPath();
  ctx.arc(cx, fy - 38 * s, 7 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#222';
  ctx.fillRect(cx - 3.5 * s, fy - 39 * s, 2 * s, 2 * s);
  ctx.fillRect(cx + 1.5 * s, fy - 39 * s, 2 * s, 2 * s);
  drawAccessory(ctx, l, cx, fy - 38 * s, 7 * s);
}
