# Backlog

## QC-185: v2「新建作品」選單缺鍵盤功能和說明（⌘N）

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** M3, frontend

ShellV2.tsx 的 NewWorkMenu／NewWorkItems 和 v1 的作品庫選單有落差：(1) 用 ⌘N 打開後，焦點沒有落在第一項「文章」；(2) 按 1～3 不能直接建立對應類型；(3) 少了每一項的類型說明、數字標記，以及底部的按鍵說明。總監決定：三項都要和 v1 一樣（v2 不能少功能），照 UI SDK 的選單契約做，鍵盤導覽和焦點要對。修好後，video-work 3 則、video-fullscreen 1 則、image-post 第一則從 known 拿掉。M7 前置。

## QC-186: v2 貼圖／視頻的平台字數膠囊點了沒反應

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

ImagePostEditor.tsx:194 和 VideoWorkEditor.tsx:188 還在呼叫 side.show('preview')，但 v2 已經沒有預覽分頁（EditorSide.tsx:102），所以「視頻號 18/16」這類膠囊點下去沒有任何反應。照 PublishGlance 的做法：先 askPlatform，再 setMode('adapt')，進入適配並選中那個平台。v1 的行為不變。加 e2e，修好後把對應的 known 拿掉。M7 前置。

## QC-184: v2 浮動層的邊界對比不足（選取工具列 1.26:1）

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

測試專員量到：v2 選取工具列是白底，邊框用 --ui-border-subtle，在淺色頁面上只有 1.26:1，不符合 QC-140「工具列和頁面分得開」的規則（非文字對比 ≥3:1，WCAG 1.4.11）。總監決定：保留 3:1，改產品。v2 的浮動層（選取工具列、選單、彈出層、全域搜尋面板、提示）分界一律用 --ui-border-control，淺色和深色都要 ≥3:1，陰影保留。頁首搜尋框這類常駐元件不受影響（QC-180 的「靜止時安靜」照舊）。把所有 v2 浮動層列出來逐一量測，加上單元或 e2e 對比檢查；修好後 selection-toolbar 那一則從 known 拿掉。附淺色和深色的並排圖。屬於 M7 前置條件。


## QC-178: 大作品打字每字約 60 ms

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** M3, frontend

QC-161 M6 的效能量測：53,967 字加 50 張圖的作品，打字每個字約 60 ms，v1 和 v2 一樣，是編輯器（MDXEditor／Lexical）本身的成本，不是 v2 造成的退步。M7 之後再處理：用 profile 找出熱點（例如每次按鍵都重算整份 Markdown、字數或預覽），訂出目標（例如 16 ms 以內）並驗證。


## QC-149: 素材搜尋設定補「圖中文字辨識」開關

**Priority:** P4 | **Assignee:** qc-backend ＋ qc-frontend | **Tags:** M3, backend, frontend

PT-20261129-005「設定 › 素材搜尋」畫了「圖中文字辨識 開／關」，QC-142／143 都沒做（後端沒有對應設定）。需要時：後端加設定（關閉時不排 OCR、保留既有結果或可清除），前端在設定頁加開關並說明影響。另：原型的「只在接電源時全速」開關改為固定行為說明（QC-143 前端，總監同意）。

## QC-148: Prompt 完整版本歷史（含手動修改）

**Priority:** P3 | **Assignee:** qc-backend ＋ qc-frontend | **Tags:** M3, backend, frontend

QC-144 限制：指令沒有版本表，「歷史」只靠 AI 任務紀錄提供「恢復改寫前」，手動修改不在歷史裡，恢復會蓋掉當下手動修改（只能立即撤銷）。需要服務加指令版本表與路由（含 MCP 同步），App 歷史改讀版本表；也讓第二期手機共用。

## QC-147: 作品卡封面與文章頂部封面條複製原圖

**Priority:** P3 | **Assignee:** qc-backend ＋ qc-frontend | **Tags:** M3, backend, frontend

QC-145 限制：作品庫卡片封面與文章頂部封面條只拿到服務的 512 px 卡片圖，列表 API 沒有原檔位址，所以只能複製縮圖（氣泡已說明）。要複製原圖需服務在列表多給封面原檔欄位（含 MCP 同步），前端改用原檔。

