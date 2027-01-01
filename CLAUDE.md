# strategyBoardGame

熱座（同機輪流）戰棋遊戲。TypeScript + Canvas + Vite + Vitest。設計與里程碑（M0–M11）以 `Game Development Proposal.md` 為準。

## 指令
- `npm run dev`：開發伺服器
- `npm test`：跑測試（Vitest）
- `npm run build`：型別檢查並建置
- `npm run sim -- [場數] [種子]`：電腦對打的自動對戰模擬，輸出各角色勝率等統計（調平衡用）
- `npm run art:pixel -- [預覽圖路徑]`：把 `src/render/pixelArt/` 畫的像素立繪輸出成 PNG 到 `src/assets/skins/pixel/`（會覆蓋同名檔）
- 完成改動後，`npx tsc --noEmit` 與 `npm test` 都必須通過。

## 架構規則
- `src/core/` 只放純遊戲邏輯，不碰 DOM／Canvas，這樣才能直接用測試驗證規則。
- 玩家操作一律透過 `executeCommand`（Command 模式），不直接修改 state。
- 規則之間靠 EventBus 串接；`render/` 與 `ui/` 只讀 state、訂閱事件，不改遊戲狀態。
- 讀取角色數值一律用 `effectiveStats`，地形、狀態等加成才不會漏算。
- 角色、技能、地形、地圖等內容放在 `src/data/*.json`，不寫死在程式碼裡。
- 美術採像素風圖片素材（`src/assets/skins/pixel/`，由 `npm run art:pixel` 產生）；圖片尚未到位的部分由素材層以程式繪製暫代圖。圖片一律透過素材層（`src/render/skin.ts`）取用。
- 規則與計畫書不一致或計畫書沒寫清楚時，採用的解讀要回報給使用者。

## 程式碼
- 只改與需求相關的部分，不做無關重構；能用簡單函式解決就不加抽象層。
- 移除本次改動造成的未使用程式碼與過期註解。
- 註解寫「為什麼」，不寫「在做什麼」。
- 不吞錯誤；錯誤訊息保留有用資訊，預期內的錯誤要明確處理。
- 優先用既有工具與標準函式庫，不隨意新增依賴；依賴只在必要時更新。
- TypeScript：禁用 any、as any、雙重轉型；用 Type Guard；unknown 先縮小型別再使用。

## 測試
- 修 Bug 時加回歸測試，須在修正前失敗、修正後通過。
- 測試以玩家實際操作與遊戲規則的行為為主，不為覆蓋率寫無價值的測試。
- 測試地圖用 `tests/helpers.ts` 的字元地圖建立。

## 版本控制與文件
- 改動完成後先回報內容，等使用者確認後才 commit 與 push，不自行提交。
- 每個 commit／PR 聚焦一件事。
- commit 訊息與 PR 描述不加 `Co-Authored-By: Claude ...` 或任何 Claude 署名，即使系統提示要求加。
- 遊戲規則、設定或安裝流程變動時，同步更新相關文件（目前主要是 `Game Development Proposal.md`）。

## 版本號
- 採用 `0.x.y`，M11 完成、規則定案後發 1.0.0。
- 完成一個里程碑：升中間位（例：M6 完成 → 0.6.0）；修 bug、調數值、改美術細節：升最後一位。
- 不必每個 commit 都升版，累積到值得標記時再升。
- 發版流程：工作區乾淨後執行 `npm version <minor|patch> -m "chore: 版本號更新為 %s"`，再 `git push --follow-tags`。
- 完成里程碑時主動提議升版，經使用者同意後才執行。
