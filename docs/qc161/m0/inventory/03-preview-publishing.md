# 預覽分頁功能盤點（右側邊欄 › 預覽）

倉庫：`/Users/feature/code/qiu-creator-qc161-m0`（分支 `qc161-m0`，HEAD `8e78086`）。全程只讀，沒有改任何檔案。沒有啟動 App；畫面上的實際呈現一律標 NOT_VERIFIED。

先說幾個關鍵結論：

- **四個平台裡只有公眾號有對外遞送**，而且只在 Markdown 文章上：複製到剪貼簿、匯出圖片、另存 HTML，以及經使用者自己的 Cloudflare 轉送服務傳到草稿箱。草稿箱直傳會真的呼叫微信官方介面，但只建或改草稿，不發表。
- **小紅書、抖音、視頻號沒有任何複製、匯出或上傳動作。**
- `PublicationTask`／`PlatformAdapter` 只出現在文件，程式碼裡沒有這兩個介面。
- 所有平台上限都是「參考值」，沒有核對過真實平台。

---

## 1. 頂列平台分頁與分頁上的標記

**平台清單**
- 預設四個平台：`PLATFORMS`（`packages/platform-preview/src/templates.ts:10`）。
- 影片作品只有抖音、視頻號：`VIDEO_PLATFORMS`（`apps/mac/src/renderer/video-work.ts:15`），由 `VideoWorkEditor.tsx:950` 傳入。
- 分頁名稱用 `PLATFORM_SHORT_KEY`（`PreviewPanel.tsx:55-57`）。

各標記由 `PreviewPanel.tsx:556-600` 決定：

- **n/total（例如 `2/4`）**
  - 代表「發布資料」已填幾欄。
  - 計算：`completionOf(p, valuesOf(p))`（`publish/publish-model.ts:70-79`）。
  - 欄位來自 `platformFields()`（`packages/contracts/src/publish-data.ts:100-104`）：
    - 小紅書沒有摘要，只有 標題／標籤／封面，total = 3。
    - 其他平台有 標題／摘要／標籤／封面，total = 4。
  - 「已填」的判斷（`publish-model.ts:46-57`）：
    - 標題 trim 後不是空字串。跟隨原稿的標題也算已填。
    - 摘要 trim 後不是空字串。
    - 標籤至少 1 個。
    - `coverUrl !== null`。作品封面或貼圖第一張也算。
  - 超過上限仍算已填（`publish-model.ts:38`）。
  - 未填滿時顯示 `pv-tab__done`（`PreviewPanel.tsx:583-585`）。
- **綠色勾**
  - 條件：`filled === total`（`PreviewPanel.tsx:563, 578-581`）。
  - 樣式 `.pv-tab__full { color: var(--qc-ok) }`（`publish/publish-data.css:34-37`）。
- **琥珀色點 `pv-tab__todo`**
  - 條件：未填滿，而且沒有超出上限（`PreviewPanel.tsx:587-591`）。
  - 背景 `--qc-warn`（`publish-data.css:23-28`）。
- **紅點：超出上限 `pv-tab__warn`**
  - 條件：`overLimit(model)`（`PreviewPanel.tsx:190-198`）。只看四項：標題字數、正文字數、圖片張數、標籤數，各自對照 `PLATFORM_LIMITS`。
  - 有這個紅點時就不顯示琥珀點。
  - `styles.css:2718-2723` 原本是 `--qc-warn`，但 `publish-data.css:20-22` 用更具體的選擇器改成 `--qc-bad`，所以實際是紅色。
  - e2e 的步驟名稱還寫「橘點」（`editor-preview.spec.ts:436`）。
- **紅點：409 版本衝突 `pv-tab__bad`**
  - 條件：`states.get(p)?.status === 'conflict'`（`PreviewPanel.tsx:559, 592-598`）。
  - 衝突來源：`OverrideSession.save()` 收到 409 時進入 `enterConflict`（`preview/override-session.ts:196-198, 211-219`）。
  - 背景 `--qc-bad`（`styles.css:2725-2727`）。
  - 與「超出上限」紅點同色，可以同時出現（兩個紅點並排）。
- **側邊欄「預覽」上的點**：任一平台 `overLimit` 時，經 `onOverLimit` 通知（`PreviewPanel.tsx:524-527`）。

**判斷上的落差（已核對程式碼）**
- 分頁紅點不檢查摘要超長。`Completion.over` 雖然有算，但 renderer 沒有用到（grep 只在 `PreviewPanel.tsx:562` 用到 `completionOf`）。
- 分頁紅點的圖片上限用 `limits.imagesMax`（`PreviewPanel.tsx:259`），沒有用 `imagesLimit(platform, work.type)`。所以公眾號貼圖的 20 張參考上限不會讓分頁亮紅點。封面卡片用的是 `imagesLimit`（`CoverCard.tsx:225`）。

**i18n（zh-Hant）**
- `publish.tabDone`「已填 {filled}／{total}」：`packages/i18n/src/catalog/publish.ts:11`
- `library.overLimit`「超出上限」：`library.ts:161`
- `library.versionConflict`「版本衝突」：`library.ts:164`
- `editorSide.overLimit`「有平台超出上限」：`editorSide.ts:18`
- `library.platform`：分頁列 aria-label
- 分頁 tooltip：`{平台} · 已填 n／total[ · 超出上限]`（`PreviewPanel.tsx:574`）。tooltip 不提衝突。

