# QC-130 交付（qc-bugfix，2026-11-28）

分支 `fix/qc130-overlay-layers`，commit `5a4c305`（基底 `3d7d270`），worktree `/Users/feature/code/qiu-creator-qc130`。只提交，未推送。

## 合併前請看

1. **`origin/main` 已到 `d9860ee`（含 QC-123）**：`git merge-tree` 無衝突；QC-123 沒有新增裸 `z-index`。合併後的樹沒有另外跑測試。
2. **和 QC-124（`7756b2c`）有 1 處衝突**：`styles.css` 的 `.ptags__pop`。QC-124 刪掉了定位那幾行，本次改了其中的 `z-index`；解法是取 QC-124 那邊（整段刪掉）。
3. **QC-124 合併後提示很可能被對話框蓋住（看程式推斷，未跑）**：UI SDK 的對話框和浮層用瀏覽器 top layer（`popover="manual"`），`z-index` 蓋不到它上面；`toasts.tsx` 目前沒有放進 top layer（`apps/mac/src` 裡查不到 `bindPersistentLayer`／`showPopover`）。建議 qc-frontend 讓 `.toast-stack` 用 UI SDK 的常駐層。本次新增的 e2e「提示仍在對話框上面」會擋住這個回歸。
4. 同理，QC-124 之後走 top layer 的對話框和浮層不靠這張層級表；把手隱藏規則靠 `aria-modal="true"`，QC-124 的 `Dialog.tsx`、`Lightbox.tsx` 都有標，仍適用。

## Plan（已完成）

重現與盤點 → 重查 qiuge-design → 寫 e2e 在舊版看紅燈 → 層級 token、隱藏把手、DESIGN.md、單元測試 → 根目錄檢查與兩種全套 e2e → 提交。

## 重現與根因

舊版重現成功，和使用者截圖一致（`01-before-project-dialog.png`）：`.sb__handle` `z-index: 20`，對話框遮罩是 10。右側邊欄把手（4）原本就在遮罩下面，它的問題只有「還能被聚焦」。

## 做了什麼

- 對話框、衝突對照、大圖預覽（`aria-modal="true"`）或全螢幕打開時，兩個把手 `visibility: hidden`：看不到、不能 hover、Tab 和程式 `focus()` 都拿不到。只加兩條 CSS，沒有改任何對話框元件。正在淡出的殘影沒有 `aria-modal`，關掉立刻恢復。
- 層級表放在 `packages/design-tokens` 的 `layer`，輸出 `--qc-z-*`；renderer 和 `platform-preview` 的所有 `z-index` 改用它。DESIGN.md 新增「層級（QC-130）」。
- `apps/mac/test/layers.test.ts` 擋裸數字。

## 盤點：原本高過遮罩的元素

| 元素 | 原值 | 現在 |
| --- | --- | --- |
| 側欄寬度把手 | 20 | `handle` 12，modal 時隱藏 |
| 側欄 Logo 提示、服務浮層、圖示列提示 | 30、30、60 | `popover` 20（遮罩下） |
| `.pop` 選單、項目標籤浮層、Agent 浮層兩種 | 40、30、30 | `popover` 20 |
| 選取工具列、語言／模型／Prompt 浮層 | 50、60 | `popover` 20 |
| 提示 | 50／60 | `toast` 40（遮罩上） |
| 右鍵與「⋯」選單 | 60 | `menu` 50（遮罩上） |
| 大圖預覽 | 20 | `viewer` 31 |
| 遮罩 | 10 | `modal` 30 |

固定頁首和分組標題（≤3）本來就在下面。對話框裡的浮層排在對話框自己的層級內。

## 請總監確認的取捨

1. **提示留在對話框上面**：它回報剛做的事，常帶「復原」或失敗原因，被蓋住就看不到也按不到；只佔底部一小條。
2. **右鍵選單仍在提示上面**（原行為）：選單是使用者正在操作的東西，不讓提示擋住。
3. **同一層的浮層改由 DOM 順序決定先後**（以前各寫各的數字 30–60）。
4. 隱藏用 `visibility: hidden`，不用 `inert` 屬性：效果相同（不可命中、不可聚焦、讀屏看不到），而且不用改元件，QC-124 的對話框也自動適用。

