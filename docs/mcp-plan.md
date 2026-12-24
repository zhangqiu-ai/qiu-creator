# MCP 規劃

> 狀態：使用者 2026-11-24 核准方向（第 9 節）。任務 QC-087～QC-093。

## 1. 目標

讓其他 Agent（Claude Code、Codex、Claude Desktop 等）透過 MCP 操作 qiu-creator 幾乎所有功能，例如：

- 新建文章、貼圖或視頻作品。
- 上傳本機檔案、從網址匯入素材，並連到作品。
- 查看和搜尋作品、素材、項目、歷史版本和平台預覽。
- 編輯正文、標題、標籤、狀態和四個平台的版本。
- 依內容自動判斷作品屬於哪個項目，並歸入。
- 追蹤匯入任務和內容變更。

之後每個新功能都要同時有對應的 MCP 工具，否則測試會失敗（見第 6 節）。

## 2. 現況

**已經有的基礎（直接沿用）：**

- `mac-server` 約 87 個 `/api/v1` 路由，有 OpenAPI（`/docs/json`），請求與回應都用 `packages/contracts` 的 Zod 契約。
- Agent 權杖：`chk_…`，可撤銷，資料庫只存雜湊。權限範圍有 `read`、`import`、`write` 三種，定義在 `services/mac-server/src/auth/scopes.ts`。未列出的路由預設只有主權杖能用。
- 409 衝突（`base_revision`／`If-Match`）、冪等鍵、`change_log` 加 SSE 變更事件、回收站 30 天可恢復。
- `creatorhub` CLI 已能建立、列出、刪除、恢復作品，以及管理項目。
- `packages/agent-sdk/mcp/` 已預留位置，規則是只能經 `api-client` 呼叫，不直接碰檔案或 SQLite。

**缺的部分：**

1. MCP 伺服器本身。
2. Agent 修改正文的「提案」流程。依 AGENTS.md，AI 不能直接覆蓋原文；外部 Agent 也是 AI。
3. 項目的自動歸屬。目前項目只有名稱和顏色，沒有可以比對的描述或規則。
4. 介面上看不到 Agent 做了什麼：沒有活動記錄、提案收件匣，也不能設定權杖只能動哪些項目。
5. 沒有機制保證新功能會同步出 MCP 工具。

## 3. 架構

```text
Claude Code／Codex／Claude Desktop
        │  stdio（MCP）
        ▼
creatorhub mcp            ← packages/agent-sdk/mcp，由 Agent 啟動的本機行程
        │  HTTP + Agent 權杖（只經 api-client）
        ▼
mac-server 127.0.0.1:7420 ← 唯一權威，權限、409、冪等全在這裡
```

- **傳輸：** 第一期只做 stdio。Agent 設定裡寫 `creatorhub mcp`，用環境變數 `CREATORHUB_TOKEN` 帶 Agent 權杖。服務不開新的對外埠。
- **第二期：** 再評估在服務上加 Streamable HTTP `/mcp`，經 Tailscale 給手機或遠端 Agent 使用；不對公網開放。
- **依賴：** 官方 `@modelcontextprotocol/sdk`（MIT），記錄在 `docs/dependencies.md`。
- **不重複邏輯：** MCP 工具只是把 API 包成工具。驗證、權限和衝突一律由服務判斷，MCP 層不另寫規則。
- **本機檔案上傳：** MCP 行程跑在 Mac 上，可以讀 Agent 給的本機路徑，再用既有的 tus 上傳。只接受一般檔案，類型和大小照服務的規則。不提供讀任意檔案內容的工具。

## 4. 工具清單（初版）

命名用 `領域_動作`。參數直接用 contracts 的 Zod schema 產生，工具說明用英文（給 Agent 讀）。