| 現有入口 | 實際行為 | 資料欄位（API 路由或欄位） | 元件或路由（檔案路徑:行） | 既有測試 |
|---|---|---|---|---|
| 平台分頁（Tabs） | 切換平台；計數晶片點擊時用 `open` 帶到指定平台 | `GET /api/v1/works/:id/variants`（`routes/variants.ts:58`） | `PreviewPanel.tsx:546-603, 314-340` | `editor-preview.spec.ts` |
| n/total、綠勾、琥珀點 | 發布資料完成度 | VariantView `title/summary/tags/cover` 加上 pending | `publish-model.ts:46-79`；`PreviewPanel.tsx:560-591` | `publish-data.spec.ts`（斷言「已填 4／4」，:159）；`apps/mac/test/publish-data.test.ts`（完成度） |
| 紅點：超出上限 | 標題／正文／圖片／標籤超過參考上限 | `PLATFORM_LIMITS`；`charCount` | `PreviewPanel.tsx:190-198, 587-589` | `editor-preview.spec.ts`（:436-443） |
| 紅點：版本衝突 | PATCH 收到 409，上方出現「另一處改了…」的「保留我的／使用對方的」 | PATCH `…/variants/:platform` 加 `base_revision` | `PreviewPanel.tsx:592-598, 817-860`；`override-session.ts:211-240` | `editor-preview.spec.ts`（:462「409：另一處改了標題」）；`override-session.test.ts` |

找不到任何測試去斷言琥珀點 `pv-tab__todo`、綠勾 `pv-tab__full`，或分頁上的 `版本衝突` 圖示（grep `e2e/specs` 與 `apps/mac/test` 都沒有命中）。

---

## 2. 右上「跟隨」按鈕

- **偏好欄位**：`PreviewPrefs.follow: boolean`（`preview/preview-prefs.ts:107-112`）。
- **預設值**：`true`（`preview-prefs.ts:114-118`）。
- **是否保存**：會。存在 `localStorage` 的 `qc.preview.v2`，和 `zoom`、`screen` 存在同一筆 JSON（`preview-prefs.ts:120, 133-155`）。讀取時只要值不是 `false` 就當成 `true`（`:142`）。
- **按下時**：`setPrefs({ follow: !prefs.follow })` 會立刻寫回 localStorage（`PreviewPanel.tsx:302-308, 605-616`），按鈕帶 `aria-pressed`。

**實際行為**
1. 編輯器游標以 Markdown 原稿位移傳入：`caret={selectionRange?.start}`（`EditorPage.tsx:1312`）。
2. `phoneModel()` 用 `blockAt()` 找出游標所在的非圖片區塊，得到 `model.current`（`PreviewPanel.tsx:228-239`；`preview-prefs.ts:157-170`）。
3. `follow` 為 true 而且 `model.current` 改變時，`followTick` 加 1（`PreviewPanel.tsx:487-493`）。
4. `PreviewStage` 只在「正文」畫面，把正文頁捲到 `.curp` 區塊，位置是頂端往下 160px。動畫允許時平滑捲動（`preview/PreviewStage.tsx:228-239`）。

**限制（已核對程式碼）**
- **只控制捲動，不控制高亮。** `.curp` 高亮不論開關都會套用（`PhoneScreens.tsx:342`；`phoneModel` 不讀 `prefs.follow`）。提示文字卻寫「正文捲到同一段並高亮」（`previewPanel.ts:22`）。
- **只有一般文章編輯器有作用。** `ImagePostEditor.tsx:1084` 與 `VideoWorkEditor.tsx:947` 沒有傳 `caret`，貼圖和影片作品上這個按鈕沒有效果。
- **公眾號 Markdown 文章上捲不動。** 這時正文畫面顯示排版器的 `wechatHtml`（`PhoneScreens.tsx:454-461`），裡面沒有 `.curp`（grep `curp` 只在 PhoneScreens／PreviewStage），所以捲動不會發生。
- **舊版正文覆蓋時不追蹤。** `legacy_override` 狀態下 `current = null`（`PreviewPanel.tsx:229`）。

**i18n**
- `previewPanel.follow`「跟隨」：`packages/i18n/src/catalog/previewPanel.ts:21`
- `previewPanel.followHint`「跟隨編輯位置：左邊打字時，正文捲到同一段並高亮」：`:22`

| 現有入口 | 實際行為 | 資料欄位 | 元件或路由 | 既有測試 |
|---|---|---|---|---|
| 「跟隨」切換鈕 | 切換捲動追蹤；寫入 localStorage | localStorage `qc.preview.v2`.`follow` | `PreviewPanel.tsx:605-616, 487-493`；`PreviewStage.tsx:228-239`；`preview-prefs.ts:107-155` | `editor-preview.spec.ts`（:172-176 預設 `aria-pressed=true`；:194 `.curp` 高亮）；`preview-stage.test.ts`（「defaults to … follow on; remembers changes」、「follows the caret block」） |

e2e 沒有測「關掉跟隨後不捲動」。

---

## 3. 跟隨原稿／自訂

**儲存模型**
- 依據 QC-084 的 `VariantViewSchema`（`packages/contracts/src/variants.ts:483-539`）。
- 平台版本只存覆蓋值，值為 `null` 就代表跟隨作品。
- 每個欄位有對應的 `*_source: 'work' | 'override'`：`title_source`、`cover_source`、`images_source`、`tags_source`（`variants.ts:494-508`）。
- 渲染層用 `overrideOf()` 與 `isOwn()` 判斷，pending 優先（`override-session.ts:53-68`）。
- **`field_marks`**（`variants.ts:409, 515-520`）：記錄 `title/summary/tags/cover` 最後由誰設定，值是 `ai` 或 `user`；跟隨中或空的欄位沒有標記。AI 提取只填不是 `user` 的欄位。
- **舊欄位 `inherit`**：QC-045/046 時代的 `inherit: boolean` 還留在 `PlatformVariantRecordSchema` 與舊 `PatchVariantRequestSchema`（`variants.ts:244, 283`）。

