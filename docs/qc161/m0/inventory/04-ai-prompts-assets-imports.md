# 獨立頁面與服務功能盤點（編輯器以外）

全部只讀盤點，沒有改動任何檔案。下文路徑以 repo 根目錄 `/Users/feature/code/qiu-creator-qc161-m0/` 為起點。前端 `apps/mac/src/renderer/` 簡寫為 `R/`，服務端 `services/mac-server/src/` 簡寫為 `S/`。

最需要先知道的幾點：
- **AI 工作台只做影片理解**：只能用 Gemini，結果存在 AI 任務紀錄裡，不會寫進作品。
- **URL 匯入**：有手動重試按鈕，也會自動重試最多 3 次。
- **素材庫**：沒有找到對既有圖片做 AI 修改的功能。
- **Agent 權限**：所有 AI 路由都只限 owner（主權杖），Agent 權杖不能叫用。

---

## 1. AI 工作台

| 現有入口 | 實際行為 | 資料欄位（API 路由或欄位） | 元件或路由（檔案路徑:行） | 既有測試 |
|---|---|---|---|---|
| 側欄「AI 工作台」 | 只有一種任務：影片理解。從素材庫選一支影片，選 Gemini 模型後分析。Claude、GPT 顯示「不支援影片」並停用；本地模型顯示「之後提供」並停用。不支援圖片理解 | 路由 `{page:'ai'}` | `R/Sidebar.tsx:74`、`R/App.tsx:69,873-886`、`R/AiWorkbenchPage.tsx:64,133-140,307-347` | `e2e/specs/ai-workbench.spec.ts`、`apps/mac/test/ai-workbench.test.ts` |
| 選影片對話框 | 列出素材庫影片（limit 100），可搜尋檔名；沒有影片時提供「前往素材庫」 | `GET /api/v1/assets?kind=video&q=` | `R/AiWorkbenchPage.tsx:792-885` | 同上 |
| 預估 | 選定影片後估算長度、大小、最高費用與本月已用金額。超過預設解析度的時長上限時自動勾選「低解析度」 | `POST /api/v1/assets/:id/ai/video-understanding/estimate`（`cached_job_id`、`estimate.max_cost_usd`、`budget`） | `R/ai-video.ts:217-295`；`S/routes/ai-video.ts:27` | `services/mac-server/test/ai-video.test.ts` |
| 沿用結果對話框 | 同一支影片已有結果時，可免費沿用，或選擇重新分析（會計費） | `cached_job_id` | `R/AiWorkbenchPage.tsx:887-936`、`R/ai-video.ts:309-326` | `ai-workbench.spec.ts` |
| 確認對話框 | 首次使用時要先同意 Gemini 告知，同意失敗就不送出。顯示費用明細和低解析度選項 | `POST /api/v1/ai/providers/gemini/consent`、`POST /api/v1/assets/:id/ai/video-understanding` | `R/AiWorkbenchPage.tsx:938-1092`、`R/ai-video.ts:341-390`；`S/routes/ai-video.ts:41` | `ai-video.test.ts`、`ai-workbench.test.ts` |
| 執行中 | 進度條與「取消」；靠 SSE `ai_job.*` 事件加每 3 秒輪詢追蹤 | `POST /api/v1/ai/jobs/:id/cancel` | `R/AiWorkbenchPage.tsx:1099-1122`、`R/ai-video.ts:392-449` | 同上 |
| 失敗 | 顯示原因與技術細節，有「重試」（已上傳的檔案會重用）和「查看上次結果」 | `POST /api/v1/ai/jobs/:id/retry` | `R/AiWorkbenchPage.tsx:391-428`、`R/ai-video.ts:452-473` | 同上 |
| 結果 | 依序顯示：摘要、標記「待核驗」、免責聲明、關鍵時刻（點擊後到素材檢視器從該秒播放）、封面建議（直接從串流取該秒的影格）、標題建議與簡介建議（都可複製） | `result.json`：`summary`、`key_moments`、`cover_suggestions`、`title_suggestions`、`description_suggestions`、`disclaimer` | `R/AiWorkbenchPage.tsx:437-588` | `ai-workbench.spec.ts` |
| 結果去向 | 結果只留在 AI 任務紀錄裡。在工作台發起時不帶 `work_id`，所以不會寫入任何作品。只有影片作品編輯器（QC-046）會帶 `work_id`，讓建議可以採用到該作品 | `ai_jobs`；`work_id` 為選填 | `R/ai-video.ts:159-164,362-367` | `apps/mac/test/video-work.test.ts` |
| 最近任務與用量 | 最近 20 個任務，可點開；本月用量依供應商分列，超出預算時提醒 | `GET /api/v1/ai/jobs?limit=20`、`GET /api/v1/ai/usage` | `R/AiWorkbenchPage.tsx:664-790`、`R/ai-video.ts:549-553` | `ai-workbench.test.ts` |

