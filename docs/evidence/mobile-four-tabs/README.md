# 秋哥創作台 · 手機四分頁驗收

2026-12-12，Mac 與常駐服務 `3e869acd`，iOS `a69cad2a`。先看四個入口，再按任務選擇操作。

| 入口 | 主要操作 | 寫入時機 |
| --- | --- | --- |
| 作品 | 找原稿、搜尋、建立、繼續編輯與管理作品 | 延用 Mac 的版本檢查與恢復流程 |
| 首頁 | 預設開啟，輸入問題、展開「試試這些」、選擇模型 | 一般對話只回覆。要落稿時選起草，或選取作品後再改寫 |
| Bot | 跨裝置交辦、續聊、停止、開啟成果 | Mac 常駐服務接單，依任務意圖處理並保留狀態 |
| 工具 | 用兩欄入口或搜尋前往素材庫、設定、新建作品、匯入素材、Mac 連線、作品、首頁與 Bot | 點選入口只導覽，後續操作由各功能處理 |

首頁的一般問答只帶本次對話最近六輪，另限制每輪長度。不把 Bot 工作、作品庫查詢和選稿內容混進一般問答。要在 Mac 與手機繼續同一件事，請從 Bot 開始。這次沿用文字輸入，未加入語音錄製或要求麥克風權限。

## 錄影與改動

| 錄影時間 | 觀察與落地 |
| --- | --- |
| 00:05–00:19 | 參考開場留白、圓形控制、收合卡片與底部輸入框。收合時只留一個提示，展開後能查篇數、起草、選作品或選視頻。 |
| 00:20–00:50 | Bot 有獨立位置。首頁與 Bot 分開保存輸入狀態，鍵盤升起時讓出底欄空間。 |
| 00:51–01:15 | 參考兩欄工具與搜尋。在原有功能中選八個可操作的入口，保留素材庫和設定的完整操作。 |
| 01:15–02:27 | 依口述順序保留作品、首頁、Bot、工具。首頁排第二，啟動時直接選中。iPad 使用同順序側欄。 |

以下舊版取自 0.2.0 (13) 驗收，兩次使用不同的合成資料。截圖均取自模擬器，未收錄個人錄影或真實作品。

| 流程 | 左圖 | 右圖 |
| --- | --- | --- |
| 啟動入口 | ![舊版作品庫](01-start-a.png) 舊版作品庫 | ![新版對話首頁](01-start-b.png) 新版對話首頁 |
| 展開起草與選稿 | ![舊版單篇助手](02-actions-a.png) 舊版單篇助手 | ![新版建議](02-actions-b.png) 新版建議 |
| 共用 Bot | ![舊版切換器](03-bot-a.png) 舊版切換器 | ![新版獨立入口](03-bot-b.png) 新版獨立入口 |
| 新工具頁 | ![淺色](04-tools-a.png) 淺色 | ![深色](04-tools-b.png) 深色 |
| 最新作品 | ![淺色](05-works-a.png) 淺色 | ![深色](05-works-b.png) 深色 |

## 原生流程

在 iPhone 17 Pro、iOS 26.5 模擬器執行 Release。Playwright 透過電子桌面版與配對的 iOS API 用戶端驗證跨端行為。React Native 介面另以 AXe 讀取無障礙樹並操作，配合 simctl 截圖及隔離服務回讀。所有測試使用合成資料，模型由本機測試服務回應。

