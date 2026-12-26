import { describe, expect, it } from 'vitest';
import { autoDeployPositions, createDraft, quickRoster, currentStep, draftChoose, draftSequence, type DraftStep } from '../src/core/draft';
import { executeCommand } from '../src/core/commands';
import { startNextRound } from '../src/core/turnOrder';
import { makeMap, makeState, makeUnit } from './helpers';

const POOL = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10'];

/** 把步驟寫成「A禁 B禁 A選…」方便比對 */
const brief = (steps: DraftStep[]) => steps.map((s) => `${s.side}${s.action === 'ban' ? '禁' : '選'}`).join(' ');

describe('選角流程', () => {
  it('每方 5 人 5 ban 時與 MOBA 競技選角順序相同', () => {
    expect(brief(draftSequence(5, 5))).toBe(
      [
        'A禁 B禁 A禁 B禁 A禁 B禁',
        'A選 B選 B選 A選 A選 B選',
        'B禁 A禁 B禁 A禁',
        'B選 A選 A選 B選',
      ].join(' '),
    );
  });

  it('每方 4 人 1 ban：ban 全在第一段，第二段直接選角', () => {
    expect(brief(draftSequence(4, 1))).toBe('A禁 B禁 A選 B選 B選 A選 B選 A選 A選 B選');
  });

  it('依步驟記錄 ban 與選角，選完即結束', () => {
    const draft = createDraft(POOL, 1, 1);
    for (const id of ['c1', 'c2', 'c3', 'c4']) expect(draftChoose(draft, id)).toBeNull();
    expect(draft.bans).toEqual({ A: ['c1'], B: ['c2'] });
    expect(draft.picks).toEqual({ A: ['c3'], B: ['c4'] });
    expect(currentStep(draft)).toBeNull();
    expect(draftChoose(draft, 'c5')).toBe('選角已結束');
  });

  it('被 ban 或被對方選走的角色不能再選，也不會推進步驟', () => {
    const draft = createDraft(POOL, 2, 1);
    draftChoose(draft, 'c1'); // A 禁
    draftChoose(draft, 'c2'); // B 禁
    draftChoose(draft, 'c3'); // A 選
    expect(draftChoose(draft, 'c1')).toBe('這名角色已被禁用或選走');
    expect(draftChoose(draft, 'c3')).toBe('這名角色已被禁用或選走');
    expect(draftChoose(draft, 'nobody')).toBe('沒有這名角色');
    expect(currentStep(draft)).toEqual({ side: 'B', action: 'pick' });
  });

  it('角色數不夠全場唯一的 ban pick 時直接報錯', () => {
    expect(() => createDraft(POOL, 5, 1)).toThrow('角色不足');
  });
});

describe('暫代擺位', () => {
  it('在部署區內平均分散，跳過水域與障礙，雙方中心對稱', () => {
    const map = makeMap(['~...', '#...', '....', '....', '...#', '...~']);
    const a = autoDeployPositions(map, 'A', 2);
    const b = autoDeployPositions(map, 'B', 2);
    // A 可站 y=2..5、B 可站 y=0..3，各取第 2、4 格；(x, y) ↔ (3 − x, 5 − y) 對稱
    expect(a).toEqual([{ x: 0, y: 3 }, { x: 0, y: 5 }]);
    expect(b).toEqual([{ x: 3, y: 2 }, { x: 3, y: 0 }]);
  });

  it('可站的格子不夠時報錯', () => {
    const map = makeMap(['~..', '#..']);
    expect(() => autoDeployPositions(map, 'A', 1)).toThrow('部署區');
  });
});

describe('部署階段', () => {
  const ROWS = ['.....', '~....', '#....'];
  const deploy = (state: ReturnType<typeof makeState>, unitId: string, pos: { x: number; y: number }) =>
    executeCommand(state, { kind: 'deploy', unitId, pos }, { movePointsLeft: 0, hasActed: false });

  it('在己方部署區內自由擺放，擺好的位置就是開局位置；點己方角色所在格則兩人互換', () => {
    const a1 = makeUnit('A', { x: 0, y: 0 });
    const a2 = makeUnit('A', { x: 0, y: 1 });
    const state = makeState(['.....', '.....', '.....'], [a1, a2]);
    expect(deploy(state, a1.id, { x: 0, y: 2 })).toEqual({ ok: true });
    expect([a1.pos, a1.spawnPos]).toEqual([{ x: 0, y: 2 }, { x: 0, y: 2 }]);
    expect(deploy(state, a1.id, { x: 0, y: 1 })).toEqual({ ok: true });
    expect([a1.pos, a2.pos]).toEqual([{ x: 0, y: 1 }, { x: 0, y: 2 }]);
    expect(a2.spawnPos).toEqual({ x: 0, y: 2 });
  });

  it('不能擺在部署區外、水中或障礙物上，開戰後也不能再部署', () => {
    const a = makeUnit('A', { x: 0, y: 0 });
    const b = makeUnit('B', { x: 4, y: 0 });
    const state = makeState(ROWS, [a, b]);
    expect(deploy(state, a.id, { x: 1, y: 0 }).ok).toBe(false);
    expect(deploy(state, a.id, { x: 0, y: 1 }).ok).toBe(false);
    expect(deploy(state, a.id, { x: 0, y: 2 }).ok).toBe(false);
    expect(deploy(state, a.id, { x: 4, y: 1 }).ok).toBe(false);
    expect(a.pos).toEqual({ x: 0, y: 0 });
    startNextRound(state);
    expect(deploy(state, b.id, { x: 4, y: 1 })).toEqual({ ok: false, error: '已經開戰，不能再部署' });
  });
});

describe('快速測試陣容', () => {
  it('雙方交替取角色不重複，隊長是各方第一名，戰場技能輪流配給', () => {
    const roster = quickRoster(['c1', 'c2', 'c3', 'c4', 'c5'], ['heal', 'blink'], 2);
    expect(roster.picks).toEqual({ A: ['c1', 'c3'], B: ['c2', 'c4'] });
    expect(roster.leaders).toEqual({ A: 'c1', B: 'c2' });
    expect(roster.fieldSkills).toEqual({ c1: 'heal', c2: 'blink', c3: 'heal', c4: 'blink' });
  });

  it('角色不夠雙方出戰人數時直接報錯', () => {
    expect(() => quickRoster(['c1', 'c2', 'c3'], ['heal'], 2)).toThrow('角色不足');
  });
});