## 2. Prompt 頁

| 現有入口 | 實際行為 | 資料欄位（API 路由或欄位） | 元件或路由（檔案路徑:行） | 既有測試 |
|---|---|---|---|---|
| 側欄「Prompt」 | 清單分組：內建（唯讀）在前，自訂分組在中間，未分組在最後；可搜尋名稱、內容與分組 | `GET /api/v1/ai/prompts` | `R/Sidebar.tsx:74`、`R/App.tsx:865-872`、`R/PromptsPage.tsx:119`、`R/prompts-page.ts:96-121` | `e2e/specs/prompts-page.spec.ts`、`apps/mac/test/prompts-page.test.ts` |
| 新增與編輯 | 打字停 600 ms 後自動儲存。409 衝突時不覆蓋，讓使用者選保留哪一版 | `POST /api/v1/ai/prompts`、`PATCH /api/v1/ai/prompts/:id`（`base_revision`） | `R/PromptsPage.tsx:79,262-326`；`S/routes/ai-prompts.ts:100,198` | `services/mac-server/test/ai-prompts.test.ts` |
| 內建 prompt | 6 個內建（polish、expand、shorten、tone、title、cover），唯讀，只能「複製一份」 | `POST /api/v1/ai/prompts/:id/duplicate`；改內建會回 403 | `packages/contracts/src/ai-prompts.ts:138-145`；`S/ai/prompt-service.ts:598-606` | 同上 |
| 刪除 | 先跳確認對話框再刪除 | `DELETE /api/v1/ai/prompts/:id` | `R/PromptsPage.tsx:360-377,1019-1051` | `prompts-page.spec.ts` |
| 排序、匯出、匯入 | 可拖曳排序；可把全部自訂 prompt 匯出成 JSON，或從 JSON 匯入（上限 500 筆，重名會加「（副本）」） | `PUT …/prompts/order`、`GET …/export`、`POST …/import` | `R/PromptsPage.tsx:342,379-410,1080-1097`；`R/prompts-page.ts:196-213` | `prompts-page.test.ts` |
| 場景 | 四種：選取文字、全文、標題、配圖 | `scene: 'selection'\|'full'\|'title'\|'image'` | `packages/contracts/src/ai-prompts.ts:134`；`R/PromptsPage.tsx:83,877-894`；`packages/i18n/src/catalog/ai.ts:70-73` | `prompts-page.spec.ts` |
| 變數 | 五個變數由服務端展開，繁簡寫法都接受：`{選取}`、`{標題}`、`{全文}`、`{平台}`、`{語言}`。未知或沒有值的變數原樣保留。編輯器有插入變數的晶片 | `PROMPT_VARIABLES` | `packages/contracts/src/ai-prompts.ts:262-268`；`S/ai/prompt-service.ts:117-122`；`R/PromptsPage.tsx:779` | `prompts-page.test.ts`、`ai-prompts.test.ts` |
| 預覽 API | 服務端有預覽路由，但在前端沒找到呼叫處 | `POST /api/v1/ai/prompts/preview` | `S/routes/ai-prompts.ts:154` | NOT_VERIFIED（UI 是否使用） |
| 個別設定 | 每個 prompt 可設預設模型、輸出語言、分組，並顯示使用次數 | `model`、`language`、`group`、`use_count` | `R/PromptsPage.tsx:896-980` | `prompts-page.spec.ts` |
| AI 產生或改寫 prompt | 描述需求後由 AI 產生，結果直接寫進 prompt（帶 `base_revision`），可「撤銷」 | `POST /api/v1/ai/prompt-suggestions`（`result.json.type='prompt_suggestion'`） | `R/prompt-ai.ts:117-258`；`R/PromptsPage.tsx:835-867,1182-1215` | `apps/mac/test/prompt-ai.test.ts` |
| 歷史 | 列出每次 AI 改寫前的版本，可一鍵還原。資料來源是成功的 AI 任務，往回最多查 1000 筆 | `GET /api/v1/ai/jobs?status=succeeded`（`task.original`） | `R/PromptHistory.tsx:16`；`R/prompt-ai.ts:270-323` | `prompt-ai.test.ts` |