| 欄位 | 預設跟隨什麼 | 如何變成「自訂」 | 預覽分頁內如何改回跟隨 | 依據 |
|---|---|---|---|---|
| 標題 | 作品標題（即時跟隨未存草稿 `source.title`） | 在標題卡打字，或點「自訂」把目前值寫成覆蓋 | 有：標題卡的 `RadioGroup`「跟隨原稿／自訂」，選跟隨就送 `title: null` | `PublishData.tsx:628-665`；`PreviewPanel.tsx:219` |
| 標籤 | 作品標籤 | 在標籤卡加入或刪除任何標籤，就寫入覆蓋 | 沒有入口（grep 不到 `tags: null`）。只能靠 AI「撤銷／全部撤銷」、套用的撤銷（revert 到較早版本），或 API PATCH `tags:null` | `PublishData.tsx:897-900`；`variants.ts:571` |
| 封面 | 作品封面（貼圖作品是第一張圖） | 挑圖、裁切、AI 生成、上傳、素材庫，都會寫 `cover` | 沒有獨立的跟隨按鈕。貼圖挑封面時改寫 `images` 順序並送 `cover: null` | `CoverCard.tsx:203-221` |
| 圖片順序 | 作品圖片 | 預覽分頁內只有貼圖挑封面會寫 `images` | 預覽分頁內沒有 | `CoverCard.tsx:216`；`variants.ts:560-570` |
| 摘要／描述 | 不跟隨，寫入前一律是 `null`。小紅書沒有這欄 | 在摘要卡打字或「用這個」 | 清空即可（空字串在送出時轉成 `null`） | `variants.ts:510-514, 575-578`；`override-session.ts:77-80` |
| 正文 | 一律由原稿即時推導（`deriveVariantBody`），新資料不存 | 不能自訂：送字串 body 會回 400 `body_not_editable` | 舊資料的 `legacy_override` 會出現橫幅「改回跟隨原稿」，送 `body: null` | `variants.ts:386-393, 547-553`；`PreviewPanel.tsx:635-653` |
| 公眾號排版主題 | `layout_theme` 為 null 時，用上次選的主題，再不然用素箋 | 從主題選單挑選，立即 PATCH `layout_theme` | 預覽分頁內沒有回到「跟隨上次選擇」的入口（API 可送 `null`） | `variants.ts:524-534, 584`；`override-session.ts:273-307` |

**儲存行為**（`override-session.ts:146-209`）
- 標題與摘要打字後停 800ms 自動存；輸入法組字中不存。
- 其他欄位立即存。
- 每次都帶 `base_revision`。收到 409 不會覆寫，改成「保留我的／使用對方的」。

**i18n**
- 卡片上：`publish.follow`「跟隨原稿」（`publish.ts:58`）、`publish.own`「自訂」（`:59`）、`publish.titleSource`「標題來源」（`:57`）。
- 橫幅與衝突：`previewPanel.followSource`「改回跟隨原稿」、`previewPanel.following`「跟隨原稿」、`legacyBody`（`previewPanel.ts:26-28`）。

| 現有入口 | 實際行為 | 資料欄位 | 元件或路由 | 既有測試 |
|---|---|---|---|---|
| 標題「跟隨原稿／自訂」 | 跟隨送 `title:null`；自訂寫入目前值 | PATCH `/api/v1/works/:id/variants/:platform`（`routes/variants.ts:102`），`title`、`title_source` | `PublishData.tsx:652-665` | `editor-preview.spec.ts`（:199-218、:274）；`publish-data.spec.ts`（:121、:184）；`override-session.test.ts`（第一個 it）；`services/mac-server/test/variants.test.ts`（「set, follow again with null…」） |
| 舊正文橫幅「改回跟隨原稿」 | PATCH `body:null` 後 refresh | `body_source` | `PreviewPanel.tsx:635-653` | `variants.test.ts`（「rejects a body」）；`variant-overrides-migration.test.ts`。renderer 端的 e2e：NOT_VERIFIED（grep 不到） |
| 衝突橫幅 | 保留我的＝在最新版上寫入我的；使用對方的＝丟掉 pending | 409，`conflict.fields` | `PreviewPanel.tsx:817-860` | `override-session.test.ts`；`editor-preview.spec.ts` |

---

## 4. 每個平台的三個畫面

畫面順序是 `SCREENS = ['publish','feed','body']`（`preview/phone-model.ts:11`）。

- 首次開啟落在「刷到時」（`preview-prefs.ts:116`），之後記住上次停留的畫面。
- 「發布資料」是手機外的卡片；「刷到時」與「正文」在模擬手機裡（`phone-model.ts:14`；`PreviewStage.tsx:279, 326`）。
- 雙指水平滑動或 ←／→ 可以切換畫面（`PreviewStage.tsx:147-183`）。

### 4a. 發布資料（`publish/PublishData.tsx`、`CoverCard.tsx`、`ApplyDialog.tsx`）

卡片：標題、摘要／描述（小紅書沒有）、標籤、封面，底部有一張「刷到時」縮圖（`PublishData.tsx:341-414`）。

