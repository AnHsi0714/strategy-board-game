// 素材層：一組風格（skin）的圖片清單、規格與載入。
// 圖片放在 src/assets/skins/<skinId>/ 底下（規格見該資料夾的 README.md），建置時由 import.meta.glob 列出實際存在的檔案；
// 沒有圖的格位：立繪、道具與 HUD 圖示改用程式畫的暫代圖（placeholderArt），地面貼圖回傳 null 由渲染器程式繪製，
// 頭像回傳 null 改用棋子圓盤，
// 所以圖片可以一張一張補上。
// 之後換風格（例如像素風）＝新增一個 skin 資料夾並切換 skinId，渲染器不需改動。

import units from '../data/units.json';
import { placeholderIcon, placeholderPortrait, placeholderProp, type IconVariant } from './placeholderArt';
import creeps from '../data/creeps.json';
import skills from '../data/skills.json';
import items from '../data/items.json';
import fieldSkills from '../data/fieldSkills.json';

export type SlotKind = 'ground' | 'prop' | 'block' | 'unit' | 'avatar' | 'icon';

/** 可選的美術風格；pixelated＝像素圖，放大時不平滑，保持顆粒感 */
export const SKINS = {
  token: { name: '桌遊棋子', pixelated: false },
  pixel: { name: '像素', pixelated: true },
} as const;
export type SkinId = keyof typeof SKINS;

export function isSkinId(v: unknown): v is SkinId {
  return typeof v === 'string' && v in SKINS;
}

/** HUD 圖示的分類：技能、裝備、戰場技能 */
export type IconKind = 'skill' | 'item' | 'field';

export interface SlotSpec {
  kind: SlotKind;
  /** 地形 ID 或角色／野怪 ID */
  id: string;
  /** 相對於 skin 資料夾的路徑（不含副檔名） */
  path: string;
  name: string;
}

/** 有地面貼圖格位的地形。獨木橋的橋面依相鄰格決定方向、管道依鏡頭角度畫成立體圓管，所以沒有地面貼圖（改用下方立體物件的貼圖或程式繪製） */
const GROUND_TERRAINS: Record<string, string> = {
  plain: '平地（草地）',
  water: '水',
  ice: '冰',
  snow: '雪地',
  rubble: '碎石',
  station: '能量補充站（地面）',
  concrete: '水泥走道',
  sewage: '汙水',
};

/** 立起來的道具：所在格的地面改用 underlay 地形的貼圖 */
export const PROP_SPECS: Record<string, { name: string; underlay: string; width: number; anchorY: number }> = {
  obstacle: { name: '障礙物（岩石）', underlay: 'plain', width: 72, anchorY: 0.9 },
};

/** 立體方塊：依鏡頭角度由程式畫成立方體（圖片轉不了角度，方正的東西用圖會和格子對不齊）；所在格的地面改用 underlay 地形 */
export const BLOCK_SPECS: Record<string, { underlay: string }> = {
  brickWall: { underlay: 'concrete' },
};

/**
 * 立體物件（磚牆方塊、管道、鐵柵欄、木橋）各個面的貼圖：形狀仍依鏡頭角度由程式組出，貼圖依面的方向仿射貼上去。
 * 一組（例如磚牆的四張）要全部到位才會使用，缺任何一張就整組改用程式繪製。
 */
const BLOCK_TEXTURES: Record<string, string> = {
  'brickWall/side': '磚牆側面',
  'brickWall/top': '磚牆頂面',
  'brickWall/outlet': '磚牆上的排水口',
  'pipe/body': '管道管身',
  'pipe/flange': '管道法蘭',
  'pipe/joint': '管道球形接頭',
  'fence/mesh': '鐵柵欄',
  'bridge/deck': '木橋橋面',
  'bridge/beam': '木橋縱樑',
  'bridge/side': '木橋橋邊',
  'bridge/post': '木橋橋柱',
};

export const SLOTS: SlotSpec[] = [
  ...Object.entries(GROUND_TERRAINS).map(([id, name]) => ({ kind: 'ground' as const, id, path: `ground/${id}`, name })),
  ...Object.entries(PROP_SPECS).map(([id, s]) => ({ kind: 'prop' as const, id, path: `props/${id}`, name: s.name })),
  ...Object.entries(BLOCK_TEXTURES).map(([id, name]) => ({ kind: 'block' as const, id, path: `blocks/${id}`, name })),
  ...units.map((u) => ({ kind: 'unit' as const, id: u.id, path: `units/${u.id}`, name: u.name })),
  ...creeps.map((c) => ({ kind: 'unit' as const, id: c.id, path: `units/${c.id}`, name: c.name })),
  ...units.map((u) => ({ kind: 'avatar' as const, id: u.id, path: `avatars/${u.id}`, name: `${u.name}（頭像）` })),
  ...creeps.map((c) => ({ kind: 'avatar' as const, id: c.id, path: `avatars/${c.id}`, name: `${c.name}（頭像）` })),
  ...skills.map((k) => ({ kind: 'icon' as const, id: k.id, path: `icons/skill/${k.id}`, name: k.name })),
  ...items.map((k) => ({ kind: 'icon' as const, id: k.id, path: `icons/item/${k.id}`, name: k.name })),
  ...fieldSkills.map((k) => ({ kind: 'icon' as const, id: k.id, path: `icons/field/${k.id}`, name: k.name })),
];

