# QC-195 交付：作品卡片「已發草稿」標記不再遮住專案標籤的系列尾巴

## Plan

1. 重現：在卡片寬度由寬到最窄的情況下，量標籤（`.plabel`）、系列集數（`#n`）與草稿標記的 bounding box。
2. 找根因，修 CSS 讓標籤內部有明確的收縮順序。
3. 補 e2e 斷言，舊版必須紅、新版必須綠。
4. 前後對照圖、gate、交付。

## 根因

`.plabel` 是 inline-flex 的小膠囊，內含「專案名 › 系列名 #集數」。`.plabel__group` 是包住「› 系列名 #集數」的包裝元素，自己 `flex: none`，系列名與集數都在它裡面，所以：

- 標籤的 flex-shrink 只能縮專案名，而系列名、`›`、`#n` 一律不縮。
- 標籤在 `.wcard__sub` 這個 flex 行裡與草稿標記並排。行放不下時，標籤的盒子被壓到比內容窄，但內容沒有 `overflow` 裁切，`#n` 溢出膠囊、畫在草稿標記底下，看起來像「被遮住」。
- 舊測試只量膠囊自己的盒子（不含溢出部分），所以量不到。

## 修法

- `.plabel__group` 改 `display: contents`，讓專案名、系列名、`›`、`#n` 成為 `.plabel` 的直接 flex 項目；`.plabel` 加 `overflow: hidden`，任何情況都不會畫出膠囊外。
- 收縮順序：專案名先縮（`flex: 0 100 auto`，最小 2.6em，省略號）；系列名其次（`flex: 0 1 auto`，`min-width: 0`，省略號）；`›` 與 `#n` 不縮（`flex: none`）。例：「秋哥… › #2」，最窄時才連系列名一起省略。完整專案與系列仍在 tooltip。
- 草稿標記保持完整字樣；卡片寬 ≤ 184px 且旁邊的標籤帶系列時，標記退成只有圖示（`.dr-chip__text` 隱藏），tooltip 與 aria-label 不變。沒有系列的標籤縮到「點＋省略號」即可，標記字樣仍放得下。
- `DraftChip` 把字樣包成 `.dr-chip__text`；`GroupSuffix` 的集數加 `plabel__ep` class。
- 檔案：`LibraryProjects.tsx`、`draft/DraftChip.tsx`、`project-groups.css`、`styles.css`。

## 測試

- 新增 `e2e/specs/library-draft-overlap.spec.ts`：4 種寬度（wide 1600 淺色、dark-wide、narrow 1000、min 790）× 網格與清單檢視；6 件作品用假發布服務：Agent 指派的帶系列標籤、使用者系列、一般專案、已送草稿、草稿失敗。斷言：標籤、`#n`、`›` 都在標籤盒內；標籤與草稿標記的 bounding box 不相交；標記寬 ≥ 40（含字）或 ≥ 16（僅圖示）；4 張卡片同時有標籤與標記。
- 舊版建置跑同一支 spec：4 個變體有 3 個失敗（`#n` 溢出到標記之下）；新版 4/4 通過。
- 相關既有 spec（project-groups、library-draft-chip、library-ia、wechat-draft）normal 與 motion 皆 12/12 通過。

## 前後對照

`docs/evidence/qc195-shots/{wide,dark-wide,narrow,min}-{grid,list}.webp`，左 before、右 after。

## 參考庫

已查。關鍵字：`chip`、`tag`、`truncate`、`data-display`、`feedback`；參考庫 commit 02d0377；本次為既有元件的收縮規則修正，無適用的新卡片。

## NOT_VERIFIED

- 打包版 App（只在開發建置的 e2e 上驗證）。
- 使用者截圖中的真實資料（秋哥助手…）只用同形狀的假資料重現。

## Gate 摘要

見提交訊息下方／交付訊息。
`pnpm gate`（worktree 根目錄，exit 0）：

- typecheck ok；lint ok；format ok
- unit：1846 passed / 0 failed / 1846 total（12 個套件）
- e2e normal：235 passed / 0 failed / 11 skipped / 246 total
- e2e motion：235 passed / 0 failed / 11 skipped / 246 total（與 normal 總數相同）
- e2e v1：173 passed / 0 failed / 10 skipped / 183 total
- 負載：e2e 開始 13.13，結束 18.58（機器上有其他會話同時跑；各步驟皆綠，無重跑）。
