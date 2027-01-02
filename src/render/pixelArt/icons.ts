// 像素風 HUD 圖示（24×24）：外框底色依種類（主動、大招、被動、裝備、戰場技能），中間是 16×16 的圖案。
// 圖案共用一組圖庫（劍、盾、火、冰晶、眼…），同一種圖案用不同顏色區分不同的技能。
// 圖上不放文字與數字：消耗、冷卻由 HUD 疊在圖示上。

import { type Mask, PixelGrid, type Ramp, ramp, tint } from './grid';

export const ICON_SIZE = 24;

const INK = '#140c1c';

type Variant = 'active' | 'ultimate' | 'passive' | 'item' | 'field';

const FRAME: Record<Variant, string> = {
  active: '#3c6a94',
  ultimate: '#6a4596',
  passive: '#5f6e48',
  item: '#9a6a14',
  field: '#2c7268',
};

/** 16×16 圖案：在 m() 產生的遮罩上畫，c 為主色 */
type Motif = (g: PixelGrid, m: () => Mask, c: Ramp) => void;

const WOOD = ramp('#9a6a3a');

const motifs = {
  sword: (g, m, c) => {
    g.fill(m().line(3, 12, 12, 3, 2), c);
    g.dot(12, 2, tint(c.base, 0.5));
    g.fill(m().line(2, 9, 6, 13, 2), ramp('#d9a630'));
    g.fill(m().rect(1, 13, 2, 2), WOOD);
  },
  dagger: (g, m, c) => {
    g.fill(m().line(5, 10, 11, 4, 2), c);
    g.fill(m().line(3, 9, 6, 12), ramp('#7a5a9a'));
    g.fill(m().rect(2, 12, 2, 2), WOOD);
  },
  axe: (g, m, c) => {
    g.fill(m().line(3, 14, 11, 3, 2), WOOD);
    g.fill(m().poly([[8, 1], [15, 3], [14, 10], [10, 7]]), c);
  },
  shield: (g, m, c) => {
    g.fill(m().poly([[2, 2], [14, 2], [14, 8], [8, 15], [2, 8]]), c);
    g.fill(m().poly([[7, 4], [9, 4], [9, 11], [7, 11]]).rect(4, 6, 8, 2), ramp(tint(c.base, 0.5)));
  },
  arrow: (g, m, c) => {
    g.fill(m().line(2, 13, 12, 3), WOOD);
    g.fill(m().poly([[10, 2], [14, 2], [14, 6]]), c);
    g.flat(m().line(2, 11, 4, 13).line(3, 14, 1, 12), '#e8e4d8');
  },
  arrows: (g, m, c) => {
    for (const x of [2, 7, 12]) {
      g.fill(m().line(x, 1, x, 10), WOOD);
      g.fill(m().poly([[x - 1.5, 10], [x + 2.5, 10], [x + 0.5, 14]]), c);
    }
  },
  bow: (g, m, c) => {
    const bow = m();
    for (let y = 1; y <= 14; y++) {
      const t = (y - 7.5) / 6.5;
      bow.set(Math.round(4 + 5 * (1 - t * t)), y);
    }
    g.fill(bow, c);
    g.flat(m().line(4, 1, 4, 14), '#e8e4d8');
  },
  fire: (g, m, c) => {
    g.fill(m().poly([[8, 1], [13, 8], [13, 12], [10, 15], [5, 15], [2, 12], [3, 7], [6, 9]]), c);
    g.fill(m().poly([[8, 7], [11, 11], [9, 14], [6, 14], [5, 11]]), ramp(tint(c.base, 0.55)));
  },
  meteor: (g, m, c) => {
    g.fill(m().poly([[1, 1], [9, 6], [6, 9]]), ramp(tint(c.base, 0.3)));
    g.fill(m().ellipse(10.5, 10.5, 4, 4), ramp('#8a7060'));
    g.fill(m().ellipse(9.5, 9.5, 1.5, 1.5), c);
  },
  snowflake: (g, m, c) => {
    const s = m().line(8, 1, 8, 14).line(2, 4, 13, 11).line(2, 11, 13, 4);
    s.line(6, 2, 8, 4).line(10, 2, 8, 4).line(6, 13, 8, 11).line(10, 13, 8, 11);
    g.flat(s, c.hi);
    g.dot(8, 7, '#ffffff');
  },
  wave: (g, m, c) => {
    for (const y of [4, 9]) {
      const w = m();
      for (let x = 1; x <= 14; x++) w.set(x, y + Math.round(Math.sin(x * 0.9) * 1.5)).set(x, y + 1 + Math.round(Math.sin(x * 0.9) * 1.5));
      g.fill(w, c);
    }
    g.fill(m().ellipse(8, 14, 6, 1.5), ramp(tint(c.base, -0.2)));
  },
  drop: (g, m, c) => {
    g.fill(m().poly([[8, 1], [13, 9], [12, 13], [8, 15], [4, 13], [3, 9]]), c);
    g.dot(6, 9, '#ffffff').dot(6, 10, '#ffffff');
  },
  spiral: (g, m, c) => {
    const s = m();
    for (let i = 0; i < 80; i++) {
      const t = i / 80;
      const a = t * Math.PI * 4.5;
      const r = 1 + t * 6.5;
      s.set(Math.round(8 + Math.cos(a) * r), Math.round(8 + Math.sin(a) * r));
    }
    g.flat(s, c.hi);
    g.dot(8, 8, '#ffffff');
  },
  eye: (g, m, c) => {
    g.fill(m().poly([[1, 8], [5, 4], [11, 4], [15, 8], [11, 12], [5, 12]]), ramp('#f0ece4'));
    g.fill(m().ellipse(8, 8, 3, 3), c);
    g.flat(m().rect(7, 7, 2, 2), INK);
    g.dot(7, 6, '#ffffff');
  },
  ghost: (g, m, c) => {
    g.fill(m().ellipse(8, 6, 5, 5).rect(3, 6, 10, 7).poly([[3, 13], [5, 15], [7, 13], [9, 15], [11, 13], [13, 15], [13, 12], [3, 12]]), c);
    g.dot(6, 6, INK).dot(10, 6, INK);
  },
  mist: (g, m, c) => {
    // 三條往右飄的霧帶，上短下長
    [[3, 4, 9], [1, 8, 13], [4, 12, 11]].forEach(([x0, y, len], i) => {
      const band = m();
      for (let x = x0; x < x0 + len; x++) band.set(x, y + Math.round(Math.sin(x * 0.8 + i) * 1.2)).set(x, y + 1 + Math.round(Math.sin(x * 0.8 + i) * 1.2));
      g.fill(band, i === 1 ? ramp(c.hi) : c);
    });
  },
  rune: (g, m, c) => {
    g.flat(m().ellipse(8, 8, 7, 7).minus(m().ellipse(8, 8, 5.6, 5.6)), c.hi);
    g.flat(m().line(8, 3, 8, 12).line(5, 6, 11, 10).line(11, 6, 5, 10), c.base);
  },
  chain: (g, m, c) => {
    for (const [x, y] of [[4, 4], [8, 8], [12, 12]]) {
      g.fill(m().ellipse(x, y, 3, 3).minus(m().ellipse(x, y, 1.5, 1.5)), c);
    }
  },
  claw: (g, m, c) => {
    // 三道往左下彎的爪痕
    for (const x of [4, 8, 12]) {
      const mark = m();
      for (let y = 1; y <= 14; y++) {
        const t = (y - 1) / 13;
        mark.set(Math.round(x + 2 - t * 4 + Math.sin(t * Math.PI) * 1.5), y);
        if (y > 3 && y < 12) mark.set(Math.round(x + 3 - t * 4 + Math.sin(t * Math.PI) * 1.5), y);
      }
      g.fill(mark, c);
    }
  },
  fang: (g, m, c) => {
    g.fill(m().poly([[1, 3], [15, 3], [14, 6], [2, 6]]), ramp('#a03040'));
    for (const x of [2, 6, 10]) g.fill(m().poly([[x, 6], [x + 3, 6], [x + 1.5, 13]]), c);
  },
  gear: (g, m, c) => {
    const s = m().ellipse(8, 8, 5, 5);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      s.rect(Math.round(8 + Math.cos(a) * 6) - 1, Math.round(8 + Math.sin(a) * 6) - 1, 2, 2);
    }
    g.fill(s.minus(m().ellipse(8, 8, 2, 2)), c);
  },
  lightning: (g, m, c) => {
    g.fill(m().poly([[10, 1], [3, 9], [7, 9], [5, 15], [13, 6], [9, 6]]), c);
  },
  heart: (g, m, c) => {
    g.fill(m().ellipse(5, 6, 3.5, 3.5).ellipse(11, 6, 3.5, 3.5).poly([[1.5, 7], [14.5, 7], [8, 14]]), c);
    g.dot(4, 4, '#ffffff');
  },
  cross: (g, m, c) => {
    g.fill(m().rect(6, 2, 4, 12).rect(2, 6, 12, 4), c);
  },
  sun: (g, m, c) => {
    const rays = m();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      rays.line(Math.round(8 + Math.cos(a) * 5), Math.round(8 + Math.sin(a) * 5), Math.round(8 + Math.cos(a) * 7), Math.round(8 + Math.sin(a) * 7));
    }
    g.flat(rays, c.hi);
    g.fill(m().ellipse(8, 8, 4, 4), c);
  },
  star: (g, m, c) => {
    g.fill(m().poly([[8, 1], [10, 6], [15, 8], [10, 10], [8, 15], [6, 10], [1, 8], [6, 6]]), c);
    g.dot(8, 8, '#ffffff');
  },
  shout: (g, m, c) => {
    g.fill(m().poly([[2, 6], [6, 6], [11, 2], [11, 14], [6, 10], [2, 10]]), c);
    g.flat(m().line(13, 5, 14, 7).line(14, 9, 13, 11), c.hi);
  },
  staff: (g, m, c) => {
    g.fill(m().line(3, 14, 10, 5, 2), WOOD);
    g.fill(m().ellipse(11.5, 4.5, 3, 3), c);
    g.dot(11, 3, '#ffffff');
  },
  armor: (g, m, c) => {
    g.fill(m().poly([[3, 2], [6, 2], [8, 4], [10, 2], [13, 2], [15, 6], [13, 7], [13, 15], [3, 15], [3, 7], [1, 6]]), c);
    for (let y = 8; y <= 13; y += 2) for (let x = 5; x <= 11; x += 2) g.dot(x, y, tint(c.base, -0.3));
  },
  cloak: (g, m, c) => {
    g.fill(m().poly([[6, 1], [10, 1], [14, 15], [2, 15]]), c);
    g.fill(m().rect(5, 2, 6, 2), ramp('#d9a630'));
  },
  boot: (g, m, c) => {
    g.fill(m().poly([[4, 1], [10, 1], [10, 9], [15, 11], [15, 14], [3, 14]]), c);
    g.flat(m().line(11, 3, 14, 3).line(11, 6, 15, 6), '#f0f4ff');
  },
  gem: (g, m, c) => {
    g.fill(m().poly([[4, 2], [12, 2], [15, 6], [8, 15], [1, 6]]), c);
    g.flat(m().line(4, 2, 8, 6).line(12, 2, 8, 6).line(1, 6, 15, 6), c.hi);
  },
  amulet: (g, m, c) => {
    g.flat(m().line(3, 1, 8, 6).line(13, 1, 8, 6), '#d9a630');
    g.fill(m().ellipse(8, 10, 4.5, 4.5), ramp('#d9a630'));
    g.fill(m().ellipse(8, 10, 2.5, 2.5), c);
  },
  badge: (g, m, c) => {
    g.fill(m().ellipse(8, 7, 6, 6), ramp('#d9a630'));
    g.fill(m().poly([[5, 4], [11, 4], [11, 8], [8, 11], [5, 8]]), c);
    g.fill(m().poly([[4, 12], [7, 11], [6, 15]]).poly([[12, 12], [9, 11], [10, 15]]), ramp('#b8332a'));
  },
  skull: (g, m, c) => {
    g.fill(m().ellipse(8, 7, 6, 5.5).rect(5, 11, 6, 3), c);
    g.flat(m().rect(4, 6, 3, 3).rect(9, 6, 3, 3), INK);
    g.dot(8, 10, INK).dot(6, 13, INK).dot(8, 13, INK).dot(10, 13, INK);
  },
  coin: (g, m, c) => {
    g.fill(m().ellipse(6, 9, 5, 5), c);
    g.fill(m().ellipse(10, 7, 5, 5), c);
    g.flat(m().rect(9, 5, 2, 5), c.lo);
  },
  hourglass: (g, m, c) => {
    g.fill(m().rect(3, 1, 10, 2).rect(3, 13, 10, 2), WOOD);
    g.fill(m().poly([[4, 3], [12, 3], [8, 8], [12, 13], [4, 13], [8, 8]]), ramp('#e8f0f8'));
    g.fill(m().poly([[6, 10], [10, 10], [11, 13], [5, 13]]), c);
  },
  wing: (g, m, c) => {
    g.fill(m().poly([[2, 13], [5, 3], [14, 1], [12, 5], [15, 6], [11, 9], [13, 11], [7, 12]]), c);
    g.flat(m().line(5, 11, 11, 4), c.lo);
  },
} satisfies Record<string, Motif>;

