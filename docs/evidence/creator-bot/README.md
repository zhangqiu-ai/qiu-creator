# 創作 Bot 驗收記錄

2026-12-12，基準為本機已部署的 `c4195911`。驗收使用隔離目錄、合成作品與本機模擬供應商。路徑與限制見[使用說明](../../creator-bot.md)。以下是功能測試記錄，不代表已完成打包、安裝或 TestFlight 分發。

| Mac 工作台 | iPhone 共用 Bot |
| --- | --- |
| ![Mac 工作台追蹤長標題作品](mac.png) | ![iPhone 等待、開啟作品與停止](iphone.png) |

兩張均為實作截圖，分別取自不同的合成資料情境。這次核准的是入口和操作流程，沒有獨立的視覺原型可供像素比對。

## 可重做的驗證

- `pnpm test:e2e --mode all -- creator-bot-layout.spec.ts creator-bot.spec.ts` 由 Playwright 驅動 Electron，透過配對 API 扮演第二端。一般、動效、舊版各 11 項通過，無跳過或重試，起跑負載 14.19。涵蓋雙向停止、離線重送不重建、外部 Agent 拒絕、檢查期間編輯、覆寫衝突與核對新版後重試。
- 設 `QC_BOT_CAPTURE_DIR` 可保存一般模式 78 張圖。含 760、1024、1280、1440、1728、短視窗、側欄開合、繁簡英與明暗主題。以長作品名、長項目名、12 標籤、中文長文驗證排版與按鈕是否被遮擋。人工複查包含 760 深色與 1280 淺色。
- Playwright 不能控制 React Native 原生導覽、鍵盤與背景喚醒。另用臨時 iPhone Simulator 與臨時 Mac 服務驗證。手機建稿、Mac API 改稿、手機收到同一作品並開啟、背景同步、追蹤與停止，均有模擬器畫面與服務端記錄。無真機、跨夜或第三方模型計費證明。
- 以[隔離安裝](../../loopx-runtime.md)指定 `QC_TEST_LOOPX_DIR`，在 `services/mac-server` 執行 `pnpm exec vitest run test/bot.test.ts`，11 項通過，起跑負載 14.69。涵蓋真實 LoopX 收據與應用摘要一致、重送僅一次模型請求、原稿和資料庫同步回退、同一主庫排他鎖、還原取消舊任務、時限和跨端續作。
- `test/publish-data.test.ts` 的 4 個新增競態案例修正前全部重現，修正後同檔 26 項通過。核對取消及原稿變更時不寫入舊版的欄位或封面。

## 介面依據

設計庫 `8332cb4`，檢索 `ai-chat`、`feedback`、`Agent`、`LoopX`、`Alma`。下列為互動借鑑，未引用外部實作或圖片。

- [LoopX 目標與任務](/Users/feature/code/qiuge-design/cases/loopx-global-attention-goal-task-context/case.md)　同一筆交辦可看進展與結果，縮為 Mac 對話中的逐步記錄。
- [Alma 原生遠端視圖](/Users/feature/code/qiuge-design/cases/alma-mobile-agent-native-remote-views/case.md)　手機保留原生選稿、輸入與打開作品的手勢，在同一對話內操作遠端工作。
- [Alma 行內操作概念](/Users/feature/code/qiuge-design/cases/alma-inline-interactive-tree-widget/case.md)　採用回覆旁的操作入口，沒有移入樹狀導覽。概念案例不作上線品質證據。
- [OpenBot 行動摘要](/Users/feature/code/qiuge-design/cases/openbot-daily-brief-action-summary/case.md)　逐平台列出阻擋條件與下一次檢查時間，讓作者決定是否補件或停止。

## 冷啟動與驗收邊界

iPhone 17 Pro、iOS 26.5 模擬器以未簽署的 Release 建置測試。強制終止後須重新配對，配對後完整對話仍在。原有安全儲存失效時會退回程序記憶體；本次未直接觀測 Keychain 的錯誤碼，不能據此推斷 TestFlight 或真機的冷啟動行為。沒有為了通過測試而把連線密鑰改存明文。
