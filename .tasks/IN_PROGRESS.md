## QC-119: Agent 只寫入、沒回報時不標「沒有回報」

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** backend

使用者 2026-11-28 回報：Gemini 直接修改 2 件作品（轉簡體）後已完成，卡片卻顯示虛線框和「2／3 分鐘沒有回報」。原因：`services/mac-server/src/agents/agent-activity.ts` 的 `evaluate()` 把操作推導的狀態在 2 分鐘後轉 `stale`，Agent 沒呼叫 `agent_status_report` 回報 done。使用者選了推薦方案，見[決策記錄](docs/decisions.md) 2026-11-28：只靠操作推導的狀態約 1 分鐘後回到閒置；`stale` 只用在 Agent 自己回報過 working、TTL 過了又沒有下文；`agent_status_report` 描述與 MCP 伺服器說明提醒做完回報 done。同時檢查 `apps/mac/src/renderer/agent-live.ts` 非 server 來源的同一條規則，以及 DESIGN.md 第 107–109 行與文案。

**Started:** 2026-11-28

## QC-117: 貼圖圖片雙擊看大圖

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** frontend

使用者 2026-11-28 要求「圖片要支持雙擊查看大圖」（截圖：貼圖編輯頁的圖片列）。重用素材庫的 `Lightbox.tsx`，不另做檢視器：在 `ImagePostEditor.tsx` 圖片卡上雙擊打開大圖，從卡片位置展開，←→ 在本作品的圖片間切換、Esc 關閉並把焦點還給原卡片；選中卡片時按空白鍵也打開（與素材庫一致）。單擊選中、拖曳排序、⌥←→、⌫ 的行為不變。編輯頁正文裡的圖片若同樣適用，一併處理並在交付寫明。

**Started:** 2026-11-28

## QC-118: 分組名稱原地雙擊改名、分組資訊好找好改

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

使用者 2026-11-28 要求「分組信息要支持編輯，名稱支持原地雙擊更改」（截圖：項目頁「分組1」標題）。現況：改名與「當作系列」只在標題列最右邊的 ⋯ 選單裡，離名稱很遠。要做：雙擊 `ProjectGroups.tsx` 的 `pgroup__name` 進入既有 `RenameField`（Enter 存、Esc／點外面取消或存，跟作品卡改名一致），雙擊不能觸發收合或拖曳；在標題列上按右鍵打開同一份 ⋯ 選單。重名、409 走既有錯誤提示。未分組不能改名。

**Started:** 2026-11-28

## QC-033: Mac 生產可用實機驗收

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3

QC-004 的驗收本體，依賴 QC-030–032。實機安裝後：重開機自啟、`kill -9` 自動恢復、備份還原演練、原稿保護抽查、MacBook 合蓋／接電源／電池下服務與長任務行為（使用者親自合蓋）、使用者在 App 設定頁親自輸入金鑰後 Gemini／Claude／GPT 各真實呼叫一次並記錄費用（子會話不碰金鑰）、日常使用一輪的問題清單。證據 `docs/evidence/qc033-*`。

**Started:** 2026-11-19（使用者「Approve install」同意真實安裝；qc-release 安裝，qc-test 驗收。安裝時 `~/CreatorHub` 尚不存在，為全新安裝）

**Status（2026-11-19）:** U0 備份通過；U2、U3 使用者豁免（未驗證）；U4 New API 真實呼叫通過，Gemini／Claude／GPT 使用者豁免（未驗證）。U1 已通過（2026-11-21 03:14 系統自行重開，服務開機後 119 秒自啟）。剩 U5 日常使用一輪。證據已合併到 main（`docs/evidence/qc033-*`）。此卡在開 QC-036 時被誤刪，2026-11-19 補回。