| 操作 | 實際結果 |
| --- | --- |
| 覆蓋安裝與配對 | 候選版之間覆蓋安裝仍可讀之前的 11 篇與 Bot 歷史。再清除專用測試配對，未配對的新增與匯入可進入 Mac 連線，配對後能回到正確分頁。 |
| 四個分頁 | 核對配對返回、切換、鍵盤與收起後的選中位置。輸入狀態與底欄互斥，首頁和 Bot 保留各自尚未送出的文字。 |
| 首頁 | 另建 8 篇的隔離庫，查篇數不呼叫模型。兩次追問帶上文，未建稿或建立 Bot 任務。選擇起草再送出才新增第 9 篇，能開啟作品及選取改寫範圍。 |
| Bot | 交辦產生第 10 篇。Mac 修改標題後，原收據仍保留交辦當時標題。點開相同作品 ID，確認標題、內文和版本已更新。 |
| 工具 | 以 photos 和 theme 分別找到素材庫與設定。開啟匯入選單、連線頁並返回。從工具建立第 11 篇，Mac 能查到。 |
| 作品 | 搜尋、取消、左滑管理、回收確認取消後資料不變。App 結束後由 Mac 提問，重開手機在 Bot 看到新結果，作品總數未變。 |
| 回到頂部 | 第 12 篇抵達時，原畫面的五列位置不變。按一次提示，新首列回到 y = 156.67 pt，與初始位置相同。第 13 篇抵達時已在頂端，無須點擊就能看見新內容。 |

完整流程使用 `3e869acd`，起跑負載 11.39，回頂與開啟作品續測 10.10。發現回頂後首列仍被遮住，修正後在 `d79c43e5` 以負載 7.88 與 8.39 驗證兩種更新、作品搜尋取消、Bot 成果與 13 張選中位置。後一版只變更手機作品列表、資料更新邏輯與手機測試。兩版的 Mac 程式和依賴相同。

## iPad 原生驗收

11 吋 iPad Pro（M4），iPadOS 26.5 模擬器，直向 834 × 1210 pt。原生玻璃會把內層 flex 合在分欄列，先前左欄佔去 411 pt。修正後在 `a69cad2a` 驗證四個主入口、設定、返回工具及回到首頁。7 個畫面各測深淺色，14 張均符合側欄 248 × 1134 pt、右欄 574 × 1158 pt、選中與高度要求。起跑負載 7.12。此測試使用未配對狀態，沒有在平板上重做 iPhone 的跨端交辦。

| 修正前 | 修正後 |
| --- | --- |
| ![原先只有 411 pt 正文](06-pad-before.png) | ![修正後有 574 pt 正文](06-pad-after.png) |

重現時，在專用的直向 iPad 模擬器開啟繁中首頁。將 `QC_IPAD_UDID` 設為該測試裝置，`QC_AXE` 設為本機 AXe 執行檔路徑，再執行 `pnpm exec playwright test e2e/native/ipad-sidebar.spec.ts`。Playwright 直接讀取原生無障礙樹，舊版量到 411 pt，重跑修正版 1/1 通過，負載 14.44。此測試需一台已開機的專用模擬器，與桌面三線分開執行。

設定截圖的版本欄來自模擬器的本機工程，顯示建置 13。發版工程獨立簽名，交付建置號取自 IPA 與 App Store Connect。

## 打包版驗收

`pnpm gate --app` 使用簽章核對過的 Mac arm64 App，歷時 1,673 秒。下表的起訖負載是當時的一分鐘平均。

| 項目 | 通過／失敗／跳過／總數 | 秒數 | 負載 |
| --- | --- | ---: | --- |
| 型別 | 通過 | 36 | 14.49 → 13.98 |
| ESLint | 通過 | 83 | 14.49 → 10.27 |
| Prettier | 通過 | 28 | 14.49 → 14.41 |
| 直接使用打包版 | 通過 | 0 | 14.49 → 14.49 |
| Vitest，14 個套件 | 1969／0／3／1972，手機 Node 另計 107／0／0／107 | 62 | 10.27 → 17.01 |
| Playwright 一般 | 289／0／11／300 | 1091 | 三線合計 1528 秒，14.86 → 11.68 |
| Playwright 動效 | 289／0／11／300 | 1509 | 同上 |
| Playwright 舊版 | 199／0／10／209 | 431 | 同上 |

三線合計 777 通過、32 跳過、0 失敗、0 flaky。另以本機 LoopX 執行 `test/bot-loopx.test.ts` 和 `test/bot.test.ts`，涵蓋上述 3 個條件式案例。兩組共 17 項全過，27.42 秒，負載 14.58 → 10.69。並行編譯時曾有 1 項碰到 90 秒上限，原限制不變，分開執行後通過。

