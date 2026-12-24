# QC-161 M4／M5 後端缺口清單

> **歷史文件（QC-161）。** 當時的紀錄，不再更新。現行資料見[文件索引](../README.md)。

- 盤點：qc-backend，2026-12-01，`main` 5979335
- 依據：
  - [重構方案](../qiu-creator-UI-UX-optimization.md) §10、§11、§13，以及 §20 的 M4／M5
  - 核准原型 PT-20261130-003（`docs/design/prototype/changes.json`；畫板截圖 `docs/evidence/qc161-m1-prototype/` V-03～V-06）
  - [決策記錄](../decisions.md) 2026-11-30、2026-12-01：AI 直接寫入、寫入前留快照、可撤銷
- 對照的程式：
  - `packages/contracts/src/{variants,publish-data,publishing,ai-text}.ts`
  - `services/mac-server/src/routes/{variants,ai-text,publishing}.ts`
  - `services/mac-server/src/variants/variant-service.ts`
  - `services/mac-server/src/ai/extract-tasks.ts`
  - `packages/agent-sdk/mcp/{read-tools,write-tools}.ts`
  - 前端現有的計算：`apps/mac/src/renderer/publish/publish-model.ts`
- 只做盤點，沒有改程式。

原型帳本寫了「不新增資料或 API」。對照之後，大部分能力確實已經有了（見第 2 節）。但第 1 節的幾項，照原型的畫法做會出現錯誤行為或做不出來，需要後端補。

## 0. 摘要

| # | 缺口 | 影響 | 大小 | MCP |
| --- | --- | --- | --- | --- |
| G1 | 撤銷整批 AI 寫入或同步時，會一併蓋掉之後的手改 | V-04「全部撤銷」、每欄「撤銷」，V-05「每個平台各自可撤銷」 | M | 要 |
| G2 | 同步沒有「只填空白」、逐項保留或替換，也沒有預覽 | V-05 兩個步驟 | M | 要 |
| G3 | 草稿箱的硬上限和原型的「建議、不阻擋」矛盾；規則沒有分層；沒有共用的檢查清單 | V-06 發布檢查 | M（含一項待決） | 要（讀取工具） |
| G4 | 欄位級 AI（優化標題、AI 縮短）仍是候選，不是直接寫入 | V-03／V-04 的「優化標題」「AI 縮短」 | M | 不用（AI 路由只限本人，維持排除） |
| G5 | Agent 寫入被標成 `user`，顯示成「已手改」，歷史也看不出是哪個 Agent | V-04「已手改」、歷史檢查器 | S～M | 只改說明 |
| G6 | 填寫進度（n/m）的規則只在 App 裡 | 平台切換器、狀態列、發布快覽 | S | 可選 |
| G7 | 「原稿已更新」提示沒有可靠的依據 | §13.4（原型沒畫） | S，建議延後 | 不用 |

建議 M4 動工範圍：G1、G2、G3、G4、G5、G6。G7 延後。G3 有一項要總監決定（見 G3 的「待決」）。

## 1. 缺口

### G1　撤銷整批 AI 寫入或同步時，不能蓋掉之後的手改

**現況**
- 智能完善是 `POST /api/v1/works/:id/ai/extract`。
  - 每個欄位各寫一個 revision，`field_marks[f]='ai'`。
  - 結果帶 `before_revision`，每個欄位也帶自己的 `revision`（`publish-data.ts` 的 `ExtractPublishDataResultSchema`）。
- 撤銷是 `POST /api/v1/works/:id/variants/:platform/revert`，參數是 `to_revision` 和 `fields?`（`variant-service.ts` 的 `revert()`）。
  - 它會把指定欄位**無條件**設回 `to_revision` 當時的值，連 marks 也一起設回。
  - `base_revision` 只檢查整個平台的 revision；App 送目前的 revision 就一定會通過。
- 同步是 `POST …/variants/apply`。結果有每個平台的 `before_revision`，撤銷時也是用同一個 `revert`。
- 前端用 `aiWriteOf()`，從歷史推算出單一欄位的 AI 寫入是哪個 revision（`publish-model.ts`）。

