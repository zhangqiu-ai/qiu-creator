# 殼層與導覽功能盤點（qiu-creator-qc161-m0）

以下每一項都對照過原始碼。表格裡的檔名都以這兩個根目錄為準：

- 渲染層：`/Users/feature/code/qiu-creator-qc161-m0/apps/mac/src/renderer/`
- e2e 測試：`/Users/feature/code/qiu-creator-qc161-m0/e2e/specs/`
- 單元測試：`/Users/feature/code/qiu-creator-qc161-m0/apps/mac/test/`

其他套件會寫出完整路徑。

---

## 1. 左側欄

**結構，從上到下：**
- 有服務連線時，由 `SidebarProjects` 畫出全部作品、未分類、Agent 提案，接著是「項目」區。
- 然後是「素材」群組（素材庫、匯入任務）和「工具」群組（AI 工作台、Prompt）。
- 底部固定區依序是回收站、設定、本機服務狀態。

`Sidebar.tsx:62-79,283-315`

**服務未連上時**（`projects === undefined`）：上方只剩「全部作品」一個項目，底部沒有回收站。`Sidebar.tsx:284-287`、`App.tsx:717-759`

| 現有入口 | 實際行為 | 資料欄位（API 或 store 欄位） | 元件或路由（檔案路徑:行） | 既有測試 |
|---|---|---|---|---|
| 全部作品 | 切到作品庫，scope 設為 `{kind:'all'}`。顯示作品總數，另有 Agent 工作中的「● N」標示（LivePill） | `ProjectsState.allCount`，來源是 `GET /api/v1/works?limit=1` 的 `total`；`agentsLive.working` | `SidebarProjects.tsx:310-329`；`projects-store.ts:147-157`；`App.tsx:668-671` | library-ia.spec.ts、sidebar.spec.ts；projects.test.ts |
| 未分類 | scope 設為 `{kind:'unassigned'}`，顯示計數 | `unassignedCount`，來源是 `GET /api/v1/works?limit=1&unassigned=1` | `SidebarProjects.tsx:330-348`；`projects-store.ts:149` | library-projects.spec.ts、library-ia.spec.ts、sidebar.spec.ts |
| Agent 提案 | 路由切到 `{page:'proposals'}`。有待處理提案時顯示 `sb__badge` 數字徽章；收到 work 的 proposal、deleted、trashed 事件會重新抓計數 | `GET /api/v1/proposals/counts` 的 `.pending` | `SidebarProjects.tsx:349-371`；`App.tsx:267-285,734-741`；`proposals.ts` 的 `countsStore` | agent-proposals.spec.ts、sidebar.spec.ts；agents-ui.test.ts |
| 項目區標題（折疊） | 「項目」chevron 可展開或收起。狀態存在 localStorage `qc.sidebar.projects`，預設展開 | localStorage | `SidebarProjects.tsx:40-56,381-395` | library-projects.spec.ts（NOT_VERIFIED：沒找到專門測折疊的 step） |
| 項目「＋」新增 | 出現內嵌命名欄，提交後呼叫 `store.create(name)`，完成後打開該項目。顏色依序輪替。項目數為 0 時另有「新增項目」按鈕 | `POST /api/v1/projects`；`nextProjectColor` | `SidebarProjects.tsx:122-132,396-407,421-451`；`projects-store.ts:70,167` | library-projects.spec.ts（「側欄＋新建項目，F2 重新命名」）、library-ia.spec.ts（顏色輪替） |
| 項目列 | 點擊打開項目頁。列上有色塊、名稱、`work_count`、LivePill。其他操作：雙擊或 F2 原地改名；⌥↑/⌥↓ 移動；Space 拿起後用 ↑↓ 移動、再按 Space 放下、Esc 取消；可拖曳排序；把作品拖到列上會「加入」該項目（不是移動） | `Project.work_count`、`color`、`archived`；`PUT /api/v1/projects/order`；`PATCH /api/v1/projects/:id` | `SidebarProjects.tsx:156-305,523-554` | library-projects.spec.ts、projects-motion.spec.ts；projects.test.ts |
| 項目右鍵選單 | 選單項目依序為：重新命名（F2）、顏色 ▸、上移（⌥↑）、下移（⌥↓）、項目設定…、封存或取消封存、刪除項目…。刪除前會先詢問並顯示受影響作品數，通知裡可「復原」 | `PATCH`（color、archived）；`DELETE /api/v1/projects/:id`；`POST …/restore`；`GET …/summary` | `project-menu.tsx:24-180`；`SidebarProjects.tsx:138-148,286-289` | library-projects.spec.ts（刪除與復原）、overlays-motion.spec.ts（封存）、agent-proposals.spec.ts 和 text-script.spec.ts（項目設定） |
| 已封存項目 | 收在「已封存 N」折疊群組裡，預設收起。圖示列模式下不顯示 | `archived` | `SidebarProjects.tsx:452-467` | NOT_VERIFIED |
| 項目分組（groups） | **不在側欄。** 分組出現在項目頁（作品庫）：分段標題、新分組、拖曳歸組、系列與集數、段首選單（改名、設為系列、上移、下移、折疊其他、刪除）等功能 | `POST/PATCH/DELETE /api/v1/projects/:id/groups[/:gid]`、`…/groups/assign` | `ProjectGroups.tsx:298-774`；`LibraryPage.tsx:357-365,1578-1589,2074` | project-groups.spec.ts；project-groups.test.ts |
| 素材庫 | `go('assets')` 切到 `{page:'assets', focusAssetId:null}` | — | `Sidebar.tsx:67`；`App.tsx:659-663,823-855` | sidebar.spec.ts、assets.spec.ts |
| 匯入任務 | 切到 imports 頁。有進行中的工作時顯示 `sb__count` 計數；圖示列模式下 tooltip 會寫「{label} · N 進行中」 | `runningTasks(importJobs.jobs, uploads)`，來源 `GET /api/v1/jobs` 加上本機上傳 | `Sidebar.tsx:68,247-268`；`App.tsx:306-308,710`；`tasks.ts:308` | sidebar.spec.ts、audit-fixes.spec.ts；tasks.test.ts（NOT_VERIFIED：e2e 沒驗徽章數字） |
| AI 工作台 | 切到 ai 頁 | — | `Sidebar.tsx:74`；`App.tsx:873-886` | ai-workbench.spec.ts、sidebar.spec.ts |
| Prompt | 切到 prompts 頁 | — | `Sidebar.tsx:74`；`App.tsx:865-872` | prompts-page.spec.ts、sidebar.spec.ts |
| 回收站（底部） | scope 設為 `{kind:'trash'}`，數量大於 0 時顯示計數 | `trashCount`，來源 `GET /api/v1/works?limit=1&scope=trash` | `SidebarProjects.tsx:477-510`；`App.tsx:745-759` | library-actions.spec.ts（`回收站1/2/3`）、library-ia.spec.ts |
| 設定（底部） | 切到 settings 頁 | — | `Sidebar.tsx:79,305` | settings-v4.spec.ts、sidebar.spec.ts |
| 本機服務狀態點與卡片 | 圓點加一行文字，`tone` 有 ok、bad、restoring 三種。停留或聚焦時打開 HoverCard，內容有服務位址、即時更新、Agent API、版本。狀態為 bad 時多兩個按鈕：「重新檢查」和「服務設定」。`/health` 每 30 秒檢查一次；即時更新連線掉線時會立刻再檢查 | `GET /health`（`version`、`commit`）；SSE `EventStreamStatus`；`serviceSummary()` | `Sidebar.tsx:374-444`；`sidebar-prefs.ts:108-138`；`App.tsx:81-103,309-320` | sidebar.spec.ts（狀態點、服務停止）、settings-theme.spec.ts；sidebar.test.ts |
| 收起與展開 | 預設寬 232px，可拖曳在 200 到 320 之間調整。雙擊還原預設；聚焦把手時 ←/→ 每次 16px，Home 和 End 跳到最小或最大。⌃⌘S 或頂列按鈕可切成 56px 圖示列（顯示 tooltip）。寬度和收起狀態存在 localStorage `qc.sidebar.width` 和 `qc.sidebar.collapsed`。視窗寬小於 900px 時強制成圖示列，切換按鈕變成 `aria-disabled` | localStorage | `sidebar-prefs.ts:10-90`；`Sidebar.tsx:89-103,143-167,317-362` | sidebar.spec.ts、sidebar-motion.spec.ts、window-chrome.spec.ts；sidebar.test.ts |

