## QC-121: 分組 ⋯ 按鈕移到名稱旁邊

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

使用者 2026-11-28 看實機（c3cceee）回報「這菜單按鈕離得太遠了吧」：項目頁分組標題列的 ⋯ 用 `margin-left: auto` 推到最右邊，寬視窗下離「分組1 2」上千像素。改成緊跟在名稱、數量、系列 chip、Agent 標示之後（同一行，小間距），常駐顯示（淡色，hover／focus 加深），不要只在 hover 才出現。拖曳中的「移到 X · 第 N 集」提示仍可靠右或接在後面，不和 ⋯ 擠在一起。列表檢視的分組列同樣處理。DESIGN.md 對應描述同步更新。

**Started:** 2026-11-28

## QC-033: Mac 生產可用實機驗收

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3

QC-004 的驗收本體，依賴 QC-030–032。實機安裝後：重開機自啟、`kill -9` 自動恢復、備份還原演練、原稿保護抽查、MacBook 合蓋／接電源／電池下服務與長任務行為（使用者親自合蓋）、使用者在 App 設定頁親自輸入金鑰後 Gemini／Claude／GPT 各真實呼叫一次並記錄費用（子會話不碰金鑰）、日常使用一輪的問題清單。證據 `docs/evidence/qc033-*`。

**Started:** 2026-11-19（使用者「Approve install」同意真實安裝；qc-release 安裝，qc-test 驗收。安裝時 `~/CreatorHub` 尚不存在，為全新安裝）

**Status（2026-11-19）:** U0 備份通過；U2、U3 使用者豁免（未驗證）；U4 New API 真實呼叫通過，Gemini／Claude／GPT 使用者豁免（未驗證）。U1 已通過（2026-11-21 03:14 系統自行重開，服務開機後 119 秒自啟）。剩 U5 日常使用一輪。證據已合併到 main（`docs/evidence/qc033-*`）。此卡在開 QC-036 時被誤刪，2026-11-19 補回。
