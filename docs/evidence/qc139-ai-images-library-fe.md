# QC-139（前端）AI 生成的圖片一律存進素材庫：驗收記錄

- 日期：2026-11-29
- 分支：`qc139-ai-images-library`，worktree `/Users/feature/code/qiu-creator-qc139-fe`，從 origin/main `b980008` 開出（已含後端 d6c33f6 和 QC-138 後端 4305b9d），只提交、未推送。
- 資料：
  - 測試和 e2e 一律用臨時 `CREATORHUB_HOME`，圖片模型用本機假的 New API 轉送服務，沒有任何真實的第三方請求。
  - 沒有碰 `~/CreatorHub`、7420 或已安裝的服務。

## Plan

1. 資料層（`ai-images.ts`、`preview-cover.ts`）改成後端 QC-139 的語意：
   - 圖片 job 一完成就在素材庫裡，候選圖帶 `asset_id`；
   - 「丟棄」是移到回收站，可以還原；
   - 從畫面拿掉 job 或關掉選封面，不再刪任何圖；
   - 透過 `works.generatedImages` 讀回這件作品以前生成的圖。
2. AI 圖片面板：
   - 完成後顯示「n 張已存進素材庫」；
   - 「移到回收站」後原位顯示「還原」；
   - 「這件作品生成過的圖」在切換頁面後還在，也可以直接插入或設為封面；
   - 拿掉「有候選未保留」的標記和關閉時的詢問。
3. 選封面加上「這件作品生成過的封面」：依平台、比例篩選，點一張再按「設為封面」換上。
4. 素材庫：
   - 圖塊左上角標「AI」；
   - 工具列加「AI 生成」篩選；
   - 資訊卡加「AI 生成資訊」（模型、用途與比例、平台、作品、生成時間、提示詞）。
5. 三語文案、單元測試、e2e、截圖和這份記錄。

## 範圍與做法

| 項目 | 做法 | 檔案 |
| --- | --- | --- |
| 圖片狀態 | 每張圖有四種狀態：<br>- `new`：已在素材庫，還沒放進作品；<br>- `kept`：已插入或設為封面；<br>- `discarded`：在回收站；<br>- `expired`：已永久刪除，或是 QC-139 以前過期的候選圖。<br>`assetId` 取自候選圖的 `asset_id`；舊服務沒有這個欄位時是 null。 | `apps/mac/src/renderer/ai-images.ts` |
| 移到回收站與還原 | `discard()` 呼叫 `DELETE …/candidates/:index`，素材移到回收站；失敗時畫面退回原狀並提示。`restore()` 用 `assets.restore(assetId)` 還原。 | 同上 |
| 拿掉 job 不刪圖 | `remove()` 只停掉還在跑的 job，不再丟棄候選圖。<br>`pendingCandidates` 已刪除；分頁和編輯器不再因圖片顯示「有候選未保留」，關閉時也不再詢問（文字改寫的候選照舊會問）。 | `ai-images.ts`、`EditorPage.tsx` |
| 生成過的圖 | `loadPast()` 讀 `works.generatedImages(id, { purpose: 'image' })`，每一個 AI job 變成一組 `past`，圖片照原本的順序。已在畫面上的 job 不重複列出。插入和設為封面仍走 `keep(job_id, candidate_index)`：會帶 revision，衝突回 409，可以復原。 | `ai-images.ts`（`pastJobs`）、`AiImageTab.tsx` |
| AI 圖片面板 | 「生成記錄」下方一行狀態「n 張已存進素材庫」。每格的 × 改成垃圾桶圖示，名稱是「移到回收站」；移走的那格原位顯示「已移到回收站」和「還原」。另外有「這件作品生成過的圖」一區，底部說明圖片都在素材庫、回收站可以還原。 | `AiImageTab.tsx`、`styles.css` |
| 文中配圖佔位 | 「保留」改名「插入正文」，「捨棄」改名「移到回收站」，旁邊註明「n 張已存進素材庫」。 | `InlineAi.tsx` |
| 選封面 | 生成完成後顯示「4 張已存進素材庫」。關閉時不再丟棄候選圖（`discardAll` 改為 `clear()`）。<br>每次打開都讀一次 `generatedImages(purpose: 'cover')`，列在「這件作品生成過的封面」：<br>- 平台篩選預設是目前的平台；這個平台沒有生成過的封面時預設「全部」，作品封面另列一項；<br>- 有兩種以上比例才顯示比例篩選；<br>- 目前這次生成的圖不重複列出，目前用的封面加淡框。<br>點一張再按「設為封面」，直接寫入這個平台的 `cover.asset_id`。 | `preview-cover.ts`（`filterPast`、`pastChoices`、`loadPast`）、`PreviewPanel.tsx`（`PastCovers`）、`preview.css` |
| 素材庫 | 有 `ai_source` 的圖塊左上角標「AI」（文字加圖示，不只靠顏色）。工具列的「AI 生成」切換鈕送出 `ai_generated=true`，「清除篩選」會一併清掉。 | `AssetsPage.tsx`、`styles.css` |
| 資訊卡 | 「AI 生成資訊」：模型、用途（插圖／封面）與比例、平台（只有封面才有；作品封面另外標示）、作品（讀取標題，點一下打開；作品不在了就寫「作品已刪除」）、生成時間、提示詞（保留換行）。 | `AssetViewer.tsx`（`AiSourceInfo`）、`asset-viewer.css` |
| 三語 | `ai.imageSaved`（英文分單複數）、`imageTrash`、`imageTrashed`、`imageRestore`、`imageInsert`、`pastImages`、`pastCovers`、`pastCoversEmpty`、`pastCoversFailed`、`pastPlatform`、`pastRatio`、`pastAll`、`pastWorkCover`，以及 `assets.aiGenerated`、`aiBadge`、`aiSource`、`aiModel`、`aiPrompt`、`aiWork`、`aiWorkGone`、`aiPlatform`、`aiPurpose`、`aiPurposeImage`、`aiPurposeCover`、`aiWorkCover`、`aiGeneratedAt`。<br>另外改了兩句文案：`ai.keptImage` 改成「已插入正文…」，`ai.candidateExpired` 改成「這張圖已不在素材庫」。 | `packages/i18n/src/catalog/ai.ts`、`assets.ts` |