## 3. AI 服務設定與 Agent 權杖

| 現有入口 | 實際行為 | 資料欄位（API 路由或欄位） | 元件或路由（檔案路徑:行） | 既有測試 |
|---|---|---|---|---|
| 設定 › AI 服務 | 四個分頁：供應商、用途、用量、隱私 | 路由 `section:'ai'` | `R/AiServicesPage.tsx:37-58,111` | `e2e/specs/settings-v4.spec.ts`、`settings-ai-motion.spec.ts`、`apps/mac/test/ai-services.test.ts` |
| 供應商 | 四家：Gemini、Claude、GPT、New API；各有預設模型 | `AiProviderSchema`、`AI_DEFAULT_MODELS` | `packages/contracts/src/ai.ts:26-44` | `services/mac-server/test/ai.test.ts` |
| 金鑰 | 寫入 macOS Keychain（服務名 `com.qiu-creator.creatorhub.ai`，帳號欄位是供應商 id）。API 只寫不讀，也不存進 SQLite | `PUT/DELETE /api/v1/ai/providers/:p/key`；`key_configured` | `S/ai/secret-store.ts:3-7,33-52`；`R/AiServicesPage.tsx:646-856` | `ai.test.ts`、`ai-provider-test.test.ts` |
| 同意告知 | 有金鑰後要先同意告知才能送內容；可撤回同意。New API 的告知綁定 `credential_id`，換中轉站要重新同意 | `POST/DELETE …/:p/consent`；`notice.version`、`consent` | `R/AiServicesPage.tsx:500-560`；`packages/contracts/src/ai.ts:172-185` | `ai.test.ts`、`new-api.spec.ts` |
| 測試連線 | 回報延遲、模型數量與錯誤原因 | `POST …/:p/test`；`last_test` | `R/ai-settings.ts:330`；`S/routes/ai.ts:119` | `ai-provider-test.test.ts` |
| 模型清單 | 一般供應商用內建清單；New API 從中轉站抓清單（可重新整理），並依 id 分成聊天、圖片、未知三類 | `GET …/new-api/models`、`GET /api/v1/ai/models?kind=chat\|image` | `R/AiServicesPage.tsx:857-910`；`packages/contracts/src/ai-models.ts:110-155` | `ai-models.test.ts`、`ai-models-fallback.test.ts`、`model-picker.spec.ts` |
| 圖片模型 | 生圖只能走 New API（`/images/generations`），每次最多 4 張 | `AiImageRequestSchema.provider: 'new-api'` | `packages/contracts/src/ai-images.ts:7-12,45-49` | `ai-images.test.ts`、`ai-image-editor.spec.ts` |
| New API 中轉站 | Base URL 必須是 HTTPS、以 `/v1` 結尾、不能帶帳密、查詢字串或片段；不會跟隨重新導向 | `base_url`、`base_url_host` | `packages/contracts/src/ai.ts:194-271`、`ai-models.ts:105-106`；`docs/decisions.md:227-230` | `new-api.spec.ts` |
| 用途、用量、隱私分頁 | 用途：設定每類任務的預設供應商（影片只能 Gemini）。用量：月預算只提醒、不阻擋。隱私：列出內容送往哪裡 | `PUT /api/v1/ai/defaults`、`PATCH /api/v1/ai/settings`（`monthly_budget_usd`） | `R/AiServicesPage.tsx:912-1224`；`packages/contracts/src/ai.ts:636-650` | `settings-v4.spec.ts` |
| 設定 › Agent 與 MCP | 建立權杖，預設權限為 `read`＋`propose`；可改權限與限定專案、撤銷權杖、查看活動並復原 Agent 的寫入；可複製 MCP 設定。權杖格式為 `chk_…`，只存雜湊值 | `/api/v1/tokens`（POST、GET、PATCH、DELETE）、`/tokens/:id/activity` | `R/AgentsSettings.tsx:70,145-155,264-400,495-580,677-766`；`S/auth/token-service.ts:39-60` | `apps/mac/test/agents-ui.test.ts`、`services/mac-server/test/agents.test.ts` |

