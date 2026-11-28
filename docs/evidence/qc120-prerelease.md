# QC-120 發版前檢查（QC-117／118／119）

- 日期：2026-11-28
- 執行：qc-test
- 受測版本：origin/main `3d41893`（內容與 `5aa82fb` 相同，只多了看板提交）
- 範圍：
  - QC-117：在編輯器裡雙擊圖片看大圖。
  - QC-118：分組名稱原地改名，段首右鍵選單。
  - QC-119：Agent 只寫入、沒有回報時不標「沒有回報」。
- 資料庫：這三項都沒有遷移，schema 仍是 0024。
- 環境：
  - worktree `/Users/feature/code/qiu-creator-qc120`。
  - 臨時的 `CREATORHUB_HOME`，沒有碰真實的 `~/CreatorHub`、本機安裝或第三方 API。
  - e2e 只透過 desktop fixture 在背景跑，不搶前景。

## 結論

**可以發版。**

- 所有閘門都通過，單元測試沒有失敗。
- e2e 兩種模式都是 0 failed。
- 三項的重點抽查都符合任務描述。
- 沒有發現阻擋發版的缺陷。

安裝包的冒煙測試不在本任務範圍，由 qc-release 升級本機時處理，這裡標 `NOT_VERIFIED`。

## 閘門（負載 2.59 → 6.44）

| 項目 | 結果 |
| --- | --- |
| `pnpm lint`（根目錄 `eslint .`，含 e2e） | exit 0 |
| `pnpm -r typecheck` | exit 0 |
| `tsc -p e2e/tsconfig.json --noEmit` | exit 0 |
| `pnpm format:check` | exit 0 |

## 單元測試（一次跑一個套件）

| 套件 | 測試檔 | 測試 |
| --- | --- | --- |
| @qiu-creator/mac | 62/62 | 537 passed / 0 failed / 537 total |
| @qiu-creator/mac-server | 49/49 | 610 passed / 0 failed / 610 total |
| @qiu-creator/agent-sdk | 9/9 | 57 passed / 0 failed / 57 total |
| @qiu-creator/api-client | 2/2 | 22 passed / 0 failed / 22 total |
| @qiu-creator/contracts | 4/4 | 26 passed / 0 failed / 26 total |
| @qiu-creator/design-tokens | 1/1 | 6 passed / 0 failed / 6 total |
| @qiu-creator/domain | 5/5 | 58 passed / 0 failed / 58 total |
| @qiu-creator/i18n | 3/3 | 30 passed / 0 failed / 30 total |
| @qiu-creator/installer | 2/2 | 42 passed / 0 failed / 42 total |
| @qiu-creator/markdown-editor-web | 6/6 | 62 passed / 0 failed / 62 total |
| @qiu-creator/platform-preview | 4/4 | 27 passed / 0 failed / 27 total |
| **合計** | | **1477 passed / 0 failed / 1477 total** |

根目錄的 `qiu-creator` 包裝腳本只是 `pnpm -r test`，所以沒有另外跑。上表已經逐一跑完每個套件。

## e2e 全套（先建置 `@qiu-creator/mac`，exit 0）

| 模式 | 時間 | 負載（開始 → 結束） | 結果 |
| --- | --- | --- | --- |
| 一般 | 05:06:56–05:11:21 | 6.41 → 3.21 | 72 passed / 0 failed / 10 skipped / 82 total |
| `QC_E2E_MOTION=on` | 05:11:21–05:17:00 | 3.21 → 2.38 | 73 passed / 0 failed / 9 skipped / 82 total |

跳過的都是只在某一種動畫模式才跑的測試，兩種模式互補。負載全程低於 15，結果有效。

## 重點抽查

截圖用各 spec 原本的截圖開關另外跑一次：`QC117_SHOTS`、`QC114_SHOTS`、`QC097_SHOTS`。這次跑了 `image-lightbox`、`project-groups`、`agent-live` 三個 spec，6 passed / 0 failed，負載 1.93。

### QC-117：在編輯器裡雙擊看大圖

![貼圖頁雙擊第 2 張開大圖](qc120/qc120-01-qc117-post-lightbox.png)