## QC-146: QC-140 範圍外發現：工具條靠左蓋到側欄、內建指令副本與本文為繁體、AI 面板無法回到全文

**Priority:** P3 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

qc-bugfix 於 QC-140 發現、未修：一、選取工具條以選取處置中，選取靠左時會蓋到側欄，視窗窄且側欄收起時可能超出左緣；二、複製內建指令時服務端以繁體名稱加「（副本）」命名，簡體介面下副本為繁體；內建指令本文也固定為繁體；三、視覺模式沒有辦法清除 AI 面板的「選取」回到全文。

## QC-112: 素材檢視補齊原型細節

**Priority:** P4 | **Assignee:** qc-frontend | **Tags:** frontend, backend

QC-108 與已核准原型的差異：視頻 ±15 秒與進度條懸停縮圖、音訊大波形（需要後端波形峰值端點）、返回網格的縮回動畫。服務端目前只為圖片產生縮圖，視頻縮圖在 App 端擷取，數百支視頻時的 CPU 負擔未驗證。

## QC-107: 素材庫「引用」在 App 編輯後可能不準

**Priority:** P3 | **Assignee:** qc-bugfix | **Tags:** backend

QC-102 範圍外發現：使用者在 App 裡改貼圖／視頻作品的媒體後，`work_assets` 表不一定跟著更新，素材庫右側的「引用」可能和作品實際內容不一致。另有兩項較小的發現，詳見 qc-bugfix 的 QC-102 交付報告。

## QC-099: Agent 回報帶位置：編輯頁圖片佔位上的步驟、就地重試

**Priority:** P3 | **Assignee:** qc-backend ＋ qc-frontend | **Tags:** M3

QC-097 未做原型 PT-20261125-001 的「圖片佔位上顯示哪個 Agent 在配圖」：`agent_status_report` 只有作品層級，沒有正文位置。評估讓回報帶區塊或佔位 id；出錯時帶 job id，讓卡片「重試」可以就地重試，而不是開匯入任務頁。

## QC-083: 視頻理解摘要作為 AI 標題素材

**Priority:** P3 | **Assignee:** qc-backend ＋ qc-frontend | **Tags:** M3

QC-076 前端建議：視頻作品在平台預覽生成標題時，以視頻理解摘要作為素材；後端 title suggestions 需加欄位。

## QC-080: 拼音搜尋在大量作品時變慢，評估預先計算讀音索引

**Priority:** P3 | **Assignee:** qc-backend | **Tags:** M3, backend

QC-079 沒有加拼音索引欄位，改為查詢時比對。量測（`docs/evidence/qc079-*`）：300 件 × 2000 字時查詢 ≤44ms；3000 件 × 3000 字時無命中或首字母查詢約 0.6–1.5 秒，即時搜尋會明顯卡頓。作品量接近千件前，評估預先計算讀音索引（可回滾 migration、只動索引）或背景 worker、輸入去抖與取消舊查詢。

## QC-058: 刪除素材前提示「也被最近刪除中的作品使用」

**Priority:** P3 | **Assignee:** qc-frontend | **Tags:** M3, frontend

QC-053 後，素材刪除／永久刪除的回應帶 `references.in_trash`。素材永久刪除時，最近刪除中作品對它的連結也會移除，作品之後還原就缺這個素材。刪除與永久刪除確認框要列出「也被 N 個在最近刪除中的作品使用」。

## QC-050: 視頻作品小修：用語與封面建議

**Priority:** P3 | **Assignee:** qc-frontend | **Tags:** M3, frontend

- 繁中文案「影片」與專案用語「視頻」不一致（例如 Gemini 確認框「影片會傳到 Google 處理」）；全面檢查 `packages/i18n` 繁中與简中用語，依 GLOSSARY 統一。
- 封面建議的時間點超出片長時（例如 0:12 而片長 0:08），「查看並採用」已停用但沒有標「超出片長」，比照重點時間點補上。
- 時間軸上的封面標記（原型有）：需要記錄封面來自哪一秒，評估是否要後端欄位。

## QC-028: 畫布同步已實作的 M3 狀態與既有差異

**Priority:** P3 | **Assignee:** qc-prototype | **Tags:** M3, prototype

