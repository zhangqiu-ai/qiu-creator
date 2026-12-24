# QC-161 M4／M5 前端 API 對照表（後端第一批 c2e99c6＋第二批 653eda1）

> **歷史文件（QC-161）。** 當時的紀錄，不再更新。現行資料見[文件索引](../README.md)。

qc-backend，2026-12-01。所有路由都在 `/api/v1` 下，契約在 `@qiu-creator/contracts`，用戶端在 `client.variants.*`、`client.ai.*`。寫入一律要帶 `base_revision`（或 `If-Match`）：沒帶回 428，版本過期回 409，409 的 `details.current_revision` 是目前的版本號。

## 1. 讀取

| 用途（原型） | 路由／用戶端 | 重點欄位 |
| --- | --- | --- |
| 平台切換器、狀態列的「n/m 已填」（V-03、V-04） | `GET /works/:id/variants`（四個平台）、`client.variants.list()` | `completion: {filled, total, missing[], over[]}`（新）；`warnings`；`revision` |
| 單一平台的欄位組 | `GET /works/:id/variants/:platform`、`client.variants.get()` | `title`／`title_source`（work 或 override）、`summary`（null 表示空）、`tags`／`tags_source`、`cover`／`cover_source`、`field_marks: {title?, summary?, tags?, cover?}`，值為 `ai`、`user` 或 `agent`（新） |
| 打字時即時計算 | contracts 的 `platformCompletion(platform, {title, summary, tags, hasCover})`、`overLimitFields()` | 和伺服器是同一份規則；`publish-model.ts` 的 `completionOf` 已改成呼叫它 |
| 歷史檢查器 | `GET …/variants/:platform/revisions`、`client.variants.revisions()` | 每筆有 `source`：`override`、`ai`、`sync`（新）、`undo`（新）；`actor`：`{kind:'owner'}`、`{kind:'agent', token_id, name}` 或 null（新）；`applied_from`（新）；`ai_job_id` |
| 發布檢查（V-06） | `GET …/variants/:platform/checklist`（新）、`client.variants.checklist()`；打字時用 contracts 的 `publishChecklist(platform, values, {workType, accounts})` 即時計算 | 見第 4 節 |

## 2. 欄位編輯（沿用）

| 用途 | 路由 | 備註 |
| --- | --- | --- |
| 改欄位，或改回跟隨原稿 | `PATCH …/variants/:platform` | 欄位設為 null 就改回跟隨原稿，標題、標籤、封面都支援（原型待決第 6 題「改回跟隨」不需要新 API）。主權杖寫入標 `user`，Agent 權杖寫入標 `agent` |
| 採用影片理解的標題建議（M5，QC-161 G8） | `PATCH …/variants/:platform`，帶 `ai_job_id` | `{base_revision, title: 建議, ai_job_id: 影片理解任務 id}`。欄位標 `ai`，版本 `source: 'ai'`，和其他 AI 寫入一樣可以用 undo 撤銷（用 `ai_job_id` 或 `write_revision`）。任務必須是本作品、或本作品影片的成功 `video_understanding`，結果按影片快取，所以別的作品分析同一支影片產生的任務也可以。找不到任務回 404，其他任務回 400 `ai_job_not_acceptable`，Agent 權杖回 403 `forbidden`。base 過期照常回 409 |
| 歷史「恢復到這一版」 | `POST …/variants/:platform/revert` | 照指定版本覆蓋，**不保護之後的修改**。撤銷同步或 AI 寫入請用 undo |

## 3. AI 寫入與撤銷

| 用途 | 路由 | 請求 → 結果 |
| --- | --- | --- |
| AI 智能完善（批量） | `POST /works/:id/ai/extract`（202，AI 任務） | `{platform, provider, fields?}`。只填空白、跟隨原稿、或之前 AI 填的欄位；`user`／`agent` 欄位回 `skipped`／`user_edited`。結果裡有 `before_revision`、每欄的 `revision` |
| 優化標題（新） | 同上 | `{platform, provider, fields:['title'], instruction:'optimize'}` |
| AI 縮短（新） | 同上 | `{platform, provider, fields:['summary'], instruction:'shorten', target_chars?}`。`target_chars` 預設是平台上限，例如公眾號 120 |
| 在單一欄位上按 AI 重寫（新） | 同上 | `{…, fields:[f], explicit:true}` |
| 上面三種主動 AI 的規則 | | 手改過的欄位也會寫入，標 `ai`、成為新版本、可以撤銷。送出請求之後使用者又改了這一欄，就不寫，回 `skipped`／`user_edited`。值是空的（例如摘要空白時按縮短）回 `unchanged`／`no_value` |
| 參數錯誤 | | optimize／shorten 只能給一個欄位，而且只能是 title 或 summary；`explicit` 只能給一個欄位；`target_chars` 只能和 shorten 一起用。違反回 400 |
| 「AI 填入 · 撤銷」單一欄位、頂部「全部撤銷」（V-04） | `POST /works/:id/variants/undo`（新）、`client.variants.undo()` | `{changes:[{platform, base_revision, ai_job_id, fields?}]}`。只退回仍保持 AI 寫入值的欄位，之後被改過的回 `kept_changed` |
| 撤銷一次同步（V-05「每個平台各自可撤銷」） | 同上 | `{changes:[{platform, base_revision, write_revision}]}`，`write_revision` 用 apply 回傳的 `written_revision`。一次最多 4 個平台 |
| undo 的回應 | | `items[]: {platform, written_revision（沒變化時為 null）, fields:[{field, result: reverted / kept_changed / same}], variant, error: revision_conflict / null}`。某個平台 base 過期只標那一筆，其他照做。找不到寫入記錄或平台沒有資料回 404，QC-084 以前的版本回 400，`write_revision` 和 `ai_job_id` 同時帶或都不帶回 400 |