**AI 從正文提取**（`ExtractTools`，`PublishData.tsx:1041-1166`）
- 快捷鍵 ⌥⌘E。
- 第一次使用會跳出說明對話框，告知正文與正文圖片縮圖會送到使用者在設定選的雲端模型。勾「之後不再說明」會存 localStorage `qc.publish.extractIntroSeen`（`:1026`）。
- 以下情況停用：離線、正文為空、尚未設定 AI，或已在執行中。
- 執行中按鈕變成「停止」。
- 服務端規則（`publish-data.ts:24-31`）：
  - 逐欄寫入，每一欄各成一個 `ai` revision。
  - 只填空的、跟隨中的，或上次由 AI 寫入的欄位。
  - `user` 改過的欄位跳過。
  - 封面只從作品本身的圖片挑，不會生成新圖。

**撤銷／重做／全部撤銷**（`extract-session.ts:292-349`）
- 撤銷：revert 到該欄 AI 寫入前一版。
- 重做：revert 回 AI 寫入的那版。
- 全部撤銷：revert 到 `before_revision`。
- 以上都是新 revision，打到 `POST …/variants/:platform/revert`。
- 收到 409 時提示 `publish.revertConflict`。

**候選與重新提煉**
- 標題候選：AI 候選加上影片理解結果的標題，點一下就換上（`PublishData.tsx:685-721`）。
- 方向鈕「更口語／帶數字／提問式」與「換一批」只重新產生候選，不改標題（`:722-749`）。
- 摘要「重新提煉」（`:784-797`）：
  - 欄位被使用者改過時，只產生建議，不覆寫。
  - 否則對該欄重新提取。
- 提取時被跳過的欄位會自動產生淡色建議（`:257-274`）。

**AI 標籤建議**
- 「AI 建議 · 點一下加入」，或按鈕「AI 建議標籤」（`PublishData.tsx:962-1015`），走 `POST /api/v1/works/:id/ai/suggestions`（`routes/ai-text.ts:74`）。

**項目常用標籤**
- 取作品第一個項目，讀最多 200 件作品，排除自己，按使用次數取前 8 個（`PublishData.tsx:841-875`；`publish-model.ts:177-195`）。

**封面**（`CoverCard.tsx`）
- 裁切框以比例存成 `crop`；公眾號另有 1:1 的 `crop_square`。原圖檔不會被裁切。
- 拖曳或方向鍵調整，最小為原圖的 1/10（`:72-147, 303-338`；`variants.ts:193-216`）。
- 來源分頁：
  - 正文圖片（貼圖作品顯示「貼圖」，影片作品顯示「影片畫格」，取 8 格）
  - AI 生成：過往生成的封面，或「生成新的…」，先顯示費用，一次生成 4 張
  - 上傳：存進素材庫
  - 素材庫：最多 60 張（`:342-447, 459-842`）

**套用到其他平台**
- 每張卡片都有這個入口。打開確認單，預設勾選所有可套用的平台（`ApplyDialog.tsx`）。
- 送出：`POST /api/v1/works/:id/variants/apply`（`routes/variants.ts:174`）。
- 調整規則在 `adaptToPlatform`（`publish-data.ts:154-229`）：
  - 標題或摘要超過目標上限：不寫入。
  - 標籤：只取前 N 個。
  - 封面：依目標比例，以來源裁切框中心重新裁。
- 每個平台可以各自撤銷（`ApplyDialog.tsx:229-250`）。

### 4b. 刷到時（`preview/PhoneScreens.tsx:148-307`）

- 唯讀模擬。點標題或封面會跳回「發布資料」並聚焦對應欄位（`PreviewPanel.tsx:506-509`）。
- 版面依平台不同：
  - 小紅書：雙欄格狀
  - 公眾號：推送卡片
  - 抖音、視頻號：全螢幕。抖音封面寫死 3/4，視頻號寫死 6/7（`:252`）

### 4c. 正文（`PhoneScreens.tsx:309-489`）

**模擬手機與縮放**
- 固定 390×844（`preview-prefs.ts:14-15`）。
- 縮放選項：適應高度（預設）、適應寬度、50/75/100/150%。
- 範圍 25–300%。
- ⌘0／⌘＋／⌘－ 只在指標或焦點位於舞台內時有效；也支援捏合縮放，以及按住空白鍵拖曳平移（`PreviewStage.tsx:185-216, 280-323`；`preview-prefs.ts:22-58`）。

**上限與截斷線**
- 正文由原稿即時推導（`preview/derive.ts:38-89`）。
- 超過 `bodyMaxChars` 時：
  - 在第 limit 個 code point 處畫截斷線：「第 {limit} 字 · 之後 {count} 字會被截斷」。
  - 截斷線之後的內容變淡（`PhoneScreens.tsx:62-77, 316-336`）。

**在原稿標出第 N 字**
- `cutSourceOffset()` 換算出原稿位移，再用 `onEditSource` 在編輯器選取該處（`derive.ts:92-96`；`PreviewPanel.tsx:513-517`；`EditorPage.tsx:1326-1328`）。

**用 AI 縮寫**
- 呼叫 `shortenAll(limit)`：對全文用 custom 改寫，指令是 `previewPanel.shortenInstruction`，結果是帶 diff 的候選（`EditorPage.tsx:515-527`）。
- 沒有 AI 或唯讀時，不傳 `onShorten`。

**限制（已核對程式碼）**
- 截斷線上兩顆按鈕一律畫出（`PhoneScreens.tsx:325-333`）。prop 註解寫「absent hides it」（`PreviewPanel.tsx:85`），實際只是按了沒反應。
- 貼圖與影片編輯器都沒傳 `onEditSource` 或 `onShorten`。
- 公眾號 Markdown 文章改顯示 `wechatHtml`，所以沒有截斷線，也沒有這兩顆按鈕（`PhoneScreens.tsx:454-462`）。超長改由排版列的橫幅提示。

