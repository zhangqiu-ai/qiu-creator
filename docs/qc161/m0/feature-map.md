# QC-161 M0 功能映射表（方案 3.2）

> **歷史文件（QC-161）。** 當時的紀錄，不再更新。現行資料見[文件索引](../../README.md)。

- 基準：origin/main `8e78086`；方案 [qiu-creator-UI-UX-optimization.md](../../qiu-creator-UI-UX-optimization.md) 3.1、4.1、5、6.1、9.1、11.3；[決策記錄](../../decisions.md) 2026-11-30。
- 縮寫：`R/` = `apps/mac/src/renderer/`；`S/` = `services/mac-server/src/`；`main/` = `apps/mac/src/main/`。e2e 在 `e2e/specs/`，unit 在 `apps/mac/test/`（另註明套件）。
- 每一列的逐項證據（檔案:行、API、i18n 鍵）在 [inventory/](inventory/) 四份盤點裡：
  - [01 殼層、導覽、作品庫、設定](inventory/01-shell-nav-library-settings.md)
  - [02 編輯器與右側邊欄](inventory/02-editor-side-tabs.md)
  - [03 預覽與發布](inventory/03-preview-publishing.md)
  - [04 AI、Prompt、素材、匯入](inventory/04-ai-prompts-assets-imports.md)
- 「重構後入口」依方案 3.1／6.1／9.1，是方案的建議位置，原型（M1）定案前都只是對應關係。
- 「遷移影響」：**低**＝只換位置或外觀；**中**＝換位置並調整互動或拆合；**高**＝語義容易被誤改、或方案和現況衝突，需在原型階段先確認。
- AI 寫入一律照 2026-11-30 決策：維持直接寫入、可撤銷；方案中「先出候選再套用」的部分不採用。

## A. 左側導航（方案 6.1）

