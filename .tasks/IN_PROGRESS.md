## QC-278: 記憶 v3 · S1 撤回範圍與歷史

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** backend

一條記憶的變更只影響用過它的對話。含 migration，整套級驗證。依方案第 6 節與 S1。

## QC-283: 標題、描述、標籤一鍵複製（Mac 與手機）

**Priority:** P1 | **Assignee:** qc-frontend、qc-bugfix | **Tags:** frontend, mobile

使用者 2026-12-17 要求，方便手動發布到短視頻平台：標題、描述、標籤各自一鍵複製，標籤帶 # 號，另有一鍵複製全部三項。

## QC-284: 手機作品頁可切換長文、貼圖、視頻

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** mobile

使用者 2026-12-17 要求：作品頁頂部「全部｜長文」，點「長文」可以選擇切換成貼圖、視頻。

## QC-286: Bot 回覆的等待動畫、原地重試與卡片式內容

**Priority:** P1 | **Assignee:** qc-prototype（原型）、qc-bugfix、qc-frontend | **Tags:** prototype, mobile, frontend

使用者 2026-12-17 要求：等待時不展示後台過程，改成優雅動畫；重試不再多出一條重複訊息；用生成式介面呈現回覆，發布的詳細資訊也要展示。先做 Mac 與 iPhone 原型給使用者核准。

## QC-289: Bot 考題、合成作品庫與真實模型驗收

**Priority:** P0 | **Assignee:** qc-test | **Tags:** test

至少 150 題口語問法與自動判分，先用假模型跑通，再依使用者同意的費用上限跑真實模型。依 [Bot 升級方案](../docs/creator-bot-agent-plan.md) 第 8 節。

## QC-033: Mac 生產可用實機驗收

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3

QC-004 的驗收本體，依賴 QC-030–032。實機安裝後：重開機自啟、`kill -9` 自動恢復、備份還原演練、原稿保護抽查、MacBook 合蓋／接電源／電池下服務與長任務行為（使用者親自合蓋）、使用者在 App 設定頁親自輸入金鑰後 Gemini／Claude／GPT 各真實呼叫一次並記錄費用（子會話不碰金鑰）、日常使用一輪的問題清單。證據 `docs/evidence/qc033-*`。

**Started:** 2026-11-19（使用者「Approve install」同意真實安裝；qc-release 安裝，qc-test 驗收。安裝時 `~/CreatorHub` 尚不存在，為全新安裝）

**Status（2026-11-19）:** U0 備份通過；U2、U3 使用者豁免（未驗證）；U4 New API 真實呼叫通過，Gemini／Claude／GPT 使用者豁免（未驗證）。U1 已通過（2026-11-21 03:14 系統自行重開，服務開機後 119 秒自啟）。剩 U5 日常使用一輪。證據已合併到 main（`docs/evidence/qc033-*`）。此卡在開 QC-036 時被誤刪，2026-11-19 補回。