---

## 2. 視窗外框與作品分頁

| 現有入口 | 實際行為 | 資料欄位 | 元件或路由 | 既有測試 |
|---|---|---|---|---|
| 頂列「側欄」按鈕 | 切換側欄收起。窄視窗時無效，tooltip 會說明原因 | `SidebarState` | `WindowChrome.tsx:129-142`；`Sidebar.tsx:170-182` | window-chrome.spec.ts |
| ‹ 後退、› 前進 | 點一下走一步；按住 500ms 或右鍵會列出歷史，最多 10 筆，已刪除的項目灰掉。沒有可走的步驟時是 `aria-disabled`，tooltip 仍會說明。滑鼠側鍵 3 和 4 也能用。有對話框或選單開著時不動作 | `NavHistory`：上限 `HISTORY_MAX=50`、選單上限 `HISTORY_MENU_MAX=10`，只在記憶體裡，重開 App 就清空 | `WindowChrome.tsx:56-57,85-125,188-265`；`nav-history.ts:12-15,73-143`；`App.tsx:601-641` | window-chrome.spec.ts（多個 test）；nav-history.test.ts |
| 歷史會記錄什麼 | 只記「去過哪裡」：頁面、作品、素材檢視、找相似。篩選、排序、搜尋、捲動、右側欄都不算一步。走到已移進回收站的作品時，會出現 GonePage，可以「還原並打開」或繼續走 | `Place` | `nav-history.ts:1-10`；`App.tsx:403-442,74-78,809-822` | window-chrome.spec.ts |
| 全螢幕 | 根元素加上 `data-fullscreen`，按鈕群移到左緣 | IPC `windowState` | `WindowChrome.tsx:34-54`；`main.ts:740-753` | window-chrome.spec.ts |
| 開分頁 | 作品已開著時，聚焦並閃一下該分頁；分頁在可視範圍外才另外跳提示。也可以「在新分頁開啟」，在背景開、不載入 | `TabsModel.open`、`openInBackground` | `tabs.ts:120-196`；`EditorTabs.tsx:162-170` | editor-tabs.spec.ts |
| 分頁數量上限 | **沒有開啟數量上限。** 最多同時載入 `MAX_LOADED=8` 個編輯器，超過時依最近使用順序（LRU）卸載。有未存內容、衝突、AI 候選、AI 工作中的分頁不會被卸載 | — | `tabs.ts:53-62,198-226` | editor-tabs.spec.ts（「最多同時載入 8 個編輯器」）；tabs.test.ts |
| 重新排序 | 用 dnd-kit 在分頁列上水平拖曳，Esc 取消 | `TabsModel.move` | `EditorTabs.tsx:746-767,807-869`；`tabs.ts:296-307` | shell-motion.spec.ts；tabs.test.ts |
| 分頁列的鍵盤操作 | ←/→ 和 Home/End 切換分頁，焦點留在分頁列；Enter 或 Space 聚焦到編輯器 | — | `EditorTabs.tsx:771-789` | NOT_VERIFIED |
| 分頁本身 | 雙擊改名；中鍵關閉；× 關閉；右鍵選單有重新命名、關閉分頁（⌘W）、關閉其他分頁 | — | `EditorTabs.tsx:871-909,1013-1072` | editor-tabs.spec.ts、library-actions.spec.ts |
| 全部分頁選單（右側計數 ▾） | 可搜尋分頁；每列顯示 ⌘1–⌘8 和 ⌘9；有「關閉其他分頁」。關閉其他時，有未存內容或衝突的分頁會保留 | — | `EditorTabs.tsx:1077-1203`；`tabs.ts:280-294` | editor-tabs.spec.ts |
| 關閉分頁時 | 1. 有未存內容或衝突時先 `flush` 存檔；存檔失敗會跳對話框，按鈕有「不儲存並關閉」、「取消」（預設）、「重試儲存」。<br>2. 有 AI 候選時另外跳確認。<br>3. 關閉後出現「重新開啟」toast，草稿也會一併帶回。<br>4. 焦點移到右邊的分頁，沒有就移到左邊。<br>5. 最後一個分頁關掉後回到作品庫。<br>6. 沒有分頁在前景時，從選單觸發 ⌘W 會關閉視窗。<br>7. 有對話框或選單開著時，⌘W 先關掉那一層 | `TabsModel.close`、`reopen` | `EditorTabs.tsx:172-205,260-268,393-487`；`tabs.ts:238-278`；`App.tsx:365-368` | editor-tabs.spec.ts（「關閉未存的分頁」） |
| 分頁保存與恢復 | 變動後去抖 300ms 寫入 preferences，用的是 IPC `setTabs`。重開 App 時全部分頁都恢復，但只載入作用中的那一個 | `PersistedTabs` | `App.tsx:153-197`；`main.ts:413`；`preferences.ts:17,39`；`tabs.ts:330-370` | editor-tabs.spec.ts |
| 關閉視窗 | macOS 上關掉最後一個視窗時 App 不結束 | — | `main.ts:895-898` | NOT_VERIFIED |