| # | 現有入口 | 實際行為 | 資料欄位 | 元件或路由 | 重構後入口 | 遷移影響 | 既有測試 |
|---|---|---|---|---|---|---|---|
| A1 | 全部作品（計數、Agent 工作中 ● N） | 作品庫 scope `all` | `GET /api/v1/works?limit=1` 的 `total`；`agentsLive.working` | `R/SidebarProjects.tsx:310`；`R/projects-store.ts:147` | 左側「作品 › 全部作品」 | 低：方案要把一般計數弱化成中性文字或懸停提示 | library-ia、sidebar；projects.test |
| A2 | 未分類（計數） | scope `unassigned` | `…&unassigned=1` | `R/SidebarProjects.tsx:330` | 「作品 › 未分類」 | 低（方案保留這個計數） | library-projects、library-ia、sidebar |
| A3 | Agent 提案（待處理徽章） | 打開提案收件匣 | `GET /api/v1/proposals/counts` | `R/SidebarProjects.tsx:349`；`R/ProposalsPage.tsx` | 「作品 › Agent 提案」 | 低：保留原含義與徽章 | agent-proposals、sidebar；agents-ui.test |
| A4 | 項目區（折疊、＋新增、列、F2、⌥↑↓、拖曳排序、拖作品＝加入、右鍵選單、已封存群組） | 見盤點 01 §1 | `/api/v1/projects*`；localStorage `qc.sidebar.projects` | `R/SidebarProjects.tsx`；`R/project-menu.tsx` | 左側「項目 ＋」，保留折疊、選中態、上下文選單 | 中：方案要求記住折疊偏好（已有）；拖作品到項目是「加入」，不能改成「移動」 | library-projects、projects-motion、overlays-motion；projects.test |
| A5 | 項目分組、系列（在項目頁，不在側欄） | 分組段落、拖曳歸組、系列與集數 | `/api/v1/projects/:id/groups*` | `R/ProjectGroups.tsx`；`R/LibraryPage.tsx` | 項目頁內（方案 6.1「項目分組支持折疊」指的是側欄項目，兩者不要混淆） | 中：名稱容易混淆 | project-groups；project-groups.test |
| A6 | 素材庫 | 素材頁 | — | `R/Sidebar.tsx:67` | 「工具 › 素材庫」 | 低 | sidebar、assets |
| A7 | 匯入任務（進行中計數） | 匯入頁 | `GET /api/v1/jobs` 加本機上傳 | `R/Sidebar.tsx:68`；`R/ImportsPage.tsx` | 素材庫內的入口；有進行中或失敗的任務時，在素材庫入口加狀態提示 | 中：入口變深一層，計數要移到素材庫入口 | sidebar、audit-fixes；tasks.test |
| A8 | AI 工作台 | 影片理解（只有 Gemini） | 見 F1 | `R/Sidebar.tsx:74` | 「工具 › AI 工作台」 | 低 | ai-workbench、sidebar |
| A9 | Prompt | Prompt 管理頁 | 見 F2 | `R/Sidebar.tsx:74` | AI 工作台內的入口（方案允許固定到導航） | 中：入口變深；全文 Prompt 與選取工具列 ⌘K 都依賴這裡的資料 | prompts-page、sidebar |
| A10 | 回收站（計數） | scope `trash` | `…&scope=trash` | `R/SidebarProjects.tsx:477` | 底部工作區選單 | 中：要保留明確入口 | library-actions、library-ia |
| A11 | 設定 | 設定頁（⌘, 也可以） | — | `R/Sidebar.tsx:79`；`main/menu.ts:65` | 底部工作區選單 | 低 | settings-v4、sidebar |
| A12 | 本機服務狀態點與懸停卡 | 綠、紅、琥珀三種；懸停卡顯示位址、即時更新、Agent API、版本；異常時有「重新檢查」「服務設定」 | `GET /health`；SSE 狀態 | `R/Sidebar.tsx:374`；`R/sidebar-prefs.ts:108` | 底部服務狀態：正常時弱化，異常時主動提示 | 低：現況已大致符合 | sidebar、settings-theme；sidebar.test |
| A13 | 側欄收起、寬度 | 232px（200–320，可拖）；⌃⌘S 或頂列按鈕切成 56px 圖示列；視窗小於 900px 時強制成圖示列 | localStorage `qc.sidebar.width`、`qc.sidebar.collapsed` | `R/sidebar-prefs.ts`；`R/Sidebar.tsx:89` | 方案 4.2 左欄基準 208px（待原型校準） | 中：寬度基準不同；900 的強制圖示列門檻要和最小 760 一起重定 | sidebar、sidebar-motion、window-chrome |
| A14 | （沒有）搜尋作品 ⌘K、＋新建作品 | 側欄沒有搜尋和新建。新建在作品庫頁首（⌘N），搜尋在作品庫頁首（⌘F） | — | `R/LibraryPage.tsx:446` | 方案 6.1 放在側欄頂部 | 高：⌘K 目前是選取工具列的 Prompt 快選（見 [verification.md](verification.md) §6）；⌘N 目前只在作品庫有效 | menu-open-keys、ui-sdk |

## B. 頂部視窗列與作品分頁（方案 7.1）

| # | 現有入口 | 實際行為 | 資料欄位 | 元件或路由 | 重構後入口 | 遷移影響 | 既有測試 |
|---|---|---|---|---|---|---|---|
| B1 | 頂列：側欄切換、‹ › 後退前進（長按或右鍵列出歷史；滑鼠側鍵；⌘[ ⌘]） | 只記「去過哪裡」，不記篩選與捲動；最多 50 步，只存在記憶體 | `NavHistory` | `R/WindowChrome.tsx`；`R/nav-history.ts` | 第一層窗口列 | 中：方案的窗口列沒畫後退前進，要確認保留位置 | window-chrome；nav-history.test |
| B2 | 作品分頁（開啟、聚焦並閃一下、在背景開、拖曳排序、雙擊改名、中鍵關閉、右鍵選單、⌘1–9、⇧⌘[ ]） | 開啟數量沒有上限；最多同時載入 8 個編輯器（LRU） | `TabsModel`；preferences `tabs` | `R/EditorTabs.tsx`；`R/tabs.ts` | 頂部統一作品標籤欄 | 低：方案要求切換模式不關分頁（現在沒有模式） | editor-tabs、shell-motion；tabs.test |
| B3 | 全部分頁選單（右側計數 ▾） | 搜尋分頁、跳轉、關閉其他 | — | `R/EditorTabs.tsx:1077` | 標籤欄溢出選單 | 低 | editor-tabs |
| B4 | 關閉分頁 | 先存檔；存不了跳對話框（不儲存並關閉、取消、重試）；有 AI 候選時另外確認；之後顯示「重新開啟」toast | — | `R/EditorTabs.tsx:393`；`R/tabs.ts:238` | 同左 | 低：關閉時的資料保護不能少 | editor-tabs |
| B5 | 全螢幕 | 按鈕群移到左緣 | IPC `windowState` | `R/WindowChrome.tsx:34` | 同左 | 低 | window-chrome |
| B6 | （沒有）全域保存狀態、主操作 | 存檔狀態目前在編輯頁頁首（SaveChip） | — | `R/SaveChip.tsx` | 方案 4.1 放在窗口列右側 | 中：SaveChip 的顯示規則要原樣搬過去（見 C3） | save-chip |

