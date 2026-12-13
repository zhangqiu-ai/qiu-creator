# QC-257 共用記憶與主動提醒驗收

- [原文](../../qiu-creator-memory-architecture-v1.md)於首筆提交 `1f32aabd` 封存，SHA-256 `64ca32416bee2f9e37ae487de19470ffee2b5c5177d0eafa4b0a0ed067e7d1de`。本文另記實作及驗證邊界。
- [操作手冊](../../creator-bot.md) · [資料與恢復設計](../../architecture.md#qc-257-共用記憶與主動提醒) · [Hindsight 對照](../qc257-engine.md) · [Apple 向量對照](../qc257-text.md)
- 測試以隔離資料目錄和合成資料進行。日常記憶使用 SQLite + FTS5 及領域詞彙。兩種候選引擎都未達預設門檻。低字面重疊題會漏查，找不到時需要補關鍵字。背景提取、整理與摘要採本機規則。候選檢索評測未驗證生成模型最終回答品質。

## 第 17 節行為對照

下表列出回歸位置。實際通過數和未驗證項目另列。測試中的配對裝置指使用裝置憑證的 API client。

| 情境 | 檢查方式 |
| --- | --- |
| 100 輪與重啟、小說中的家庭背景 | [記憶單元測試](../../../services/mac-server/test/memory.test.ts)用 100 段合成小說隔開偏好與提問，重新開庫核對來源及無關查詢 |
| 標題偏好更正、手機與 Mac 同步 | [跨端 Playwright](../../../e2e/specs/creator-bot.spec.ts)檢查發給假模型的提示、版本和引用，忘記後再問 |
| 作品限長、同篇雙項目、只讀與關閉、計畫不當成功 | 記憶單元測試檢查同篇在相似項目名下的差異及來源。發布與任務另用[提醒測試](../../../services/mac-server/src/reminders/service.test.ts)核對業務狀態 |
| 忘記、刪除、重試、整理期間更正和舊備份 | 記憶單元測試核對舊候選拒絕發布、衍生資料及索引失效、撤回重播、台帳遺失隔離 |
| 繁簡、日期與文件查找 | [檢索測試](../../../services/mac-server/test/memory-knowledge.test.ts)覆蓋週界、拼音、OCR、原文、素材和範圍。[Playwright](../../../e2e/specs/memory-knowledge.spec.ts)覆蓋改稿與回收站 |
| 還原後兩支手機的權限 | [還原 Playwright](../../../e2e/specs/memory-restore.spec.ts)驗證已撤銷裝置無法讀取或登記、有效配對保留、舊記憶及推播登記失效 |
| 舊記憶與已發布狀態不同 | 提醒測試覆蓋安靜時段、跨日、冷卻、重啟、重試前重新判斷和撤銷 |
| 引擎中斷與費用限制 | 注入故障 provider，維持本機取用、重試及撤回。背景模型預算為零，沒有付費模型扣款或用罄試驗 |
| 首頁續聊和重送 | [手機 API 測試](../../../e2e/specs/mobile-assistant-api.spec.ts)檢查同鍵同任務、兩輪兩次請求和共用交辦隔離 |
| 設定與提醒 | [Mac Playwright](../../../e2e/specs/creator-memory.spec.ts)及[手機傳輸 Playwright](../../../apps/mobile/test/mobile-memory.spec.ts)覆蓋記憶、授權和撤銷操作 |
| 鎖屏提示與回執 | [傳輸測試](../../../services/mac-server/src/reminders/delivery.test.ts)以臨時簽章及本機 HTTP/2 模擬端驗證。服務受理、裝置回報和使用者開啟分開記錄 |

## 介面依據

設計庫 `a006ed5`。搜尋 ai-chat、記憶、提醒、來源、授權、設定、通知。以下卡片是參考。桌面端保留設定導覽、鍵盤與編輯器，手機及 iPad 沿用工具頁與觸控操作。

- `/Users/feature/code/qiuge-design/cases/dsh-noema-memory-settings/case.md` 分組顯示記憶、來源及作用範圍。
- `/Users/feature/code/qiuge-design/cases/peek-ui-component-gallery/case.md` 在回答旁展開來源。
- `/Users/feature/code/qiuge-design/cases/mika-learning-feedback-memory-controls/case.md` 分離使用記憶與通知授權。
- `/Users/feature/code/qiuge-design/cases/llm-wiki-file-skill-chat-context/case.md` 參考概念畫面，把範圍選擇留在輸入處。

Mac 合成資料預覽，使用模擬服務，非正式環境或真機送達證據。[記憶](memory.png) · [提醒](reminder.png) · [對話](chat.png)