function iconVariant(kind: IconKind, id: string): IconVariant {
  if (kind !== 'skill') return kind;
  const def = skills.find((k) => k.id === id);
  if (def?.kind === 'passive') return 'passive';
  return def && 'isUltimate' in def && def.isUltimate ? 'ultimate' : 'active';
}

const EXTENSIONS = ['png', 'webp'];

/**
 * 把建置時找到的檔案（glob 的 key → 網址）對到格位。
 * 不在清單裡的檔案回報為 unknown（通常是檔名打錯），不默默忽略。
 */
export function resolveSkinFiles(skinId: string, files: Record<string, string>): { urls: Map<string, string>; unknown: string[] } {
  const prefix = `/skins/${skinId}/`;
  const byPath = new Map(SLOTS.map((s) => [s.path, s]));
  const urls = new Map<string, string>();
  const unknown: string[] = [];
  for (const [key, url] of Object.entries(files)) {
    const at = key.indexOf(prefix);
    if (at < 0) continue;
    const rel = key.slice(at + prefix.length);
    const dot = rel.lastIndexOf('.');
    const path = rel.slice(0, dot);
    const ext = rel.slice(dot + 1).toLowerCase();
    if (!EXTENSIONS.includes(ext) || !byPath.has(path)) {
      unknown.push(rel);
      continue;
    }
    urls.set(path, url);
  }
  return { urls, unknown };
}

/** 外部圖片或程式畫的暫代圖 */
export type SkinImage = HTMLImageElement | HTMLCanvasElement;

export function imageSize(img: SkinImage): { w: number; h: number } {
  return img instanceof HTMLImageElement ? { w: img.naturalWidth, h: img.naturalHeight } : { w: img.width, h: img.height };
}

export interface PropSprite {
  img: SkinImage;
  /** 畫出來的寬度（等角 U 單位），高度依圖片比例 */
  width: number;
  /** 落腳點在圖片高度的位置（0＝頂、1＝底） */
  anchorY: number;
}

export interface Skin {
  id: SkinId;
  pixelated: boolean;
  ground(terrainId: string): HTMLImageElement | null;
  /** 立起來的道具；沒有外部圖片時是暫代圖，不是道具的地形回傳 null */
  prop(terrainId: string): PropSprite | null;
  /** 立體物件的貼圖（例如 brickWall/side）；沒有圖片回傳 null，由程式繪製 */
  texture(id: string): HTMLImageElement | null;
  /** 立牌上的立繪；沒有外部圖片時是暫代圖，沒有外觀設定的角色回傳 null（改畫圓形棋子） */
  portrait(classId: string | undefined): SkinImage | null;
  /** HUD、選角等處的方形頭像；沒有圖片回傳 null（改用棋子圓盤當頭像） */
  avatar(classId: string | undefined): HTMLImageElement | null;
  /** HUD 圖示的網址（外部圖片或暫代圖的 data URL） */
  icon(kind: IconKind, id: string): string;
}

async function loadImage(url: string, label: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch (e) {
    throw new Error(`素材圖片載入失敗：${label}（${url}）`, { cause: e });
  }
  return img;
}

/** 載入一組風格的圖片（只載入實際存在的檔案） */
export async function loadSkin(skinId: SkinId): Promise<Skin> {
  const files = import.meta.glob<string>('../assets/skins/*/**/*.{png,webp}', { eager: true, query: '?url', import: 'default' });
  const { urls, unknown } = resolveSkinFiles(skinId, files);
  if (unknown.length) console.warn(`素材資料夾 skins/${skinId} 有不在清單裡的檔案（檔名打錯？）：${unknown.join('、')}`);
  const images = new Map<string, HTMLImageElement>();
  await Promise.all([...urls].map(async ([path, url]) => images.set(path, await loadImage(url, path))));
  const props = new Map<string, PropSprite | null>();
  const portraits = new Map<string, SkinImage | null>();
  const icons = new Map<string, string>();
  const slotNames = new Map(SLOTS.map((s) => [s.path, s.name]));
  return {
    id: skinId,
    pixelated: SKINS[skinId].pixelated,
    ground: (terrainId) => images.get(`ground/${terrainId}`) ?? null,
    prop: (terrainId) => {
      if (!props.has(terrainId)) {
        const spec = PROP_SPECS[terrainId];
        const img = images.get(`props/${terrainId}`);
        props.set(terrainId, spec && img ? { img, width: spec.width, anchorY: spec.anchorY } : placeholderProp(terrainId));
      }
      return props.get(terrainId) ?? null;
    },
    texture: (id) => images.get(`blocks/${id}`) ?? null,
    portrait: (classId) => {
      if (!classId) return null;
      if (!portraits.has(classId)) portraits.set(classId, images.get(`units/${classId}`) ?? placeholderPortrait(classId));
      return portraits.get(classId) ?? null;
    },
    avatar: (classId) => (classId ? (images.get(`avatars/${classId}`) ?? null) : null),
    icon: (kind, id) => {
      const path = `icons/${kind}/${id}`;
      let url = icons.get(path) ?? urls.get(path);
      if (!url) {
        const name = slotNames.get(path);
        if (name === undefined) throw new Error(`沒有這個圖示格位：${path}`);
        url = placeholderIcon(iconVariant(kind, id), name).toDataURL();
      }
      icons.set(path, url);
      return url;
    },
  };
}