**問題**：AI 填入摘要和標籤之後，使用者又改了摘要（mark 變成 `user`），再按橫幅的「全部撤銷」。這時 revert 會把摘要退回 AI 之前的值，**使用者的手改就被蓋掉**了。雖然歷史裡還找得到，但這違反「手改欄位不被批量 AI 覆蓋」的規定。撤銷同步也一樣。

**建議**
- 新增 `POST /api/v1/works/:id/variants/undo`，或在 revert 加上守門參數。我推薦新增路由，因為回應形狀和 revert 不同。
  - 請求：`{ changes: [{ platform, base_revision, write_revision, fields? }] }`。`write_revision` 是那次寫入的 revision；同步可以一次帶多個平台。
  - 規則：某個欄位「目前的值」等於 `write_revision` 那時的值，才退回寫入前一版的值和 mark；不相等就略過，並回報 `changed_since`。
  - AI 批次撤銷時，`write_revision` 可以用 `ai_job_id` 代替。伺服器從 `platform_variant_revisions.ai_job_id` 找出該 job 寫過的欄位和各自的 revision。
  - 回應：每個平台、每個欄位的 `result: 'reverted' | 'kept_changed' | 'same'`，加上新的 `variant`。某個平台的 base 過期時，回報 `revision_conflict`，其他平台照做，做法和 apply 一致。
- 撤銷本身也要寫一個新的 revision，所以「撤銷的撤銷」可以從歷史恢復。
- 契約：`UndoVariantChangesRequestSchema`、`UndoVariantChangesResponseSchema`。
- 舊的 `revert` 保留，給歷史檢查器的「恢復到這一版」用；這個動作是使用者明確選的版本，可以覆蓋。

**MCP**：要同步。新增 `variants_undo`（write），或把 `variant_revert` 的說明改成指向它；同時更新 `coverage.ts`。

**大小**：M。服務、路由、契約、MCP 加測試，約 1 天。

### G2　同步到其他平台：只填空白、逐項保留或替換、預覽

**現況**
- `POST /api/v1/works/:id/variants/apply`（`ApplyVariantFieldsRequestSchema`）的參數是 `from`、`fields`，以及各自帶 `base_revision` 的 `targets[]`。
- 每個欄位會先用 `adaptToPlatform()` 按目標平台調整（標籤截斷、封面重裁；標題或摘要超限就不寫），**有值就直接覆蓋**。
  - 只有值完全相同才略過（`same`）。
  - 寫入後 mark 一律變成 `user`。
- 不會寫回原稿。每個目標平台各寫一個 revision。
- 前端用 `applyRows()` 算出預覽和 `replacesUser`。

**缺口**
1. **沒有處理方式**。原型 V-05 預設「只填空白欄位」，「逐項比較後覆蓋」時要能逐格保留或替換。現在的 API 只有「全部覆蓋」。前端雖然可以把「保留」的欄位拿掉再送，但送出前和送出後之間如果目標平台被別人改了，伺服器沒辦法守住「只填空白」。
2. **「空白」沒有定義**。建議：目標欄位沒有自己的值（`*_source='work'` 或摘要為 null），而且 mark 不是 `user`，就算空白。跟隨原稿的標題也算空白。這和原型「AI 填入空白與跟隨原稿的欄位」的說法一致，也和 extract 的 `canFill()` 相同，但 extract 還允許覆蓋 `ai` 欄位。同步要不要也允許覆蓋 `ai` 欄位，見下方「待決（小）」。
3. **影響預覽**。V-05 要顯示「預計影響：2 個平台 · 3 類欄位 · 5 個空白欄位會被填入」，第二步要列出衝突欄位的「目前／來自公眾號」。
4. **歷史看不出是同步**。來源 `applied_from` 只寫進事件流，revision 的 `source` 只有 `override`／`ai`／`draft`／`edit`。歷史檢查器沒辦法寫「從公眾號同步」。