**i18n**
- 畫面名稱：`previewPanel.screenPublish`／`screenFeed`／`screenBody`（`previewPanel.ts:11-13`）
- 截斷相關：`phone.cutLine`、`phone.markCut`「在原稿標出第 {limit} 字」、`phone.shorten`「用 AI 縮寫」（`phone.ts:13-15`）
- 發布資料：`publish.*`（`publish.ts:10-133`）

| 現有入口 | 實際行為 | 資料欄位 | 元件或路由 | 既有測試 |
|---|---|---|---|---|
| AI 從正文提取／停止 | 一個平台一個 AI 工作，逐欄寫入 | `POST /api/v1/works/:id/ai/extract`（`routes/ai-text.ts:99`）；`field_marks` | `PublishData.tsx:1041-1166`；`extract-session.ts` | `publish-data.spec.ts`；`apps/mac/test/publish-data.test.ts`（ExtractSession）；`services/mac-server/test/publish-data.test.ts`（從正文提取） |
| 撤銷／重做／全部撤銷 | revert 成新 revision | `POST …/variants/:platform/revert`（`routes/variants.ts:150`） | `PublishData.tsx:94-142, 276-298, 505-514`；`extract-session.ts:292-349` | 同上（「撤銷 one, 重做 it, and 全部撤銷」、「undoes the whole run…」） |
| 標題候選、方向、換一批 | 只出候選，點了才寫入 | `POST …/ai/suggestions` | `PublishData.tsx:599-758`；`suggest-session.ts` | `editor-preview.spec.ts`（:239）；`preview-ai.test.ts`（標題候選） |
| 重新提煉（摘要） | 使用者改過的出建議，否則重新提取 | 同上 | `PublishData.tsx:784-797` | `publish-data.spec.ts`。renderer 單元測試：NOT_VERIFIED |
| AI 標籤建議、項目常用 | 點一下加入，寫入 `tags` 覆蓋 | `ai/suggestions`；`GET projects/:id`、`works?project_id` | `PublishData.tsx:841-1024`；`publish-model.ts:177-195` | `apps/mac/test/publish-data.test.ts`（項目常用） |
| 封面裁切與來源 | 存 `cover.crop`／`crop_square`；不裁原檔 | PATCH `cover`；`works/:id/generated-images`；`assets` | `CoverCard.tsx` | `publish-data.spec.ts`（裁切、貼圖、畫格）；`publish-data.test.ts`（moves and resizes a crop）；mac-server `publish-data.test.ts`（keeps cover crop boxes）；`preview-ai.test.ts`（AI 封面） |
| 套用到其他平台 | 依目標上限調整後寫入；可逐平台撤銷 | `POST /api/v1/works/:id/variants/apply` | `ApplyDialog.tsx`；`publish-data.ts:154-229` | `publish-data.spec.ts`；`publish-data.test.ts`（套用預覽）；mac-server `publish-data.test.ts`（套用到其他平台） |
| 刷到時 | 唯讀模擬；點標題或封面回到發布資料 | PhoneModel | `PhoneScreens.tsx:148-307` | `editor-preview.spec.ts`；`phone-screens.test.ts` |
| 正文、縮放 | 即時推導；縮放與畫面選擇會記住 | localStorage `qc.preview.v2` | `PreviewStage.tsx`；`preview-prefs.ts` | `editor-preview.spec.ts`（:320 縮放）；`preview-stage.test.ts` |
| 截斷線／在原稿標出第 N 字 | 在編輯器選取截斷處 | `cut_at`／`source_offset`（`variants.ts:111-122`） | `PhoneScreens.tsx:316-336`；`derive.ts:92-96` | `editor-preview.spec.ts`（:446-453）；`phone-screens.test.ts`；`platform-preview/test/derive.test.ts` |
| 用 AI 縮寫 | 全文 custom 改寫，產生帶 diff 的候選 | AI rewrite | `EditorPage.tsx:515-527` | 找不到點擊「用 AI 縮寫」的測試（grep 無命中），NOT_VERIFIED |

---

## 5. 公眾號排版主題、複製到公眾號、草稿箱直傳

**排版列出現條件**
- 只在 `platform === 'wechat_mp' && source.format === 'markdown'` 時出現（`PreviewPanel.tsx:414, 728-741`）。
- 也就是只有一般文章編輯器；貼圖與影片作品的 `format` 是 `'text'`。

**排版主題**
- 四套：素箋 `sujian`（日常，預設）、清單 `qingdan`（教程）、留白 `liubai`（隨筆）、墨線 `moxian`（隨筆）。
- 定義在 `packages/platform-preview/src/wechat/themes.ts:11-15, 258-266`；contracts 端 `variants.ts:359-364`。
- 選了主題後：
  - 立即 PATCH `layout_theme`（`override-session.ts:273-307`）。
  - 擁有者寫入時，同時成為「上次選的主題」，新作品沿用（`GET /api/v1/settings/wechat-layout-theme`，`routes/settings.ts:20`）。
- 主題只影響排版輸出，不改原稿（`wechatLayout.themeNote`）。

