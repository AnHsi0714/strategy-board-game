// 可選的地圖清單（地圖選單依此順序列出）。新增地圖：放進此資料夾並加到這裡。

import type { RawMapJson } from '../../core/state';
import demo from './demo.json';
import canyon from './canyon.json';
import diagonal from './diagonal.json';
import sewer from './sewer.json';
import grandBattle from './grandBattle.json';
import crossroads from './crossroads.json';

export const MAPS: readonly RawMapJson[] = [
  demo as RawMapJson,
  canyon as RawMapJson,
  diagonal as RawMapJson,
  sewer as RawMapJson,
  grandBattle as RawMapJson,
  crossroads as RawMapJson,
];