**建議**
- `ApplyVariantFieldsRequestSchema` 加兩個參數：
  - `mode: 'fill_empty' | 'choose'`，預設 `fill_empty`。舊的 App 沒送這個參數，所以預設值要定好；建議舊 App 送的請求維持現行的覆蓋行為，見下方「相容」。
  - `decisions?: [{ platform, field, action: 'keep' | 'replace' }]`，在 `choose` 模式下逐格指定。
- `fill_empty`：伺服器在寫入當下再判斷一次欄位是不是空白，不是空白就略過，回報 `reason: 'kept_existing'`。
- 新增 `dry_run: true`：不寫入，回傳每個平台、每個欄位的 `{ result, reason, current, incoming, is_blank, mark }`，以及合計數字。原型的影響數字和衝突列表都用這個結果，前端不必再自己算一份。
- `ApplyFieldOutcomeSchema.reason` 增加 `kept_existing`、`kept_by_user`。
- revision 的 `source` 增加 `'sync'`，並在 revision 存 `applied_from`。`VariantOverrideRevisionSchema` 跟著加上 `applied_from?: Platform | null`。
- 同步寫入的 mark 維持 `user`：同步是使用者主動的動作，之後的批量 AI 也不能覆蓋。顯示時可以用 `source='sync'` 寫「已同步」，不寫「已手改」。
- 相容：沒有帶 `mode` 的請求維持現行「覆蓋」行為（MCP 的 `variants_apply` 現在就是這樣）。新版 App 一律帶上 `mode`。
- 待決（小）：`fill_empty` 要不要也把 AI 填入的欄位當空白？我建議不要，只填真正空白和跟隨原稿的欄位。AI 填入的欄位要覆蓋時，應該在第二步明確列出來讓使用者選。

**MCP**：要同步。`variants_apply` 的 inputSchema 和說明要加上 `mode`、`decisions`、`dry_run`。

**大小**：M。約 1～1.5 天，含 migration（revision 加 `applied_from`、source 允許 `sync`）。

### G3　規則分層與發布檢查清單（M5）

**現況**
- `PLATFORM_LIMITS`（`variants.ts`）全部是參考值，`checkVariantLimits()` 只產生 warning，不分嚴重程度。
- 公眾號草稿箱 `POST /api/v1/works/:id/publications` 的 `DraftFieldsSchema`（`publishing.ts`）是**硬上限**：標題 1～64 字、`digest` 最多 120 字。`cover_asset_id` 必填，而且只能是圖片素材，不能是影片畫格。超過就回 400。
- 檢查清單目前沒有共用的實作，前端的 `PublishGlance` 只有填寫進度。

**問題**
1. **原型和實際行為矛盾**。V-06 寫「摘要：超出建議 9 字（建議，不阻擋）」，主按鈕是「傳到草稿箱」。但摘要超過 120 字時，傳到草稿箱實際會回 400。照原型做的話，使用者會在交付時才碰到錯誤。
2. §10.9 要求規則分成「阻塞錯誤／建議警告／未核實」，並集中管理。現在沒有分層，標題、摘要、預覽、發布各自讀不同的地方：限制在 `PLATFORM_LIMITS`，草稿的上限寫在 `DraftFieldsSchema`。
3. 檢查項要依平台和作品類型產生，點下去要能跳到對應欄位。Agent 也應該能讀到同一份結果。

**建議**
- 在 `PLATFORM_LIMITS` 的每條規則上標明依據：`basis: 'hard' | 'recommended' | 'unverified'`。草稿箱的上限從同一處讀取，`DraftFieldsSchema` 改成引用這裡的數字。
- 在 contracts 新增純函式 `publishChecklist(platform, view, ctx)`。
  - `ctx` 包含作品類型、轉送帳號狀態、是否有交付動作。
  - 回傳 `items: [{ id, field, level: 'ok' | 'suggestion' | 'blocking' | 'unverified', reason_code, params, blocks: DeliveryAction[] }]`。
  - App、伺服器和 MCP 用同一份。
  - 阻塞只擋相關的交付動作。例如摘要超過 120 只擋「傳到草稿箱」，不擋「複製到公眾號」。
