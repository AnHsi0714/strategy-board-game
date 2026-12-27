# 桌遊棋子風素材（skin：token）

把圖片放進這個資料夾對應的子資料夾、檔名照下表，重新整理遊戲就會自動換上；缺的圖會繼續用程式繪製的暫代圖，可以一張一張補。格式 PNG 或 WebP，需要透明背景的請存成有透明通道的 PNG。

檔名打錯（不在下表）時，瀏覽器主控台會出現警告。

## 地面貼圖 `ground/<地形>.png`

- 正上方俯視、沒有透視的方形貼圖，建議 256×256。
- 會貼在每一格的頂面，鏡頭旋轉時跟著轉，所以不要有固定的光源方向或文字。
- 相鄰格子會拼在一起，邊緣盡量能無縫銜接。

| 檔名 | 地形 |
|---|---|
| `plain` | 平地（草地）；霧、障礙物底下也用這張 |
| `water` | 水 |
| `ice` | 冰 |
| `snow` | 雪地 |
| `rubble` | 碎石 |
| `station` | 能量補充站（地面） |
| `concrete` | 水泥走道；磚牆、管道、鐵柵欄底下也用這張 |
| `sewage` | 汙水 |

獨木橋的外觀依相鄰格決定方向，維持程式繪製，沒有圖片格位。磚牆、管道與鐵柵欄依鏡頭角度畫成立體（方塊、平躺的圓管、鐵絲網），也沒有圖片格位（底下的地面用 `concrete`，橫越渠道的管子底下用 `sewage`）。

## 立起來的道具 `props/<地形>.png`

- 斜俯視（約 30°）看過去的單張物件，透明背景，建議寬 256、高依物件比例。
- 物件底部中央會對齊格子中心；畫面上的寬度約佔格子寬的九成。
- 鏡頭可以任意角度水平旋轉，但這張圖永遠正面朝向鏡頭、不會跟著轉，所以要畫成從哪個方向看都說得通的形狀（例如圓潤的岩石），不要畫成方正、有明顯朝向的物件。

| 檔名 | 道具 |
|---|---|
| `obstacle` | 障礙物（岩石） |

## 角色立繪 `units/<角色>.png`

- 印在立牌卡面上的角色全身或半身立繪，透明背景，建議 512×640（寬:高＝4:5）。
- 卡框與底座由程式畫成隊伍色，藍紅兩方共用同一張圖，所以立繪本身不要帶隊伍色。
- 圖會填滿卡面、底部對齊，頭部附近留一點空間。

| 檔名 | 角色 |
|---|---|
| `warrior` | 戰士 |
| `archer` | 弓手 |
| `mage` | 法師 |
| `scout` | 斥候 |
| `darkEmperor` | 凡黯 |
| `lykaen` | 萊卡恩 |
| `mazoul` | 瑪咒 |
| `rogan` | 羅剛 |
| `lightEmperor` | 光明帝皇 |
| `eres` | 艾雷斯 |
| `boar` | 野豬（野怪） |
| `sewerRat` | 溝鼠（野怪） |

新增角色時，立繪格位會依 `src/data/units.json` 與 `creeps.json` 自動加入，檔名用角色的 `id`。

## HUD 圖示 `icons/<分類>/<ID>.png`

- 方形圖示，建議 128×128，可以不透明；HUD 上約 44–48px 見方，細節不要太碎。
- 圖上不要放文字與數字：消耗、冷卻、隊伍由 HUD 疊在圖示上。
- 沒有圖的格位用程式畫的方塊（名稱首字，底色依種類）。

### 技能 `icons/skill/`

| 檔名 | 技能 |
|---|---|
| `aquatic` | 適水（被動） |
| `ironWill` | 堅毅（被動） |
| `shieldBash` | 盾擊（主動） |
| `warCry` | 戰吼（主動） |
| `judgement` | 裁決（大招） |
| `longShot` | 遠射（被動） |
| `piercingArrow` | 穿雲箭（主動） |
| `eagleEye` | 鷹眼（被動） |
| `arrowRain` | 箭雨（大招） |
| `soulSiphon` | 奧術汲取（被動） |
| `fireball` | 火球（主動） |
| `frostNova` | 冰霜新星（主動） |
| `meteor` | 隕石（大招） |
| `tidewalker` | 潮行（被動） |
| `frostTouch` | 冰封（主動） |
| `tideLeap` | 躍浪（主動） |
| `whirlpool` | 漩渦（大招） |
| `phantomAfterimage` | 烈魂殘影（被動） |
| `phantomSlash` | 幽魂斬（主動） |
| `flameRaid` | 靈焰破襲（主動） |
| `soulseverArray` | 斷魂之陣（大招） |
| `soulImprint` | 靈魂印記（被動） |
| `soulBind` | 靈咒束縛（主動） |
| `soulBurn` | 魂灼（主動） |
| `berserkShift` | 狂化變形（大招） |
| `beastBite` | 靈獸撕咬（主動） |
| `stampede` | 踐踏狂襲（主動） |
| `precisionAnalysis` | 精密分析（被動） |
| `frenzyGene` | 狂熱基因（被動） |
| `burnSelf` | 燃燒自我（主動） |
| `stokeEnergy` | 提升階段（能量）（主動） |
| `stokeHp` | 提升階段（生命）（主動） |
| `axeDrop` | 斧首墜地（大招） |
| `lightJudgement` | 光之制裁（被動） |
| `lightBastion` | 光明堡壘（主動） |
| `divineGaze` | 神光照耀（主動） |
| `ironclad` | 固若金湯（大招） |
| `silentHunter` | 無聲獵者（被動） |
| `shadowProwl` | 暗影潛行（主動） |
| `silentReap` | 靜噬回旋（主動） |
| `flameReturn` | 亡焰再臨（被動） |
| `darkSight` | 黑視通明（被動） |
| `spiritMist` | 靈霧延滯（主動） |
| `illuminate` | 靈光一閃（主動） |
| `visionBurst` | 幻視引爆（大招） |

### 裝備 `icons/item/`

| 檔名 | 裝備 |
|---|---|
| `sword` | 鐵劍 |
| `staff` | 符文法杖 |
| `mail` | 鎖子甲 |
| `cloak` | 法抗斗篷 |
| `boots` | 疾行靴 |
| `heartstone` | 生命寶石 |
| `eagleCharm` | 鷹眼護符 |
| `ironWillBadge` | 堅毅徽章 |

### 戰場技能 `icons/field/`

| 檔名 | 戰場技能 |
|---|---|
| `heal` | 治癒 |
| `energyRestore` | 能量復原 |
| `teleport` | 傳送 |
| `blink` | 瞬移 |
| `execute` | 斬殺 |
| `rich` | 發大財 |
| `interrupt` | 我的回合 |

新增技能、裝備或戰場技能時，圖示格位會依 `skills.json`、`items.json`、`fieldSkills.json` 自動加入，檔名用 `id`。
