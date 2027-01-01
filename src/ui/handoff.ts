// 熱座換手遮蔽畫面：輪到另一方時全螢幕遮住棋盤與 HUD，「請交給玩家 X」，
// 確認後才揭示畫面，避免下一位玩家看到上一位的視野。

import type { PlayerId } from '../core/unit';
import { TEAM_NAMES } from '../render/unitArt';

export interface Handoff {
  show(player: PlayerId, detail: string, onConfirm: () => void): void;
  isOpen(): boolean;
}

export function createHandoff(root: HTMLElement): Handoff {
  const el = document.createElement('div');
  el.id = 'handoff';
  el.hidden = true;
  root.appendChild(el);

  let onConfirm: (() => void) | null = null;
  const confirm = () => {
    if (!onConfirm) return;
    const cb = onConfirm;
    onConfirm = null;
    el.hidden = true;
    cb();
  };
  el.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('button')) confirm();
  });
  // 鍵盤只綁 Enter：Space 是「結束回合」，若由同一次按鍵關閉遮蔽又結束回合會跳過整個回合。
  // （按鈕取得焦點時 Space 也能確認，但遮蔽開啟期間 main 會忽略該按鍵，不會結束回合）
  window.addEventListener('keydown', (e) => {
    if (onConfirm && e.key === 'Enter') {
      e.preventDefault();
      confirm();
    }
  });

  return {
    show(player, detail, cb) {
      onConfirm = cb;
      el.className = `team-${player}`;
      el.innerHTML = `
        <div class="frame handoff-card">
          <div class="handoff-flag" style="background-image:var(--ui-flag${player})"></div>
          <h1>請把畫面交給<span class="team-${player}">${TEAM_NAMES[player]}</span></h1>
          <p class="handoff-detail">${detail}</p>
          <button type="button" class="btn btn-team btn-big">我是${TEAM_NAMES[player]}，開始 <kbd>Enter</kbd></button>
          <p class="handoff-note">確認前請另一位玩家迴避畫面</p>
        </div>`;
      el.hidden = false;
      el.querySelector('button')?.focus();
    },
    isOpen: () => onConfirm !== null,
  };
}