## 4. 素材庫

| 現有入口 | 實際行為 | 資料欄位（API 路由或欄位） | 元件或路由（檔案路徑:行） | 既有測試 |
|---|---|---|---|---|
| 側欄「素材庫」 | 範圍分全部、未引用、回收站；⌘ 點擊可多選，批次加標籤或刪除；可拖放上傳 | `GET /api/v1/assets`（`scope`、`kind`、`limit` ≤ 200）、`POST /api/v1/assets/batch` | `R/Sidebar.tsx:67`、`R/AssetsPage.tsx:170-177,718-722,2294-2570` | `e2e/specs/assets.spec.ts`、`services/mac-server/test/asset-library.test.ts` |
| 篩選列 | 篩選條件：AI 生成（全部、模型、用途、平台）、時間（匯入時間或拍攝時間）、更多篩選（有圖中文字、有備註、有標籤、被引用）、排序 | `ai_generated`、`ai_model`、`ai_purpose`、`ai_platform`、`created_*`、`taken_*`、`has_*`、`referenced`、`sort`、`facets` | `R/AssetFilters.tsx:171-340`、`R/asset-search.ts:1-60`；`packages/contracts/src/assets.ts:135-182` | `asset-search.spec.ts`、`apps/mac/test/asset-search.test.ts` |
| 文字搜尋 | 搜尋範圍：名稱、路徑、標籤、備註、AI prompt 和模型、引用作品的標題、相機、圖中文字、影片摘要、檔案內文。支援全形半形、大小寫、繁簡和拼音 | `q`；每筆結果附 `matches` | `packages/contracts/src/assets.ts:136-142`；`R/AssetsPage.tsx:1783-1890` | `services/mac-server/test/asset-search.test.ts`、`search-pinyin.test.ts`、`search-fold.test.ts` |
| 語意搜尋 | 搜尋結果下方另有「語意相近」一組。也有「找相似」（⌘⇧S）。要先在設定 › 素材搜尋同意並下載本機模型（siglip2，來源為 hf-mirror 或 Hugging Face） | `semantic_limit`；`GET /api/v1/assets/:id/similar`；`/api/v1/assets/semantic-model`（GET、download、pause、DELETE） | `R/AssetsPage.tsx:489-603,1893-2040`；`R/SemanticModel.tsx:21-25`；`R/SearchSettings.tsx:15-21`；`S/routes/semantic.ts:31-66`；`S/assets/semantic/model-manifest.ts:34-48` | `semantic-search.spec.ts`、`semantic-sources.spec.ts`、`apps/mac/test/semantic.test.ts`、`services/mac-server/test/semantic-search.test.ts` |
| 檢視器 | 欄位：名稱、標籤、替代文字、備註，自動儲存。另有影格條、縮放、在 Finder 顯示、複製 SHA-256、圖中文字（可重新辨識）、拍攝資訊 | `PATCH /api/v1/assets/:id`、`POST /api/v1/assets/:id/ocr`、`GET …/:id/works` | `R/AssetViewer.tsx:113,276-354,888-1110,1287-1360` | `asset-viewer.spec.ts`、`apps/mac/test/asset-viewer.test.ts` |
| 複製圖片 | 檢視器按鈕或 ⌘C 都可以；超過 64 MB 會拒絕 | IPC `copyImage` | `R/AssetViewer.tsx:288-299`；`R/image-copy.ts:110`；`apps/mac/src/main/main.ts:547` | `image-copy.spec.ts`、`apps/mac/test/image-copy.test.ts`、`copy-image.test.ts` |
| 大圖預覽 | 類似 Quick Look：可縮放、拖動平移、← → 切換、Esc 關閉 | — | `R/Lightbox.tsx:44-52`、`R/AssetsPage.tsx:1531` | `asset-lightbox.spec.ts`、`apps/mac/test/lightbox-math.test.ts` |
| AI 生成的圖片 | 編輯器裡生成的圖會直接進素材庫並記錄來源（`ai_source`）。卡片顯示「模型 · 用途 · 平台」，檢視器顯示 prompt 並可複製。捨棄的圖會移到回收站 | `ai_source`；`GET /api/v1/works/:id/generated-images` | `S/ai/image-tasks.ts:79-86,280,413`；`R/AssetsPage.tsx:1767-1777`；`R/AssetViewer.tsx:1105-1106,1198-1280` | `ai-images-library.spec.ts`、`services/mac-server/test/ai-images.test.ts` |
| 對既有圖片做 AI 修改 | 沒有找到這個功能，也沒有 images/edits 之類的路由。`mdx.imageEditor.editImage` 是 Markdown 編輯器的圖片屬性，跟 AI 無關 | — | `packages/i18n/src/catalog/editor.ts:57` | NOT_VERIFIED（未找到） |

