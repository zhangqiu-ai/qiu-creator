# QC-151 「全文」指令的結果另外顯示、可複製（前端）

- 會話：qc-frontend；分支 `qc151-fulltext`（從 origin/main 968ecab 開）；worktree `/Users/feature/code/qiu-creator-qc151`
- 依據：[決策記錄](../decisions.md) 2026-11-29「全文指令」；`.tasks/IN_PROGRESS.md` QC-151

## Plan

1. 先查 AI 路由能不能只產出、不寫入。
2. 新增 `FullTextSession`：跑「全文」指令、追蹤 job，結果留在面板，不呼叫採用。
3. AI 面板「改寫」分頁：選了「全文」指令時走新流程；結果區可複製、重新生成、移除。
4. 結果的保存期限：提出方案並照推薦做。
5. 三種語言文案、DESIGN.md、單元測試與 e2e、截圖、兩種模式的全套 e2e。

## 路由檢查（範圍第 4 點）

`POST /api/v1/works/:id/ai/rewrite` 只排入一個改寫候選，路由說明寫明「Nothing is written until accepted」。寫入正文是另一個呼叫（`POST /api/v1/works/:id/ai/jobs/:jobId/accept`，App 端 `WorkSession.acceptAi`）。所以只要前端不呼叫採用，就是「只產出、不寫入」：**不需要後端補路由，也沒有改 `/api/v1`，MCP 不受影響。**

## 做了什麼

- **只產出（`ai-fulltext.ts`）**：`FullTextSession` 先儲存畫面上的草稿（讓指令讀到看得到的內容），再用同一條改寫路由、不帶選取範圍；job 完成後把結果文字收進清單，**從不呼叫採用**，所以不寫入正文、不產生 revision、不進版本歷史。失敗可重試；沒有金鑰或沒同意時顯示「前往設定」。
- **AI 面板（`AiPanel.tsx`、`FullTextResults.tsx`）**
  - 選了「全文」指令：選取那行改成「全文指令：讀整篇文章，結果顯示在下方，不改正文」，空狀態寫「結果會顯示在這裡，可以複製，不會改動正文」，按鈕是「依全文生成」。
  - 「全文結果」區在「改寫」分頁底部，最新的在最上面。每張卡片有：指令名稱、語言與模型標籤、字數與時間（跟介面語言），以及模型寫的 Markdown 原文（可選取）。
  - 卡片按鈕：
    - 「複製」：按鈕原地變「已複製」約 2 秒，並朗讀。
    - 「重新生成」：同一指令和補充指令再跑一次，舊結果留著。
    - 「×」移除：焦點移到下一張的「複製」；全部移除後區塊消失。
    - 三個按鈕是 UI SDK `Toolbar`：一個 Tab 停點、←→ 移動。
- **選取範圍的改寫不變**：潤色、縮寫等照 2026-11-28 決定直接寫入，有「已寫入正文」與復原。沒選文字時按「改寫全文」（內建方式）也照舊寫入；只有 Prompt 庫裡場景是「全文」的指令改走新流程。
- **選擇：複製 Markdown 原文。** 理由是結果本來就是 Markdown（清單、粗體），貼回本 App 或其他 Markdown 編輯器不會丟結構；畫面顯示的也正是這份原文，看到什麼就複製什麼。純文字會丟掉清單和強調，所以沒選。
- 文案三種語言；`pickerFullNote` 同步改成「讀整篇文章、結果另外顯示」。

## 結果保存期限（範圍第 3 點）：方案與採用

| 方案 | 做法 | 取捨 |
| --- | --- | --- |
| A. 跟著編輯器 | 換作品或關閉分頁就清掉 | 最簡單；誤關分頁就丟掉一次付費的 AI 結果 |
| **B. App 記憶體、按作品保存（採用）** | 每個作品最多留 5 個，切換或關閉作品再打開還在；退出 App 後清除；不寫磁碟 | 不會誤丟；不碰原稿與版本歷史，也不新增儲存格式 |
| C. 存到服務端 | 結果持久保存，可跨裝置 | 要新路由、資料表和 MCP 同步，等於新功能，超出這張卡 |

照推薦做 B。卡片標題旁寫「不寫入正文 · 關閉 App 後清除」，讓使用者知道期限。

## 設計參考（qiuge-design）

- 參考庫 commit：`5fcdcda`。
- 查詢：先看 `patterns/`（`rg -n '^(title|tags):' patterns`，命中 `waiting-feedback.md`），再依標籤 `ai-chat`，以及關鍵字 `複製`、`复制`、`copy`。
- 採用的卡片：
  - `/Users/feature/code/qiuge-design/cases/kubai-ai-writing-panel/case.md`（concept）
    - 借鑑：結果旁放字數與版本資訊；主要動作醒目，重試等次要動作用次要樣式。
    - 調整：這裡沒有「取代」，主要動作是「複製」（有邊框），「重新生成」「×」用 ghost 樣式。
  - `/Users/feature/code/qiuge-design/cases/hark-chat-persistent-data-cards/case.md`（product）
    - 借鑑：要回看的結果從流程裡分出來，成為持續存在的卡片，並標明來源和時間。
    - 調整：卡片標指令名稱、模型與時間；放在改寫流程之下，不打斷選取改寫的 diff。
  - `/Users/feature/code/qiuge-design/cases/kubai-999-016-toast-vs-notification/case.md`（concept）
    - 借鑑：複製這類純確認用 Status 回饋，短暫、無按鈕。
    - 調整：不另彈 Toast，按鈕原地變「已複製」約 2 秒，並用 UI SDK `announce` 朗讀。失敗是要處理的事，改用一般提示說明。