type MotifId = keyof typeof motifs;

/** 每個圖示用的圖案與主色 */
const SKILL_ICONS: Record<string, [MotifId, string]> = {
  aquatic: ['drop', '#5ab0e8'],
  ironWill: ['shield', '#a9b2bd'],
  shieldBash: ['shield', '#c0392b'],
  warCry: ['shout', '#e8a040'],
  judgement: ['sword', '#e8e0d0'],
  longShot: ['arrow', '#a0d468'],
  piercingArrow: ['arrow', '#e8e8f0'],
  eagleEye: ['eye', '#d9a630'],
  arrowRain: ['arrows', '#c8d0da'],
  soulSiphon: ['spiral', '#b39ddb'],
  fireball: ['fire', '#ff8a3a'],
  frostNova: ['snowflake', '#a8e0ff'],
  meteor: ['meteor', '#ff7030'],
  tidewalker: ['wave', '#4aa8d8'],
  frostTouch: ['snowflake', '#7fe0d2'],
  tideLeap: ['wave', '#7fe0d2'],
  whirlpool: ['spiral', '#4aa8d8'],
  phantomAfterimage: ['ghost', '#9ae8d0'],
  phantomSlash: ['sword', '#7fffd8'],
  flameRaid: ['fire', '#5fd0b0'],
  soulseverArray: ['rune', '#7fffd8'],
  soulImprint: ['rune', '#ff6a8a'],
  soulBind: ['chain', '#c88aa0'],
  soulBurn: ['fire', '#ff5a6a'],
  berserkShift: ['claw', '#e04a5a'],
  beastBite: ['fang', '#f0ece4'],
  stampede: ['claw', '#c8a080'],
  precisionAnalysis: ['gear', '#a9b2bd'],
  frenzyGene: ['lightning', '#f39c12'],
  burnSelf: ['fire', '#f39c12'],
  stokeEnergy: ['lightning', '#ffe060'],
  stokeHp: ['heart', '#e04a4a'],
  axeDrop: ['axe', '#c0392b'],
  lightJudgement: ['sun', '#f1c40f'],
  lightBastion: ['shield', '#f1d860'],
  divineGaze: ['eye', '#f1c40f'],
  ironclad: ['shield', '#fff2a0'],
  silentHunter: ['dagger', '#b0a0d0'],
  shadowProwl: ['mist', '#7a5aa0'],
  silentReap: ['spiral', '#c060ff'],
  flameReturn: ['fire', '#b060ff'],
  darkSight: ['eye', '#9b59b6'],
  spiritMist: ['mist', '#9a8ab0'],
  illuminate: ['star', '#fff0a0'],
  visionBurst: ['star', '#ff4a3a'],
};