**複製到公眾號**（`WechatLayout.tsx:176-196`；main 端 `main.ts:517-528`）
- 主行為：
  - 把 `text/html` 與 `text/plain` 寫進本機剪貼簿。
  - 快捷鍵 ⌘⇧C，只在焦點位於預覽時有效。
  - 第一次使用會跳說明，存 localStorage `qc.wechatCopy.introSeen`（`wechat-theme-store.ts:8, 41-47`）。
  - 說明文字寫明「只寫入這台 Mac 的剪貼簿，不會傳到任何地方」（`wechatLayout.ts:40`）。
- 圖片處理：
  - 剪貼簿 HTML 裡的圖片變成編號佔位，並列出待上傳清單。
  - 「複製圖 n」：把單張 PNG 寫進剪貼簿（`main.ts:551-555`）。
  - 「全部匯出…」：選資料夾，寫入 `01-檔名.jpg` 這類檔名，不覆寫既有檔案（`wechat-copy.ts:79-127`；`main.ts:564-584`）。
- 「另存成 HTML 檔…」：只在剪貼簿寫入失敗的橫幅裡出現（`WechatLayout.tsx:291-312`；`wechat-copy.ts:129-148`；`main.ts:586-609`）。
- 實驗開關「剪貼簿夾帶圖片（方案 B）」：預設關，存 `qc.wechatCopy.embedImages`（`wechat-theme-store.ts:49-55`）。
- 安全限制：main 程序只抓本機服務網址的圖片，同源、不帶帳密（`wechat-copy.ts:41-54`）。
- 結論：沒有任何東西傳到外部平台。

**傳到草稿箱（草稿箱直傳，QC-137）**
- 入口：
  - 排版列的「傳到草稿箱」鈕，快捷鍵 ⌘⇧D。按了只打開確認單，不會直接送出（`useDraftSend.tsx:104-119`）。
  - 要有 `beforeSend`，只有 `EditorPage.tsx:1318-1322` 有傳。
- 確認單欄位（`DraftFieldsSchema`，`publishing.ts:303-317`）：
  - 標題 ≤ 64
  - 作者 ≤ 16
  - 摘要 digest ≤ 120。初值取正文前 54 字（`useDraftSend.tsx:48-53, 240`），不是平台版本的 `summary` 欄位。
  - 原文連結
  - 留言開關
  - 封面：必填的圖片素材
- 送出（`useDraftSend.tsx:123-161`）：
  1. 先存稿。
  2. 呼叫 `POST /api/v1works/:id/publications`。
  3. 動作有 `create`，以及 `update`（覆寫上次的草稿）。
- 傳遞路徑：本機服務 → 使用者自己 Cloudflare 帳號裡的轉送 Worker → 微信官方 API。
  - Worker 只呼叫 `stable_token`、`media/uploadimg`、`material/add_material`（封面，永久素材）、`draft/add`、`draft/update`（`services/wechat-relay/src/worker.ts:158, 275-314`）。
  - grep `freepublish`、`publish/submit`、`mass/send` 都沒有命中。
  - Worker 開頭註明 *「It only creates or updates drafts; it never publishes」*（`worker.ts:5-6`）。
  - 所以**確實會送到真實微信伺服器**：建立或更新草稿，上傳的圖片留在微信、無法刪除（`draft.ts:87`），但**不會發表**。
- 需要的憑證與存放位置：

  | 憑證 | 存放 | 依據 |
  |---|---|---|
  | Cloudflare API Token | macOS 鑰匙圈，service `com.qiu-creator.creatorhub.publishing`，key `cloudflare-token:<id>` | `secrets.ts:13-17, 37`；`server.ts:417` |
  | 轉送服務 URL | 鑰匙圈 `relay-url:<id>` | 同上 |
  | `RELAY_TOKEN` | 鑰匙圈 `relay-token:<id>`；同時是 Worker secret | 同上 |
  | 公眾號 AppID | Worker secret `WX_APPID`；App 端只顯示遮罩後的值 | `worker.ts:36-41`；`publishing.ts:183` |
  | 公眾號 AppSecret | 只經過本機服務寫進 Worker secret `WX_APPSECRET`，Mac 上不存、不記錄、不回傳 | `publishing.ts:13-16, 230-231` |

- 設定入口：設定 › 發布帳號（`draft/PublishSettings.tsx`、`PublishSetup.tsx`），路由是 `/api/v1/publishing/*`（`routes/publishing.ts:60-186`）。
- 權限：只有擁有者能用，agent token 一律 403（`auth/scopes.ts:87-89`）。
- e2e 不打真實網路：*「a fake Cloudflare API, the real relay Worker code and a fake 公眾號 API — nothing leaves this Mac」*（`wechat-draft.spec.ts` 開頭註解）。