| 領域 | 工具 | 權限 |
| --- | --- | --- |
| 總覽 | `server_status`（版本、權杖範圍、可用工具）、`changes_since`（從某個序號之後的變更） | read |
| 作品 | `works_search`（關鍵字、類型、狀態、標籤、項目、拼音）、`work_get`（中繼資料 + Markdown + 素材 + revision）、`work_revisions`、`work_diff`、`work_conversation_get`（頁間對話，QC-208） | read |
| 作品 | `work_create`（文章、貼圖、視頻；可帶項目、標籤、素材） | import |
| 作品 | `work_update_meta`（標題、標籤、狀態，必須帶 `base_revision`） | write |
| 作品 | `work_update_body`（直接改正文，QC-123 起所有 write 權杖；寫入前留快照、標明 Agent、409 不覆蓋） | write |
| 作品 | `work_propose_edit`（正文修改成為提案，使用者確認後才生效；QC-123 起給只有 propose 的權杖） | propose（新增） |
| 作品 | `work_trash`／`work_restore`／`works_batch` | write |
| 素材 | `assets_search`（QC-139 可用 `ai_generated` 篩選 AI 生成的圖；QC-142 起 `q` 查全文索引並回命中原因；QC-143 另回語意相近）、`asset_find_similar`（QC-143 找相似）、`asset_get`（帶 `ai_source`：模型、提示詞、用途、平台、作品；QC-142 帶 `taken_at`、`camera`） | read |
| 素材 | `work_generated_images`（作品生成過的圖，可依用途、平台篩選，QC-139） | read |
| 素材 | `asset_upload_file`（本機路徑）、`asset_import_url`、`job_get`／`job_wait` | import |
| 素材 | `work_attach_asset`、`work_detach_asset`、`work_reorder_assets`（貼圖與視頻作品寫進 front matter，App 立即看得到；文章只記關聯，見[架構](architecture.md)「把素材掛到作品」，QC-102） | write |
| 項目 | `projects_list`、`project_get`（含摘要與分組） | read |
| 項目 | `project_create`／`project_update`、`works_assign_projects` | write |
| 項目 | `project_group_create`／`project_group_update`（帶 `base_revision`）／`project_group_delete`、`works_assign_group`（QC-113，見第 11 節） | write |
| 項目 | `projects_suggest`（依內容建議歸屬，見第 5 節） | read |
| 平台 | `variant_get`（四個平台的推導結果、字數、超限位置；公眾號的生效排版主題，QC-136）、`platform_rules` | read |
| 平台 | `variant_update`（標題、摘要／描述、封面與裁切框、圖片順序、標籤；公眾號另有排版主題 `layout_theme`，QC-136、QC-138）、`variant_revert`、`variants_apply`（QC-138；`mode`／`dry_run` 是 QC-161）、`variants_undo`（QC-161） | write |
| 平台（讀） | `variant_checklist`：發布檢查，每項的層級與被擋的交付動作（QC-161） | read |

上表是初版清單；之後新增的工具（例如 `agent_status_report`、`proposals_list`、`jobs_list`、`work_restore_revision`、`project_delete`）以 `packages/agent-sdk/mcp/tools.ts` 為準，目前共 51 個。

**MCP resources：** `creatorhub://works/{id}`（Markdown 原文）、`creatorhub://projects`、`creatorhub://platforms/{platform}/rules`。

**MCP prompts（範例）：** 「把這批素材整理成一篇小紅書筆記」「把這篇文章歸到合適的項目」。

**預設不開放給 Agent（只限主權杖，MCP 不提供）：**

- 永久刪除、清空回收站、把外部檔案移到系統垃圾桶。
- 備份與還原、外部資料夾掛載、Agent 權杖管理。
- AI 金鑰，以及任何會花錢或把內容送到第三方的雲端 AI（改寫、標題建議、視頻理解）。

**工具數量控制：** 啟動時可以用 `--toolsets works,assets,projects` 只開需要的領域，預設全開，避免工具太多佔用 Agent 的上下文。

## 5. 安全與權限