- 把 QC-025 的 15 項補充與 3 項「與原型不同」照實作畫進 MacAI、MacSettings（來源 `docs/evidence/qc025-acceptance.md`）。
- 標題上限改照 contracts（抖音 30、視頻號 16）；編輯頁的狀態／標籤列、格式工具列、頂欄按鈕順序照實作。
- 側欄「發布中心（第二階段）」與「Agent API」列：實作沒有，先回報總監，不自行決定保留或刪除。
- 另補 QC-031 備份區 15 項已核准狀態（自動備份唯讀、清單加確認還原、三段後果說明等）。

## QC-004: Mac 生產可用驗收

**Priority:** P1 | **Assignee:** 未分配 | **Tags:** M3

第一期終點，拆成 QC-030（後端）、QC-031（前端）、QC-032（打包安裝）、QC-033（實機驗收），全部完成即關閉。launchd 安裝與開機自啟、崩潰恢復、SQLite 備份與還原、原稿保護、日常使用一輪無阻斷問題，由 qc-release 打包安裝。依賴 M0–M3 完成。

## QC-003: 第二期：Tailscale 遠端存取、裝置配對與 iPhone／iPad 工程

**Priority:** P3 | **Assignee:** 未分配 | **Tags:** mobile

使用者 2026-11-16 決定：Mac 生產可用（QC-004）通過後才開工。原 M0 的手機外網存取、iPhone 中文輸入、睡眠／斷網提示移到這裡。

## QC-015: 任務取消、素材移除與監控資料夾自動匯入

**Priority:** P2 | **Assignee:** 未分配 | **Tags:** M2, backend

QC-012 對照原型發現的 API 缺口：匯入任務取消（含取消後重試）；素材「移到回收」（可恢復，托管檔案移到 macOS 垃圾桶或 library 內回收區，外部檔案不動）與「移出索引」；監控資料夾自動匯入媒體（與 Markdown 掛載不同）。刪除類行為動工前先回報總監確認設計。

## QC-017: M2 零碎後續

**Priority:** P3 | **Assignee:** 未分配 | **Tags:** M2

- 平台版本「恢復某一版」API（歷史已存）。
- 版本記錄區分「改內文」與「只改狀態／標籤」（服務端加欄位，前端顯示）。
- 根目錄 `test` 腳本呼叫裸 `pnpm`，只有 corepack 的 shell 會失敗（QC-021 回報）。
- 建置版 CSP 寫死 `127.0.0.1:7420`，服務改埠時圖片被擋（移到 QC-031）。
- mounts 的 chokidar 選項用了已棄用的 `interval`，改為 `pollingInterval`（QC-020 回報）。
- 服務建置產物 220 MB（`bin/node` 128 MB），可評估較小的 Node 版本（QC-032 回報）。
- `corepack pnpm -r test` 在 PATH 沒有 pnpm 時子行程 exit 127（QC-032 回報）。
- electron-builder 首次在新 worktree 打包曾卡 6 分鐘無輸出，重跑約 20 秒完成，原因未查（QC-033 安裝回報）。
- 安裝器 bootout 超時訊息只說「舊版仍在原位」，但舊服務已收到 SIGTERM、可能已停；訊息應提示服務可能未運行（QC-036 審查）。
- 還原確認框說明「只倒回資料庫，`.md` 保持最新並以外部修改版本出現」（QC-033 觀察）。
- 還原期間用戶端遇到連線重置而非 503，App 是否重試未驗證（QC-033 觀察）。
- 上傳的 `filename` 查詢參數寫進服務日誌，應遮蔽（QC-033 觀察）。
- `mac-server.err.log` 權限 0644，應與主日誌一致為 0600（QC-033 觀察）。
- 升級時執行中的 App 被搬進 `app.prev` 繼續跑舊版，使用者不易察覺；安裝器應在換 .app 前要求或提示結束 App（QC-033 U0 發現）。
- .app 的 `CFBundleShortVersionString` 為 `0.0.0`，新舊版無法分辨；打包時應帶入版本與 commit（QC-033 U0 發現）。
- 可重試的 AI 供應商錯誤沒有記錄；成功後 `error_code` 清空，無法追查重試原因。應以 warn 記錄錯誤分類與 HTTP 狀態，不記內容（QC-033 U4，New API 任務 attempts=3）。
