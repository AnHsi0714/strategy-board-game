// 可選的地圖清單（地圖選單依此順序列出）。新增地圖：放進此資料夾並加到這裡。

import type { RawMapJson } from '../../core/state';
import demo from './demo.json';
import canyon from './canyon.json';
import sewer from './sewer.json';

export const MAPS: readonly RawMapJson[] = [demo as RawMapJson, canyon as RawMapJson, sewer as RawMapJson];
