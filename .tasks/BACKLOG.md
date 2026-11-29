# Backlog

## QC-137: 公眾號草稿箱直傳（官方 API）

**Priority:** P3 | **Assignee:** qc-backend ＋ qc-frontend ＋ qc-prototype | **Tags:** M3, backend, frontend

使用者 2026-11-29 記入，參考本機 `/Users/feature/code/PopText`（AGPL-3.0，只參考做法，不引入程式碼）。做法：Mac 服務以公眾號官方 API 建草稿：`cgi-bin/token` 取 access_token；正文圖片用 `media/uploadimg` 傳到微信圖床並換掉 `src`；封面用 `material/add_material` 取 `thumb_media_id`；`draft/add` 建草稿，只建草稿、不發表。可解決 QC-136 本機圖片後台抓不到的問題；排版沿用 QC-136 的轉換器；接 M4 預留的 `PublicationTask`／`PlatformAdapter`。開工前提（使用者確認）：一、帳號在「設置與開發 → 接口權限」有草稿與素材接口；二、IP 白名單方案（家用寬頻出口 IP 是否固定、是否經使用者自己的固定 IP 伺服器轉送、IP 變動時提醒）；三、AppSecret 只存 Keychain，由使用者在設定頁親自輸入，不寫日誌、不給 Agent。每次傳送都是把內容送到第三方，屬範圍外新功能，要使用者明確同意並先出原型；測試一律用假微信服務。依賴 QC-136。

**既有部署（2026-11-29 查本機 Codex 記錄與 wrangler 日誌）:** 2026-06-29 Codex 已部署 PopText：Pages `poptext-6nr.pages.dev`、Worker `poptext-wechat-proxy.zhangqiu-ai.workers.dev`（Cloudflare 帳號 zhangqiu-ai）。Worker secrets 有 `API_TOKEN`、`PAGES_TOKEN`、`PAGES_URL`、`WX_ACCOUNTS`。公眾號「秋割有聲」取 access_token 成功，且建過一條測試草稿（`ok: true`）。2026-07-11 文章倉庫 `zhangqiu-ai/qiuge-content` 的「Sync to WeChat Draft」workflow 有成功上傳圖片並建草稿的紀錄。所以前提一（接口權限）已滿足；從 Cloudflare 出口呼叫可行，但從 Mac 直連的 IP 白名單仍未驗證。新版 gzh 排版（PopText PR #4）尚未部署。可選路線：A. Mac 直連微信 API（要解 IP 白名單，AppSecret 進 Keychain）；B. 經使用者自己的 Worker（Mac 只存 Worker 權杖；但 `/sync` 只收 Markdown、走 PopText 渲染，要用 QC-136 的 HTML 需給 Worker 加「以 HTML 建草稿」端點；Worker 的 `/token` 會回傳原始 access_token、CORS 為 `*`，需一併收緊）。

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
