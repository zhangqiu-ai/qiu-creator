# 創作 Bot 驗收記錄

2026-12-12，升級前版本為 `c4195911`。驗收使用隔離目錄、合成作品與本機模擬供應商。路徑與限制見[使用說明](../../creator-bot.md)。以下先列功能測試，發版與安裝另列於文末。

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

iPhone 17 Pro、iOS 26.5 模擬器以未簽署的 Release 建置測試。強制終止後須重新配對，配對後完整對話仍在。原有安全儲存失效時會退回程序記憶體。本次未直接觀測 Keychain 的錯誤碼，不能據此推斷 TestFlight 或真機的冷啟動行為。沒有為了通過測試而把連線密鑰改存明文。

隨後在相同模擬器機型、系統版本和 JS bundle 下，改用 Xcode 本機簽署 Release 0.2.0 (3) 重新驗證。起跑負載 11.88。配對一次，終止程序 3074，在關閉期間從 Mac 測試客戶端補送一次篇數查詢。重啟為程序 5736，沒有重新配對。[重開後畫面](reopened.png)與測試服務確認先前兩筆任務 ID 及回覆不變，並讀到第三筆。這是模擬器驗收，TestFlight 另行建置。

## 打包版驗收與 Mac 部署

2026-12-12 以產品提交 `6e5ee3df` 建置。後續 `4a3503ba` 和 `8f02d480` 僅修正測試，同步等待子程序寫入 PID，補驗原有兩個工具及新 Bot 的開關。使用 `NODE_OPTIONS=--max-old-space-size=8192 QC_E2E_WORKERS=6 pnpm gate --app <打包路徑>/qiu-creator.app`，全程 1,896 秒。前期開發版整套曾中斷，以下為最終打包版完整結果。

| 關卡 | 通過／失敗／跳過／總數 | 秒數 | 起訖負載 |
| --- | --- | ---: | --- |
| 型別 | 通過 | 33 | 12.35 → 11.37 |
| ESLint | 通過 | 70 | 12.35 → 8.41 |
| Prettier | 通過 | 26 | 12.35 → 11.66 |
| 直接使用打包版 | 通過 | 0 | 12.35 → 12.35 |
| Vitest，14 套件 | 1969／0／3／1972，另有手機 Node 100／100 通過 | 69 | 8.41 → 17.42 |
| Playwright 一般 | 287／0／11／298 | 1266 | 三線共計 1757 秒，14.62 → 14.59 |
| Playwright 動效 | 287／0／11／298 | 1712 | 同上 |
| Playwright 舊版 | 197／0／10／207 | 466 | 同上 |

三條線都沒有重試才通過的項目。指定真實 LoopX 2.4.2 路徑補跑 `test/bot-loopx.test.ts` 與 `test/bot.test.ts`，17 項全過，包含上表略過的三項。打包服務亦使用臨時庫驗證 LoopX 收據。模型驗收只使用合成資料和測試供應商。現有預算提醒無法保證真實模型的扣費上限，沒有發出付費請求。

太平洋時間 08:41 升級本機 App 與常駐服務，升級前後備份完整性通過。舊版保留於 `app.prev`、`server.prev`，另備份 launchd 設定。新版已重開，正式服務 `/health` 回報 `ok`、`6e5ee3df`。安裝檔案與受測成品核對一致，常駐服務設定指向本機 LoopX。正式庫沒有執行合成交辦。

升級前 `20261212T164127345Z-manual` 與升級後 `20261212T164147367Z-manual` 已留存。回退前先確認資料庫遷移 0034 的相容性，不宜只交換程式。

## 內部 TestFlight

太平洋時間 08:48，App Store Connect 確認「秋哥创作台」0.2.0 (13) 已處理完成。08:49 再獨立回讀，建置狀態 `VALID`，未過期，內測 `IN_BETA_TESTING`。僅關聯既有 Internal 群組，外測 `NOT_APPLICABLE`。未在實體手機安裝或執行。
