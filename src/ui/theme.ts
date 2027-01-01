// 介面的像素圖：把素材層的介面圖交給樣式表（:root 的變數 --ui-<id>），HTML 與 CSS 都不必知道圖檔在哪裡。

import { UI_IMAGES, UI_IMAGE_IDS, type Skin, type UiImageId } from '../render/skin';

/** 缺圖時不設變數，樣式表用底色代替 */
export function applyUiImages(skin: Skin): void {
  for (const id of UI_IMAGE_IDS) {
    const url = skin.ui(id);
    if (url) document.documentElement.style.setProperty(`--ui-${id}`, `url("${url}")`);
  }
}

/** 介面小圖示；旁邊已經寫出名稱時用這個 */
export function icon(id: UiImageId): string {
  return `<i class="ico" style="background-image:var(--ui-${id})" aria-hidden="true"></i>`;
}

/** 畫面上只有圖示、沒寫名稱時用這個：名稱留給讀屏軟體 */
export function namedIcon(id: UiImageId): string {
  return `${icon(id)}<span class="sr-only">${UI_IMAGES[id]}</span>`;
}
