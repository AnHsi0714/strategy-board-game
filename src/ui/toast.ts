// 操作失敗時在畫面上方短暫顯示原因（看不見目標、超出距離等），不然點下去畫面毫無反應。

const SHOW_MS = 2500;

export function createToast(root: HTMLElement): (message: string | undefined) => void {
  const el = document.createElement('div');
  el.id = 'toast';
  el.className = 'frame';
  el.setAttribute('role', 'status');
  el.hidden = true;
  root.appendChild(el);

  let timer: ReturnType<typeof setTimeout> | undefined;
  return (message) => {
    // 指令結果的 error 是選填欄位；失敗卻沒寫原因時仍要讓玩家知道沒成功
    el.textContent = message ?? '無法執行';
    el.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => {
      el.hidden = true;
    }, SHOW_MS);
  };
}
