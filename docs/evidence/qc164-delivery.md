# QC-164 交付：重新載入後只恢復部分作品分頁

分支 `fix/qc164-tab-restore`，已合到 origin/main `0c12cff`。

## Plan（完成）

1. 讀分頁存檔與恢復的程式，用 e2e 在 v1、v2 重現。
2. 修存檔時機，抽成可單元測試的小模組。
3. 單元測試與 e2e（修正前要失敗）、前後截圖、全套驗證、提交。

## 重現步驟（修正前，v1 與 v2 都會）

1. 連續快速打開三篇（每次間隔都短於 300 毫秒）後馬上重新載入：e2e 在 v1、v2 都是 Expected 3、Received 0，一個分頁都沒有恢復。
2. 「只恢復部分」是同一件事的另一種時間點（由程式推得）：打開一篇、等它存好，再打開第二篇，**300 毫秒內**重新載入或結束 App，只回來第一篇。

切換、關閉、拖曳排序後馬上重新載入也一樣：恢復的是舊狀態。

## 根因

`App.tsx` 的 `useTabs` 把**所有**分頁變化放在同一個 300 毫秒的防抖計時器裡存檔，每一次新的變化（包括標題、狀態更新）都把計時器重設。頁面重新載入或 App 結束時，等待中的計時器直接丟掉，沒有任何地方補寫。所以最近開啟、切換、關閉的分頁會不見，只回來「上一次存到的那部分」。

## 修正

- 新增 `apps/mac/src/renderer/tab-persist.ts`：
  - 分頁的**有哪些、順序、哪一個在前面**一變就立刻寫；
  - 標題與編輯模式照舊等 300 毫秒（避免打字時每個字都寫檔）；下一次分頁變化時會一起帶上。
- `App.tsx` 改用它。主行程的寫入（暫存檔加改名）、`preferences.json` 格式、IPC 都沒有改。

## 測試

- `apps/mac/test/tab-persist.test.ts`（6 個）：開啟、背景開啟、切換、排序、關閉、重新開啟、關閉其他都立刻寫；標題等穩定後寫一次；不寫的狀態不寫；停止後不寫。
- `e2e/specs/tab-restore.spec.ts`（v1、v2 各一支）：開三篇後馬上重新載入、切換後重新載入、關閉後重新載入、開啟後馬上重開 App，都不等存檔。修正前兩支都失敗。

## 前後截圖

同一套步驟（開三篇、馬上重新載入），1440×900 淺色。介面本身沒有任何改動。

| | 修正前：停在作品庫，一個分頁都沒有 | 修正後：三個分頁都在，作用中是最後開的那篇 |
| --- | --- | --- |
| v1 | ![v1 修正前](qc164-shots/v1-before.webp) | ![v1 修正後](qc164-shots/v1-after.webp) |
| v2 | ![v2 修正前](qc164-shots/v2-before.webp) | ![v2 修正後](qc164-shots/v2-after.webp) |

## 設計參考

qiuge-design `5e5ad21`。關鍵字：分頁、恢復、重新載入、tab restore、session restore；`d07cabe` 之後新增或更新的卡片另外查過一次。和分頁相關的只有 `kubai-lumno-tab-switcher`（切換順序，和恢復無關）。**已查，無適用**（沒有可見的介面改動）。

## 範圍外發現（沒有修）

1. 作用中分頁的「視覺／原始碼」模式只在離開那個分頁時記下（QC-047 的做法）；在作用中分頁切模式後直接重新載入，模式不會保留。只讀過程式，**NOT_VERIFIED**。
2. 啟動時若在讀回存檔分頁**之前**就打開了作品，存檔的分頁會被略過（`model.tabs.length === 0` 才恢復）。時間窗只有幾毫秒，人手應該碰不到，**NOT_VERIFIED**。
3. 修正後的 v2 截圖裡，作品頂列的「創作／適配／發布」分段控制比同一列的按鈕高約 6px，貼著上緣。屬於 QC-161 的 v2 外框，本任務沒有改版面，沒有查原因。

## 驗證

單元與 e2e 在本分支合到 `6994922` 時跑；之後合入的 `0c12cff` 只改 `.tasks/WORK_LOG.md` 與 `docs/evidence/qc033-install.md`，合入後只重跑靜態檢查。

| 項目 | 結果 |
| --- | --- |
| `pnpm format:check`、`pnpm lint`、`pnpm -r typecheck`、`tsc -p e2e/tsconfig.json` | 通過 |
| `pnpm test` | 1792 passed／0 failed／1792 total |
| 定向 e2e（tab-restore、editor-tabs、window-chrome、work-v2、shell-v2 系列） | 19 passed／0 failed |
| 全套 e2e，一般 | 142 passed／0 failed／16 skipped（158） |
| 全套 e2e，`QC_E2E_MOTION=on` | 143 passed／0 failed／15 skipped（158） |
| 修正前（只把 `App.tsx` 換回原版重建）跑 tab-restore | v1、v2 都失敗：Expected 3、Received 0 |

e2e 用臨時資料目錄，沒有出現在畫面上，沒有碰 `~/CreatorHub`。

## 風險與回退

- 風險低：存檔次數增加到每次開關、切換分頁各寫一次本機小檔。
- 回退：還原本提交即可；沒有資料格式變更。
