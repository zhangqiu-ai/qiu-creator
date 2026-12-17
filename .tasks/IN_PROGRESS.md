## QC-286: Bot 回覆的等待動畫、原地重試與卡片式內容

**Priority:** P1 | **Assignee:** qc-prototype（原型）、qc-bugfix、qc-frontend | **Tags:** prototype, mobile, frontend

使用者 2026-12-17 要求：等待時不展示後台過程，改成優雅動畫；重試不再多出一條重複訊息；用生成式介面呈現回覆，發布的詳細資訊也要展示。原型已核准（PT-20261217-002）。手機與 Mac 都已合併，並接真服務（假模型）走過全部互動；新的確認卡兩端都已合併。定期工作與簡報設定的原型已核准，由 QC-288 實作。

## QC-289: Bot 考題、合成作品庫與真實模型驗收

**Priority:** P0 | **Assignee:** qc-test | **Tags:** test

至少 150 題口語問法與自動判分，先用假模型跑通，再依使用者同意的費用上限跑真實模型。依 [Bot 升級方案](../docs/creator-bot-agent-plan.md) 第 8 節。真模型已跑四批；簡單查詢 5 秒內 4／7，待修項目見 WORK_LOG 2026-12-17 最新一筆，修完再跑全量（約 US$4）。

## QC-033: Mac 生產可用實機驗收

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3

QC-004 的驗收本體，依賴 QC-030–032。實機安裝後：重開機自啟、`kill -9` 自動恢復、備份還原演練、原稿保護抽查、MacBook 合蓋／接電源／電池下服務與長任務行為（使用者親自合蓋）、使用者在 App 設定頁親自輸入金鑰後 Gemini／Claude／GPT 各真實呼叫一次並記錄費用（子會話不碰金鑰）、日常使用一輪的問題清單。證據 `docs/evidence/qc033-*`。

**Started:** 2026-11-19（使用者「Approve install」同意真實安裝；qc-release 安裝，qc-test 驗收。安裝時 `~/CreatorHub` 尚不存在，為全新安裝）

**Status（2026-11-19）:** U0 備份通過；U2、U3 使用者豁免（未驗證）；U4 New API 真實呼叫通過，Gemini／Claude／GPT 使用者豁免（未驗證）。U1 已通過（2026-11-21 03:14 系統自行重開，服務開機後 119 秒自啟）。剩 U5 日常使用一輪。證據已合併到 main（`docs/evidence/qc033-*`）。此卡在開 QC-036 時被誤刪，2026-11-19 補回。