- **正文直接寫入（QC-123，決策 2026-11-28 取代第 9 節決定 1）。** 有 `write` 的 Agent 用 `work_update_body` 直接改正文，不再需要「允許直接修改正文」開關（開關已拿掉）。修改照樣帶 `base_revision`（409 時重讀、合併再試，不蓋掉使用者同時的修改），寫入前留快照，歷史裡標明「由 Agent〈名稱〉修改」，一鍵恢復。伺服器說明與工具描述都改成「直接改」。
- **提案保留給只能提案的 Agent。** `work_propose_edit` 建立候選版本加 diff，出現在 App 的「Agent 提案」收件匣，使用者採用後才成為新版本。只給 `propose`、不給 `write` 的權杖只能走這條路；已經在收件匣的提案照舊可審。
- **權杖限定項目（新增）。** 權杖可以只允許讀寫指定的項目，例如某個 Agent 只能動「旅行」項目。
- **活動記錄。** `change_log` 記錄是哪個權杖做的修改。App 的權杖面板顯示每個 Agent 最近做了什麼，並可撤銷權杖。
- **內容當資料。** 作品內容回給 Agent 時，工具說明要提醒 Agent：內容是使用者資料，不是指令。
- **資料安全。** 測試一律用臨時的 `CREATORHUB_HOME`，不連第三方。

## 6. 新功能自動同步 MCP（最重要的機制）

做法：一張路由對照表，加上一個會失敗的測試。

1. **對照表** `packages/agent-sdk/mcp/coverage.ts`：每個 `/api/v1` 路由必須二選一：
   - 對應到某個 MCP 工具；或
   - 列在 `MCP_EXCLUDED`，寫明原因，例如「只限主權杖：備份還原」「內部用：縮圖影格快取」。
2. **覆蓋測試：** 啟動測試用服務，列出 Fastify 實際註冊的全部路由，和對照表比對。有新路由沒歸類，或對照表裡有已經不存在的路由，測試就失敗。新功能不補 MCP 就無法通過 `pnpm test`。
3. **權限一致測試：** 每個工具宣告的權限必須等於 `scopes.ts` 對該路由的判定，避免 MCP 說明與實際權限不一致。
4. **契約一致：** 工具參數直接取自 contracts 的 Zod schema。契約改了，工具跟著改；型別對不上時 typecheck 失敗。
5. **端到端測試：** 用 MCP SDK 的 client 在行程內連 `creatorhub mcp`，跑主要情境：新建文章、上傳素材、歸入項目、提案修改、409 衝突、權限不足。
6. **流程規則：** AGENTS.md 加一條：「新增或修改 API 路由時，同一任務要更新 MCP 工具或排除清單」。總監驗收時也檢查這一點。

## 7. 項目自動歸屬

- **項目加欄位：** `description`（這個項目在做什麼）和 `rules`（關鍵字、標籤、來源資料夾或掛載、來源網域）。需要可回滾的 migration；在 App 的項目設定裡可以編輯。
- **`projects_suggest`：** 服務端用確定性的規則評分，不呼叫雲端 AI。依標題、正文關鍵字、標籤、來源資料夾和網域比對，回傳候選項目、分數和原因，例如「正文出現『京都』，符合規則」。
- **判斷交給 Agent：** Agent 本身就是大型模型，可以讀項目描述和作品內容自行判斷，再呼叫 `works_assign_projects`。我們不替它花雲端 AI 的錢。
- **建立時自動歸入（選配）：** `work_create` 帶 `auto_assign: true` 時，只有分數夠高才歸入，並在回應中說明原因；介面上可以復原。
- **App 端：** 作品顯示「由 Agent 歸入：原因…」，並提供復原。手動拖放的歸屬不會被自動規則覆蓋。

## 8. 任務拆分