### 用 AI 起草（M6，QC-161 G9）

| 用途 | 路由 | 請求 → 結果 |
| --- | --- | --- |
| 空白文章的「用 AI 起草」 | `POST /works/:id/ai/rewrite`（202，AI 任務）、`client.ai.rewrite()` | `{provider, mode:'draft', instruction?, base_revision?, model?, language?}`。任務成功時伺服器直接寫進正文：`ai_accepted` 版本，帶 `ai_job_id`，上一版（空白）留在歷史，可以一鍵恢復。用 `rewriteOf(job).draft` 讀結果：寫入成功是 `{status:'written', revision_id}`；任務期間使用者先打了字（正文不再空白），就是 `{status:'skipped', reason:'user_edited', revision_id: null}`，草稿只在 `text` 裡，正文不動。只改了標題、狀態或標籤、正文仍空白時，照樣寫入，並保留改過的標題（G9b） |
| 錯誤（都不會建立任務） | | 已經有內容：400 `draft_needs_empty_work`。沒有標題又沒有指令：400 `draft_needs_title`。貼圖或影片作品：400 `draft_needs_article`。base 過期：409 `revision_conflict`。沒有同意或金鑰：照既有 AI 規則（例如 `ai_consent_required`）。帶 `selection`、`tone` 或 `prompt_id`：400。錯誤訊息已加進 i18n 的 `errors.*`（繁、簡、英） |

## 4. 同步到其他平台（V-05）

`POST /works/:id/variants/apply`、`client.variants.apply()`。

- 請求：`{from, fields, targets:[{platform, base_revision}], mode?, decisions?, dry_run?}`。
- `mode`：
  - 不帶：全部覆蓋，給舊用戶端用。
  - `fill_empty`：只寫空白欄位。
  - `choose`：空白欄位照填，有值的欄位要 `decisions:[{platform, field, action:'replace'}]` 才覆蓋。
  - 不是 choose 卻帶 decisions 回 400。
- 「空白」：目標平台沒有自己的值，也就是跟隨原稿或摘要是空的。AI 填的、手改的、Agent 改的都不算空白。contracts 有 `isBlankField()`。伺服器寫入時會再判斷一次。
- 第一步「預計影響」：送 `mode:'fill_empty', dry_run:true`，不寫入。每個欄位回 `{result, reason, blank, mark, current, incoming}`。
  - 會被填入：`result` 是 `applied` 或 `adjusted`。
  - 有值、會保留（第二步的衝突）：`reason: 'kept_existing'`；`current` 是目標的值，`incoming` 是來源的值；`mark` 用來顯示「已手改」或「Agent 已改」。
  - 寫不進去：`reason` 是 `title_too_long`、`summary_too_long`、`no_summary`、`source_empty` 或 `same`。
- 第二步「同步 N 個欄位」：送 `mode:'choose', decisions`。
- 回應：`items[]: {platform, before_revision, written_revision, fields, variant, error}`。同步寫入的版本 `source:'sync'`、`applied_from`；欄位標 `user`，Agent 權杖則標 `agent`。

## 5. 發布檢查（V-06）

`GET …/variants/:platform/checklist` → `{platform, items[], actions[], counts}`。打字時用 `publishChecklist()` 在前端即時計算，結果和伺服器一致。

- `items[]: {id, field, level, code, limit, actual, name, blocks[]}`
  - `id`：title、summary、cover、tags、body、images、account。小紅書沒有 summary；超限的圖片數才會出現 images；account 只有公眾號文章才有。
  - `field`：「去修改」要跳到的欄位，account 為 null。
  - `level`：
    - `ok`；
    - `suggestion`：參考上限或可以留空的欄位，不擋；
    - `unverified`：上限沒有可核對的來源，例如抖音、視頻號的描述，介面上不能說成平台規則；
    - `blocking`：會擋住 `blocks` 裡列的交付動作。
  - `code`：filled、missing、too_long、too_many、cover_not_image、no_account、account_ready。
  - `name`：草稿箱帳號名稱，只給主權杖。
- `actions[]: [{action:'wechat_draft', blocked_by:[id…]}]`。只有公眾號文章有這個動作，其他平台和作品類型是空陣列，表示只有預覽（原型「這個平台目前只有預覽」）。
- 草稿箱的阻塞條件：
  - 沒有標題，或標題超過 64；
  - 摘要超過 120（決策 (a)：只擋草稿箱，旁邊提供「AI 縮短」，也就是第 3 節的 shorten）；
  - 沒有封面，或封面是影片畫格；
  - 沒有已部署的帳號。
- 這些上限來自 `DELIVERY_LIMITS.wechat_draft`，`POST /works/:id/publications` 的請求也用同一份驗證。字數以碼位計算（一個 emoji 算一字）。
- `counts: {blocking, suggestion, unverified}`：例如「1 項建議 · 0 項阻塞」。

## 6. 事件與 MCP

- SSE `work.variant_changed` 新增幾個欄位：`applied_from`（同步）、`undo_of`（撤銷）、`ai_job_id`（AI）。
- MCP：新增 `variants_undo`、`variant_checklist`；`variants_apply` 支援 mode、decisions、dry_run。AI 路由不開給 MCP。