## C. 編輯器（方案 7.2、7.3、8）

| # | 現有入口 | 實際行為 | 資料欄位 | 元件或路由 | 重構後入口 | 遷移影響 | 既有測試 |
|---|---|---|---|---|---|---|---|
| C1 | 頁首標題輸入 | 停 800 ms 自動存；組字時不存；不能空白 | PATCH `/api/v1/works/:id` 帶 `base_revision` | `R/EditorPage.tsx:880`；`R/work-session.ts` | 正文頂部標題（方案 8.1） | 中：從頁首移到正文 | editor-tabs；work-session.test |
| C2 | 版本 chip `r{n}`、字數 | 版本號由版本清單推算；字數用 `countWords` | `/revisions` | `R/EditorPage.tsx:931` | 底部狀態列（字數）；歷史檢查器或版本選單（`r{n}`） | 低 | save-chip；agents-ui.test |
| C3 | 儲存 chip | 已存時不顯示，存完閃「已儲存」2 s；dirty、saving（超過 150 ms 才出現）、error、conflict 常駐且可點；另有唯讀；⌘S 立即存 | `WorkSession.status` | `R/SaveChip.tsx` | 窗口列的保存狀態 | 中 | save-chip、ai-save-motion；save-chip.test |
| C4 | 狀態下拉（創作中／待審核／待發布／已發布） | 立即存 | PATCH `status` | `R/EditorPage.tsx:961` | 屬性檢查器（方案 7.3、9.1） | 中：常用度要在原型確認 | library-status-menu（作品庫端） |
| C5 | 作品標籤（TagEditor） | ↩、`,`、`，` 新增；⌫ 刪最後一個；去掉 `#`；上限 64 | PATCH `tags` | `R/TagEditor.tsx` | 屬性檢查器 | 中：要和平台標籤（E5）分清楚 | qc011-helpers.test |
| C6 | 項目歸屬（ProjectTags） | 色點標籤；可搜尋多選；可新建同名項目 | `POST /api/v1/works/batch/projects` | `R/ProjectTags.tsx` | 屬性檢查器 | 中 | library-projects |
| C7 | 視覺／原始碼切換（⌘/） | 視覺模式打不開的文件停在原始碼模式並提示 | `TabView.mode` | `R/EditorPage.tsx:610,934` | 編輯工具列（方案 8.4） | 低 | raw-syntax、editor-tabs；markdown-editor-web 的 editor.test |
| C8 | 格式工具列（復原、重做、段落樣式、B I U、行內程式碼、三種清單、連結、表格、程式碼區塊、分隔線） | 只在視覺模式；sticky；最寬 680；CSS 沒處理橫向溢出（MDXEditor 內建行為 NOT_VERIFIED） | MDXEditor `toolbarPlugin` | `packages/markdown-editor-web/src/plugins.tsx:55` | 精簡常駐工具列加「更多」（方案 8.2），不再橫向捲動 | 中：要換成可溢出收合的工具列，工具列內容來自 MDXEditor 外掛 | editor-scroll、editor-tabs |
| C9 | 插入選單（從素材庫、上傳圖片 ⇧⌘U；另列 ⌘V、拖入、空行 `/` 三條提示） | 外部掛載或唯讀時停用並說明原因 | `media/attach`；上傳走 tus | `R/InsertUI.tsx`；`R/editor-insert.ts` | 工具列「插入」，加 `/` 命令 | 低 | editor-insert；editor-insert.test |
| C10 | 斜線選單（空行 `/`） | 從素材庫插入、上傳圖片、分隔線 | 同上 | `R/EditorPage.tsx:1088` | `/` 命令（方案 8.3） | 低：已經有，方案 23.2 寫「如已有則保留」 | editor-insert |
| C11 | 選取工具條（潤色、擴寫、縮寫、語氣、配圖、Prompt ⌘K、語言／模型；⌘J 進入） | 改寫直接寫入（`ai_accepted` 版本）並在原位顯示 diff，可「復原 ⌘Z」；寫不進去時才留成候選 | `/ai/rewrite`、`/ai/jobs/:id/accept`；復原＝把寫入前的版本恢復成新版本 | `R/SelectionToolbar.tsx`；`R/InlineAi.tsx`；`R/ai-session.ts` | 浮動工具列（方案 8.3）；字段級 AI | 中：直接寫入照決策保留；⌘K 衝突 | selection-toolbar、ai-image-editor、ai-language-model-prompt；ai-session.test |
| C12 | 配圖（選取工具條 → 佔位圖） | 先估費用；生成的圖立即存進素材庫；「插入正文」寫成新版本 | `/ai/images*` | `R/InlineAi.tsx:707` | 同左 | 低 | ai-image-editor；ai-images.test |
| C13 | 409 衝突對話框、外部修改橫幅、唯讀橫幅、Agent 工作中橫幅 | 見盤點 02 §1 | `conflictRevision`、`remote`、`external_state` | `R/ConflictDialog.tsx`；`R/EditorPage.tsx:546,994,1006`；`R/AgentLive.tsx` | 同左（方案 13.3、15.5） | 中：這些都是資料保護，不能因為版面調整而少掉 | save-chip、agent-live、editor-insert；conflict.test、conflict-base.test |
| C14 | 貼圖作品編輯器 | 圖片格（排序、封面標記、上限提示）、封面對話框、標題（附平台字數）、描述 | `draft.images`、`cover`、`description` | `R/ImagePostEditor.tsx` | 創作模式的貼圖版（方案沒有專門畫） | 高：方案只畫了文章，要在原型補上 | image-post、image-post-motion；image-post.test |
| C15 | 視頻作品編輯器 | 播放器、重點時間、換片、封面（畫格或上傳，含抖音和視頻號的裁切）、共用文案加平台字數 | `draft.video`、`cover`、`description` | `R/VideoWorkEditor.tsx` | 同上 | 高：同 C14 | video-work、video-fullscreen；video-work.test |

