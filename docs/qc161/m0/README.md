## 階段：M0 — 功能盤點與基線（QC-161）

> **歷史文件（QC-161）。** 當時的紀錄，不再更新。現行資料見[文件索引](../../README.md)。

- 會話：qc-frontend；分支 `qc161-m0`（從 origin/main `8e78086` 開）；worktree `/Users/feature/code/qiu-creator-qc161-m0`。
- 依據：方案 [qiu-creator-UI-UX-optimization.md](../../qiu-creator-UI-UX-optimization.md) 3.2、20、22、23.3；[決策記錄](../../decisions.md) 2026-11-30。
- 和方案不同、以決策為準：AI 維持直接寫入、可以撤銷；不做 Windows；最小視窗維持 760。

### Plan

1. 讀方案相關章節與決策。
2. 分四塊對照程式碼盤點（四個唯讀子代理並行，結果逐項附檔案:行；我抽查過關鍵事實）：
   - 殼層、導覽、作品庫、設定；
   - 編輯器與右側邊欄；
   - 預覽與發布；
   - AI、Prompt、素材、匯入。
3. 依方案 3.1、6.1、9.1，把每一項對應到重構後的入口與遷移影響，寫成映射表。
4. 從程式碼查明方案 23.3 的事項，畫面部分用截圖佐證。
5. 用開發版 App 加臨時 `CREATORHUB_HOME` 和假 AI，自己寫示例內容，截兩種視窗大小的基線圖。
6. 只提交文件與截圖，不改產品程式。

### 目標與範圍

- 本階段完成的內容：
  - 功能映射表：[feature-map.md](feature-map.md)。
  - 23.3 核實：[verification.md](verification.md)。
  - 逐項盤點證據：[inventory/](inventory/)。
  - 基線截圖：[shots/](shots/)，以及可重跑的截圖腳本 [e2e/baseline/](../../../e2e/baseline/)。
- 不包含的內容：產品程式的任何改動；平台最新規則的對外查證；方案 21.4 的效能量測。

### 已修改模組

- 只新增 `docs/qc161/m0/` 下的文件與截圖，以及 `e2e/baseline/` 的截圖腳本。產品程式、測試、`.tasks` 都沒有動。
- 截圖腳本 `e2e/baseline/qc161-m0.spec.ts` 沿用 e2e 的 desktop fixture：App 在背景執行、用臨時資料目錄、用假 AI。它有自己的 Playwright 設定（e2e 全套的 testDir 是 `e2e/specs`），不在 e2e 全套裡；放在 `e2e/` 下是為了讓根目錄 lint 與型別檢查涵蓋它，不影響全套測試。重跑方式：

  ```sh
  pnpm --filter @qiu-creator/mac build
  npx playwright test --config=e2e/baseline/playwright.config.ts
  ```

### 功能保留與遷移

- 原入口 → 新入口：逐項見 [feature-map.md](feature-map.md)（A 左側導航、B 頂列與分頁、C 編輯器、D 右側邊欄、E 平台、F 其他頁面）。
- 遷移影響評為「高」、M1 原型要先定的項目：
  1. ⌘K 衝突：方案要全域搜尋，現在是選取工具條的 Prompt 快選。⌘N 目前只在作品庫有效。
  2. 「跟隨」（正文畫面跟著游標捲動）和欄位的「跟隨原稿」名稱太像。
  3. AI 從正文提取：方案 12.2 寫「先出候選」，和決策衝突，照決策維持直接寫入、可撤銷。
  4. 右側邊欄的「提案」分頁不在方案 9.1 的五種檢查器裡。
  5. 方案只畫了文章作品；貼圖、視頻作品的編輯器要另外畫。
  6. 預覽分頁要拆成適配模式和發布模式兩半，是改動最大的一塊。
- 未核實事項：
  - 平台上限全部是參考值。
  - 公眾號草稿箱的真實部署。
  - MDXEditor 工具列的溢出行為。
  - ⌘K 在沒有選取時由誰處理。
  - styles.css 裡 3 處寫死的 `#fff` 在深色下的觀感。
  - 輸入法組字的處理是否全面。
- 盤點時發現的文件或文案不一致（只記錄，不修）：
  1. 提案收件匣頁尾寫「Agent 只能提案，採用前不會改動原稿」，對有 `write` 權限的 Agent 不成立。
  2. MCP README 寫「No tool changes a work's text」，但 `work_update_body` 會改正文。
  3. 「跟隨」的說明寫「並高亮」，但高亮不受開關影響。
  4. 平台分頁的紅點不檢查摘要；公眾號貼圖的 20 張上限不會讓分頁亮紅點。
  5. 抖音封面比例有三處不一致：3:4、9:16，以及刷到時寫死的 3/4。
  6. 介面文案仍有「作者說法，NOT_VERIFIED」。
  7. `InlineAi.tsx` 檔頭註解還寫「nothing is written until 保留」，但實際是直接寫入。

