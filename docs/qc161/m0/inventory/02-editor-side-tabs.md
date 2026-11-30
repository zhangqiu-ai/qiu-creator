# 作品編輯頁與右側邊欄功能盤點（不含「預覽」分頁）

以下各項都對照程式碼確認過，檔案和 API 都已核對。路徑相對於 `/Users/feature/code/qiu-creator-qc161-m0`。R＝`apps/mac/src/renderer`，E＝`e2e/specs`，U＝`apps/mac/test`。無法確認的標為 NOT_VERIFIED。

## 1. 編輯頁頁首

| 現有入口 | 實際行為 | 資料欄位（API 路由或 store 欄位） | 元件或路由（檔案路徑:行） | 既有測試 |
|---|---|---|---|---|
| 標題輸入框 | 唯讀時不能改。改動後停 800 ms 自動存；輸入法組字期間不存。空白標題不送出，顯示「標題不可空白」 | `draft.title` → `PATCH /api/v1/works/:id`（帶 `base_revision`） | R/EditorPage.tsx:880；R/work-session.ts:164、306 | U/work-session.test.ts（refuses empty title）；E/editor-tabs.spec.ts |
| 版本 chip `r{n}` | 編號由版本清單推算：最新一筆是最大號 | `GET /api/v1/works/:id/revisions`，`state.baseRevision` | R/EditorPage.tsx:247、931 | U/agents-ui.test.ts（names revisions r1, r2）；e2e 沒有專門斷言 chip |
| 字數 `{count} 字` | `countWords(draft.markdown)` | `draft.markdown` | R/EditorPage.tsx:932 | E/save-chip.spec.ts（字數不跳動） |
| 狀態下拉 | 四個值：創作中（drafting）、待審核（in_review）、待發布（ready）、已發布（published）。改了立即存，延遲 0 | `draft.status`，PATCH `status` | R/EditorPage.tsx:78、961；R/format.ts:66 | E/library-status-menu.spec.ts（作品庫的狀態選單）；編輯頁的下拉沒有專門測試 |
| 加標籤（TagEditor） | Enter、`,` 或 `，` 新增；輸入框空著時按 Backspace 刪最後一個。會去掉 `#`，最多 64 個、每個 64 字。立即存 | `draft.tags`，PATCH `tags` | R/TagEditor.tsx:19；R/EditorPage.tsx:978 | U/qc011-helpers.test.ts（addTags）；E/assets.spec.ts、E/library-actions.spec.ts |
| 項目（ProjectTags） | 已屬項目顯示成色點標籤，按 × 移出。「項目」按鈕打開可搜尋的多選清單，選了立即套用；沒有同名項目時可「新建「…」」 | `POST /api/v1/works/batch/projects`（`setMembership`）；SSE `work.projects_changed` | R/ProjectTags.tsx:56；R/projects-store.ts:249 | E/library-projects.spec.ts、E/ui-sdk.spec.ts（是否點到編輯頁這個元件：NOT_VERIFIED） |
| 視覺／原始碼切換 | 兩顆互斥按鈕，也可用 ⌘/ 切換。視覺模式開不了的文件會留在原始碼模式並提示 | `editor.requestMode()`，`TabView.mode` | R/EditorPage.tsx:610、934 | E/raw-syntax.spec.ts、E/editor-tabs.spec.ts；packages/markdown-editor-web/test/editor.test.tsx |
| 插入選單 | 兩個選項：「從素材庫」打開素材分頁，「上傳圖片…」（⌘⇧U）。另列三條提示：⌘V 貼上、拖入、空行輸入 `/`。唯讀或外部掛載作品停用並說明原因 | 見第 2 節 | R/InsertUI.tsx:36；R/EditorPage.tsx:949 | E/editor-insert.spec.ts |
| 儲存 chip（SaveChip） | 已儲存時不顯示，存完只閃「已儲存」約 2 s；有未存修改時淡色「未儲存」；存超過 150 ms 才出現「儲存中」。「儲存失敗」「衝突」常駐且可點（點失敗重試，點衝突開對話框）。另有「唯讀」 | `WorkSession.status`：saved / dirty / saving / error / conflict | R/SaveChip.tsx:21–68、70 | U/save-chip.test.ts；E/save-chip.spec.ts、E/ai-save-motion.spec.ts |
| 自動存檔 | 文字停 800 ms 後存；狀態、標籤、圖片、封面、影片立即存。⌘S 立即存。以下情況不存：組字中、衝突中、唯讀、有外部新版本未處理（remote）。離開時會把未存修改送出 | `autosaveMs=800`，每次 PATCH 帶 `base_revision` | R/work-session.ts:216–272、723；R/EditorPage.tsx:614 | U/work-session.test.ts（autosaves… IME；flushes on close） |
| 409 衝突對話框（ConflictDialog） | 存檔遇 409 時狀態變 conflict 並開對話框，不能用 Esc 或點外面關。可「查看差異」（逐段）、「保留雙方」（把我的版本另存成「{title}（我的修改）」新作品）、「手動合併」（每段選我的或伺服器的，結果可再編輯）、「完成合併」（以伺服器版本為 base 再存，又遇 409 就重新載入）、「返回編輯」 | `conflictRevision`、`conflictBase`；`POST /api/v1/works`（保留雙方）；PATCH（合併） | R/ConflictDialog.tsx:34；R/conflict.ts；R/work-session.ts:392、682、700 | U/work-session.test.ts、U/conflict.test.ts、U/conflict-base.test.ts；E/save-chip.spec.ts（衝突時持續顯示，點擊可開啟） |
| 外部修改橫幅 | 收到 SSE `work.updated` 或 `work.external_revision`：本地沒有未存修改就直接採用新版；有的話顯示「檔案已在外部修改 · {來源}」，提供「比對並合併」（進衝突流程）和「捨棄我的修改並重新載入」 | `state.remote` | R/EditorPage.tsx:546、1036；R/work-session.ts:417、452 | U/conflict-base.test.ts |
| 唯讀橫幅 | 外部原檔遺失或資料夾卸載時唯讀，原檔遺失時可「在 Finder 顯示資料夾」 | `external_state` | R/EditorPage.tsx:1006 | E/editor-insert.spec.ts（外部掛載）。原檔遺失（missing）情況：NOT_VERIFIED |
| Agent 工作中橫幅（LiveBanner） | 見第 7 節 | — | R/EditorPage.tsx:994 | E/agent-live.spec.ts |