---

## 3. 作品庫

| 現有入口 | 實際行為 | 資料欄位 | 元件或路由 | 既有測試 |
|---|---|---|---|---|
| 頁首 | 標題依 scope 不同：全部作品、未分類、項目名（雙擊可改名，有 ⋯ 項目選單）、回收站。標題下的淡字顯示作品數，篩選中顯示「N / 共 M」；項目頁另有分組數和「素材 N」連結 | `feedState.total`、`scopeTotal`，來源 `GET /api/v1/works/facets` | `LibraryPage.tsx:1439-1533` | library-ia.spec.ts、fixed-page-headers.spec.ts |
| 搜尋 | 去抖 250ms，輸入法組字時不送出 | `q` 參數 | `LibraryPage.tsx:408-418,1536-1553` | library-ia.spec.ts、search-highlight.spec.ts |
| 篩選（彈出層） | 類型選項：全部、文章、貼圖、視頻；**沒有 mixed**。狀態選項：全部、草稿、審閱中、待發布、已發布。數字是分面計數，數量為 0 的選項變灰停用。按鈕上有徽章；頁首下方有可移除的 chip 和「清除篩選」 | `GET /api/v1/works/facets` 的 `by_type_status`；`type`/`status` 查詢參數 | `LibraryFilter.tsx:14-21,34-212`；`library-counts.ts:10-41`；`LibraryPage.tsx:295-332,1554-1612` | library-ia.spec.ts（篩選彈出層）（沒有針對 FilterMenu 的 unit test） |
| 檢視切換 | 卡片或列表，存在 localStorage `qc.library.view`。列表欄位：標題、（集數）、Agent、項目、類型、狀態、來源、標籤、更新時間 | — | `LibraryPage.tsx:138-154,1562-1577,1911-1973` | library-actions.spec.ts |
| 分頁載入 | 每頁 `PAGE_SIZE=60`，用游標翻頁。捲到距底 600px 內自動載入，否則按按鈕 | `GET /api/v1/works?limit&cursor` 的 `next_cursor`、`total` | `library-feed.ts:31`；`LibraryPage.tsx:335-345,1975-1986`；`LoadMore.tsx:27-45` | library-paging.spec.ts；library-feed.test.ts |
| 縮圖 | 優先用 `card_image`；服務端拿不到視頻幀時，App 在背景擷取幀再上傳；沒有圖的文章卡顯示文字預覽；缺檔的卡顯示圖示和「檔案遺失」 | `card_image`（`url`、`frame_source`、`needs_frame`）、`excerpt`、`external_state` | `LibraryPage.tsx:367-405,2210-2387`；`WorkCover.tsx` 的 `CardCover` | library-thumbnails.spec.ts；card-frame.test.ts、card-frames.test.ts、video-thumbs.test.ts |
| 點擊與選取 | 點標題約 260ms 後打開作品（期間雙擊會改名）。⌘點擊或 ⇧點擊做選取。⌘A 選取篩選結果的全部作品，包括還沒載入的。Esc 清除選取 | `GET /api/v1/works/refs`（⌘A） | `LibraryPage.tsx:855-923` | library-actions.spec.ts、library-paging.spec.ts |
| 右鍵選單 | **單選時：** 打開、在新分頁開啟、重新命名、改狀態 ▸、項目 ▸、分組 ▸、集數；外部作品另有複製路徑、在 Finder 顯示；最後是刪除（⌘⌫）。<br>**多選時：** 改狀態 ▸、項目、分組、加標籤、移除標籤、刪除 | `PATCH /api/v1/works/:id`；`POST /api/v1/works/batch` | `LibraryPage.tsx:925-1047` | library-actions.spec.ts |
| 改狀態選單 | 在右鍵選單和選取工具列都有。四種狀態，有勾選標示，結果通知可「復原」 | `batch` 的 `set_status`，或單筆 `changeWork` | `LibraryPage.tsx:633-712,2006-2026` | library-status-menu.spec.ts、library-actions.spec.ts |
| 批量工具列 | 有選取時出現。按鈕：改狀態 ▾、加標籤、移除標籤、項目 ▾、移到分組 ▾（項目頁才有）、從此項目移除（項目頁才有）、刪除、清除選取（esc） | `batch` 的 `add_tags`、`remove_tags`；`POST /api/v1/works/batch/projects` | `LibraryPage.tsx:1614-1733` | library-actions.spec.ts、library-paging.spec.ts |
| 刪除 | 移到回收站。多筆，或單筆外部作品且原檔還在時，會先跳確認；確認對話框可勾「原檔也移到 Finder 垃圾桶」。其他情況直接刪除並顯示可復原的 toast。被刪作品若開著分頁，分頁會關閉 | `DELETE /api/v1/works/:id`；`POST /api/v1/works/:id/restore` | `LibraryPage.tsx:727-796`；`library-trash.ts:27-38`；`LibraryDialogs.tsx:16-75`；`App.tsx:804-807` | library-actions.spec.ts；library-actions.test.ts |
| 新建 | 主按鈕「新建 ▾」選單（⌘N 打開），可選文章、貼圖、視頻；選單內按 1–3 直接挑。**沒有 mixed。** 標題用目前介面語言的「未命名」，在項目頁新建時直接歸入該項目。建立後開新分頁 | `POST /api/v1/works`，送出 `title`、`type`、`source:'mac-app'`、`project_ids` | `LibraryPage.tsx:132-137,420-464,2409-2495`；`format.ts:93-118`（WorkType 有 mixed） | menu-open-keys.spec.ts、ui-sdk.spec.ts（⌘N）、image-post.spec.ts、video-work.spec.ts |
| 空狀態 | 依情況顯示：服務錯誤、空項目、空的未分類、作品庫全空、某類型沒有作品、搜尋無結果（可「在全部作品中搜尋」）、篩選無結果 | — | `LibraryPage.tsx:1740-1854,2498-2526` | library-ia.spec.ts |
| 回收站列表 | 跟作品庫一樣分頁載入。每張卡顯示剩幾天，保留期 `WORK_TRASH_RETENTION_DAYS = 30`；也顯示作品原本在哪些項目 | `GET /api/v1/works?scope=trash` 的 `purge_at` | `LibraryTrash.tsx:61-111,383-423`；`library-trash.ts:14-22`；`/Users/feature/code/qiu-creator-qc161-m0/packages/contracts/src/work-trash.ts:19` | library-actions.spec.ts、library-ia.spec.ts |
| 回收站：還原 | 從右鍵選單或批量工具列操作，作品會回到原本的項目 | `POST /api/v1/works/:id/restore`（`restoreWorks`） | `LibraryTrash.tsx:157-183,272-276,327-334`；`work-actions.ts:116` | library-actions.spec.ts |
| 回收站：永久刪除、清空 | 永久刪除（⌘⌫）和清空回收站都要先確認（PurgeDialog）。回收站裡 ⌘A 全選，Esc 清除選取 | `DELETE /api/v1/trash/works/:id`；`DELETE /api/v1/trash/works` | `LibraryTrash.tsx:185-249,281-310`；`LibraryDialogs.tsx:76-118` | library-actions.spec.ts（「回收站還原與永久刪除」） |