| 現有入口 | 實際行為 | 資料欄位 | 元件或路由 | 既有測試 |
|---|---|---|---|---|
| 排版主題選單 | 渲染；PATCH 主題；成為新作品預設 | `layout_theme`、`layout_theme_effective/source`；`GET /api/v1/settings/wechat-layout-theme` | `WechatLayout.tsx:76-133`；`wechat-article.ts:105-135` | `wechat-layout.spec.ts`（四套主題…）；`override-session.test.ts`（主題兩個 it）；`platform-preview/test/wechat.test.ts` |
| 複製到公眾號（⌘⇧C） | 寫本機剪貼簿 HTML 與純文字；列出待上傳圖片 | IPC `wechatCopy` | `WechatLayout.tsx:176-201, 371-446`；`main.ts:517-528` | `wechat-layout.spec.ts`（複製到公眾號…）；`apps/mac/test/wechat-layout.test.ts` |
| 複製圖 n／全部匯出… | 單張 PNG 進剪貼簿；匯出到資料夾 | IPC `wechatCopyImage`、`wechatExportImages` | `WechatLayout.tsx:222-260, 456-531`；`wechat-copy.ts:79-127` | 同上 |
| 另存成 HTML 檔…（只在失敗時） | 寫出完整 HTML 檔 | IPC `wechatSaveHtml` | `WechatLayout.tsx:262-275, 302-308`；`wechat-copy.ts:129-148` | `wechat-layout.spec.ts`；`wechat-layout.test.ts` |
| 傳到草稿箱（⌘⇧D） | 經轉送服務在微信草稿箱建立或更新草稿；不發表 | `POST /api/v1/works/:id/publications`、`/publications/:id/cancel`、`/resolve` | `draft/useDraftSend.tsx`、`DraftConfirm.tsx`、`DraftEntry.tsx`；`services/mac-server/src/publishing/*`；`services/wechat-relay/src/worker.ts` | `wechat-draft.spec.ts`；`apps/mac/test/draft.test.ts`；`services/mac-server/test/publishing.test.ts`；`services/wechat-relay/test/worker.test.ts` |
| 設定 › 發布帳號 | 連接 Cloudflare、部署 Worker、測試、更換或解除 | `/api/v1/publishing/*` | `draft/PublishSettings.tsx`、`PublishSetup.tsx`；`routes/publishing.ts` | `wechat-draft.spec.ts`（入口與連接部署、部署失敗）；`publishing.test.ts` |

---

## 6. 每個平台實際存在的遞送動作

**Placeholder 的現況**
- `PublicationTask`／`PlatformAdapter` 只出現在文件：`AGENTS.md:15`（「M4…只保留介面，不施工」）、`docs/AI创作内容工作台_产品与技术实施方案_v1.0.md:173`、`docs/design/prototype/changes.json:4050, 4183-4187`。
- grep `apps`、`packages`、`services` 沒有任何同名型別或介面。也就是說，連介面本身都還不在程式碼裡。
- 現有的發布模型是 `PublicationSchema`，`PublishPlatformSchema = z.enum(['wechat_mp'])`（`publishing.ts:169`），只支援公眾號草稿。
- 預覽與發布資料目錄裡沒有任何其他平台的複製或匯出（grep `copyText` 無命中；`bodyBar` 只在 `layoutOn` 時出現）。

| 平台 | 現有遞送動作 | 是否送到真實平台 | 依據 |
|---|---|---|---|
| 小紅書 | 沒有。只有預覽，以及存在本機服務的發布資料覆蓋值 | 否 | `PreviewPanel.tsx:414, 728-741` |
| 公眾號（Markdown 文章） | 複製到公眾號（剪貼簿）、複製圖 n、全部匯出、另存 HTML（失敗時）、傳到草稿箱 | 只有「傳到草稿箱」會。且需先自行連接 Cloudflare 與公眾號；只建或改草稿，加上圖片與封面素材上傳，不發表 | 第 5 節 |
| 公眾號（貼圖或影片作品） | 沒有（`format: 'text'`，不出排版列） | 否 | `ImagePostEditor.tsx:1084-1094`；`PreviewPanel.tsx:414` |
| 抖音 | 沒有 | 否 | 同小紅書 |
| 視頻號 | 沒有 | 否 | 同小紅書 |

---

## 7. 字數與上限規則

**來源**
- 唯一來源是 `PLATFORM_LIMITS`（`packages/contracts/src/variants.ts:54-93`），服務端與 UI 共用。
- 檔頭註明是**參考值、可調**，*「not scraped from or verified against the platforms」*（`variants.ts:16-19`）。
- 上限只產生警告，不會阻擋儲存。

**charCount**
- 實作：`Array.from(text).length`，即 Unicode code point 數；中文、英文字母、emoji 各算 1（`variants.ts:126-129`）。
- 正文的計數對象是 `countedText`（`platform-preview/src/derive.ts:525-529`）：
  - 純文字平台：直接用推導出的文字。
  - 公眾號：各區塊的可見文字用 `\n\n` 串起來，不算 Markdown 語法。
- 公眾號排版器另有一套計數：去掉所有空白後算 code point，不算佔位（`platform-preview/src/wechat/render.ts:118, 269`）。所以分頁紅點與排版列的 20,000 提示用的是不同口徑。
- 封面比例：`PLATFORM_COVER_RATIOS`（`contracts/src/ai-images.ts:31-36`）。
- 手機模板比例：`templates.ts:59-67`。

**狀態欄的依據**
- 「未核實」：程式碼註解、i18n 或帳本裡明確寫了 NOT_VERIFIED，或「參考值、非平台核對」。
- 帳本出處：`changes.json:386` 註明圖片上限與文字上限都是原型值，`:4532-4533` 註明摘要與描述上限，`:3984` 註明公眾號正文 20,000，`:4281` 註明公眾號圖片、封面比例、標題與摘要上限；`docs/architecture.md:947, 1839` 也有相同說明。

### 小紅書

| 項目 | 值 | 出處 | 狀態 |
|---|---|---|---|
| 標題 | 20 字 | `variants.ts:57` | 未核實（`:16-19`；`changes.json:386`） |
| 正文 | 1000 字（plain） | `variants.ts:58, 62` | 未核實（同上） |
| 摘要 | 無（`null`） | `variants.ts:59` | 不適用 |
| 圖片 | 18 張 | `variants.ts:60` | 未核實（`changes.json:386` 明列 18） |
| 標籤 | 10 個 | `variants.ts:61` | 未核實（`:16-19`） |
| 封面裁切比例 | 3:4 | `ai-images.ts:32`；模板 3/4（`templates.ts:59`） | 沒有核實紀錄，也沒有 NOT_VERIFIED 標記：找不到依據 |