## D. 右側邊欄四個分頁（方案 9）

現在的分頁依序是：預覽、AI、提案（只在有待處理提案時出現）、歷史、素材。貼圖沒有 AI 分頁；視頻的 AI 分頁是「AI 理解」。

| # | 現有入口 | 實際行為 | 資料欄位 | 元件或路由 | 重構後入口 | 遷移影響 | 既有測試 |
|---|---|---|---|---|---|---|---|
| D1 | 側邊欄外框 | 預設 520（400–760，可拖）；收起時是 44px 圖示欄；編輯區小於 960 時變抽屜；⌥⌘0、⇧⌘P、⇧⌘I | `SidePrefs`；localStorage `qc.editorSide.v1` | `R/EditorSide.tsx`；`R/editor-side.ts` | 檢查器：預設 380，可拖；適配與發布模式下優先用抽屜 | 中：寬度基準和抽屜門檻要重定 | editor-preview、overlay-layers；editor-side.test |
| D2 | 「預覽」分頁 | 平台切換加三個畫面（見 E） | 見 E | `R/PreviewPanel.tsx` | 拆到「適配模式」（發布資料）和「發布模式」（刷到時、正文、交付）；檢查器另有「發布快覽」 | 高：這是改動最大的一塊 | editor-preview、publish-data |
| D3 | AI 分頁（改寫：潤色／縮寫／擴寫／語氣／自訂 prompt／自由指令；圖片；全文 Prompt 結果） | 改寫直接寫入並可復原；全文 Prompt 的結果另外顯示（不寫入、不產生版本、只存在記憶體，每件作品最多 5 筆） | `/works/:id/ai/rewrite`；`last_models`、`output_language` | `R/AiPanel.tsx`；`R/ai-fulltext.ts`；`R/FullTextResults.tsx` | AI 檢查器（方案 9.3） | 中：方案 9.3 的「比較、應用」照決策不採用；全文結果的存放規則要保留 | ai-image-editor、fulltext-results、model-picker、ai-model-fallback；ai-session.test、ai-fulltext.test |
| D4 | 提案分頁（只在有待處理提案時出現） | 一次看一個提案；可逐處勾選後採用或捨棄；正文中被改到的段落會高亮 | `/api/v1/proposals*` | `R/ProposalsSideTab.tsx`；`R/ProposalView.tsx` | 方案沒列；建議放在檢查器或從「Agent 提案」導航進入 | 高：方案 9.1 的五種檢查器沒有提案，要在原型決定 | agent-proposals；agents-ui.test |
| D5 | 歷史分頁 | 版本加傳送紀錄同一條時間軸；可篩選；和目前版本比較逐行 diff；「恢復此版本」要再確認一次，結果是新增一個版本 | `/revisions*`；`useSendRecords` | `R/HistoryPanel.tsx` | 歷史檢查器（方案 9.4） | 低 | agent-proposals、wechat-draft（diff 和恢復沒有專門 e2e） |
| D6 | 素材分頁（素材抽屜） | 搜尋；範圍可選全部圖片或本作品；方向鍵移動；點擊或 ↩ 插入；可拖進正文 | `GET /api/v1/assets`、`/works/:id/assets` | `R/InsertUI.tsx:204` | 素材檢查器（方案 9.5） | 低：這裡沒有解除連結的入口，不要新增 | editor-insert、image-post、video-work |
| D7 | （沒有）屬性檢查器 | 狀態、標籤、項目目前在頁首 meta 列 | — | — | 屬性檢查器（方案 9.1） | 中：新容器，內容沿用 C4–C6 | — |

