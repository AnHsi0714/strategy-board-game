// 提示框：HUD 只放圖示與數字，名稱、說明與不能用的原因放進提示框，滑鼠移上去或鍵盤聚焦時顯示。
// 兩種標記：
// - 可操作的元素用 aria-describedby 指向隱藏的 .tip-src（tipSource 產生），讀屏軟體也會念出同一段說明；
// - 只有圖示的數值（屬性格）用 data-tip 放純文字，元素內另附 .sr-only 文字給讀屏軟體。
// 依 WCAG 1.4.13：Esc 可關閉、滑鼠可以移到提示框上而不消失、不會自己定時消失。
// 提示框是掛在 body 的單一浮層，才不會被 HUD 的捲動區裁掉。

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** 隱藏的說明內容；對應的元素加上 aria-describedby="${id}" */
export function tipSource(id: string, html: string): string {
  return `<span class="tip-src" id="${id}" hidden>${html}</span>`;
}

/** 純文字提示（給不可聚焦、只有圖示的元素） */
export function tipAttr(text: string): string {
  return `data-tip="${escapeAttr(text)}"`;
}

export interface Tooltips {
  /** 內容重繪後呼叫：提示框的錨點被換掉時改接到新元素並更新內容，找不到就關閉 */
  refresh(): void;
}

const HIDE_DELAY = 120;
const GAP = 8;

export function initTooltips(): Tooltips {
  const tip = document.createElement('div');
  tip.id = 'tooltip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.appendChild(tip);

  let anchor: HTMLElement | null = null;
  /** 錨點的識別：aria-describedby 的 id 或 data-tip 文字，重繪後靠它找回新元素 */
  let anchorKey: string | null = null;
  let hideTimer = 0;

  const contentOf = (el: HTMLElement): string | null => {
    const id = el.getAttribute('aria-describedby');
    if (id) {
      const src = document.getElementById(id);
      if (src?.classList.contains('tip-src')) return src.innerHTML;
    }
    const text = el.dataset.tip;
    return text ? escapeAttr(text) : null;
  };

  const findHost = (target: EventTarget | null): HTMLElement | null => {
    if (!(target instanceof Element)) return null;
    const el = target.closest<HTMLElement>('[aria-describedby], [data-tip]');
    return el && contentOf(el) !== null ? el : null;
  };

  const place = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // 優先放在左側，而且貼著所在面板（HUD）的左緣，才不會蓋住同一列的其他圖示；放不下（HUD 在下方時）就放上方、再放下方
    const panel = el.closest('#hud')?.getBoundingClientRect() ?? r;
    let x = panel.left - t.width - GAP;
    let y = r.top + r.height / 2 - t.height / 2;
    if (x < GAP) {
      x = r.left + r.width / 2 - t.width / 2;
      y = r.top - t.height - GAP;
      if (y < GAP) y = r.bottom + GAP;
    }
    tip.style.left = `${Math.round(Math.max(GAP, Math.min(x, vw - t.width - GAP)))}px`;
    tip.style.top = `${Math.round(Math.max(GAP, Math.min(y, vh - t.height - GAP)))}px`;
  };

  const show = (el: HTMLElement) => {
    window.clearTimeout(hideTimer);
    const html = contentOf(el);
    if (html === null) return;
    anchor = el;
    anchorKey = el.getAttribute('aria-describedby') ?? el.dataset.tip ?? null;
    tip.innerHTML = html;
    tip.hidden = false;
    place(el);
  };

  const hide = () => {
    window.clearTimeout(hideTimer);
    tip.hidden = true;
    anchor = null;
    anchorKey = null;
  };

  const hideSoon = () => {
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(hide, HIDE_DELAY);
  };

  document.addEventListener('pointerover', (e) => {
    if (tip.contains(e.target as Node)) {
      window.clearTimeout(hideTimer);
      return;
    }
    const host = findHost(e.target);
    if (host) {
      if (host !== anchor) show(host);
      else window.clearTimeout(hideTimer);
    } else if (anchor) hideSoon();
  });
  document.addEventListener('pointerleave', hideSoon);
  tip.addEventListener('pointerleave', hideSoon);
  document.addEventListener('focusin', (e) => {
    const host = findHost(e.target);
    if (host) show(host);
    else hide();
  });
  document.addEventListener('focusout', (e) => {
    if (e.target === anchor) hideSoon();
  });
  // 擷取階段處理，Esc 只關提示框；提示框沒開時照常交給其他處理（例如取消瞄準）
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && !tip.hidden) {
        e.stopPropagation();
        e.preventDefault();
        hide();
      }
    },
    true,
  );
  window.addEventListener('scroll', hide, true);

  return {
    refresh() {
      if (!anchor || tip.hidden) return;
      if (anchor.isConnected) {
        const html = contentOf(anchor);
        if (html === null) hide();
        else if (html !== tip.innerHTML) {
          tip.innerHTML = html;
          place(anchor);
        }
        return;
      }
      const key = anchorKey;
      const next = key
        ? document.querySelector<HTMLElement>(`[aria-describedby="${CSS.escape(key)}"]`) ??
          [...document.querySelectorAll<HTMLElement>('[data-tip]')].find((el) => el.dataset.tip === key)
        : undefined;
      if (next) show(next);
      else hide();
    },
  };
}