互動行為都用 UI SDK：篩選用 RadioGroup／Radio，方向鍵移動，只有一個 tab 停點。其餘沿用既有的 Dialog 和 Sheet。沒有做 agent-ready。

選封面原本的「從圖片選」格子也有 `data-current`，這次一起套上「目前封面」的淡框樣式。

## 設計參考庫

- 參考庫 commit：`c8e0f02`（動工前重新查過）。
- 關鍵詞：`生成記錄`、`AI 生成`、`生成的圖`、`generated image`、`素材庫`、`回收站`、`provenance`、`來源標記`、`history`、`gallery`、`Eagle`、`素材`、`asset`；標籤 `data-display`。
- 採用的卡片：
  - `/Users/feature/code/qiuge-design/cases/katya-icon-portfolio-appearance-detail/case.md`：先在網格裡看整體，細節放在旁邊的說明欄。素材庫維持網格，AI 來源放在資訊卡，不擠進圖塊。
  - `/Users/feature/code/qiuge-design/cases/kubai-zahra-ui-components/case.md`：狀態要有文字，不只靠顏色。所以 AI 標記用「AI」文字加圖示，「已移到回收站」也寫成文字。
  - `/Users/feature/code/qiuge-design/cases/kubai-999-016-toast-vs-notification/case.md`（沿用 QC-137）：「已存進素材庫」「已移到回收站／還原」都留在原位，不用短暫的提示訊息。
  - `/Users/feature/code/qiuge-design/cases/kubai-999-022-empty-states/case.md`：篩選後沒有結果時，寫出是哪個條件沒有封面。
- 查過但不適用：`kubai-icons-generation-workflow`（講的是生成工作流，不是素材管理）、`eagle-visual-preference-evidence-loop`（concept，講設計偏好）。

## 驗證

在 worktree 根目錄執行；全套 e2e 照 role-sessions 規則：開跑時負載低於 15，並持有 `qc-fullsuite.lock`。

| 項目 | 結果 | 負載 |
| --- | --- | --- |
| `pnpm typecheck` | passed（全部套件加 `e2e/tsconfig.json`） | 約 4 |
| `pnpm lint`（根目錄 `eslint .`，含 `e2e/`） | passed，0 個問題 | 約 4 |
| `pnpm test`（12 個套件，一次一個） | 1609 passed／0 failed／1609 total | 3.7 → 8.6 |
| 全套 e2e 一般模式（`pnpm test:e2e`） | 94 passed／0 failed／10 skipped／104 total，5.1 分鐘 | 開跑 8.6，結束 4.5 |
| 全套 e2e `QC_E2E_MOTION=on` | 95 passed／0 failed／9 skipped／104 total，6.7 分鐘 | 開跑 4.5，結束 3.4 |

- skipped 是既有的、依模式跳過的測試，不是這次新增的。
- 單元測試（`apps/mac/test/ai-images.test.ts`、`preview-ai.test.ts`，接真的測試服務和假的轉送服務）：
  - 新增「關閉再打開後讀回生成過的圖，並且還能插入或設為封面」；
  - 移到回收站後可以還原；
  - 拿掉 job 不會刪圖；
  - 關掉選封面後，封面留在素材庫，下次打開會列出來；
  - `filterPast`／`pastChoices` 的篩選。
- e2e：
  - 新增 `e2e/specs/ai-images-library.spec.ts`：選封面回看與篩選、素材庫 AI 標記與篩選、資訊卡與打開作品；
  - 更新 `ai-image-editor.spec.ts`：插入正文、已存進素材庫、移到回收站與還原、關閉不再詢問、重開後看得到 5 張生成過的圖並可以插入；
  - 更新 `ai-candidate-layout.spec.ts`：「捨棄」改成「移到回收站」。

## 截圖（`docs/evidence/qc139-shots/`）

| 檔案 | 內容 |
| --- | --- |
| `qc139-01-covers-saved.png` | 選封面：生成 4 張後「4 張已存進素材庫」 |
| `qc139-02-past-covers.png` | 再開選封面：這件作品生成過的封面，依平台篩選，選中一張 |
| `qc139-03-library-ai.png` | 素材庫：「AI 生成」篩選與 AI 標記 |
| `qc139-04-info-card.png` | 資訊卡：AI 生成資訊 |
| `qc070-6-image-candidate.png` | 文中配圖：「2 張已存進素材庫」、移到回收站、插入正文 |
| `qc070-9b-image-trashed.png` | AI 圖片面板：「2 張已存進素材庫」，一張已移到回收站，可還原 |
| `qc070-9c-past-images.png` | 關閉再打開作品：這件作品生成過的圖 |

## NOT_VERIFIED

- 真實的圖片模型：只用假的 New API 驗過。
- 大量 AI 圖片（例如上百張）時，面板和選封面的版面與讀取速度。「生成過的圖」最多讀 100 筆（後端預設），沒有做分頁。
- 舊版服務（沒有 `asset_id`）：程式有退路（移到回收站後不能原位還原，選封面時仍走 keep），但沒有用舊版服務實測。
