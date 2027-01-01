// 部署階段介面：選角後、開戰前，雙方輪流（中間換手遮蔽）在己方部署區自由擺放角色。
// 擺放的一方只看得到自己的角色與自己的視野；對方的擺法要開戰後才看得到。
// 只組裝 deploy 指令，規則在 core/draft.ts 的 deployUnit。

import type { Pos } from '../core/grid';
import { posKey } from '../core/grid';
import type { GameState } from '../core/state';
import { aliveUnits, unitAt } from '../core/state';
import type { PlayerId } from '../core/unit';
import { canDeployOn } from '../core/draft';
import { executeCommand } from '../core/commands';
import { attachInput } from '../input/input';
import type { Camera } from '../render/camera';
import type { CanvasRenderer, ViewState } from '../render/canvasRenderer';
import type { Skin } from '../render/skin';
import { TEAM_NAMES, unitPortrait } from '../render/unitArt';
import type { Handoff } from './handoff';

export interface DeployOptions {
  state: GameState;
  renderer: CanvasRenderer;
  camera: Camera;
  canvas: HTMLCanvasElement;
  handoff: Handoff;
  /** 部署面板放在這裡（對戰開始後由 HUD 取代） */
  panel: HTMLElement;
  skin: Skin;
  /** 對電腦時只有玩家這一方要部署（電腦照自動擺好的位置），也不必換手遮蔽 */
  onlySide?: PlayerId;
}

export function runDeployPhase(opts: DeployOptions): Promise<void> {
  const { state, panel } = opts;
  const view: ViewState = {
    hover: null,
    selectedUnitId: null,
    reachable: null,
    skillRange: null,
    skillArea: null,
    canAttack: false,
    placeTiles: null,
    deploySide: null,
    winner: null,
  };

  const ownUnits = (side: PlayerId) => aliveUnits(state, side);

  const renderPanel = () => {
    const side = view.deploySide;
    if (!side) {
      panel.innerHTML = '';
      return;
    }
    const list = ownUnits(side)
      .map(
        (u) => `
        <button type="button" class="card deploy-unit${u.id === view.selectedUnitId ? ' selected' : ''}" data-unit="${u.id}">
          <img class="avatar" src="${unitPortrait(opts.skin, side, u.classId, u.name.charAt(0))}" alt="" />${u.name}
          <small>(${u.pos.x},${u.pos.y})</small>
        </button>`,
      )
      .join('');
    panel.innerHTML = `
      <header class="deploy-head"><h2>部署階段</h2><span class="team-badge team-${side}">${TEAM_NAMES[side]}</span></header>
      <p class="deploy-note">點選角色（地圖或清單），再點己方部署區的格子擺放；點另一名己方角色所在格則兩人互換。</p>
      <div class="deploy-list">${list}</div>
      <button type="button" class="btn btn-gold btn-big" id="deploy-done">完成部署</button>`;
  };

  const select = (unitId: string | null) => {
    view.selectedUnitId = unitId;
    renderPanel();
  };

  const place = (pos: Pos) => {
    const side = view.deploySide;
    if (!side || opts.handoff.isOpen()) return;
    const occupant = unitAt(state, pos);
    const mine = occupant && occupant.owner === side ? occupant : undefined;
    if (!view.selectedUnitId || view.selectedUnitId === mine?.id) {
      select(mine?.id ?? null);
      return;
    }
    const result = executeCommand(state, { kind: 'deploy', unitId: view.selectedUnitId, pos }, { movePointsLeft: 0 });
    if (!result.ok) {
      console.warn(result.error);
      select(mine?.id ?? null);
      return;
    }
    select(null);
  };

  return new Promise((resolve) => {
    let running = true;
    const frame = () => {
      if (!running) return;
      opts.renderer.render(state, view);
      requestAnimationFrame(frame);
    };

    const begin = (side: PlayerId) => {
      view.deploySide = null;
      view.placeTiles = null;
      select(null);
      const reveal = () => {
        view.deploySide = side;
        const zone = state.map.deployZones[side];
        // 大地圖上部署區可能在畫面外，先把鏡頭帶過去
        opts.camera.centerOn({
          x: zone.reduce((sum, p) => sum + p.x, 0) / zone.length - 0.5,
          y: zone.reduce((sum, p) => sum + p.y, 0) / zone.length - 0.5,
        });
        const tiles = zone.filter((p) => canDeployOn(state.map, side, p));
        view.placeTiles = new Set(tiles.map(posKey));
        renderPanel();
      };
      if (opts.onlySide) reveal();
      else opts.handoff.show(side, '部署階段・在己方部署區擺放角色', reveal);
    };

    const finish = () => {
      if (!view.deploySide || opts.handoff.isOpen()) return;
      if (view.deploySide === 'A' && !opts.onlySide) {
        begin('B');
        return;
      }
      running = false;
      detach();
      panel.removeEventListener('click', onPanelClick);
      panel.innerHTML = '';
      resolve();
    };

    const onPanelClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('#deploy-done')) {
        finish();
        return;
      }
      const btn = target.closest<HTMLButtonElement>('button[data-unit]');
      if (btn?.dataset.unit) select(btn.dataset.unit === view.selectedUnitId ? null : btn.dataset.unit);
    };
    panel.addEventListener('click', onPanelClick);

    const detach = attachInput(opts.canvas, opts.camera, {
      onHover(pos) {
        view.hover = pos;
      },
      onClick: place,
      onRightClick() {
        select(null);
      },
      // 不綁 Enter 完成部署：關閉換手遮蔽的同一次 Enter 會接著觸發，直接跳過部署
      onKey(key) {
        if (key === 'Escape') select(null);
      },
    });

    begin(opts.onlySide ?? 'A');
    requestAnimationFrame(frame);
  });
}