### 公眾號

| 項目 | 值 | 出處 | 狀態 |
|---|---|---|---|
| 標題 | 64 字；確認單也限 64 | `variants.ts:67`；`publishing.ts:304-305` | 未核實（`changes.json:4281`） |
| 正文 | 20,000 字（markdown）；排版器 `WECHAT_BODY_LIMIT` 也是 20,000 | `variants.ts:68, 73`；`render.ts:125-126` | 未核實。程式碼註解寫 *「author's figure, NOT_VERIFIED」*；UI 文字 `wechatLayout.longNote` 也寫 NOT_VERIFIED（`wechatLayout.ts:63-64`）；`changes.json:3984` |
| 摘要 | 120 字；確認單 digest 也限 120 | `variants.ts:69`；`publishing.ts:308` | 未核實（`variants.ts:28-31`；`changes.json:4532`；`architecture.md:947`）。UI 會加「（參考）」（`PublishData.tsx:816`） |
| 摘要留空時自動擷取正文開頭 | 只是說法，沒有限制值 | `publish.ts:71` | 未核實（UI 文字寫「作者說法，NOT_VERIFIED」） |
| 作者 | ≤ 16（確認單） | `publishing.ts:306` | 沒有核實紀錄 |
| 圖片（文章） | 無上限（`null`） | `variants.ts:70` | 未核實（`changes.json:386`） |
| 圖片（貼圖） | 20 張 | `variants.ts:71` | 未核實。註解寫「暫用」（`:65, 38-42`） |
| 標籤 | 無上限（`null`） | `variants.ts:72` | 未核實（`:16-19`） |
| 封面裁切比例 | 2.35:1 加 1:1 | `ai-images.ts:33`；`CoverCard.tsx:149-152` | 2.35:1 未核實（`changes.json:4281`）；1:1 沒有核實紀錄 |
| 正文圖片檔案大小 | JPG/PNG ≤ 1 MB | `worker.ts:30-31`；`mac-server/src/publishing/images.ts:4` | 未核實（documented; NOT_VERIFIED） |
| 封面素材檔案大小 | ≤ 10 MB | `worker.ts:32-33` | 未核實 |

### 抖音

| 項目 | 值 | 出處 | 狀態 |
|---|---|---|---|
| 標題 | 30 字 | `variants.ts:77` | 未核實（`:16-19`） |
| 正文 | 1000 字（plain） | `variants.ts:78, 82` | 未核實 |
| 描述 | 1000 字（沿用正文上限） | `variants.ts:79` | 未核實（`variants.ts:29-31`；`changes.json:4533`） |
| 圖片 | 35 張 | `variants.ts:80` | 未核實（`changes.json:386`） |
| 標籤 | 5 個 | `variants.ts:81` | 未核實 |
| 封面裁切比例 | 3:4 | `ai-images.ts:34` | 沒有核實紀錄 |

抖音的比例有三處不一致：手機模板寫 9:16（`templates.ts:61`），`phone-model.ts` 註解寫 3/4，刷到時畫面寫死 3/4（`PhoneScreens.tsx:252`）。

### 視頻號

| 項目 | 值 | 出處 | 狀態 |
|---|---|---|---|
| 標題 | 16 字 | `variants.ts:86` | 未核實 |
| 正文 | 1000 字（plain） | `variants.ts:87, 91` | 未核實 |
| 描述 | 1000 字（沿用正文上限） | `variants.ts:88` | 未核實（`changes.json:4533`） |
| 圖片 | 9 張 | `variants.ts:89` | 未核實（`changes.json:386`） |
| 標籤 | 無上限（`null`） | `variants.ts:90` | 未核實 |
| 封面裁切比例 | 6:7（模板也是 6/7） | `ai-images.ts:35`；`templates.ts:62-67` | 沒有核實紀錄 |

### 通用硬上限（儲存驗證，非平台上限）

| 項目 | 值 | 出處 |
|---|---|---|
| 覆蓋標題 | ≤ 500 | `variants.ts:400` |
| 摘要 | ≤ 5000 | `variants.ts:403` |
| 圖片 | ≤ 100 | `variants.ts:175` |
| 標籤 | 每個 ≤ 64 字，最多 64 個 | `entities.ts:26-27` |

### 帳本與程式碼的落差（僅陳述）

- `changes.json:5020`（PT-20261130-001，已核准，對應 QC-156）要求移除介面文案中的「作者說法，NOT_VERIFIED」。
- 目前 i18n 仍保留：`publish.ts:71`、`wechatLayout.ts:64`。

**相關測試**
- `packages/contracts/test/variants.test.ts`（platform limits、code points、公眾號貼圖 20 張）
- `packages/platform-preview/test/derive.test.ts`（公眾號計數口徑、cut_at／source_offset）
- `services/mac-server/test/publish-data.test.ts`（摘要超限警告、小紅書拒收摘要）
- `apps/mac/test/phone-screens.test.ts`（code point 截斷）

---

## NOT_VERIFIED（沒有實際執行 App 或測試）

- 以上所有畫面上的實際外觀與顏色：只從 CSS 與 token 推斷（`--qc-warn #8a5300`、`--qc-bad #b42318`、`--qc-ok #1e7046`，`packages/design-tokens/src/index.ts:51-55`）。
- 各測試目前是否通過：沒有執行。
- 真實的 Cloudflare 部署與真實微信建草稿：程式碼與 `docs/architecture.md:1839` 都標為未驗證。
