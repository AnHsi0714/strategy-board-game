// 素材層：美術風格（像素風）的圖片清單、規格與載入。
// 圖片放在 src/assets/skins/pixel/ 底下（規格見該資料夾的 README.md），建置時由 import.meta.glob 列出實際存在的檔案；
// 沒有圖的格位：立繪、道具與 HUD 圖示改用程式畫的暫代圖（placeholderArt），地面貼圖回傳 null 由渲染器程式繪製，
// 頭像回傳 null 改用棋子圓盤，介面圖回傳 null（CSS 用底色代替），
// 所以圖片可以一張一張補上。
// 之後換風格＝換掉這個資料夾的圖，渲染器只透過 Skin 取圖。

import units from '../data/units.json';
import { placeholderIcon, placeholderPortrait, placeholderProp, type IconVariant } from './placeholderArt';
import creeps from '../data/creeps.json';
import skills from '../data/skills.json';
import items from '../data/items.json';
import fieldSkills from '../data/fieldSkills.json';
import statuses from '../data/statuses.json';

export type SlotKind = 'ground' | 'prop' | 'block' | 'unit' | 'avatar' | 'icon' | 'ui';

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

/** 介面圖：由 ui/theme.ts 交給 CSS 使用（變數 --ui-<id>）。屬性圖示的 id 就是屬性在 core 的名稱 */
export const UI_IMAGES = {
  frame: '面板外框（九宮格，四邊各 5 格）',
  wall: '選單與版面的底圖（四邊可拼接）',
  maxHp: '生命',
  energy: '能量',
  pAtk: '物理攻擊',
  mAtk: '魔法攻擊',
  pDef: '物理防禦',
  mDef: '魔法防禦',
  speed: '速度',
  atkRange: '攻擊射程',
  vision: '視野',
  gold: '金幣',
  arrow: '下拉選單的箭頭',
  flagA: '藍方的旗',
  flagB: '紅方的旗',
  annihilation: '殲滅戰',
  ctf: '搶奪攻防戰',
  rotate: '把手機轉成橫式',
};
export type UiImageId = keyof typeof UI_IMAGES;
export const UI_IMAGE_IDS = Object.keys(UI_IMAGES) as UiImageId[];

/** 狀態帶來的造型（例如瑪咒的靈獸型態）：和角色一樣有立繪與頭像格位，持有該狀態時換上 */
const FORM_LOOKS = statuses.flatMap((s) => ('look' in s && typeof s.look === 'string' ? [{ id: s.look, name: `${s.name}造型` }] : []));

export const SLOTS: SlotSpec[] = [
  ...Object.entries(GROUND_TERRAINS).map(([id, name]) => ({ kind: 'ground' as const, id, path: `ground/${id}`, name })),
  ...Object.entries(PROP_SPECS).map(([id, s]) => ({ kind: 'prop' as const, id, path: `props/${id}`, name: s.name })),
  ...Object.entries(BLOCK_TEXTURES).map(([id, name]) => ({ kind: 'block' as const, id, path: `blocks/${id}`, name })),
  ...units.map((u) => ({ kind: 'unit' as const, id: u.id, path: `units/${u.id}`, name: u.name })),
  ...creeps.map((c) => ({ kind: 'unit' as const, id: c.id, path: `units/${c.id}`, name: c.name })),
  ...FORM_LOOKS.map((f) => ({ kind: 'unit' as const, id: f.id, path: `units/${f.id}`, name: f.name })),
  ...units.map((u) => ({ kind: 'avatar' as const, id: u.id, path: `avatars/${u.id}`, name: `${u.name}（頭像）` })),
  ...creeps.map((c) => ({ kind: 'avatar' as const, id: c.id, path: `avatars/${c.id}`, name: `${c.name}（頭像）` })),
  ...FORM_LOOKS.map((f) => ({ kind: 'avatar' as const, id: f.id, path: `avatars/${f.id}`, name: `${f.name}（頭像）` })),
  ...skills.map((k) => ({ kind: 'icon' as const, id: k.id, path: `icons/skill/${k.id}`, name: k.name })),
  ...items.map((k) => ({ kind: 'icon' as const, id: k.id, path: `icons/item/${k.id}`, name: k.name })),
  ...fieldSkills.map((k) => ({ kind: 'icon' as const, id: k.id, path: `icons/field/${k.id}`, name: k.name })),
  ...Object.entries(UI_IMAGES).map(([id, name]) => ({ kind: 'ui' as const, id, path: `ui/${id}`, name })),
];

function iconVariant(kind: IconKind, id: string): IconVariant {
  if (kind !== 'skill') return kind;
  const def = skills.find((k) => k.id === id);
  if (def?.kind === 'passive') return 'passive';
  return def && 'isUltimate' in def && def.isUltimate ? 'ultimate' : 'active';
}

const EXTENSIONS = ['png', 'webp'];
const SKIN_DIR = '/skins/pixel/';

/**
 * 把建置時找到的檔案（glob 的 key → 網址）對到格位。
 * 不在清單裡的檔案回報為 unknown（通常是檔名打錯），不默默忽略。
 */
export function resolveSkinFiles(files: Record<string, string>): { urls: Map<string, string>; unknown: string[] } {
  const byPath = new Map(SLOTS.map((s) => [s.path, s]));
  const urls = new Map<string, string>();
  const unknown: string[] = [];
  for (const [key, url] of Object.entries(files)) {
    const rel = key.slice(key.indexOf(SKIN_DIR) + SKIN_DIR.length);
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
  /** 介面圖的網址；沒有圖片回傳 null */
  ui(id: UiImageId): string | null;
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

/** 載入美術圖片（只載入實際存在的檔案） */
export async function loadSkin(): Promise<Skin> {
  const files = import.meta.glob<string>('../assets/skins/pixel/**/*.{png,webp}', { eager: true, query: '?url', import: 'default' });
  const { urls, unknown } = resolveSkinFiles(files);
  if (unknown.length) console.warn(`素材資料夾 skins/pixel 有不在清單裡的檔案（檔名打錯？）：${unknown.join('、')}`);
  const images = new Map<string, HTMLImageElement>();
  await Promise.all([...urls].map(async ([path, url]) => images.set(path, await loadImage(url, path))));
  const props = new Map<string, PropSprite | null>();
  const portraits = new Map<string, SkinImage | null>();
  const icons = new Map<string, string>();
  const slotNames = new Map(SLOTS.map((s) => [s.path, s.name]));
  return {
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
    ui: (id) => urls.get(`ui/${id}`) ?? null,
  };
}