e2e `image-lightbox.spec.ts` 驗證了下面這些行為，兩個 spec 都通過：

- 貼圖頁：
  - 單擊只選中。
  - 雙擊開大圖，從第 2 張開啟時顯示「2 / 4」。
  - 選中後按空白鍵也能開。
  - ← → 切換。
  - Esc 關閉後，焦點回到最後看的那張卡片。
  - 雙擊「設為封面」或「移除」不會開大圖。
  - ⌥→ 和 ⌫ 照舊用來排序和移除。
- 文章正文：雙擊圖片開大圖，← → 在正文圖片之間切換，Esc 關閉。

截圖是貼圖頁雙擊第 2 張的畫面：標題「第 2 張」、尺寸 610 × 800、「2 / 4」，左右兩邊有切換箭頭。

### QC-118：分組原地改名，段首右鍵選單

![雙擊分組名稱原地改名](qc120/qc120-02-qc118-inline-rename.png)

![在分組段首按右鍵，打開和「⋯」同一份選單](qc120/qc120-03-qc118-header-context-menu.png)

e2e `project-groups.spec.ts:444` 驗證了下面這些行為，測試通過：

- 雙擊名稱原地改名：↩ 儲存，Esc 取消，點外面也會儲存。
- 重名或名稱太長時，說明原因，不會寫入。
- 改名時別處改過名稱：提示衝突，不覆蓋。
- 在段首按右鍵，打開和「⋯」同一份選單，選單第一項是「重新命名」。
- 未分組：雙擊不會改名，右鍵沒有選單。
- 列表檢視也一樣可用。

第二張截圖是在「器材」段首按右鍵的畫面，選單項目依序是：

- 重新命名
- 當作系列（依集數排序）
- 上移
- 下移
- 折疊其他分組
- 刪除分組…

「未分組」的段首沒有「⋯」。

### QC-119：Agent 只寫入、沒有回報時不標「沒有回報」

![只寫入 3 分鐘前的卡片沒有標示；有回報過 working 的卡片才顯示沒有回報](qc120/qc120-04-qc119-operation-only-idle.png)

畫面上的時間差是測試直接注入的，沒有真的等。

截圖裡的兩張卡片：

- 「雨天在家的 10 個小練習」：Codex 3 分鐘前寫入過，但從沒回報，卡片上沒有任何標示（閒置）。
- 「秋冬通勤穿搭 5 套」：Claude Code 回報過 working，TTL 已經過了，卡片顯示「3 分鐘沒有回報」，虛線框。

服務端規則用假時鐘的單元測試證明，另外單獨跑過一次：

- `services/mac-server/test/agent-activity.test.ts`：19 passed / 0 failed / 19 total。其中跟 QC-119 有關的：
  - 只有寫入時：從最後一次寫入算起 60 秒內是工作中，之後轉閒置，整個過程沒有 `stale` 事件。期間再寫入一次，60 秒會重新算。
  - 回報 working 之後，在 TTL 內又寫入：TTL 過了才轉 `stale`。
  - working 回報過期之後才寫入：當成只有寫入處理，先工作中，再閒置。
  - 很長的 working 回報過期後，至少維持 8 分鐘的 `stale`。
- `packages/agent-sdk/test/mcp-agent-status.test.ts`：3 passed / 0 failed / 3 total。MCP 說明和 `agent_status_report` 的描述都有提醒做完要回報 `done`，並附一行結果。
- `apps/mac/test/agent-live.test.ts`：9 passed / 0 failed / 9 total。不經服務端時，畫面也照同一條規則判斷（用 `reported` 旗標）。

## 未驗證（NOT_VERIFIED）

- 安裝包（electron-builder 產物）的冒煙測試與 launchd 升級：屬於 qc-release。
- 真實的 Agent（Claude Code、Codex）連到本機服務，等 60 秒以上的實機觀察：用假時鐘和注入的時間代替。

## 收尾

- 測試用的 Electron 和臨時 `CREATORHUB_HOME` 由 fixture 和腳本自動清掉。
- 鎖檔 `qc-fullsuite.lock`、`qc-e2e.lock` 都已釋放。