## 5. 匯入任務

| 現有入口 | 實際行為 | 資料欄位（API 路由或欄位） | 元件或路由（檔案路徑:行） | 既有測試 |
|---|---|---|---|---|
| 側欄「匯入任務」（有徽章） | 合併顯示服務端的 URL 匯入任務和本次 App 的上傳；可依狀態篩選；收到 SSE `job.*` 事件時重新載入 | `GET /api/v1/jobs?limit=200` | `R/Sidebar.tsx:68,247-263`；`R/ImportsPage.tsx:45-120`；`R/import-jobs.ts:21-45` | `e2e/specs/audit-fixes.spec.ts`、`apps/mac/test/tasks.test.ts` |
| 選擇檔案、拖放、貼上 | 檔案由主程序分塊上傳（tus），中斷後可從上次確認的位置續傳；服務端保留未完成上傳 7 天 | `TUS_UPLOAD_PATH`、`POST /api/v1/assets/uploads` | `R/ImportsPage.tsx:105-107`；`apps/mac/src/main/uploads.ts:73-79,160`；`apps/mac/src/main/main.ts:355-372` | `apps/mac/test/uploads.test.ts`、`services/mac-server/test/uploads.test.ts` |
| 「貼上網址」 | 只接受 http 或 https；被拒的網址顯示「編輯網址」而不是重試 | `POST /api/v1/imports/urls`（`url`、`filename`、`work_id`、`role`） | `R/ImportsPage.tsx:369-390`；`packages/contracts/src/imports.ts:37-48`；`S/routes/imports.ts:39` | `services/mac-server/test/imports.test.ts` |
| 任務狀態 | 狀態有 `queued`、`running`、`succeeded`、`failed`、`cancelled`；方法有 `markdown`、`upload`、`url`、`folder`；另記錄 `retry_count`、`error_code` | `JobStatusSchema`、`ImportErrorCodeSchema` | `packages/contracts/src/entities.ts:160-171`、`imports.ts:23-34` | `jobs.test.ts` |
| 手動重試 | 列上有「重試」按鈕，已取消的上傳顯示「繼續」。只有 `failed` 的任務能重試，其他狀態回 409 `job_not_retryable` | `POST /api/v1/jobs/:id/retry` | `R/ImportsPage.tsx:82-100,272-275`；`S/imports/import-service.ts:180-200` | `imports.test.ts` |
| 自動重試 | 可重試的錯誤（網路錯誤、5xx、408、429、逾時）會自動再排隊，最多 3 次，間隔 2 s × 2^(n-1) | `background_jobs.max_attempts DEFAULT 3` | `S/jobs/job-queue.ts:56,74,241-247`；`S/imports/import-service.ts:259-291`；`S/db/migrations.ts:153`；`S/net/safe-download.ts:233-234` | `jobs.test.ts`、`imports.test.ts` |
| 冪等鍵 | 依 `Idempotency-Key` 標頭；鍵的範圍是「權杖＋端點」。Agent 權杖必須帶鍵，否則回 428；同一個鍵配不同內容回 422；重放時回傳任務的目前狀態 | 標頭 `idempotency-key`、`idempotent-replayed` | `packages/contracts/src/imports.ts:12-20`；`S/routes/imports.ts:38-72`；`S/idempotency/idempotency-service.ts:48,114-118` | `imports.test.ts` |
| SSRF 防護 | 詳見下方清單 | — | `S/net/ip-policy.ts`、`S/net/safe-download.ts` | `services/mac-server/test/ssrf.test.ts` |

