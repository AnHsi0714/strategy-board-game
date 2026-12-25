// 方格座標、距離、鄰居。純函式，不依賴任何其他模組。

export type Pos = { x: number; y: number };
export type Dir = 'N' | 'E' | 'S' | 'W';

export const DIR_VECTORS: Record<Dir, Pos> = {
  N: { x: 0, y: -1 },
  E: { x: 1, y: 0 },
  S: { x: 0, y: 1 },
  W: { x: -1, y: 0 },
};

export const ALL_DIRS: Dir[] = ['N', 'E', 'S', 'W'];

export type RangeMetric = 'manhattan' | 'chebyshev';

export function add(a: Pos, b: Pos): Pos {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function eq(a: Pos, b: Pos): boolean {
  return a.x === b.x && a.y === b.y;
}

/** 以 "x,y" 字串作為 Map/Set 的鍵 */
export function posKey(p: Pos): string {
  return `${p.x},${p.y}`;
}

export function parseKey(key: string): Pos {
  const [x, y] = key.split(',').map(Number);
  return { x, y };
}

/** 曼哈頓距離（菱形半徑） */
export function manhattan(a: Pos, b: Pos): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** 柴比雪夫距離（方形半徑） */
export function chebyshev(a: Pos, b: Pos): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

/** 依 config.rangeMetric 選擇的距離（攻擊範圍／視野半徑判定用） */
export function distance(a: Pos, b: Pos, metric: RangeMetric): number {
  return metric === 'manhattan' ? manhattan(a, b) : chebyshev(a, b);
}

export function inBounds(p: Pos, width: number, height: number): boolean {
  return p.x >= 0 && p.x < width && p.y >= 0 && p.y < height;
}

/** 四方向鄰格（含方向），已過濾出界 */
export function neighbors(p: Pos, width: number, height: number): { pos: Pos; dir: Dir }[] {
  const out: { pos: Pos; dir: Dir }[] = [];
  for (const dir of ALL_DIRS) {
    const pos = add(p, DIR_VECTORS[dir]);
    if (inBounds(pos, width, height)) out.push({ pos, dir });
  }
  return out;
}

/** 相鄰兩格的方向（非相鄰回傳 null）；供風向順逆判定 */
export function stepDir(from: Pos, to: Pos): Dir | null {
  for (const dir of ALL_DIRS) {
    if (eq(add(from, DIR_VECTORS[dir]), to)) return dir;
  }
  return null;
}

export function oppositeDir(dir: Dir): Dir {
  return ({ N: 'S', S: 'N', E: 'W', W: 'E' } as const)[dir];
}