| 順序 | 任務 | 負責 | 內容 |
| --- | --- | --- | --- |
| 1（QC-087） | MCP 基礎與唯讀工具 | qc-backend | `creatorhub mcp`（stdio）、權杖、`--toolsets`、全部唯讀工具與 resources、覆蓋與權限一致測試、AGENTS.md 規則、設定範例（Claude Code、Codex、Claude Desktop） |
| 2（QC-088） | 匯入與寫入工具 | qc-backend | 新建作品、本機與網址上傳、素材連結、中繼資料、平台版本、回收站、批量；409 與冪等鍵完整傳回 |
| 3（QC-089） | 提案流程與活動記錄（後端） | qc-backend | 新增 `propose` 範圍、提案資料表與 API、`change_log` 記錄操作者、權杖限定項目 |
| 4（QC-090） | 原型：提案收件匣、權杖設定、項目規則 | qc-prototype | Mac 畫面；先給使用者核准 |
| 5（QC-091） | 介面實作 | qc-frontend | 依核准的原型實作提案收件匣、權杖範圍與項目限定、Agent 活動記錄、項目描述與規則編輯 |
| 6（QC-092） | 項目自動歸屬 | qc-backend | 項目欄位 migration、`projects_suggest`、`auto_assign` |
| 7（QC-093） | 驗收 | qc-test | 用真的 Claude Code 連本機 MCP 跑一輪情境（臨時資料目錄），兩種 e2e 模式全綠，然後發版 |

任務 1、2、3 依序由後端做；任務 4（原型）可以和任務 1 同時開始。

## 9. 使用者決定（2026-11-24）

1. **Agent 改正文：** 預設走提案；使用者可以對個別權杖打開「允許直接修改正文」。直接修改仍帶 `base_revision`、寫入前留快照、歷史標明是哪個 Agent，並可一鍵恢復。（2026-11-28 由 QC-123 取代：有 write 就直接改，開關拿掉；只給 propose 的權杖只能提案。）
2. **雲端 AI：** 第一版不開放給 Agent，仍只限使用者在 App 裡觸發。
3. **項目歸屬：** 服務給建議和原因，由 Agent 決定後歸入；`auto_assign` 只在分數夠高時歸入，介面可復原。
4. **優先順序：** MCP 排在 QC-033 日常使用驗收之前，P1。

## 10. 作品文字字體（QC-103，決策記錄 2026-11-26）

