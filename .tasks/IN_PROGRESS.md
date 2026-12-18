## QC-286: Bot 回覆的等待動畫、原地重試與卡片式內容

**Priority:** P1 | **Assignee:** qc-prototype（原型）、qc-bugfix、qc-frontend | **Tags:** prototype, mobile, frontend

使用者 2026-12-17 要求：等待時不展示後台過程，改成優雅動畫；重試不再多出一條重複訊息；用生成式介面呈現回覆，發布的詳細資訊也要展示。原型已核准（PT-20261217-002）。手機與 Mac 都已合併，並接真服務（假模型）走過全部互動；新的確認卡兩端都已合併。定期工作與簡報設定的原型已核准，由 QC-288 實作。

## QC-287: Bot 的寫作、整理、素材、提醒與記憶工具

**Priority:** P0 | **Assignee:** qc-backend | **Tags:** backend

含分級確認、撤銷，以及和 MCP 工具比對的覆蓋測試。依賴 QC-285。考題 33 題不合格中的 32 題靠這批工具：狀態、標籤、項目、分組、回收站、附素材、封面、指定平台欄位的文字（W15、W16）、圖片與影片作品的描述（W18、W20）。

### Plan
- 將 `trash`、`composer`、`assetLinks`、`projectGroups`、`projectRules`、`imports` 注入 `BotService`，補齊圖影描述改寫、歷史版本恢復、狀態與標籤更新、回收站移入／救回、項目新建／管理／分配、項目分組管理、素材附加／拆離／排序、指定平台欄位與封面設定、口頭撤回上一筆修改等工具，嚴守兩道權限分級確認（`< 5` 篇明確可逆整理直接做並可撤銷，`≥ 5` 篇或回收站／改刪既有項目出確認卡），新增 51 支 MCP 工具覆蓋測試，放寬 `reply.ts` `CANNOT` 與 `manners.ts` `NOT_YET`，使 `eval:bot --brain steps` 提升至 205/206。

## QC-289: Bot 考題、合成作品庫與真實模型驗收

**Priority:** P0 | **Assignee:** qc-test | **Tags:** test

至少 150 題口語問法與自動判分，先用假模型跑通，再依使用者同意的費用上限跑真實模型。依 [Bot 升級方案](../docs/creator-bot-agent-plan.md) 第 8 節。真模型已跑四批；簡單查詢 5 秒內 4／7，待修項目見 WORK_LOG 2026-12-17 最新一筆，修完再跑全量（約 US$4）。

### Plan
- 修復第 4 批後 5 項問題：（a）Gemini 2.5/3.x Explicit Context Caching＋`meter.ts` `/cachedContents` 計費放行與退路；（b）H06 單篇查詢排除快照卡自動補卡；（c）M19 多篇回顧必先讀原文、核對標題不漏與程式級套話結尾攔截（`如果你也`等）＋回覆一致性檢查；（d）F14 `works_find` 支援 `include_text: true` 合併讀稿並豁免歷史已讀作品；（e）「改短」未指定字數時強制刪減約三到四成（`<= 72%`）。補齊單元測試並確認 `eval:bot --brain steps` 不退步。

## QC-281: 記憶 v3 · S4 Mac 與手機介面

**Priority:** P1 | **Assignee:** qc-frontend、qc-bugfix | **Tags:** frontend, mobile

依核准的原型實作開關、引用區、規則說明與未守住的說明。依方案第 9 節。依賴 QC-277 核准、QC-280。

### Plan
- 依已核准原型 `PT-20261217-001` 與 `qiuge-design` 參考庫實作：（1）共用 `VERIFIED_MEMORY_MODELS`、首次告知文案補充與繁／簡／英三語文案；（2）Mac 與手機各寫作入口單次「參考我的記憶」Checkbox／Split Menu、（3）`memory_unmet` 行內單句提示與一鍵修正按鈕（含平台硬上限合併規則）；（4）對話 `Sources` 引用區（`used`＋`sent` 超過 5 條收合＋`omitted`）；（5）記憶設定頁一條一列改版（規則標示、衝突說明、忘記三點後果確認框）與未驗證模型提示，補齊 Mac 與手機自動測試。

## QC-282: 記憶 v3 · S5 真實模型驗收

**Priority:** P1 | **Assignee:** qc-test | **Tags:** backend

36 題固定考題、假模型版本與估價。真實呼叫前先列模型與最高費用，等使用者同意。依方案第 10 節。依賴 QC-281。

### Plan
- 建立 `scripts/memory-accept/` 36 題隔離評測執行器、三套假模型（`compliant` 36/36、`repair` 自動修正、`wrong` 100% 攔截）與 `memory-accept.test.ts` 零費用 CI 基準，並整合 `AI_PRICE_TABLE` 72 輪最高費用乾跑估價器與 `ai-budget` 記帳介面。

## QC-033: Mac 生產可用實機驗收

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3

QC-004 的驗收本體，依賴 QC-030–032。實機安裝後：重開機自啟、`kill -9` 自動恢復、備份還原演練、原稿保護抽查、MacBook 合蓋／接電源／電池下服務與長任務行為（使用者親自合蓋）、使用者在 App 設定頁親自輸入金鑰後 Gemini／Claude／GPT 各真實呼叫一次並記錄費用（子會話不碰金鑰）、日常使用一輪的問題清單。證據 `docs/evidence/qc033-*`。

**Started:** 2026-11-19（使用者「Approve install」同意真實安裝；qc-release 安裝，qc-test 驗收。安裝時 `~/CreatorHub` 尚不存在，為全新安裝）

**Status（2026-11-19）:** U0 備份通過；U2、U3 使用者豁免（未驗證）；U4 New API 真實呼叫通過，Gemini／Claude／GPT 使用者豁免（未驗證）。U1 已通過（2026-11-21 03:14 系統自行重開，服務開機後 119 秒自啟）。剩 U5 日常使用一輪。證據已合併到 main（`docs/evidence/qc033-*`）。此卡在開 QC-036 時被誤刪，2026-11-19 補回。