---

## 4. 設定

設定頁左側有分類清單，每個分類一頁；上次看的分類存在 localStorage `qc.settings.category`，預設是「外觀」。⌘, 會打開設定。`SettingsNav.tsx:6-35,51-69`、`SettingsPage.tsx:146-164`、`menu.ts:65`

| 現有入口 | 實際行為 | 資料欄位 | 元件或路由 | 既有測試 |
|---|---|---|---|---|
| 外觀 › 主題 | 三張卡：淺色、深色、跟隨系統（預設）。選了立即生效，選「跟隨系統」時顯示目前系統是深色或淺色。存檔失敗會顯示錯誤 | IPC `getTheme`/`setTheme`；存在 main 的 preferences（`theme`，預設 `'system'`）；設定 `nativeTheme.themeSource` | `AppearanceSection.tsx:26-92`；`theme.ts:18-82`；`main.ts:395-400,868`；`preferences.ts:13,21` | settings-theme.spec.ts；settings-v2.test.ts |
| 外觀 › 語言 | 四個選項：跟隨系統、简体中文、繁體中文、English。立即生效，main 會重建選單並通知每個視窗 | IPC `getLanguage`/`setLanguage`；preferences `language`，預設 `'system'`；`LOCALES=['zh-Hans','zh-Hant','en']` | `AppearanceSection.tsx:94-135`；`theme.ts:84-126`；`/Users/feature/code/qiu-creator-qc161-m0/packages/i18n/src/locale.ts:6-12,72-76`；`main.ts:403` | i18n.spec.ts、editor-tabs.spec.ts；language.test.ts |
| 本機服務 | 唯讀資訊：狀態（有「重新檢查」）、位址、即時更新、登入時啟動（launchd）、防止睡眠（自動）。沒有開關 | `/health`；`EventStreamStatus` | `SettingsPage.tsx:288-378` | settings-v4.spec.ts、settings-theme.spec.ts |
| 備份與還原 | 立即備份；每日自動備份的排程和失敗原因；保留「每種最新 N 份」；位置（可在 Finder 顯示）；歷史預設顯示 3 筆，可展開「全部 N 份」；還原需確認，還原流程中會顯示 sending、reloading、完成、需重啟、失敗等狀態 | `GET/POST /api/v1/backups`；`POST /api/v1/backups/:id/restore`；`retention_per_kind`、`directory`、`last_error` | `BackupSection.tsx:22,48,85-130`；`backups.ts:269-309`；`App.tsx:112-147` | settings-theme.spec.ts（預設 3 份）、settings-v4.spec.ts；backups.test.ts |
| AI 服務 | 四個分頁：供應商（附測試連線）、用途、用量、隱私。分類旁的圓點紅色代表有供應商壞掉、黃色代表需要注意 | `AiSettingsStore` | `AiServicesPage.tsx:37-42`；`SettingsNav.tsx:112-118` | settings-v4.spec.ts、settings-ai-motion.spec.ts；ai-services.test.ts |
| 發布帳號 | Cloudflare 和轉送服務、AppID、測試連線、IP 白名單、解除連接 | — | `draft/PublishSettings.tsx:12-20` | wechat-draft.spec.ts、settings-theme.spec.ts |
| Agent 與 MCP | Agent token 的範圍、可碰的項目、活動與恢復上一版、複製 MCP 設定；**文字字體**也在這裡 | — | `AgentsSettings.tsx:62-68,170` | agent-proposals.spec.ts |
| Agent 與 MCP › 作品文字字體（簡繁轉換） | 設定 Agent 寫進作品的文字用簡體或繁體，預設簡體；尚未設定過時標「預設」。選了立即儲存，存檔失敗會回到原值。項目設定裡可以個別覆寫 | `GET/PUT /api/v1/settings/text-script`；`TEXT_SCRIPTS=['zh-Hans','zh-Hant']` | `TextScriptSetting.tsx:13-107`；`/Users/feature/code/qiu-creator-qc161-m0/packages/contracts/src/text-script.ts:15`；`ProjectRulesDialog.tsx:24` | text-script.spec.ts；text-script-ui.test.ts |
| 資料夾 | 管理資料夾（可在 Finder 顯示）；外部掛載可新增、重新掃描、在 Finder 顯示、解除連結（需確認），已移除的可重新掛載 | `GET/POST/DELETE /api/v1/mounts`、`rescan` | `SettingsPage.tsx:386-553,628-677` | settings-v4.spec.ts、library-actions.spec.ts |
| 素材搜尋 | 語意模型的下載、進度、刪除；電池模式下的行為（只有說明，不能切換）；重建索引 | — | `SearchSettings.tsx:15-22` | semantic-search.spec.ts、semantic-sources.spec.ts |
| 關於 | 版本、複製資訊、服務版本與 commit、建置時間、資料目錄 | `/health`（`version`、`commit`、`built_at`） | `SettingsPage.tsx:561-623` | settings-v4.spec.ts、settings-theme.spec.ts |