### 視覺驗收（基線，重構前）

- 原型截圖：不適用（M0 只記錄現況）。
- 實際截圖：[shots/1440x900/](shots/1440x900/)、[shots/1024x768/](shots/1024x768/)，另有 760×768（最小寬度）兩張。
- 尺寸、主題、資料：
  - 淺色；V-09 是深色。
  - 示例內容是自己寫的「阳台种番茄的第一个夏天」等四件作品與兩個項目。
  - 平台欄位由假 AI 的固定回應填入。
- 截圖清單與 V-01～V-10 的對應見下方「截圖清單」；沒截到的列在各尺寸的 `failures.json`。

### 測試結果

| ID | 結果 | 環境／證據 | 說明 |
|---|---|---|---|
| M0-shots | 54 張已截，各尺寸缺 1 張（V10b） | `e2e/baseline/qc161-m0.spec.ts`，Electron 背景執行，臨時資料目錄，假 AI | 只截圖，不斷言產品行為 |
| 產品測試 | 未執行 | — | M0 不改產品程式。映射表列出的既有測試名稱都用 grep 對照過，沒有實際跑。 |

### 截圖清單（`shots/1440x900/` 與 `shots/1024x768/`，檔名相同）

| 檔名 | 畫面 | 對應方案 21.3 |
|---|---|---|
| `V01-editor-side-closed` | 文章編輯頁，右側邊欄收起 | V-01 創作模式 |
| `V02-editor-ai` | 同一作品，AI 分頁打開 | V-02 創作模式加 AI |
| `V03-publish-wechat-filled` | 預覽 › 公眾號 › 發布資料，假 AI 填入標題、摘要、標籤、封面 | V-03 適配模式 |
| `V04-publish-over-and-candidates` | 視頻號標題超出 16 字，並展開 AI 候選標題 | V-04 適配異常、候選 |
| `V05-apply-to-others` | 「套用標題到其他平台」確認單 | V-05 同步彈窗 |
| `V06a-preview-feed`、`V06b-preview-body-wechat-layout` | 刷到時；正文加公眾號排版列（現況沒有集中檢查清單） | V-06 發布模式 |
| `V07-min-760-editor`、`V07b-min-760-preview-drawer` | 760×768 的編輯頁，以及預覽抽屜（只在 1024 資料夾） | V-07 窄視窗 |
| `V08-left-collapsed-side-open` | 左側欄收成圖示列，右側預覽開著 | V-08 左側折疊、檢查器 |
| `V09a-dark-editor-preview`、`V09b-dark-library` | 深色：編輯頁加預覽；作品庫 | V-09 深色 |
| `V10a-library-empty`、`V10c-service-down` | 沒有任何作品的作品庫；本機服務斷線（即時更新中斷） | V-10 空態與失敗 |
| `P01-library` | 作品庫（4 件作品、2 個項目） | 主要頁面 |
| `P02-editor-source` | 原始碼模式 | 主要頁面 |
| `P03-editor-history`、`P04-editor-assets` | 右側邊欄的歷史、素材分頁 | 主要頁面 |
| `P05-preview-publish-xhs` | 預覽 › 小紅書 › 發布資料（沒有 AI 填入） | 主要頁面 |
| `P06`～`P12` | Agent 提案、素材庫、匯入任務、AI 工作台、Prompt、回收站、設定 | 主要頁面 |
| `P13-image-post`、`P14-video-work` | 貼圖作品、視頻作品的編輯頁 | 主要頁面 |

- 沒截到：`V10b-ai-failure`（AI 改寫失敗）。原因是腳本在「改寫全文」按鈕上逾時，按鈕的實際名稱或啟用條件沒有對上；兩種尺寸都缺，NOT_VERIFIED。AI 失敗的畫面規則見[盤點 02 §4](inventory/02-editor-side-tabs.md)。
- 截圖時的系統負載很高（1 分鐘負載 7～46）。截圖只看版面，不受影響。

### 風險與回退

- 風險：映射表是 M0 當下（`8e78086`）的狀態；之後合進來的功能要補列。
- 回退方式：刪掉 `docs/qc161/m0/` 與 `e2e/baseline/` 即可。
- 阻塞項：無。

### 結論

- 是否滿足本階段門禁：功能映射、現有問題、回歸樣例（映射表的「既有測試」欄）與基線截圖都已交付，未知項都有標註。
- 下一階段：M1 原型（PT-20261130-003，已核准）→ M2。
