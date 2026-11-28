## QC-123: AI 直接寫入正文（保留快照、可復原）

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** backend, frontend

依決策 2026-11-28：App 內 AI 改寫與所有有寫入權限的外部 Agent 直接寫進正文，不再先出候選或提案。每次寫入前留快照、標明 AI／Agent、歷史一鍵恢復；仍帶 base_revision，衝突回 409。服務端、MCP（`work_update_body` 對所有 write 權杖開放、`work_propose_edit` 去留、伺服器說明）、權杖設定頁的「允許直接修改正文」開關、App 內的原位候選與 AI 面板（改成寫入後顯示改了什麼加「復原」）一起改。已在收件匣的提案照舊可審。同步 AGENTS.md 已改的規則、DESIGN.md、architecture.md、mcp-plan。

**Started:** 2026-11-28

## QC-124: 全面改用 UI SDK

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend

依決策 2026-11-28：接入 `@ui-sdk/core`＋`@ui-sdk/react`（釘死版本），把專案的 UI SDK skill 接進倉庫，Mac 端的選單（右鍵、⋯、下拉）、彈出層、對話框、大圖檢視、改名欄位、焦點還原、清單選取、拖放（取代 dnd-kit）全部改用它。行為與畫面不變，整套 e2e 是回歸防線。`docs/dependencies.md` 記錄並標明取代 dnd-kit。排在 QC-122 之後。

**Started:** 2026-11-28（排隊，QC-122 完成後開工）

## QC-122: 各頁頁首固定，不跟著內容捲動

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend

使用者 2026-11-28 在實機（c3cceee）素材庫回報：「頁面滾動的時候，頂部的菜單欄不應該跟隨滾動，不僅僅是這個頁面」。原因：`styles.css` 的 `.page` 是 `overflow: auto` 的捲動容器，`page__header`（標題、搜尋、篩選、新建／上傳）包在裡面一起捲走，捲軸也從頁首開始。要做：所有頁面（全部作品／未分類／項目、素材庫、匯入任務、Agent 提案、AI 工作台、Prompt、設定、回收站、編輯頁的頂列等）頁首固定在頂部，只有內容區捲動，捲軸從頁首下方開始；內容捲到頁首下方時頁首加細分隔線。項目頁分組標題的 sticky 要停在固定頁首下方，不被遮住。素材庫的篩選列（全部／圖片／視頻…）與多選工具列一併判斷要不要固定，寫明理由。寬度變窄頁首換行時不能遮內容。DESIGN.md 寫成全域規則。

**Started:** 2026-11-28

## QC-121: 分組 ⋯ 按鈕移到名稱旁邊

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

使用者 2026-11-28 看實機（c3cceee）回報「這菜單按鈕離得太遠了吧」：項目頁分組標題列的 ⋯ 用 `margin-left: auto` 推到最右邊，寬視窗下離「分組1 2」上千像素。改成緊跟在名稱、數量、系列 chip、Agent 標示之後（同一行，小間距），常駐顯示（淡色，hover／focus 加深），不要只在 hover 才出現。拖曳中的「移到 X · 第 N 集」提示仍可靠右或接在後面，不和 ⋯ 擠在一起。列表檢視的分組列同樣處理。DESIGN.md 對應描述同步更新。

**Started:** 2026-11-28

## QC-033: Mac 生產可用實機驗收

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3

QC-004 的驗收本體，依賴 QC-030–032。實機安裝後：重開機自啟、`kill -9` 自動恢復、備份還原演練、原稿保護抽查、MacBook 合蓋／接電源／電池下服務與長任務行為（使用者親自合蓋）、使用者在 App 設定頁親自輸入金鑰後 Gemini／Claude／GPT 各真實呼叫一次並記錄費用（子會話不碰金鑰）、日常使用一輪的問題清單。證據 `docs/evidence/qc033-*`。

**Started:** 2026-11-19（使用者「Approve install」同意真實安裝；qc-release 安裝，qc-test 驗收。安裝時 `~/CreatorHub` 尚不存在，為全新安裝）

**Status（2026-11-19）:** U0 備份通過；U2、U3 使用者豁免（未驗證）；U4 New API 真實呼叫通過，Gemini／Claude／GPT 使用者豁免（未驗證）。U1 已通過（2026-11-21 03:14 系統自行重開，服務開機後 119 秒自啟）。剩 U5 日常使用一輪。證據已合併到 main（`docs/evidence/qc033-*`）。此卡在開 QC-036 時被誤刪，2026-11-19 補回。