**深色模式怎麼做的：**
- `/Users/feature/code/qiu-creator-qc161-m0/packages/design-tokens/src/index.ts:40-84` 定義了淺色和深色兩組 palette。
- `buildCssVariables()` 輸出 `:root` 的淺色值，加上 `@media (prefers-color-scheme: dark) :root:not([data-theme='light'])` 和 `:root[data-theme='dark']` 兩段深色值。`index.ts:290-315`
- 渲染層在 `<html>` 設定 `data-theme`，選「系統」時移除這個屬性。`theme.ts:24-27`

**深色模式管不到的地方（寫死顏色）：**
- 手機模擬預覽的平台畫面固定是白底或黑底，不跟 App 主題。程式註解寫的是 platform screens 用固定顏色、不用 App 主題。`preview/phone.css:1-14`；`preview.css:168-185,243-249,433`
- 深色模式下只把手機外框邊線和陰影改掉。`preview.css:187-196`
- `styles.css:5762,7033,8180` 另有三處 `#fff`，所在元件分別是 `.vw__scrub-head`、`.ctx-menu__box--mixed::after`、`.imgslot__pager button`。這三處在深色下的實際觀感 NOT_VERIFIED。

---

## 5. 視窗大小與窄視窗斷點

- **BrowserWindow**：預設 1280×820，`minWidth: 760`，`minHeight: 480`，`titleBarStyle: 'hiddenInset'`，紅綠燈位置 (16,16)。`/Users/feature/code/qiu-creator-qc161-m0/apps/mac/src/main/main.ts:699-711`
- **側欄**：視窗寬小於 900px 時強制成圖示列（`SIDEBAR_FORCE_RAIL_BELOW = 900`）。`sidebar-prefs.ts:17`；`Sidebar.tsx:89-103`。e2e 驗過 760px 的情況（window-chrome.spec.ts:215-224）。
- **編輯器右側欄變抽屜**：條件是 `areaWidth - SIDE_MIN(400) < EDITOR_MIN(560)`，也就是編輯區寬小於 960px。抽屜模式下按 Esc 收起。`editor-side.ts:17-31,78-80`；`EditorSide.tsx:93-98`；測試在 editor-side.test.ts。
- **CSS 斷點：**
  - `styles.css:1177`：`@container editor (max-width: 819px)`，編輯器正文和面板改成上下排。
  - `styles.css:1928,1963`：寬 1000px 以下，`.page--split` 和匯入側欄改成直排。
  - `styles.css:2057`：900px 以下，`.trow` 改成兩欄。
  - `styles.css:2254,6896`：999px 以下，設定導覽縮成 168px，設定頁的內距縮小。
  - `styles.css:2279`：899px 以下，四欄主題卡改成兩欄。
  - `styles.css:4596`：1100px 以下，回收站列的版面調整。
  - `styles.css:7838`：卡片容器寬 220px 以下時調整 meta 區。
  - `prompts.css:463`：900px 以下，Prompt 清單移到編輯器上方。
  - `agents-settings.css:248`：容器寬 760px 以下改成單欄。