## E. 平台：發布資料、刷到時、正文（方案 10、11）

| # | 現有入口 | 實際行為 | 資料欄位 | 元件或路由 | 重構後入口 | 遷移影響 | 既有測試 |
|---|---|---|---|---|---|---|---|
| E1 | 平台分頁（小紅書、公眾號、抖音、視頻號；視頻作品只有抖音、視頻號）與分頁上的標記 | 見 [verification.md](verification.md) §2 | `GET /api/v1/works/:id/variants` | `R/PreviewPanel.tsx:546` | 平台切換器（方案 10.2） | 中：標記含義要原樣保留，或在原型重新定義 | editor-preview、publish-data |
| E2 | 「跟隨」 | 正文畫面捲到游標所在段落；見 verification §1 | localStorage `qc.preview.v2.follow` | `R/PreviewPanel.tsx:605` | 發布模式的預覽控制（方案 3.1 要求和欄位繼承分開） | 高：名稱和「跟隨原稿」很像，要改名或換位置 | editor-preview；preview-stage.test |
| E3 | 標題（跟隨原稿／自訂、字數條、AI 候選與方向、換一批） | 跟隨時送 `title:null`；打字後停 800 ms 存 | PATCH `/variants/:platform` 的 `title`；`field_marks` | `R/publish/PublishData.tsx:599` | 適配模式的欄位組（方案 10.4） | 中：方案 10.4 的「候選確認後再應用」只用在候選本身（現在就是點了才換上）；提取照決策直接寫入 | publish-data、editor-preview；preview-ai.test |
| E4 | 摘要／描述（小紅書沒有） | 不跟隨原稿；「重新提煉」：使用者沒改過就由 AI 重寫，改過的只給建議 | `summary` | `R/publish/PublishData.tsx:760` | 欄位組（方案 10.5） | 低 | publish-data |
| E5 | 平台標籤（已選標籤、AI 建議、項目常用） | 加入或刪除任一個就變成自訂；**沒有改回跟隨的入口** | `tags`、`tags_source` | `R/publish/PublishData.tsx:877` | 欄位組（方案 10.6） | 中：方案要求明確的繼承控件，現況只有標題有 | publish-data；publish-data.test |
| E6 | 封面（直接畫裁切框；公眾號多一個 1:1；來源：正文、AI 生成、上傳、素材庫；貼圖＝第一張；視頻＝畫格） | 只存裁切框，不改原圖 | `cover.crop`、`crop_square` | `R/publish/CoverCard.tsx` | 欄位組（方案 10.7） | 中 | publish-data、ai-images-library；publish-data.test |
| E7 | AI 從正文提取（⌥⌘E；第一次說明；停止；逐欄撤銷、重做、全部撤銷；部分失敗時就地重試） | 一個平台一個任務，逐欄各寫一個 `ai` 版本；使用者改過的欄位不覆蓋 | `POST /works/:id/ai/extract`；`/variants/:p/revert` | `R/publish/PublishData.tsx:1041`；`R/publish/extract-session.ts` | AI 智能完善（方案 12.2），照決策維持直接寫入、可撤銷 | 高：方案 12.2 寫的是「先出候選」，和決策衝突，原型要照決策 | publish-data；publish-data.test；mac-server 的 publish-data.test |
| E8 | 套用到其他平台（每張卡都有） | 確認單逐平台列出調整後的值與理由；預先勾選放得下的；各平台分開寫入，可各自撤銷 | `POST /works/:id/variants/apply`；`adaptToPlatform` | `R/publish/ApplyDialog.tsx` | 統一的「同步到其他平台」入口加欄位級快捷（方案 13.2） | 中：要支援多欄位一起同步，但寫入語義（不覆蓋、可撤銷）不變 | publish-data；publish-data.test |
| E9 | 刷到時 | 唯讀模擬；點標題或封面回到發布資料並聚焦該欄 | PhoneModel | `R/preview/PhoneScreens.tsx:148` | 發布模式的平台預覽（方案 11.1） | 中 | editor-preview；phone-screens.test |
| E10 | 正文（模擬手機、縮放 ⌘0／⌘＋／⌘－、超限截斷線、在原稿標出第 N 字、用 AI 縮寫） | 正文由原稿即時推導；**公眾號文章顯示排版後的 HTML，沒有截斷線** | `deriveVariantBody`；localStorage `qc.preview.v2` | `R/preview/PhoneScreens.tsx:309`；`R/preview/PreviewStage.tsx` | 發布模式 | 中：「用 AI 縮寫」沒有 e2e | editor-preview；preview-stage.test、phone-screens.test |
| E11 | 公眾號排版（四套主題；排版列只在公眾號的 Markdown 文章出現） | 選主題立即存；同時成為新作品的預設 | `layout_theme`；`/settings/wechat-layout-theme` | `R/preview/WechatLayout.tsx` | 發布模式的公眾號預覽 | 低 | wechat-layout；wechat-layout.test |
| E12 | 複製到公眾號（⇧⌘C）、複製圖 n、全部匯出、另存 HTML（只在失敗時出現） | 只寫本機剪貼簿或檔案，不送到任何地方 | IPC `wechatCopy*` | `R/preview/WechatLayout.tsx`；`main/wechat-copy.ts` | 發布模式的交付動作，動詞要準確（方案 11.3） | 低 | wechat-layout；wechat-layout.test |
| E13 | 傳到草稿箱（⇧⌘D，先開確認單） | 經使用者自己的 Cloudflare Worker 呼叫微信官方 API，建立或更新草稿；**不會發表** | `POST /works/:id/publications`；Keychain `com.qiu-creator.creatorhub.publishing` | `R/draft/*`；`S/publishing/*`；`services/wechat-relay` | 發布模式的「保存到平台草稿」 | 中：只能叫「草稿」，不能顯示成「發布成功」 | wechat-draft；draft.test；mac-server 的 publishing.test；wechat-relay 的 worker.test |
| E14 | 409 衝突橫幅（保留我的／使用對方的）、舊正文覆蓋橫幅（改回跟隨原稿） | 不靜默覆蓋 | 409 的 `conflict.fields`；`body_source` | `R/PreviewPanel.tsx:635,817` | 同左（方案 13.3） | 低 | editor-preview；override-session.test |

