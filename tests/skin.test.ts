import { describe, expect, it } from 'vitest';
import { SLOTS, resolveSkinFiles } from '../src/render/skin';
import units from '../src/data/units.json';
import creeps from '../src/data/creeps.json';
import skills from '../src/data/skills.json';
import items from '../src/data/items.json';
import fieldSkills from '../src/data/fieldSkills.json';
import readme from '../src/assets/skins/token/README.md?raw';

describe('素材層：圖片檔對到格位', () => {
  it('依路徑對到地面、道具、角色格位，只認自己這組風格的檔案', () => {
    const { urls, unknown } = resolveSkinFiles('token', {
      '../assets/skins/token/ground/plain.png': '/a.png',
      '../assets/skins/token/props/obstacle.webp': '/b.webp',
      '../assets/skins/token/units/mage.png': '/c.png',
      '../assets/skins/token/icons/skill/fireball.png': '/d.png',
      '../assets/skins/pixel/units/mage.png': '/other.png',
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
    const { urls, unknown } = resolveSkinFiles('token', {
      '../assets/skins/token/units/magee.png': '/x.png',
      '../assets/skins/token/ground/plain.jpg': '/y.jpg',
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
});