- 新增 `GET /api/v1/works/:id/variants/:platform/checklist`，回傳伺服器用目前資料算出的清單，給 Agent 和交付前的最後檢查用。`POST …/publications` 在建立任務前也跑同一份清單，遇到阻塞項就回 `422 checklist_blocked`，並附上項目。
- 待決（請總監決定）：摘要超過 120 字時，「傳到草稿箱」要怎麼處理？
  - (a) 標為阻塞，只擋草稿箱，提示「AI 縮短」或手動修改。**推薦**：結果誠實、可以預期。
  - (b) 由伺服器自動截到 120 字再送，清單標成建議。原稿不會變，但送出去的摘要和畫面上看到的不一樣。
  - (c) 照原型只標建議，送出時才失敗。不推薦。
  - 選 (a) 的話，原型 V-06 的那一行要改成「超出草稿箱上限 N 字 · 傳到草稿箱前要縮短」。這屬於文案或狀態修正，要不要重新核准請總監判斷。

**MCP**：要同步。新增讀取工具 `variant_checklist`（read），`coverage.ts` 加上路由。

**大小**：M。contracts、路由、publications 前置檢查加測試，約 1～1.5 天。

### G4　欄位級 AI 直接寫入（優化標題、AI 縮短）

**現況**
- `POST /api/v1/works/:id/ai/suggestions`（`PlatformSuggestionsRequestSchema`）產生的是候選。App 選定之後用 PATCH 寫入，mark 變成 `user`，看不出是 AI 寫的，也不能用 AI 的撤銷。
- extract 可以只做單一欄位（`fields: ['title']`），而且是直接寫入、標 `ai`。但它有兩個限制：
  - 遇到 `user` 欄位一律略過，所以使用者手改過的摘要，不能用「AI 縮短」。
  - 只能從正文重新產生，不能「以目前的值為基礎去縮短或優化」。

**建議**：在 `ExtractPublishDataRequestSchema` 加上：
- `instruction?: 'fill' | 'optimize' | 'shorten'`，預設 `fill`，也就是現在的行為。
- `target_chars?`：`shorten` 時預設為平台上限。
- `explicit?: true`：使用者在這個欄位上主動按的 AI，即使欄位是 `user` 也照樣寫入。寫入前一樣留 revision，寫入後標 `ai`，可以用 G1 撤銷。批量的「AI 智能完善」不能帶 `explicit`，所以手改的欄位照舊受到保護。

`optimize` 和 `shorten` 用欄位目前的值加上正文摘要當輸入，輸出一樣走 structured output。候選式的 `ai/suggestions` 保留，給「換一批」或需要多個選項的地方用。

**MCP**：不同步。AI 路由只限本人，`coverage.ts` 已經排除，排除理由不變。

**大小**：M。extract-tasks、prompt、假服務加測試，約 1 天。

### G5　Agent 寫入不要算成「已手改」

**現況**：`variant-service.ts` 的 `patch()` 在任何寫入者（包括 MCP 的 `variant_update`）改了欄位之後，都把 mark 設成 `user`。revision 沒有記錄寫入者。

**問題**：Agent 改的標題會顯示「已手改」。歷史檢查器也寫不出是哪個 Agent 改的，不符合「標明是哪個 AI 或 Agent」的規定。保護規則本身沒問題：批量 AI 不應該覆蓋 Agent 的寫入。

**建議**
- `VariantFieldMarksSchema` 的值加上 `'agent'`。
  - `canFill()` 和 G2 的「空白」判斷，都把 `agent` 和 `user` 一樣視為已寫入、受保護。
  - App 顯示「Agent 已改」，不顯示「已手改」。
- revision 加上 `actor`（principal 的 kind 和名稱，和作品歷史的做法一致）。`VariantOverrideRevisionSchema` 跟著加上這個欄位。

**MCP**：只改說明（`variant_update` 註明會標成 Agent），不新增工具。

**大小**：S～M，約半天，含 migration。

### G6　填寫進度的規則集中

**現況**
- `completionOf()`、`overOf()` 在 `apps/mac/src/renderer/publish/publish-model.ts`。規則是：跟隨原稿的標題和作品封面算已填；超限也算已填；小紅書 3 欄，其他平台 4 欄。
- `work-v2.ts` 和 `PublishGlance.tsx` 都用這份結果。
- `GET /api/v1/works/:id/variants` 一次回傳四個平台的 `VariantView`，資料已經足夠。