- design-tokens 的 `breakpoints`（`sidebarCollapse: 1180`、`sidebarStack: 800`，`index.ts:159-164`）**在 apps 裡沒有被引用**，grep 不到使用處。

---

## 6. 鍵盤快速鍵

### A. 選單列的 accelerator（`/Users/feature/code/qiu-creator-qc161-m0/apps/mac/src/main/menu.ts`）

| 鍵 | 動作 | 行號 | 範圍 |
|---|---|---|---|
| ⌘, | 打開設定 | 65 | 全域（`App.tsx:371-377`） |
| ⌘W | 關閉分頁；沒有分頁在前景時關閉視窗 | 79 | 編輯器，其他情況是視窗 |
| ⇧⌘W | 關閉視窗 | 80-84 | 全域 |
| ⌘Z、⇧⌘Z、⌘X、⌘C、⌘V、⌥⇧⌘V、⌘A | 用 Electron 內建 role（undo、redo、cut、copy、paste、pasteAndMatchStyle、selectAll）。menu.ts 沒寫 accelerator，用的是 role 預設值 | 90-98 | 全域 |
| ⌥⌘0 | 編輯器右側欄開或關 | 43 | 編輯器 |
| ⇧⌘P | 右側欄切到預覽 | 44 | 編輯器 |
| ⇧⌘I | 右側欄切到素材 | 45 | 編輯器 |
| 重新載入、強制重新載入、實際大小、放大、縮小、全螢幕 | role 預設鍵；開發工具只在 devTools 開啟時出現 | 47-57 | 全域 |
| ⌘[、⌘] | 後退、前進。選單項目只在有那一步時啟用 | 106-114 | 全域 |
| ⇧⌘[、⇧⌘] | 上一個、下一個分頁 | 123-124 | 分頁 |
| ⌘1–⌘8、⌘9 | 跳到第 N 個分頁；⌘9 跳到最後一個 | 33-40 | 分頁 |

