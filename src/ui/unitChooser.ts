// 選擇友軍的小視窗：「我的回合」、能量復原等指定友軍的戰場技能共用。
// 「我的回合」可在對方回合發動，所以不經由點地圖選取（換手後地圖仍是對方視角）。

import type { PlayerId } from '../core/unit';
import type { Skin } from '../render/skin';
import { unitPortrait } from '../render/unitArt';

export interface ChooserOption {
  id: string;
  name: string;
  classId?: string;
}

export interface UnitChooser {
  /** options 為空時只顯示 message；onPick 收到 null 代表取消 */
  show(player: PlayerId, title: string, options: ChooserOption[], message: string, onPick: (id: string | null) => void): void;
  isOpen(): boolean;
}

export function createUnitChooser(root: HTMLElement, skin: Skin): UnitChooser {
  const el = document.createElement('div');
  el.id = 'chooser';
  el.hidden = true;
  root.appendChild(el);
  let onPick: ((id: string | null) => void) | null = null;

  const close = (id: string | null) => {
    if (!onPick) return;
    const cb = onPick;
    onPick = null;
    el.hidden = true;
    cb(id);
  };
  el.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!btn) return;
    close(btn.dataset.unit ?? null);
  });
  window.addEventListener('keydown', (e) => {
    if (onPick && e.key === 'Escape') close(null);
  });

  return {
    show(player, title, options, message, cb) {
      onPick = cb;
      const buttons = options
        .map((o) => `<button type="button" class="card chooser-unit" data-unit="${o.id}"><img class="avatar" src="${unitPortrait(skin, player, o.classId, o.name.charAt(0))}" alt="" />${o.name}</button>`)
        .join('');
      el.className = `team-${player}`;
      el.innerHTML = `
        <div class="frame chooser-card">
          <h2>${title}</h2>
          ${message ? `<p class="chooser-note">${message}</p>` : ''}
          <div class="chooser-list">${buttons}</div>
          <button type="button" class="btn chooser-cancel">取消 <kbd>Esc</kbd></button>
        </div>`;
      el.hidden = false;
    },
    isOpen: () => onPick !== null,
  };
}