首次打包檢查發現暫存區有前次報告的測試腳本未納入 TypeScript 專案。將腳本移到原報告旁，保留原檔。第二次檢查發現測試預期舊用詞「設置」，改為逐語言核對四個入口與「設定」頁名稱。兩輪均中止剩餘的端對端測試，未當作通過。上表為修正後重新從頭執行的結果。

手機列表修正後另跑手機 typecheck、檔案 ESLint、格式及 107 項手機 Node 測試，全部通過。另在相同安裝包上跑 `mobile-assistant-api.spec.ts` 和 `creator-bot.spec.ts`，包含新加的回頂資料更新斷言。一般、動效、舊版各 14 項全過，分別 23、24、20 秒，合計 43 秒，負載 8.44 → 7.58。這 42 次補測與上表有重疊，未計入上表。

原生畫面驗收和打包測試均未使用真實作品或呼叫付費模型。模擬器操作與 TestFlight 發送狀態分開記錄，未在實體 iPhone 或 iPad 試用。

最後的平板修正只改手機端 `PadSplitShell.tsx` 與驗收腳本。在 `a69cad2a` 再跑 `pnpm gate --skip-e2e`，共 125 秒。型別 29 秒（4.34 → 7.95）、ESLint 71 秒（4.34 → 6.42）、格式 22 秒（4.34 → 6.16）、單元測試 55 秒（6.42 → 16.52）。Vitest 1969 通過、3 條件式略過、0 失敗，手機 Node 107/107 通過。桌面三線使用同一份 Mac 安裝包，平板修正後只重測受影響的原生畫面。

## 本機更新

12 月 12 日 13:27（太平洋時間）本機 Mac App 與常駐服務由 `6e5ee3df` 升級到 `3e869acd`。升級前後的資料庫備份均通過完整性檢查，回退副本與原設定已保留。App 已重新開啟，簽章通過，`/health` 回報 `ok` 及正確版本，launchd 運行中。獨立核對安裝後的 `app.asar`、`server.mjs` 與驗收包完全一致。正式服務只做狀態核對，未用真實創作庫測試。

## 參考與取捨

使用者提供的錄影是主依據。另查本機 qiuge-design `a006ed5`，關鍵字含 `ai-chat`、`feedback`、`ChatGPT`、`Agent`、`LoopX`、`搜尋`、`navigation`、`iPad`、`磁貼`、`data-display`、`filter`、`列表`、`留白`、`Alma`。以下列出採用方式，外部概念本身不算驗收證據。

- `/Users/feature/code/qiuge-design/patterns/motion-spatial-continuity.md` 用選中位置維持方向感。底欄依當前路由定位，只有位移差量做動畫，支援減少動態效果。
- `/Users/feature/code/qiuge-design/patterns/agent-action-visibility-control.md` 和 `/Users/feature/code/qiuge-design/cases/alma-mobile-agent-native-remote-views/case.md` 讓工作進度、停止與成果在同一對話可見。Mac 執行，手機回讀。
- `/Users/feature/code/qiuge-design/cases/loopx-global-attention-goal-task-context/case.md` 和 `/Users/feature/code/qiuge-design/cases/agent-toolcall-inline-status-rendering/case.md` 讓任務狀態靠近交辦內容，首頁保留專注的輸入區。
- `/Users/feature/code/qiuge-design/cases/handdrawn-icons-search-style-grid/case.md` 使用可搜尋的格狀入口，在 iPhone 縮成兩欄並沿用原生圖示。
- `/Users/feature/code/qiuge-design/cases/kubai-alignment-type-hierarchy/case.md` 和 `/Users/feature/code/qiuge-design/cases/ian-interactive-table-demo/case.md` 採用主次文字對齊和按需顯示操作，手機保留滑動管理。
- `/Users/feature/code/qiuge-design/patterns/content-overflow-preserve-information.md`、`/Users/feature/code/qiuge-design/cases/semantic-text-truncation/case.md`、`/Users/feature/code/qiuge-design/cases/kubai-999-029-content-overflow/case.md` 用於處理中文長標題和提示，關鍵操作保留完整文字。
