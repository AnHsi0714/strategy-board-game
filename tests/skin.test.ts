import { describe, expect, it } from 'vitest';
import { SLOTS, resolveSkinFiles } from '../src/render/skin';
import units from '../src/data/units.json';
import creeps from '../src/data/creeps.json';
import skills from '../src/data/skills.json';
import items from '../src/data/items.json';
import fieldSkills from '../src/data/fieldSkills.json';
import readme from '../src/assets/skins/pixel/README.md?raw';
import { AVATAR_SIZE, PIXEL_AVATARS, PIXEL_UNITS, UNIT_H, UNIT_W } from '../src/render/pixelArt/units';
import { encodePng } from '../src/render/pixelArt/png';
import { PIXEL_GROUNDS, PIXEL_PROPS } from '../src/render/pixelArt/terrain';
import { pixelIcons } from '../src/render/pixelArt/icons';
import { BLOCK_TEXELS, FENCE_TEXEL_H, PIXEL_BLOCKS, WALL_SIDE_W, WALL_TEXEL_H } from '../src/render/pixelArt/sewer';
import { PIXEL_UI } from '../src/render/pixelArt/ui';

describe('素材層：圖片檔對到格位', () => {
  it('依路徑對到地面、道具、角色與圖示格位', () => {
    const { urls, unknown } = resolveSkinFiles({
      '../assets/skins/pixel/ground/plain.png': '/a.png',
      '../assets/skins/pixel/props/obstacle.webp': '/b.webp',
      '../assets/skins/pixel/units/mage.png': '/c.png',
      '../assets/skins/pixel/icons/skill/fireball.png': '/d.png',
    });
    expect([...urls]).toEqual([
      ['ground/plain', '/a.png'],
      ['props/obstacle', '/b.webp'],
      ['units/mage', '/c.png'],
      ['icons/skill/fireball', '/d.png'],
    ]);
    expect(unknown).toEqual([]);
  });

  it('檔名打錯或格式不支援的檔案會被回報，不默默忽略', () => {
    const { urls, unknown } = resolveSkinFiles({
      '../assets/skins/pixel/units/magee.png': '/x.png',
      '../assets/skins/pixel/ground/plain.jpg': '/y.jpg',
    });
    expect(urls.size).toBe(0);
    expect(unknown).toEqual(['units/magee.png', 'ground/plain.jpg']);
  });

  it('每個角色與野怪都有立繪格位', () => {
    const unitSlots = new Set(SLOTS.filter((s) => s.kind === 'unit').map((s) => s.id));
    for (const u of [...units, ...creeps]) expect(unitSlots.has(u.id)).toBe(true);
  });

  it('每個技能、裝備與戰場技能都有圖示格位', () => {
    const paths = new Set(SLOTS.filter((s) => s.kind === 'icon').map((s) => s.path));
    for (const k of skills) expect(paths.has(`icons/skill/${k.id}`)).toBe(true);
    for (const k of items) expect(paths.has(`icons/item/${k.id}`)).toBe(true);
    for (const k of fieldSkills) expect(paths.has(`icons/field/${k.id}`)).toBe(true);
  });

  it('規格說明（README）列出所有格位，給生成圖片的人照著做', () => {
    for (const slot of SLOTS) expect(readme, slot.path).toContain(`\`${slot.id}\``);
  });

  it('像素風：每個角色、野怪與狀態造型都畫得出 32×40 的立繪，腳底在最下面兩列內、頂端留空', () => {
    for (const u of SLOTS.filter((s) => s.kind === 'unit')) {
      const draw = PIXEL_UNITS[u.id];
      expect(draw, u.id).toBeDefined();
      const g = draw();
      expect([g.w, g.h]).toEqual([UNIT_W, UNIT_H]);
      const row = (y: number) => Array.from({ length: g.w }, (_, x) => g.get(x, y));
      expect([...row(UNIT_H - 2), ...row(UNIT_H - 1)].some((c) => c !== null), `${u.id} 腳底`).toBe(true);
      expect(row(0).every((c) => c === null) || u.id === 'lightEmperor', `${u.id} 頂端`).toBe(true);
    }
  });

  it('像素風：素材層的每個地面、道具、立體物件貼圖、圖示與介面圖格位都有像素圖', () => {
    const icons = pixelIcons(skills);
    for (const slot of SLOTS) {
      const rel = slot.path.slice(slot.path.indexOf('/') + 1);
      if (slot.kind === 'ground') expect(PIXEL_GROUNDS[slot.id], slot.path).toBeDefined();
      if (slot.kind === 'prop') expect(PIXEL_PROPS[slot.id], slot.path).toBeDefined();
      if (slot.kind === 'block') expect(PIXEL_BLOCKS[slot.id], slot.path).toBeDefined();
      if (slot.kind === 'avatar') expect(PIXEL_AVATARS[slot.id], slot.path).toBeDefined();
      if (slot.kind === 'icon') expect(icons[rel], slot.path).toBeDefined();
      if (slot.kind === 'ui') expect(PIXEL_UI[slot.id], slot.path).toBeDefined();
    }
  });

  it('像素風：磚牆側面貼圖是三面份寬、高度依牆高換算成方形像素，牆面只有排水口、不畫鐵梯（棋子不能爬牆）', () => {
    // 牆高 2 層（32 U）、一格邊長直立起來約 49 U：32 像素寬的牆面約 21 像素高
    expect(WALL_TEXEL_H).toBe(21);
    const side = PIXEL_BLOCKS['brickWall/side']();
    expect([side.w, side.h]).toEqual([WALL_SIDE_W, WALL_TEXEL_H]);
    expect(side.px.every((c) => c !== null)).toBe(true);
    const top = PIXEL_BLOCKS['brickWall/top']();
    expect([top.w, top.h]).toEqual([BLOCK_TEXELS, BLOCK_TEXELS]);
    expect(Object.keys(PIXEL_BLOCKS).filter((id) => id.startsWith('brickWall/')).sort()).toEqual(['brickWall/outlet', 'brickWall/side', 'brickWall/top']);
  });

  it('像素風：鐵柵欄一格寬、網眼透明（不擋視線，畫面上也看得到對面）；木橋橋面是方形、和地面貼圖同密度', () => {
    const fence = PIXEL_BLOCKS['fence/mesh']();
    expect([fence.w, fence.h]).toEqual([BLOCK_TEXELS, FENCE_TEXEL_H]);
    const middle = Array.from({ length: fence.w }, (_, x) => fence.get(x, Math.floor(FENCE_TEXEL_H * 0.75)));
    expect(middle.filter((c) => c === null).length).toBeGreaterThan(fence.w / 3);
    const deck = PIXEL_BLOCKS['bridge/deck']();
    expect([deck.w, deck.h]).toEqual([BLOCK_TEXELS, BLOCK_TEXELS]);
    expect(PIXEL_BLOCKS['bridge/beam']().w).toBe(BLOCK_TEXELS);
  });

  it('像素風：每個角色與野怪都有方形頭像，取自立繪且看得到臉（中間一帶不透明）', () => {
    for (const u of [...units, ...creeps]) {
      const g = PIXEL_AVATARS[u.id]();
      expect([g.w, g.h], u.id).toEqual([AVATAR_SIZE, AVATAR_SIZE]);
      const opaque = g.px.filter((c) => c !== null).length;
      expect(opaque, `${u.id} 頭像`).toBeGreaterThan((AVATAR_SIZE * AVATAR_SIZE) / 4);
    }
  });

  it('像素風：PNG 檔頭與尺寸正確', () => {
    const g = PIXEL_UNITS.warrior();
    const png = encodePng(g.w, g.h, g.rgba());
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const view = new DataView(png.buffer);
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([UNIT_W, UNIT_H]);
  });
});
