## QC-274: 手機版創作、適配、發布的 AI 介面

**Priority:** P0 | **Assignee:** qc-bugfix | **Tags:** frontend, mobile

依 PT-20261216-001。QC-272 交付後開工，只改 apps/mobile；接 QC-266 的契約。

## QC-272: 首頁推薦卡片快速滑動時錯亂

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** frontend, mobile

後面的卡片蓋住問候語，最前面那張底框被壓扁。疑為動畫途中量到的高度被當成收合高度，待重現證實。

## QC-265: 盤查創作、適配、發布的 AI 功能缺口

**Priority:** P0 | **Assignee:** qc-test | **Tags:** frontend, backend

使用者 2026-12-16 要求全面檢查並補齊 AI 功能，做到成品可直接用。三種作品、四個平台、三個階段逐欄實測，交缺口表。

## QC-266: AI 填充後端：素材來源、平台規則、多平台

**Priority:** P0 | **Assignee:** qc-backend | **Tags:** backend

影片分析納入素材；超限自動重寫，仍超限不寫入；各欄填入、優化、縮短；可一次填多個平台。併入 QC-083。

## QC-268: 創作、適配、發布完整 AI 體驗原型與實作

**Priority:** P0 | **Assignee:** qc-prototype → qc-frontend | **Tags:** prototype, frontend, mobile

每個欄位旁直接有 AI 按鈕、一鍵補齊、發布檢查就地修正。原型經使用者看過後實作。

原型已全部核准（PT-20261216-001）。qc-frontend 依序做 Mac 適配、發布、創作；手機版見 QC-274。

## QC-033: Mac 生產可用實機驗收

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3

QC-004 的驗收本體，依賴 QC-030–032。實機安裝後：重開機自啟、`kill -9` 自動恢復、備份還原演練、原稿保護抽查、MacBook 合蓋／接電源／電池下服務與長任務行為（使用者親自合蓋）、使用者在 App 設定頁親自輸入金鑰後 Gemini／Claude／GPT 各真實呼叫一次並記錄費用（子會話不碰金鑰）、日常使用一輪的問題清單。證據 `docs/evidence/qc033-*`。

**Started:** 2026-11-19（使用者「Approve install」同意真實安裝；qc-release 安裝，qc-test 驗收。安裝時 `~/CreatorHub` 尚不存在，為全新安裝）

**Status（2026-11-19）:** U0 備份通過；U2、U3 使用者豁免（未驗證）；U4 New API 真實呼叫通過，Gemini／Claude／GPT 使用者豁免（未驗證）。U1 已通過（2026-11-21 03:14 系統自行重開，服務開機後 119 秒自啟）。剩 U5 日常使用一輪。證據已合併到 main（`docs/evidence/qc033-*`）。此卡在開 QC-036 時被誤刪，2026-11-19 補回。