**缺口**：不是功能缺口。問題是規則只在 App 裡，Agent、MCP 和之後的 iPad 版會各算一份，§10.9 也要求規則集中。另外，V-04 的狀態列和切換器要分清楚「n/m 已填」、「超限」、「衝突」，G3 的清單也要用同一份「已填」定義。

**建議**
- 把 `completionOf()` 和 `overOf()` 搬到 contracts 的 `platformCompletion(platform, view)`，App 改成引用 contracts。
- 可選：`VariantView` 加上 `completion: { filled, total, missing[], over }`，由伺服器算好。

**MCP**：可選。如果伺服器加了 `completion`，`variant_get` 會自動帶出，不需要新增工具。

**大小**：S，約半天。

### G7　「原稿已更新」提示（§13.4）

**現況**：覆寫值不記錄寫入時原稿的 revision。舊表的 `source_work_revision_id` 只對 QC-084 以前的草稿有意義。

**建議**：延後。原型沒有畫這個提示，方案也說「不能可靠識別時，不新增虛假的『已過期』狀態」。如果之後要做，就在每次覆寫時記錄 `work_revision_id`，在 `VariantView` 回傳每個欄位的 `based_on_work_revision`。

**大小**：S。**MCP**：不用。

## 2. 已有、不需要後端改動的部分

| 原型或方案要求 | 現有能力 |
| --- | --- |
| 標題「跟隨原稿／自訂」 | `VariantView.title_source`；PATCH `title: null` 就恢復跟隨 |
| 標籤、封面「改回跟隨原稿」（原型待決第 6 題，M4 小幅增強） | PATCH `tags: null`、`cover: null` 已經是恢復跟隨，只缺前端入口 |
| 摘要不跟隨原稿 | 刻意設計（QC-138），`summary` 為 null 就是空的 |
| 正文永遠跟隨原稿 | `body_source`；不能寫正文，只能清掉舊的 `legacy_override` |
| 手改的欄位不被批量 AI 覆蓋 | extract 的 `canFill()` 會略過 `user`，寫入前再查一次（`writeAi`）。撤銷時的漏洞見 G1，Agent 寫入的標示見 G5 |
| 寫入前留快照 | 每次寫入都是新的 revision（`GET …/variants/:platform/revisions`） |
| 「AI 填入」標示和單一欄位撤銷 | `field_marks`；`aiWriteOf()` 從歷史推算寫入的 revision。撤銷的安全性見 G1 |
| 封面 2.35:1 與 1:1、裁切不破壞原檔 | `cover.crop`、`crop_square`（QC-138） |
| 同步時封面按目標比例重裁、不寫回原稿 | `adaptToPlatform()` 加上 apply |
| 平台交付狀態（已提交草稿） | `GET /api/v1/works/:id/publications`、`/publications/summary` |
| 草稿箱連線狀態（V-06「已連接轉送服務 · 我的賬號」） | `GET /api/v1/publishing/accounts` |
| 公眾號排版主題（V-06 正文項） | `VariantView.layout_theme_effective` |
| 項目常用標籤 | 前端 `frequentTags()` 用作品列表計算，不需要 API |
| 預覽用的有效內容 | `VariantView` 已經把覆寫值套到原稿上（§11.1） |

## 3. 建議的順序與相依

1. G5（mark 和 actor）先做：G1、G2 的「空白」和撤銷判斷都要用到它。
2. 接著做 G1（撤銷），然後 G2（同步）：兩者共用「欄位從某次寫入之後有沒有被改過」的判斷。
3. G6 和 G3 的 contracts 部分（規則分層、`publishChecklist`）可以平行做；G3 要先等總監決定摘要超限怎麼處理。
4. 最後做 G4（欄位級 AI）：它依賴 G1 的撤銷。

合計大約 5～6 個工作天，含測試和 MCP 覆蓋。每項都會改契約，前端 M4 可以先照本文的契約草案接，契約定案後再對齊。