**SSRF 防護的具體位置：**
- **封鎖網段**：私網、loopback、link-local（含 169.254.169.254）、CGNAT/Tailscale、多播、保留段，以及會內嵌 IPv4 的 IPv6 形式。見 `S/net/ip-policy.ts:10-47`。
- **IPv4-mapped 位址**：先解開成 IPv4 再檢查。見 `S/net/ip-policy.ts:53-80`。
- **建立任務前的快速檢查**：只允許 http/https、不能帶帳密、不能是私有 IP 字面值或 `localhost`。見 `S/net/safe-download.ts:116-140`。
- **DNS 檢查**：所有解析結果都必須是公網位址，然後把連線釘在已檢查的 IP 上，防止 DNS rebinding。見 `S/net/safe-download.ts:143-182,315-324`。
- **重新導向**：每一跳都重新驗證，最多 5 跳。見 `S/net/safe-download.ts:202,226`。
- **內容與時間限制**：Content-Type 白名單、大小上限、逾時。見 `S/net/safe-download.ts:239-273,350-362`。

## 6. 本機服務狀態

| 現有入口 | 實際行為 | 資料欄位（API 路由或欄位） | 元件或路由（檔案路徑:行） | 既有測試 |
|---|---|---|---|---|
| SSE 連線（主程序） | 整個 App 只有一條 SSE 訂閱，用 Last-Event-ID 續傳。斷線後進入 `reconnecting`，退避間隔依序為 0.5、1、2、5、10、30 秒。服務端每 15 秒送一次 ping | `/api/v1/events`；狀態有 `connecting`、`open`、`reconnecting` | `apps/mac/src/main/event-relay.ts:32,100-140`；`apps/mac/src/shared/bridge.ts:29`；`S/routes/events.ts:54-110` | `apps/mac/test/event-relay.test.ts`、`services/mac-server/test/events.test.ts` |
| 健康檢查 | 連線時、每 30 秒、以及 SSE 進入 `reconnecting` 時會立即呼叫 `/health` | `client.health()` | `R/App.tsx:80-101,309-320` | `sidebar.test.ts` |
| 側欄底部的狀態點 | 四種狀態：綠＝「一切正常」；紅＝「本機服務未回應」或「即時更新已中斷」；琥珀＝備份還原中。展開後顯示即時更新、Agent API、版本號 | `serviceSummary()` | `R/sidebar-prefs.ts:100-145`；`packages/i18n/src/catalog/shell.ts:36-44` | `e2e/specs/sidebar.spec.ts`、`apps/mac/test/sidebar.test.ts` |
| 連不上服務 | 整頁顯示錯誤卡，原因分三種：`service_down`、`unauthorized`、home 不存在；附服務位址和「重試」 | `ConnectResult.reason` | `R/App.tsx:1024-1050` | NOT_VERIFIED（沒找到專門的 spec） |
| 斷線後的頁面行為 | 重新連上後自動刷新資料；預覽面板在斷線時停用部分操作 | `useRefreshOn`、`useEventStatus` | `R/events.ts:62-90`；`R/EditorPage.tsx:588-602`；`R/PreviewPanel.tsx:538` | `editor-preview.spec.ts`（NOT_VERIFIED 是否涵蓋斷線） |
| 設定 › 本機服務 | 顯示：執行狀態、位址、即時更新狀態（已連線、重新連線中）。「開機自動啟動」只顯示「由 launchd 管理」，App 沒有開關。說明文字為「關閉視窗不會停止服務」 | — | `R/SettingsPage.tsx:104-111,320-370`；`packages/i18n/src/catalog/serviceSettings.ts:15,24-25`、`settingsPages.ts:16` | `settings-v4.spec.ts` |
| launchd 關係 | 服務由安裝器以 launchd 管理，與 App 分開執行（標籤 `com.qiu-creator.mac-server`，用 `launchctl bootstrap`／`bootout`）。服務預設只監聽 `127.0.0.1:7420` | `LABEL`、`CREATORHUB_HOST`、`CREATORHUB_PORT` | `packages/installer/src/lib.ts:8`、`ops.ts:97-140`；`S/config.ts:19,30-45`；`docs/decisions.md:236,261` | `packages/installer/test/ops.test.ts`、`lib.test.ts` |