### B. 渲染層的 keydown 處理

| 鍵 | 動作 | 檔案:行 | 範圍 |
|---|---|---|---|
| ⌃⌘S | 側欄收起或展開 | `sidebar-prefs.ts:58-74`；`Sidebar.tsx:155-165` | 全域 |
| ⌘[、⌘]，滑鼠側鍵 | 後退、前進；有對話框或選單時不動作 | `App.tsx:610-641` | 全域 |
| ⌘W、⌘1–9、⇧⌘[、⇧⌘]、⌥⌘0、⇧⌘P、⇧⌘I | 同 A 表的分頁與側欄指令。有圖層開著時，⌘W 先關圖層 | `EditorTabs.tsx:237-273` | 分頁指令全域可用（會切到編輯器）；側欄指令只在編輯器可見時 |
| ←/→、Home/End、Enter/Space | 分頁列內移動或聚焦 | `EditorTabs.tsx:771-789` | 分頁列 |
| ⌘N | 打開「新建」選單 | `LibraryPage.tsx:446-464` | 作品庫 |
| ⌘F | 聚焦搜尋框 | `LibraryPage.tsx:454-458`；`AssetsPage.tsx:371-381` | 作品庫、素材庫 |
| ⌘A、⌘⌫、Esc | 全選、刪除選取、清除選取 | `LibraryPage.tsx:900-923`；`LibraryTrash.tsx:225-259` | 作品庫、回收站（在回收站裡 ⌘⌫ 是永久刪除，會先確認） |
| 1–3、↑↓、↩、Esc | 新建選單內挑類型 | `LibraryPage.tsx:2456-2460` | 新建選單 |
| F2、⌥↑/⌥↓、Space+↑↓、Esc | 項目改名、移動、鍵盤拖放 | `SidebarProjects.tsx:156-214` | 側欄項目列 |
| ⌘S | 立即儲存 | `EditorPage.tsx:609-628`；`ImagePostEditor.tsx:391-397`；`VideoWorkEditor.tsx:355-361` | 作用中的編輯器分頁 |
| ⌘/ | 切換所見即所得和原始碼模式 | `EditorPage.tsx:617-619,940` | 文章編輯器 |
| ⇧⌘U | 上傳圖片 | `EditorPage.tsx:620-622`；`ImagePostEditor.tsx:398-400` | 文章、貼圖編輯器 |
| / | 在空行打開插入選單，不輸入斜線 | `EditorPage.tsx:1088-1100` | 文章編輯器正文 |
| ⌘J、⌘K | ⌘J 聚焦選取工具列；⌘K 直接打開 Prompt 快選。用 capture 攔截 | `SelectionToolbar.tsx:262-288,348` | 編輯器內有選取文字時 |
| ⌘↩、Esc、⌘Z | 採用或捨棄 AI 候選；寫入後 ⌘Z 撤回、Esc 關閉 | `InlineAi.tsx:359-395`；`AiPanel.tsx:284-299` | 有 AI 改寫時 |
| ⌥⌘E | 發布資料 | `publish/PublishData.tsx:1060-1069` | 發布資料面板 |
| ⇧⌘D | 打開發送面板 | `draft/useDraftSend.tsx:105-117` | 焦點在預覽面板時 |
| ⇧⌘C | 公眾號排版複製 | `preview/WechatLayout.tsx:206-219` | 焦點在預覽面板時 |
| ⌘0、⌘+、⌘−，按住 Space 拖曳 | 手機預覽縮放、平移 | `preview/preview-prefs.ts:61-73`；`preview/PreviewStage.tsx:185-205` | 指標或焦點在預覽舞台時 |
| ⌘C | 複製圖片 | `ImageCopyLayer.tsx:44-46` | 有可複製的圖片時 |
| ⌘I、⇧⌘S、Space、⌘⌫、⌘Z、Esc | 素材資訊、找相似、快速預覽、刪除、復原刪除、清除選取 | `AssetsPage.tsx:376-380,610-622,688-705,776-797` | 素材庫 |
| ←/→、I、F、Space、Esc；⌘+、⌘−、⌘0 | 素材檢視器內的操作與縮放 | `asset-viewer.ts:37-50`；`AssetViewer.tsx:794-815` | 素材檢視器 |
| Space、←/→、⌘+、⌘− | 關閉、切換、縮放 | `Lightbox.tsx:184-200` | Lightbox |
| ⌥←/→、⌫、←/→ | 調整圖片順序、刪除、移動焦點 | `ImagePostEditor.tsx:541-556` | 貼圖編輯器的圖片格 |
| Esc | 退出 HTML 全螢幕；收起右側欄抽屜 | `fullscreen.ts:28`；`EditorSide.tsx:93-98` | 對應情境 |