## F. 其他頁面與服務

| # | 現有入口 | 實際行為 | 資料欄位 | 元件或路由 | 重構後入口 | 遷移影響 | 既有測試 |
|---|---|---|---|---|---|---|---|
| F1 | AI 工作台 | 只做影片理解（Gemini）：選片、預估、沿用快取、確認、執行、重試；結果不寫入作品 | `/assets/:id/ai/video-understanding*`；`/ai/jobs`、`/ai/usage` | `R/AiWorkbenchPage.tsx`；`R/ai-video.ts` | 「工具 › AI 工作台」 | 低：方案 3.1 的「AI 模組」不要誤解成通用聊天 | ai-workbench；ai-workbench.test |
| F2 | Prompt 頁 | 6 個內建（唯讀，可複製一份）；自訂的可分組；四種場景；五個變數；自動儲存並處理 409；匯出、匯入；AI 產生 prompt（直接寫入，可撤銷）；歷史 | `/api/v1/ai/prompts*`；`/ai/prompt-suggestions` | `R/PromptsPage.tsx`；`R/prompt-ai.ts` | AI 工作台內 | 中（見 A9） | prompts-page；prompts-page.test、prompt-ai.test |
| F3 | 素材庫（全部、未引用、回收站；篩選；文字搜尋與語意搜尋；找相似 ⇧⌘S；檢視器；複製圖片；Lightbox；AI 生成圖） | 見盤點 04 §4 | `/api/v1/assets*` | `R/AssetsPage.tsx`；`R/AssetViewer.tsx` | 「工具 › 素材庫」 | 低 | assets、asset-search、semantic-search、asset-viewer、asset-lightbox、image-copy |
| F4 | 匯入任務 | 檔案（tus 斷點續傳）、網址；手動重試，加上可重試錯誤自動重試最多 3 次；冪等鍵；SSRF 防護 | `/api/v1/imports/urls`、`/jobs*` | `R/ImportsPage.tsx`；`S/imports/*`；`S/net/*` | 素材庫內 | 中（見 A7） | audit-fixes；mac-server 的 imports.test、ssrf.test、jobs.test |
| F5 | 回收站（作品） | 保留 30 天；還原會回到原本的項目；永久刪除、清空前都要確認 | `/api/v1/trash/works*` | `R/LibraryTrash.tsx` | 工作區選單 › 回收站 | 低 | library-actions |
| F6 | 作品庫頁（頁首、搜尋 ⌘F、篩選、卡片或列表、分頁載入、⌘A、右鍵、批量工具列、新建 ⌘N） | 見盤點 01 §3；新建只有文章、貼圖、視頻三種（沒有 mixed） | `/api/v1/works*` | `R/LibraryPage.tsx` | 主工作區的作品列表 | 中：新建與搜尋要搬到側欄（A14） | library-*、menu-open-keys |
| F7 | 設定（外觀、本機服務、備份、AI 服務、發布帳號、Agent 與 MCP、文字字體、資料夾、素材搜尋、關於） | 見盤點 01 §4 | 各自路由 | `R/SettingsPage.tsx`；`R/SettingsNav.tsx` | 工作區選單 › 設定 | 低 | settings-v4、settings-theme、settings-ai-motion、text-script |
| F8 | Agent 提案收件匣、Agent 直接寫入、即時狀態 | 有 `write` 權限的 token 直接寫入（先留快照、可恢復）；只有 `propose` 的 token 才提案；即時狀態有 working、done、stale 等 | `/api/v1/proposals*`、`/tokens*`、`/agents/activity` | `R/ProposalsPage.tsx`；`R/AgentLive.tsx`；`packages/agent-sdk/mcp` | 「作品 › Agent 提案」；卡片上的即時狀態 | 中：收件匣頁尾那句「採用前不會改動原稿」只對提案成立 | agent-proposals、agent-live；agents-ui.test、agent-live.test |
| F9 | 快捷鍵 | 見 [verification.md](verification.md) §6 | — | `main/menu.ts`；各元件的 keydown | 方案 18.2 | 高：⌘K、⌘N 衝突 | 見 verification §6 |

## 方案 3.1 有列、但現況和方案描述不同的地方

1. 方案寫「版本 r2 等」：r2 是由版本清單推算的修訂序號，歷史語義是「每次寫入一個新版本，恢復也是新版本」（盤點 02 §5）。
2. 方案寫「發布資料、刷到時、正文」三個視圖：其中「刷到時」「正文」是模擬手機，只能看；「發布資料」不在手機裡，是編輯表單。
3. 方案寫「AI 從正文提取、填入、撤銷…挑選封面」：「挑選封面」只從作品本身的圖片挑，不會生成新圖；生成封面是另一個入口（AI 生成，要先估價）。
4. 方案寫「套用到其他平台」要支援多欄位同步：現況一次只套用一個欄位。