---

## 7. 帳號、同步、遠端存取（第一期）

- **沒有使用者帳號或登入。** 服務只用兩種 bearer token 驗證：
  - 主權杖（owner）：來自 `CREATORHUB_TOKEN`，或自動產生並存在 `<home>/data/api-token`（權限 0600）。見 `S/config.ts:30-45`。
  - Agent 權杖：見 `S/auth/token-service.ts:15-37,101-119`。
- **服務只監聽本機**：預設主機是 `127.0.0.1`。見 `S/config.ts:19`。
- **雲端同步與遠端存取不在第一期**：
  - `docs/decisions.md:276-279` 把「Tailscale 遠端存取、裝置配對與權杖」以及行動端的同步通知列在第二期。
  - `docs/decisions.md:287` 寫明第一期不做 Tailscale 設定和裝置配對介面。
  - 程式碼註解同樣說明：`R/SettingsPage.tsx:110`「Tailscale and pairing are phase two.」
  - 程式碼裡唯一提到 Tailscale 的地方，是 SSRF 封鎖清單中的 `100.64.0.0/10`（`S/net/ip-policy.ts:13`）。
- **「發布帳號」不是使用者帳號**：`S/publishing/accounts.ts` 管的是公眾號與 Cloudflare 中繼的憑證，存在 Keychain 的 `com.qiu-creator.creatorhub.publishing`（`S/publishing/secrets.ts:37`）。這些路由全部限 owner（`S/auth/scopes.ts:86-92`）。
- **備份**：只有本機 SQLite 備份（`docs/decisions.md:237`），沒有雲端同步的程式碼。

## 8. Agent 提案與 MCP

**MCP 伺服器的組成**
- 位於 `packages/agent-sdk/mcp/`，用指令 `creatorhub mcp` 以 stdio 方式啟動，只透過 `@qiu-creator/api-client` 呼叫服務，不直接讀寫檔案或資料庫（`packages/agent-sdk/mcp/README.md:1-10`）。
- 共 48 個工具（依 `tool({` 計數）。

**工具清單**
- **讀取**（`read-tools.ts:27-238`）：
  - `server_status`、`changes_since`
  - `works_search`、`work_get`、`work_revisions`、`work_diff`
  - `assets_search`、`asset_find_similar`、`asset_get`、`work_generated_images`
  - `projects_list`、`project_get`、`variant_get`、`platform_rules`