## 設計參考（qiuge-design commit `34ddf94`）

查過的關鍵字：`z-index`／`層級`／`层级`／`遮罩`／`蒙層`／`蒙层`／`對話框`／`对话框`／`modal`／`inert`；`拖曳寬度`／`拖拽宽度`／`分隔條`／`分隔条`／`resize handle`／`把手`／`col-resize`。看過的卡片（`/Users/feature/code/qiuge-design/cases/`，都是 `concept`）：

- `batuhan-sidenav-page-overlay/case.md`：採用它的移植提醒，隱藏的層要同時處理指標命中、Tab 順序和輔助技術可見性。
- `kubai-999-009-overlay-selection/case.md`：講選哪種浮層，沒有層級規則，沒採用。
- `app-shell-stable-sidebar-toggle/case.md`：講側欄開關位置，不適用。
- 沒有找到 z-index 層級表或寬度把手的卡片。

## 驗證（commit `5a4c305` 的內容）

- 根目錄 `pnpm lint`、`pnpm -r typecheck`、`tsc -p e2e/tsconfig.json`、`pnpm format:check`：通過。
- 根目錄 `pnpm test`：1485 passed／0 failed／1485（11 個套件；apps/mac 545、mac-server 610）。
- e2e 一般模式全套：84 passed／0 failed／10 skipped／94（負載 31→18）。
- e2e `QC_E2E_MOTION=on` 全套跑了三次，都是同一份程式：
  1. 84 passed／**1 failed**／9 skipped：`editor-tabs`「分頁閃一下」（負載 18→16）。
  2. 84 passed／**1 failed**／9 skipped：`editor-preview` 側欄底部 945 對 960（負載 10→12）。
  3. **85 passed／0 failed／9 skipped／94**（負載 11→29）。
- 沒有放寬斷言、改逾時或加重試。
- 新測試：`e2e/specs/overlay-layers.spec.ts` 3 條；`layers.test.ts` 4 條。
- 修前紅燈（舊 App）：e2e 3／3 失敗（第一條抓到 `sb__handle` 壓在對話框上；另兩條是把手仍可見可聚焦）。之後修過 3 處測試寫法（提示圓角取樣、大圖預覽開啟方式、退出全螢幕），都在失敗點之後的步驟，沒有再對舊版跑。單元測試依賴新的 `layer` 匯出，沒有另外對舊版跑。

截圖在本資料夾 `qc130-shots/`（改前改後各兩組，另有大圖預覽和提示壓在對話框上）。

NOT_VERIFIED：打包後的 App；真實使用者資料；衝突對照對話框沒有單獨的 e2e（同一條 CSS 規則）；macOS 實機全螢幕 Space（e2e 是隱藏視窗內的 HTML 全螢幕）；深色主題沒有另外截圖；合併 `d9860ee` 之後的樹。

## 範圍外發現（未修）

兩條不穩定測試在**未改動的基底 `3d7d270`** 上也重現（動效模式，暫時 worktree 重複跑）：

1. **「分頁閃一下」是真的 App 缺陷，來自我做的 QC-115。** `EditorTabs.tsx` 用 `classList.add('tab--flash')` 手動加 class；閃爍期間分頁狀態一變（例如自動儲存完成），React 重寫 `className`，就把它蓋掉，使用者看到的閃爍也會中斷。基底 30 次失敗 4 次，訊息相同。建議開小卡：把閃爍放進 React 的狀態或改用 Web Animations。
2. **`editor-preview.spec.ts:150` 量測競態**：側欄和編輯區分兩次量，中間視窗高度還在變（945／960）。基底 8 次裡這個檔案的第一條失敗 2 次（一次是這個訊息，一次是另一個高度斷言 117.5／118.5）。

兩條都會讓動效模式全套偶爾變紅（也影響 QC-126 的穩定性量測）。

## 清理

暫時基底 worktree 已刪；沒有留下伺服器、Electron 或自己的鎖。本 worktree 與分支待合併後清除。