const ITEM_ICONS: Record<string, [MotifId, string]> = {
  sword: ['sword', '#c8d0da'],
  staff: ['staff', '#c9a6ff'],
  mail: ['armor', '#a9b2bd'],
  cloak: ['cloak', '#6a5ac8'],
  boots: ['boot', '#8a5a3a'],
  heartstone: ['gem', '#e04a5a'],
  eagleCharm: ['amulet', '#5ab0e8'],
  ironWillBadge: ['badge', '#a9b2bd'],
  energyCrystal: ['gem', '#5ee0ff'],
  manaCharm: ['amulet', '#ffe060'],
  giantSword: ['sword', '#ff6a5a'],
  archStaff: ['staff', '#ffe060'],
  guardianPlate: ['armor', '#e8b63a'],
  windBoots: ['boot', '#5ee0ff'],
  eternalCore: ['lightning', '#5ee0ff'],
};

const FIELD_ICONS: Record<string, [MotifId, string]> = {
  heal: ['cross', '#7fe07a'],
  energyRestore: ['lightning', '#ffe060'],
  teleport: ['spiral', '#5ee0ff'],
  blink: ['wing', '#e8f0ff'],
  execute: ['skull', '#f0ece4'],
  rich: ['coin', '#f1c40f'],
  interrupt: ['hourglass', '#e8b63a'],
};