- **寫入與匯入**（`write-tools.ts:89-436`）：
  - 作品：`work_create`、`work_update_meta`、`work_trash`、`work_restore`、`work_restore_revision`、`works_batch`
  - 素材：`asset_upload_file`、`asset_import_url`、`work_attach_asset`、`work_detach_asset`、`work_reorder_assets`
  - 任務：`jobs_list`、`job_get`、`job_wait`、`job_retry`
  - 專案：`project_create`、`project_update`、`project_delete`、`project_restore`、`works_assign_projects`
  - 平台版本：`variant_update`、`variant_revert`、`variants_apply`
- **提案與正文**（`proposal-tools.ts:24-70`）：`work_propose_edit`、`proposals_list`、`proposal_get`、`work_update_body`
- **其他**：
  - 專案分組：`project_group_create`、`project_group_update`、`project_group_delete`、`works_assign_group`
  - 專案規則：`projects_suggest`、`project_rules_preview`
  - 狀態回報：`agent_status_report`

**權杖權限**
- 共四種：`read`、`import`、`write`、`propose`（`packages/contracts/src/imports.ts:85-97`）。
- 權限檢查在 MCP 端（`packages/agent-sdk/mcp/server.ts:79-86`）和服務端（`S/auth/scopes.ts:81-120`）各做一次。
- `propose` 只能用 `POST /api/v1/works/:id/proposals`（`scopes.ts:67`）。
- `write` 涵蓋直接修改正文的 `PATCH /api/v1/works/:id`（`scopes.ts:18-20`）。自 QC-123 起，凡有 `write` 就能直接改正文（`S/auth/token-service.ts:67-69`）。
- 只有 `propose`、沒有 `write` 的權杖，只能提案、不能改正文（`imports.ts:93-96`）。
- **只限 owner 的路由**：權杖管理、發布、備份，以及所有 `/api/v1/ai/*`、`/works/:id/ai/*`、`/assets/:id/ai/*` 路由（`scopes.ts:83-100`）。因此 Agent 不能觸發付費的 AI 任務。
- 新建權杖在 UI 上預設勾選 `read`＋`propose`（`R/AgentsSettings.tsx:689`）。

**Agent 的寫入如何呈現給使用者**
- **提案**：不會動到原稿。
  - 使用者在「Agent 提案」收件匣處理（待處理、已處理分頁，可依 Agent 篩選）：`R/ProposalsPage.tsx:20-26`。
  - 也可以在編輯器側欄的「提案」分頁逐條決定，變更會在左側內文標出：`R/ProposalsSideTab.tsx:29-32`。
  - 採用與捨棄都只限 owner：`S/routes/proposals.ts:135,149`，`S/auth/scopes.ts:64-66`。
- **直接寫入**（有 `write`）：
  - 舊版本會保留為快照；歷史面板標示是哪個 Agent、用哪種方式（直接寫入或採用提案）產生的版本：`R/HistoryPanel.tsx:142-160`。
  - 設定 › Agent 與 MCP 的活動紀錄可以一鍵還原：`R/AgentsSettings.tsx:495-580`。
- **即時狀態**：Agent 用 `agent_status_report` 回報後，作品卡片和列表上會顯示外框動畫、步驟文字、完成或錯誤（`R/AgentLive.tsx:112-173`）。這些事件只推給 owner 的 SSE 連線（`S/routes/events.ts:91-97`）。

**文件與程式碼不一致之處**：README 寫「No tool changes a work's text」（`packages/agent-sdk/mcp/README.md:12`），但程式碼裡確實有 `work_update_body`（`proposal-tools.ts:70`，權限 `write`），會直接改正文。

**相關測試**：
- `e2e/specs/agent-proposals.spec.ts`、`agent-live.spec.ts`、`agent-attached-media.spec.ts`
- `packages/agent-sdk/test/mcp-proposals.test.ts`、`mcp-write.test.ts`、`mcp-coverage.test.ts`、`mcp-agent-status.test.ts`
- `services/mac-server/test/agents.test.ts`、`agent-activity.test.ts`
