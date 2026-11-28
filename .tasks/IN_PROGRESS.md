## QC-130: 側欄拖曳把手的藍線浮在對話框上面

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** frontend

使用者 2026-11-28 實機截圖：打開「項目設置」對話框時，一條藍色直線從視窗頂到底穿過對話框（側欄右緣）。原因：`styles.css` `.sb__handle` `z-index: 20`，高於對話框遮罩，hover／focus 時 `::after` 變成強調色就壓在遮罩與對話框上。要做：對話框（及其他 modal、全螢幕檢視）打開時，側欄把手與編輯側欄的把手（`editor-side.css`）都在遮罩下面且不可互動（inert／不可聚焦）；盤點其他 z-index 高於遮罩的元素（sticky 頁首、分組標題、toast 例外）一併處理，建立 z-index 層級表寫進 DESIGN.md。e2e：把手 hover／focus 後打開對話框，藍線不可見、不在最上層。QC-124 正把對話框換成 UI SDK，只改層級與 inert，不動對話框元件。

**Started:** 2026-11-28

## QC-129: 單件刪除不再跳確認框

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

依 QC-125 摘要 A 與決策 2026-11-28：單件託管作品進回收站直接刪，只留「復原」提示；批次刪除或外部原檔要移到系統垃圾桶時保留確認框（焦點不預設在危險按鈕）；永久刪除照舊確認。排在 QC-124 合併之後（對話框正被換成 UI SDK）。

**Started:** 2026-11-28（排隊，QC-124 合併後開工）

## QC-128: 統一工具提示（取代原生 title）

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** frontend

依 QC-125 摘要 C：renderer 約 100 處原生 `title` 改成用 UI SDK 做的統一 tooltip：滑鼠與鍵盤聚焦都會出現、延遲可控、同一組按鈕接續時即時顯示；延時寫進 DESIGN.md。排在 QC-124 之後。

**Started:** 2026-11-28（排隊，QC-124 之後）

## QC-126: e2e 提速（覆蓋不變）

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3

使用者 2026-11-28：「目前的 E2E 測試的時間好像都很久……在不影響測試功能的情況下提高測試效率，達到最快的速度。」現況：49 個 spec、`workers: 1`，每次先 build 再跑；交付規則要一般與 `QC_E2E_MOTION=on` 各跑一次全套（各約 5 分鐘），加上跨會話共用 `qc-fullsuite.lock` 排隊。目標：先量基準，再從平行化（每個 worker 各自的臨時資料目錄與埠）、fixture 重用、兩種模式合成一次執行、免重複 build、鎖的粒度等方向降總耗時，覆蓋不變。不准刪測試、放寬斷言、加長逾時或加重試；兩種模式的測試數與通過數要與基準一致；連跑多輪證明不變得不穩；e2e 仍不得搶前景。

**Started:** 2026-11-28

## QC-123: AI 直接寫入正文（保留快照、可復原）

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** backend, frontend

依決策 2026-11-28：App 內 AI 改寫與所有有寫入權限的外部 Agent 直接寫進正文，不再先出候選或提案。每次寫入前留快照、標明 AI／Agent、歷史一鍵恢復；仍帶 base_revision，衝突回 409。服務端、MCP（`work_update_body` 對所有 write 權杖開放、`work_propose_edit` 去留、伺服器說明）、權杖設定頁的「允許直接修改正文」開關、App 內的原位候選與 AI 面板（改成寫入後顯示改了什麼加「復原」）一起改。已在收件匣的提案照舊可審。另併入 QC-125 摘要 I：權杖權限清單的勾選框與開關統一成同一種控制並標明生效時機。同步 AGENTS.md 已改的規則、DESIGN.md、architecture.md、mcp-plan。

**Started:** 2026-11-28

## QC-124: 全面改用 UI SDK

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend

依決策 2026-11-28：接入 `@ui-sdk/core`＋`@ui-sdk/react`（釘死版本），把專案的 UI SDK skill 接進倉庫，Mac 端的選單（右鍵、⋯、下拉）、彈出層、對話框、大圖檢視、改名欄位、焦點還原、清單選取、拖放（取代 dnd-kit）全部改用它。行為與畫面不變，整套 e2e 是回歸防線。`docs/dependencies.md` 記錄並標明取代 dnd-kit。排在 QC-122 之後。

**Started:** 2026-11-28（排隊，QC-122 完成後開工）

## QC-033: Mac 生產可用實機驗收

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3

QC-004 的驗收本體，依賴 QC-030–032。實機安裝後：重開機自啟、`kill -9` 自動恢復、備份還原演練、原稿保護抽查、MacBook 合蓋／接電源／電池下服務與長任務行為（使用者親自合蓋）、使用者在 App 設定頁親自輸入金鑰後 Gemini／Claude／GPT 各真實呼叫一次並記錄費用（子會話不碰金鑰）、日常使用一輪的問題清單。證據 `docs/evidence/qc033-*`。

**Started:** 2026-11-19（使用者「Approve install」同意真實安裝；qc-release 安裝，qc-test 驗收。安裝時 `~/CreatorHub` 尚不存在，為全新安裝）

**Status（2026-11-19）:** U0 備份通過；U2、U3 使用者豁免（未驗證）；U4 New API 真實呼叫通過，Gemini／Claude／GPT 使用者豁免（未驗證）。U1 已通過（2026-11-21 03:14 系統自行重開，服務開機後 119 秒自啟）。剩 U5 日常使用一輪。證據已合併到 main（`docs/evidence/qc033-*`）。此卡在開 QC-036 時被誤刪，2026-11-19 補回。