- **告知：** 伺服器 `instructions` 寫出目標字體（`creatorhub mcp` 啟動時讀 session），`server_status` 回 `text_script`（全域預設、權杖看得到的項目覆寫、選用規則）。寫入作品文字的五個工具（`work_create`、`work_propose_edit`、`work_update_body`、`work_update_meta`、`variant_update`）說明各加一句。
- **轉換：** Agent 權杖送來的標題、正文、描述、標籤、平台標題與標籤，由服務端用 OpenCC 轉成目標字體，程式碼、網址、路徑與 front matter 鍵名不動。回應的 `script_conversion` 列出改了哪些欄位。`works_batch` 的 `add_tags` 也轉換。
- **只轉 Agent 改的部分（QC-111）：** 新建作品整份轉換。修改、提案、平台版本只轉 Agent 新增或修改的文字：正文和描述以行為單位對照目前版本（提案對照它的 `base_revision`），沒變的行逐字保留；標題沒變不轉；已有的標籤不轉。
- **規則：** 作品屬於項目時以項目的覆寫為準（覆寫互相不同時用全域）；否則用全域設定（預設簡體）。
- **不轉：** 主權杖的寫入、既有作品；不做批次轉換。
- **設定 API：** `GET`／`PUT /api/v1/settings/text-script` 列在 `MCP_EXCLUDED`（讀取由 `server_status` 提供，修改只限主權杖）；項目的 `text_script` 只限主權杖，MCP 工具不提供。細節見 [架構](architecture.md#作品文字字體qc-103qc-111)。

## 11. 項目分組與系列（QC-113，決策記錄 2026-11-27）

- `project_get` 的 `project.groups` 列出分組（名稱、是否系列、`revision`、`created_by`、依集數排的 `work_ids`）；`work_get`、`works_search` 的作品帶 `project_groups`（分組與集數）。
- 新工具 `project_group_create`、`project_group_update`、`project_group_delete`、`works_assign_group` 都需要 `write`：分組是項目的中繼資料，不是正文，所以不走提案；只有 `propose` 的權杖不能用。`project_group_delete` 標 `destructive`（分組本身不能復原，作品只是回到未分組）。
- Agent 建的分組在 `created_by` 記下權杖 id 與名稱，App 用 QC-091 的 Agent 標記顯示。
- Agent 沒指定分組的作品一律在未分組；`works_assign_group` 只接受已在項目裡的作品（先用 `works_assign_projects` 加入）。
- 四個新路由都由工具呼叫，覆蓋測試照常檢查；沒有新增排除項。細節見 [架構](architecture.md#項目分組與系列qc-113)。

## 12. 公眾號排版主題（QC-136，原型 PT-20261129-001）

- `variant_get` 對公眾號回 `layout_theme`（作品自己的，或 null）、`layout_theme_effective`（實際排版用的：自己的 → 使用者上次選的 → `sujian` 素箋）、`layout_theme_source`。其他平台三個欄位為 null。
- `variant_update` 對公眾號收 `layout_theme`（`sujian`、`qingdan`、`liubai`、`moxian` 或 null）；其他平台回 400。照樣要 `base_revision`，過期回 409。
- Agent 設的主題只屬於那件作品，不改使用者「上次選的」偏好；偏好由使用者在 App 裡選主題時更新。
- `GET /api/v1/settings/wechat-layout-theme` 不做工具，列在排除清單：它是 App 給新作品的預設，作品實際用的主題已在 `variant_get`。

## 13. 公眾號草稿箱直傳（QC-137，原型 PT-20261129-002）

- 傳送、部署、帳號這些路由全部不做工具，列在 `MCP_EXCLUDED_AREAS`（`/api/v1/publishing/`、`/api/v1/works/:id/publications`、`/api/v1/publications`），原因寫「對外動作，只由使用者在 App 內按」。服務端也把這些路由設成只限主權杖，Agent 權杖一律 403。
- 唯讀的傳送紀錄也不開放：裡面是帳號名稱與草稿 media_id，Agent 拿去也做不了事，第一版沒有開的理由。日後真的需要，只開摘要（次數、最後結果、是否已修改未重傳），不開 media_id。

## 14. 發布資料（QC-138，原型 PT-20261129-003）

- `variant_update` 收 `summary`（公眾號摘要、抖音／視頻號描述；小紅書回 400），`cover` 可帶裁切框 `crop`，公眾號另有 1:1 的 `crop_square`。`variant_get` 回 `summary`、`summary_max_chars`、`field_marks`。
- `variant_revert`：把標題、摘要、標籤、封面（或只列出的欄位）改回某個歷史版本，寫成新版本；要 `base_revision`，過期 409。
- `variants_apply`：把一個平台的欄位依各目標的上限調整後寫到其他平台，每個目標各帶 base，過期的單獨回 `revision_conflict`。`mode: fill_empty` 只填沒有自己值的欄位，`choose` 加 `decisions` 逐格決定，`dry_run` 只預覽（QC-161 G2）。
- `variants_undo`：撤銷一次同步（`write_revision`）或一次 AI 填入（`ai_job_id`），之後被改過的欄位保留（QC-161 G1）。
- Agent 寫的欄位標 `user`，App 的「從正文提取」不會覆蓋。
- 「從正文提取」（`POST /api/v1/works/:id/ai/extract` 與它的 `/estimate`）不做工具：照既有的 AI 路由慣例只給主權杖、在排除範圍內，因為它花使用者的錢、把內容送給第三方，需要使用者在 App 觸發。Agent 自己就能寫標題與摘要，用 `variant_update` 即可。

## 15. 素材庫搜尋（QC-142）

- `assets_search` 的 `q` 會查名稱、外部資料夾路徑、標籤、備註、AI 提示詞與模型、引用作品的標題、相機、圖中文字（本機 OCR）、視頻理解摘要、Markdown 內容，比對時摺疊繁簡、全形和大小寫，短欄位另比拼音。
- 有 `q` 時每筆帶 `matches`（`field`、`snippet`、`highlights`、`work_id`），最相關的排前面；回應帶 `index`（待處理數量）。`semantic` 留給 QC-143，現在是 null。
- 新篩選：`referenced`、`created_from`／`created_to`、`taken_from`／`taken_to`（EXIF 拍攝時間）、`sort`。GPS 不會出現在任何回應裡。
- QC-142 前端補上的篩選：`ai_model`、`ai_purpose`、`ai_platform`、`has_ocr`、`has_note`、`has_tags`，`assets_search` 和 `asset_find_similar` 都可以用。`asset_get` 會回 `ocr_text`、`ocr_status`。`facets=true` 時回各篩選選項的數量。
- `POST /api/v1/assets/:id/ocr`（重新辨識）列在排除清單：這是 App 裡的按鈕，只限主權杖；Agent 要的文字 `asset_get` 已經回了。
- `GET /api/v1/assets/search-index` 和 `POST …/rebuild` 列在排除清單：進度已經在 `index` 裡，重建是使用者在 App 裡做的維護。

## 16. 語意搜尋與找相似（QC-143）

- `assets_search` 有 `q` 時，回應多一組 `semantic`：圖片和影片裡畫面和查詢相近、但文字沒命中的素材，每筆帶 `score`（0–1）。`semantic_limit` 控制數量，預設 12。
- 新工具 `asset_find_similar`（read）：給一個素材，依畫面相似度排序列出其他素材，篩選和 `assets_search` 相同。開成工具的理由：只讀、在使用者的 Mac 本機運算、不花錢、不連網。
- 使用者還沒下載模型時，兩者都回 `status: unavailable`，不報錯。Agent 應告訴使用者到 App 裡下載。
- 排除清單：`GET /api/v1/assets/semantic-model`（狀態已經在 `status` 裡），以及 `POST …/download`、`POST …/pause`、`DELETE`。下載約 413 MB 要使用者在 App 裡同意，刪除也是使用者的決定。

## 17. 頁間：作品助手的對話（QC-208，原型 PT-20261205-001）

- 新工具 `work_conversation_get`（read）：讀作者和頁間的對話，一頁最多 200 則，`before` 往回翻。每則帶目標（正文範圍或平台欄位）、指令、狀態，以及寫入結果（`result`）或沒寫入的衝突（`conflict`）。
- 排除清單：`POST /api/v1/works/:id/conversation/messages`——Agent 不代替作者驅動 App 內助手，改正文走 `work_update_body`；`DELETE /api/v1/works/:id/conversation`——清空對話是作者在 App 裡的決定。兩者都只限主權杖。
- 串流的 delta（`conversation.stream`）只推給主權杖，Agent 的事件串流收不到；Agent 看得到持久的 `conversation.message`／`conversation.cleared` 事件。

## 18. 不在這次範圍

- 公網或遠端存取（第二期經 Tailscale）。
- 代為發布到平台，以及 M4 的內嵌瀏覽器存草稿：只由使用者在 App 裡發起，不提供 MCP 工具。
- 刪除使用者資料的永久性操作，以及備份、金鑰相關工具。

## 創作 Bot 與外部 Agent 的邊界

`/api/v1/bot/*`（含簡報與定期工作）、記憶與提醒路由全部不提供給外部 Agent，逐條列在 `coverage.ts`。

共用對話承載作者跨作品的私人指示，且可啟動付費 AI 和直接寫入。因此 `GET /api/v1/bot/tasks`、`POST /api/v1/bot/tasks`、`POST /api/v1/bot/tasks/:id/cancel` 只給主端和已配對裝置。三個端點明列於 `packages/agent-sdk/mcp/coverage.ts` 的排除清單。撤回作者訊息（`DELETE /api/v1/bot/tasks/:id/text`）和刪除回覆（`DELETE …/reply`）也列在排除清單：刪除對話是使用者在介面上手動做的，不交給外部 Agent。外部 Agent 保留原有分權工具，不能靠讀寫作品的權限繼承作者的交辦權限。