- 等待狀態沿用既有骨架（`waiting-feedback` 模式），沒有新做。

## 範圍內順手修的同根因問題

- `copyText` 的 IPC 原本在 e2e 也寫系統剪貼簿。
- 現在和 QC-136/145 的圖片複製一樣：e2e 改寫到 `qcE2e.clipboard`，並遵守 `clipboardFails`。改動在 `apps/mac/src/main/main.ts`。
- 正式執行時行為不變。這也讓 e2e 不會動到使用者的剪貼簿。

## 全套 e2e 找到的 QC-143 問題（另一個提交 76e2e1b）

- **現象**：第一次一般模式全套 e2e 在 `semantic-search.spec.ts` 失敗 1 條。從「找相似」往回按 ⌘[ 時，「前進」偶爾消失。這張卡沒有改到這裡，問題在 QC-143 的程式。
- **原因**：
  - 找相似要先 `assets.get` 讀參考圖。快速連按兩次 ⌘[ 時，第一步還在讀的參考圖會晚一點回來。
  - 它回來後又進入找相似，被當成一次新的瀏覽記到歷史，把前進那一截切掉了。
- **修正**：
  - `AssetsPage.tsx` 用 `similarSeq` 給每次進出找相似編號，晚回來的舊結果直接丟掉。
  - `App.tsx` 的 `travel` 對素材、找相似和素材頁都用 `arrive(target)`，到達目標前不記歷史。
- **回歸測試**：在 `semantic-search.spec.ts` 加一步「連按兩次 ⌘[：還在載入的參考圖不會蓋掉後面那一步，前進仍在」。
  - 修正後重跑 4 次，24/24 passed。
  - 拿掉修正，這一步 4 次失敗 2 次。
- 這是獨立的提交，可以單獨保留或拿掉。後端 QC-150 也改了同一個 spec 的一行，合併時可能有小衝突。

## 驗收

| 項目 | 結果 |
| --- | --- |
| `pnpm typecheck` | passed |
| `pnpm lint`（根目錄 `eslint .`，含 e2e） | passed，0 problems |
| `pnpm test` | 12 個套件，1701 passed / 0 failed / 1701 total |
| 全套 e2e（一般） | 見下方，每一輪 |
| 全套 e2e（`QC_E2E_MOTION=on`） | 見下方，每一輪 |

每一輪全套的結果：

| 輪次 | 一般 | `QC_E2E_MOTION=on` |
| --- | --- | --- |
| 第一輪（沒有 QC-143 修正） | 117 passed / 1 failed / 10 skipped：`semantic-search.spec.ts` 前進消失，見上一節 | 119 passed / 0 failed / 9 skipped |
| 第二輪（含 QC-143 修正，76e2e1b） | 118 passed / 0 failed / 10 skipped | 118 passed / **1 failed** / 9 skipped |

- 第二輪動效模式失敗的是 `wechat-layout.spec.ts:153` 主題選單：選單打開後按 ↓ ↩，主題仍是「素箋」。
  - 這張卡沒有改到公眾號排版。
  - QC-150 前端的分支也遇到同一步失敗。
  - 總監已拆成 QC-154，交給 qc-bugfix 修。
  - 照總監指示沒有再重跑。等 QC-154 合併後，再補跑一次動效模式全套。
- 單元測試是在 76e2e1b 之後跑的（第二輪）。

### 新增或調整的測試

- `apps/mac/test/ai-fulltext.test.ts`（6 條，接真的 mac-server 與假 AI 提供者）：
  - 結果另外顯示，正文、`current_revision_id`、歷史筆數都不變，指令讀到整篇；
  - 先存草稿再生成；
  - 重新生成時新的在上、舊的留著，最多 5 個，並沿用補充指令；
  - 離開再打開同一作品結果還在，別的作品沒有，移除後消失；
  - 失敗後重試；
  - 沒金鑰時提示，不發請求。
- `e2e/specs/fulltext-results.spec.ts`（3 條）：
  - 主流程：說明文案 → 生成 → 正文與版本不變 → 字數與時間格式 → 複製到 e2e 剪貼簿並顯示「已複製」 → 重新生成 → 工具列 ←→ → 關閉作品、開別的、再打開同一作品，結果還在並可複製 → 移除時焦點移到下一張 → 區塊消失；
  - 複製失敗的提示；選了「潤色」照舊直接寫入，全文結果仍在；
  - 深色截圖。
- `e2e/specs/selection-toolbar.spec.ts`：QC-140 那條改成新文案與「依全文生成」。

### 截圖（`docs/evidence/qc151-shots/`）

- `qc151-chosen.png`：選了全文指令，還沒有結果。
- `qc151-result.png`：生成後的結果卡片，正文沒變。
- `qc151-copied.png`：按「複製」後原地顯示「已複製」。
- `qc151-result-dark.png`：深色模式。

## NOT_VERIFIED

- 真實模型的輸出（e2e 與單元測試都用假提供者，沒有真實 AI 呼叫）。
- 英文與簡體中文介面的版面截圖（文案已加，未截圖）。
- 實機系統剪貼簿貼到其他 App 的結果（e2e 用替身剪貼簿；正式路徑仍是 Electron `clipboard.writeText`，沒有改）。