## 2. Markdown 編輯器

| 現有入口 | 實際行為 | 資料欄位（API 路由或 store 欄位） | 元件或路由（檔案路徑:行） | 既有測試 |
|---|---|---|---|---|
| 編輯器套件 | `@qiu-creator/markdown-editor-web`，底層是 `@mdxeditor/editor ^4.5.0`、`lexical`、`@lexical/react ^0.48.0` 和 mdast/micromark 的 gfm、frontmatter | — | packages/markdown-editor-web/package.json；apps/mac/package.json | packages/markdown-editor-web/test/*（roundtrip、lossy、raw、selection、insert、editor） |
| 格式工具列（只在視覺模式） | 依序是：復原／重做、段落樣式、粗體／斜體／底線、行內程式碼、項目清單／編號清單／待辦清單、連結、插入表格、插入程式碼區塊、分隔線 | MDXEditor `toolbarPlugin` | packages/markdown-editor-web/src/plugins.tsx:55、141 | editor.test.tsx（換語言後工具列標籤跟著換）；E/editor-tabs.spec.ts |
| 工具列捲動與溢出 | 工具列 sticky 貼在正文頂端，`max-width: 680px`。App 自己的 CSS 沒有設工具列的 `overflow-x` 或換行。MDXEditor 內建樣式怎麼處理：NOT_VERIFIED（repo 裡沒有 node_modules）。正文欄 `.editor__doc` 是 `overflow: auto`，`.editor__body` 是 `overflow: hidden`。頁首 `.editor__bar` 和 meta 列用 `flex-wrap: wrap` 換行 | — | R/styles.css:1100、1147、1157、1257；R/styles.css:2458 | E/editor-scroll.spec.ts（工具列不蓋內容）。橫向溢出：沒有測試 |
| 插入（素材、上傳、貼上、拖入、斜線） | 素材會先 attach 到作品，再插入一個獨立的 `![alt](src)` 區塊。檔案經主程序上傳，期間顯示待處理卡片（上傳中 → 插入中；失敗可重試或移除）。拖曳時有插入線，靠近上下邊緣會自動捲動。空行按 `/` 開斜線選單：從素材庫插入圖片、上傳圖片…、分隔線。非圖片檔會提示「目前只能插入圖片」 | `POST /api/v1/works/:id/media/attach`；`window.creatorhub` 上傳 | R/editor-insert.ts:122–296；R/InsertUI.tsx:117、393、496；R/EditorPage.tsx:797、1088–1191 | U/editor-insert.test.ts；E/editor-insert.spec.ts |
| 選取浮動工具列（SelectionToolbar） | 選取後等 200 ms 才出現。按鈕：潤色、擴寫、縮寫、語氣（彈窗輸入）、配圖、Prompt（⌘K）、語言／模型。⌘J 進入工具列，←→ 移動，Esc 收起。唯讀或改寫進行中停用。原始碼模式下直立放在該行左側 | `ToolbarAction`（rewrite / prompt / image） | R/SelectionToolbar.tsx:28、74、93；R/EditorPage.tsx:462 | E/selection-toolbar.spec.ts、E/ai-image-editor.spec.ts、E/ai-language-model-prompt.spec.ts |
| 改寫是否直接寫入正文 | 是（QC-123）。生成完成後直接寫成 `ai_accepted` 版本。視覺模式在原位顯示改動（刪除線／底線），並提供「復原 ⌘Z」「完成 esc」；原始碼模式的結果顯示在側邊 AI 分頁。只有寫不進去時（有未存修改或衝突）才留成候選，提供保留 ⌘↩、重試、捨棄 esc | `POST /works/:id/ai/rewrite` → `POST /works/:id/ai/jobs/:jobId/accept` | R/ai-session.ts:266、433–452；R/InlineAi.tsx:359、582 | U/ai-session.test.ts（writes at once… 復原）；E/ai-image-editor.spec.ts（擴寫寫入後按復原） |
| 復原的運作方式 | ⌘Z 在編輯器收到前就被攔下，因為編輯器本身的 undo 不知道 AI 的寫入。實際做法是把寫入前那版恢復成一個新的 `restore` 版本。寫入後編輯器會以新 key 重新掛載，原本的 MDXEditor undo 紀錄會不會清掉：NOT_VERIFIED | `POST /works/:id/revisions/:rid/restore` | R/InlineAi.tsx:367；R/ai-session.ts:586；R/EditorPage.tsx:1248 | U/ai-session.test.ts |
| 配圖（工具列 → 原位佔位圖） | 先估費用；中轉站沒有價格時要確認。視覺模式在該段後面開佔位圖（16:9、2 張），原始碼模式改到 AI 面板的圖片分頁。生成的圖立即存進素材庫。可「插入正文」（keep，寫成 `ai_accepted` 版本）、重新生成、「移到回收站」 | `POST /works/:id/ai/images/estimate`、`/ai/images`、`/ai/images/:job/keep` | R/EditorPage.tsx:465；R/InlineAi.tsx:707；R/work-session.ts:603 | E/ai-image-editor.spec.ts；U/ai-images.test.ts |
| InlineAi 檔頭註解 | 註解仍寫著「nothing is written until 保留」，和目前直接寫入的實作不一致（只是註解，不影響行為） | — | R/InlineAi.tsx:128–139 | — |
| 貼圖作品（ImagePostEditor） | 頁首：類型、外部來源、SaveChip、`r{n}`。沒有字數、模式切換和插入選單。meta 列：狀態、標籤、項目。內容：圖片格（3:4 圖塊、編號、封面標記；可拖曳或 ⌥←→ 排序，⌫ 移除可復原；有平台張數上限提示）、封面設置對話框（裁切預覽）、標題加各平台字數、描述（textarea）。衝突時只有簡化對話框：「另存我的文字」或「捨棄我的修改並重新載入」 | `draft.images`、`draft.cover`、`description`（PATCH） | R/ImagePostEditor.tsx:110、560–620、1044、1150 | E/image-post.spec.ts；U/image-post.test.ts |
| 視頻作品（VideoWorkEditor） | 播放器加重點時間（←→ 跳 5 s）、換視頻或上傳、封面（目前畫面、8 格縮圖或另外上傳，含抖音和視頻號的裁切）、共用文案（標題、簡介）加平台字數 chip。meta 列：狀態、標籤、項目 | `draft.video`、`cover`、`description` | R/VideoWorkEditor.tsx:102、535–600、857 | E/video-work.spec.ts、E/video-fullscreen.spec.ts；U/video-work.test.ts |

## 3. 右側邊欄外框

| 現有入口 | 實際行為 | 資料欄位（API 路由或 store 欄位） | 元件或路由（檔案路徑:行） | 既有測試 |
|---|---|---|---|---|
| 分頁 | 依序是：預覽、AI、提案、歷史、素材。「提案」只在該作品有待處理提案時出現，並帶數字徽章。貼圖沒有 AI 分頁。視頻的 AI 分頁是「AI 理解」（Gemini） | `SIDE_TABS`；`badges.proposals` | R/editor-side.ts:14；R/EditorSide.tsx:40、75；R/EditorPage.tsx:1296 | U/editor-side.test.ts（貼圖 has no AI）；E/editor-preview.spec.ts |
| 寬度 | 預設 520，可調 400–760。拖左緣調整；雙擊回 520；聚焦時 ←→ 每次 16、Home 400、End 760。拖到低於 320 就收合，並記住原本寬度 | `SidePrefs.width`；PrefStorage 鍵 `qc.editorSide.v1` | R/editor-side.ts:17–25、182；R/EditorSide.tsx:259 | U/editor-side.test.ts；E/editor-preview.spec.ts、E/overlay-layers.spec.ts |
| 停靠與抽屜 | 編輯區寬度小於 960（正文最少要 560，加上側邊欄 400）就改成蓋在正文上的抽屜，預設收著。Esc 或點正文會收起。抽屜開著不會被記住 | `drawer`、`drawerOpen`、`shown` | R/editor-side.ts:88、95、202；R/EditorSide.tsx:96 | U/editor-side.test.ts；E/editor-preview.spec.ts（窄視窗抽屜） |
| 收合 | 收合後是 44 px 寬的圖示欄 | `prefs.open` | R/editor-side.ts:23；R/EditorSide.tsx:156 | E/editor-preview.spec.ts |
| 快捷鍵 | ⌥⌘0 顯示或隱藏側邊欄；⌘⇧P 切換「預覽」；⌘⇧I 切換「素材」。三個都是選單列的指令。AI 和歷史沒有快捷鍵 | menu 指令 `side-toggle`、`side-preview`、`side-assets` | apps/mac/src/main/menu.ts:43–45；R/EditorTabs.tsx:218 | E/editor-preview.spec.ts、E/editor-insert.spec.ts；U/editor-side.test.ts |
| 側邊欄狀態歸屬 | 每個視窗共用一份：哪個分頁在前面、開或收、寬度。各分頁的內容依作品分開保留；看過的分頁切走後仍保持掛載 | `SideStore` | R/EditorSide.tsx:88–91 | E/editor-tabs.spec.ts |

## 4. AI 分頁

| 現有入口 | 實際行為 | 資料欄位（API 路由或 store 欄位） | 元件或路由（檔案路徑:行） | 既有測試 |
|---|---|---|---|---|
| 子分頁 | 兩個：「改寫」和「圖片」 | `AiTab` | R/AiPanel.tsx:75、104 | E/ai-image-editor.spec.ts |
| 改寫方式 | 內建四種：潤色、縮寫、擴寫、語氣（語氣必須填文字）。另外列出自訂 prompt（選取場景或全文場景）。都不選時，要輸入的文字就是指令本身，以 `custom` 送出。範圍是目前選取，沒選取就是全文 | `RewriteMode` 共 5 種，含 custom；`mode`、`tone`、`instruction`、`prompt_id`、`selection` | R/AiPanel.tsx:43、206–276；packages/contracts/src/ai.ts:417 | U/ai-session.test.ts；E/fulltext-results.spec.ts |
| 寫入與復原 | 和工具列相同，直接寫入。面板顯示「已寫入正文 · r{n}」和改動 diff，可「復原」（⌘Z）。寫不進去時變候選，可逐處勾選，按鈕有：採用 ⌘↩、插入、重試、捨棄 esc | 同第 2 節 | R/AiPanel.tsx:284–576；R/ai-session.ts:510–594 | U/ai-session.test.ts |
| 全文 prompt | 讀整篇，結果顯示在下方的「全文結果」，不寫入正文、不產生版本。每件作品最多留 5 筆，只放在記憶體，關 App 就清除。可複製、重新生成、移除 | 同樣走 `POST /works/:id/ai/rewrite`，但不呼叫 accept | R/ai-fulltext.ts:14、57、71；R/FullTextResults.tsx:39；docs/decisions.md:37 | U/ai-fulltext.test.ts；E/fulltext-results.spec.ts |
| Prompt 快選 | 由工具列「Prompt」或 ⌘K 打開。順序：最近使用、本場景、其他場景（變淡，不能選；全文 prompt 會提示要到 AI 面板用）。也可以直接送出輸入的文字，或「存成 prompt…」 | `GET`/`POST /api/v1/ai/prompts` | R/PromptPicker.tsx:65 | E/ai-language-model-prompt.spec.ts、E/selection-toolbar.spec.ts |
| 模型與語言 | 選擇器同時出現在工具列和面板，會存到服務端。輸出語言可選跟隨原文／簡中／繁中／英。沒指定模型時，依 anthropic → gemini → openai → new-api 取第一個可用的供應商；prompt 指定的模型優先 | `PATCH /api/v1/ai/preferences`（`last_models.rewrite`、`output_language`） | R/AiChoices.tsx:424；R/ai-library.ts:101、118、191；R/ai-session.ts:25 | E/ai-language-model-prompt.spec.ts、E/model-picker.spec.ts、E/ai-model-fallback.spec.ts；U/ai-choices.test.ts |
| 失敗狀態 | 沒設金鑰或沒同意告知時顯示「前往設定」。生成失敗顯示「生成失敗 · {原因}」（含 429、金鑰無效、逾時、內容被拒等代碼），可展開技術細節，有重試／關閉。生成中可「停止」。其他提示：沒有修改、無法採用、有未存或衝突、原稿已變更、復原遇衝突 | `POST /ai/jobs/:id/cancel`、`/retry` | R/AiPanel.tsx:142–198；R/ai-session.ts:40、466–487 | U/ai-session.test.ts（failure、stop、no key）；U/ai-fulltext.test.ts |

## 5. 歷史分頁

| 現有入口 | 實際行為 | 資料欄位（API 路由或 store 欄位） | 元件或路由（檔案路徑:行） | 既有測試 |
|---|---|---|---|---|
| 版本列表 | 從新到舊，每列是 `r{n}`、來源標籤（建立、Mac 編輯、外部修改、恢復、AI 採用）和時間，目前版本標「目前」。由 Agent 產生的版本改標「Agent 直接修改 · {name} 直接修改」或「Agent 提案 · 採用 {name} 的提案」。AI 採用的版本不顯示是哪個模型 | `GET /works/:id/revisions`；`source`、`agent.via`（direct / proposal） | R/HistoryPanel.tsx:128–173；packages/contracts/src/entities.ts:123–152 | E/agent-proposals.spec.ts（採用 Claude Code 的提案、Agent 直接修改） |
| 傳送紀錄 | 有傳送紀錄時，和版本放在同一條時間軸，可篩選全部／修訂／傳送 | `useSendRecords` | R/HistoryPanel.tsx:52、189 | E/wechat-draft.spec.ts |
| 差異 | 點一個版本後顯示和目前版本的逐行 diff，標題有改也會列出 | `GET /works/:id/revisions/:rid` | R/HistoryPanel.tsx:69、242–280 | 沒找到專門測試 |
| 恢復 | 「恢復此版本」後要再按「確認恢復」，結果是新增一個版本 r{n+1}，並說明「歷史版本全部保留」。會先存未存修改；有未存、衝突、唯讀或外部新版本時不能恢復。遇 409 顯示衝突提示 | `POST /works/:id/revisions/:rid/restore` | R/HistoryPanel.tsx:98、281–333；R/work-session.ts:489 | 間接：U/ai-session.test.ts、U/video-work.test.ts。直接點「恢復此版本」：沒找到測試 |

## 6. 素材分頁

| 現有入口 | 實際行為 | 資料欄位（API 路由或 store 欄位） | 元件或路由（檔案路徑:行） | 既有測試 |
|---|---|---|---|---|
| 素材抽屜（AssetDrawer） | 有搜尋框（打開時自動聚焦，輸入法組字完才查）。範圍：「全部圖片」（視頻作品是全部視頻）或「本作品」。兩欄格狀，方向鍵移動；點或按 ↩ 插入到游標處；可拖進正文指定位置 | `GET /api/v1/assets?kind&q&limit=60`；`GET /api/v1/works/:id/assets` | R/InsertUI.tsx:204–389 | E/editor-insert.spec.ts、E/image-post.spec.ts、E/video-work.spec.ts |
| 動作 | 只有插入：先 attach 再插入 Markdown。貼圖是把圖加進圖片格，視頻是選視頻。這個分頁沒有解除連結（detach）的入口。唯讀或外部掛載時停用，並顯示原因 | `POST /works/:id/media/attach`；`workAssets.unlink` 這個 API 存在，但編輯頁的素材分頁沒有用到 | R/editor-insert.ts:274；R/EditorPage.tsx:1394 | U/editor-insert.test.ts |

## 7. Agent 提案與 Agent 即時狀態

| 現有入口 | 實際行為 | 資料欄位（API 路由或 store 欄位） | 元件或路由（檔案路徑:行） | 既有測試 |
|---|---|---|---|---|
| 「Agent 提案」出現的地方 | 左側欄有「Agent 提案」導覽，顯示待處理數字徽章。另外有收件匣頁「Agent 提案」，以及作品卡在 needs_attention 狀態時的「審閱提案」按鈕。編輯頁側邊欄的分頁名稱是「提案」 | `GET /api/v1/proposals/counts` | R/SidebarProjects.tsx:350；R/App.tsx:735、856；R/LibraryPage.tsx:1230；R/AgentLive.tsx:362 | E/agent-proposals.spec.ts |
| 提案狀態 | 四種狀態：pending、accepted、partially_accepted、discarded。另有重疊程度：none、stale（原稿已更新，但仍可採用）、conflict（和之後的修改重疊）。捨棄的提案保留 30 天 | `ProposalStatus`、`overlap`、`expires_at` | packages/contracts/src/proposals.ts:20–35；R/proposals.ts | U/agents-ui.test.ts |
| 收件匣（ProposalsPage） | 分「待處理」和「已處理」，可依 Agent 篩選。點開後在編輯頁的「提案」分頁打開。頁尾固定寫著「Agent 只能提案，採用前不會改動原稿。」 | `GET /api/v1/proposals?status&limit=200` | R/ProposalsPage.tsx:21、62、231 | E/agent-proposals.spec.ts |
| 提案內容與採用（ProposalView） | 顯示 Agent 的說明（只作參考的資料）和每處變更的勾選框。預設全選，但不選有重疊的。採用前會先存編輯頁，存不了就提示「先儲存再採用」。全選時不送 `hunk_ids`。採用後產生新版本，標成「採用 {agent} 的提案」。遇 `proposal_conflict` 或 409 會重新載入。有重疊時可開三方對照；可捨棄 | `POST /api/v1/proposals/:id/accept`（`base_revision`、`hunk_ids`）、`/discard` | R/ProposalView.tsx:75–155；R/proposals.ts:76–106 | U/agents-ui.test.ts；E/agent-proposals.spec.ts |
| 編輯頁「提案」分頁 | 一次看一個提案，可上一個／下一個。分頁在前面時，正文中被改到的段落會加 `data-proposal-hit` 高亮。沒有待處理提案時分頁消失 | `GET /proposals?status=pending&work_id`；SSE `proposal.*`、`work.updated` | R/ProposalsSideTab.tsx:33；R/EditorPage.tsx:282、772、1361 | E/agent-proposals.spec.ts |
| Agent 直接寫入（2026-11-28 決定） | 有 `write` 權限的 token 透過 `work_update_body` 直接 PATCH 正文（必須帶 `base_revision`，衝突回 409）。新版本標 `agent.via='direct'`，前一版留作快照可恢復。只有 `propose` 權限的 token 才走提案。已經在收件匣的提案照舊可審 | `PATCH /api/v1/works/:id`；`revision.agent` | docs/decisions.md:50–56；packages/agent-sdk/mcp/proposal-tools.ts:18、70；services/mac-server/src/works/work-service.ts:145 | E/agent-proposals.spec.ts（設定 › 活動與恢復上一版）；packages/agent-sdk/test/mcp-proposals.test.ts |
| 即時橫幅（LiveBanner） | Agent 工作中時顯示。可直接改正文時寫「{names} 正在直接修改這件作品」並說明會留快照；只能提案時說明它只能提案。你有未存修改時改成黃色提示：你的修改先留在這個視窗，之後對照合併；並提供「看它改了什麼」（打開歷史）和「活動記錄」 | `token.allow_direct_body_edit`（服務端由是否有 `write` 推算）；`GET /api/v1/agents/activity` 加 SSE `agent.activity` | R/AgentLive.tsx:462、496；R/agent-live-service.ts:91；services/mac-server/src/auth/token-service.ts:69 | E/agent-live.spec.ts；U/agent-live.test.ts、U/agent-live-service.test.ts |
| 即時狀態規則 | 狀態有：working、done、needs_attention、error、stale、idle。只靠操作推算的 working 過 60 s 就回 idle。Agent 自己回報 working 後，2 分鐘沒動靜變 stale（可能已停止），10 分鐘回 idle。done 只顯示 8 s | `WORKING_WINDOW_MS`、`STALE_AFTER_MS`、`IDLE_AFTER_MS`、`DONE_FOR_MS` | R/agent-live.ts:14、70–78 | U/agent-live.test.ts |