### C. 指定按鍵目前的行為

- **⌘K**：沒有全域指令面板。編輯器裡有選取文字時，打開選取工具列的 Prompt 快選（`SelectionToolbar.tsx:265-276`）。程式註解說編輯器本身也把 ⌘K 用在連結；這是 MDXEditor 的 `linkDialogPlugin`（`/Users/feature/code/qiu-creator-qc161-m0/packages/markdown-editor-web/src/plugins.tsx:121`）。沒有選取時實際由誰接手：NOT_VERIFIED（第三方套件）。e2e 用到它的只有 ai-language-model-prompt.spec.ts:167。
- **⌘N**：只在作品庫頁有效，打開「新建」選單（`LibraryPage.tsx:451-453`）。回收站裡不會顯示這個選單。選單列沒有 ⌘N。測試：ui-sdk.spec.ts。
- **⌘S**：在作用中的文章、貼圖、視頻編輯器立即儲存（`EditorPage.tsx:614-616`、`ImagePostEditor.tsx:394-396`、`VideoWorkEditor.tsx:358-360`）。編輯器以外沒有用途。選單列沒有對應項目。e2e 沒有按 ⌘S 的案例。
- **⌘Z**：選單 role `undo`（menu.ts:90）。另外有三處覆寫：AI 改寫寫入後撤回（`InlineAi.tsx:369-372`、`AiPanel.tsx:296-299`），以及素材庫在有可復原 toast 時撤回刪除（`AssetsPage.tsx:793-795`）。作品庫沒有 ⌘Z 的鍵盤處理，復原只能按 toast 上的按鈕。e2e 沒有按 ⌘Z 的案例。
- **⇧⌘Z**：只有選單 role `redo`（menu.ts:91），渲染層沒有自訂處理。沒有測試。
- **Esc**：沒有全域單一行為，依情境而定：
  - 有對話框或選單時關掉那一層（UI SDK）。
  - 作品庫、回收站、素材庫清除選取；如果這次 Esc 已用來關掉一層，選取就保留。
  - 拒絕或關閉 AI 候選。
  - 素材檢視器先關資訊卡，再回到格狀檢視。
  - 退出全螢幕、收起右側欄抽屜、取消項目鍵盤拖放、關閉全部分頁選單。
  - e2e 共按了 141 次 Escape。
- **/**：在文章編輯器的空行打開插入選單（`EditorPage.tsx:1088-1100`；e2e 在 editor-insert.spec.ts）。⌘/ 切換所見即所得和原始碼模式（`EditorPage.tsx:617-619`，沒有找到 e2e）。編輯器以外沒有 `/` 的處理。