function iconGrid(variant: Variant, motif: MotifId, color: string): PixelGrid {
  const g = new PixelGrid(ICON_SIZE, ICON_SIZE);
  const frame = ramp(FRAME[variant], 0.3, 0.35);
  // 外圈：厚紙板方塊的斜邊，內圈是較深的底
  g.fill(g.mask().rect(0, 0, ICON_SIZE, ICON_SIZE), frame);
  g.flat(g.mask().rect(2, 2, ICON_SIZE - 4, ICON_SIZE - 4), tint(FRAME[variant], -0.45));
  const art = new PixelGrid(16, 16);
  motifs[motif](art, () => art.mask(), ramp(color, 0.35));
  art.outline(INK);
  g.paste(art, 4, 4);
  return g;
}

function variantOf(skill: { kind: string; isUltimate?: boolean }): Variant {
  if (skill.kind === 'passive') return 'passive';
  return skill.isUltimate ? 'ultimate' : 'active';
}

/** 依種類回傳每個 id 的圖示；skills 傳入技能資料以決定主動／大招／被動的底色 */
export function pixelIcons(skills: { id: string; kind: string; isUltimate?: boolean }[]): Record<string, PixelGrid> {
  const out: Record<string, PixelGrid> = {};
  for (const s of skills) {
    const spec = SKILL_ICONS[s.id];
    if (!spec) throw new Error(`技能 ${s.id} 沒有像素圖示設定`);
    out[`skill/${s.id}`] = iconGrid(variantOf(s), spec[0], spec[1]);
  }
  for (const [id, [motif, color]] of Object.entries(ITEM_ICONS)) out[`item/${id}`] = iconGrid('item', motif, color);
  for (const [id, [motif, color]] of Object.entries(FIELD_ICONS)) out[`field/${id}`] = iconGrid('field', motif, color);
  return out;
}
