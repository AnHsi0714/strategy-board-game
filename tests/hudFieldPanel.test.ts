import { describe, expect, it } from 'vitest';
import { createFieldSkillState } from '../src/core/fieldSkills';
import { startNextRound } from '../src/core/turnOrder';
import { unitById } from '../src/core/state';
import type { Skin } from '../src/render/skin';
import { fieldPanelHtml } from '../src/ui/hud';
import { makeState, makeUnit } from './helpers';

const skin: Skin = { ground: () => null, prop: () => null, texture: () => null, portrait: () => null, avatar: () => null, icon: () => '', ui: () => null };

/** 行動中的 A 方角色配備治癒；另有 A 方隊友（瞬移）、B 方敵人（斬殺）與一隻野怪 */
function setup() {
  const actor = makeUnit('A', { x: 0, y: 0 }, { speed: 90 }, '行動者');
  const ally = makeUnit('A', { x: 1, y: 0 }, {}, '隊友');
  const enemy = makeUnit('B', { x: 3, y: 0 }, {}, '敵人');
  const creep = makeUnit('B', { x: 5, y: 0 }, {}, '野狼');
  creep.owner = 'neutral';
  const state = makeState(['.......'], [actor, ally, enemy, creep]);
  actor.fieldSkill = createFieldSkillState(state.config, 'heal');
  ally.fieldSkill = createFieldSkillState(state.config, 'blink');
  enemy.fieldSkill = createFieldSkillState(state.config, 'execute');
  startNextRound(state);
  const current = unitById(state, state.turnQueue.currentUnitId() ?? '');
  if (current?.id !== actor.id) throw new Error('行動者應該先行動');
  return { state, actor, ally, enemy, creep };
}

describe('HUD 戰場技能面板跟著點選的單位', () => {
  it('點野怪時整個戰場技能面板不列；看行動中的角色時有「插入我的回合」', () => {
    const { state, actor, creep } = setup();
    expect(fieldPanelHtml(state, actor, creep, false, skin)).toBe('');
    expect(fieldPanelHtml(state, actor, undefined, false, skin)).toContain('data-interrupt');
  });

  it('點敵方角色時整個面板不列、不透露它的配備；點己方隊友只顯示配備、不能按', () => {
    const { state, actor, ally, enemy } = setup();
    expect(fieldPanelHtml(state, actor, enemy, false, skin)).toBe('');
    const allyHtml = fieldPanelHtml(state, actor, ally, false, skin);
    expect(allyHtml).toContain('瞬移');
    expect(allyHtml).not.toContain('data-field');
    expect(fieldPanelHtml(state, actor, actor, false, skin)).toContain('data-field');
  });

  it('對電腦時電腦的角色在行動：不透露它的配備，只列玩家這一方的「插入我的回合」', () => {
    const { state, actor } = setup();
    // actor（A 方）由電腦操作，玩家是 B 方
    const html = fieldPanelHtml(state, actor, undefined, false, skin, { viewer: 'B', interruptSides: ['B'] });
    expect(html).not.toContain('治癒');
    expect(html).not.toContain('data-field');
    expect(html).toContain('data-interrupt="B"');
    expect(html).not.toContain('data-interrupt="A"');
  });
});
