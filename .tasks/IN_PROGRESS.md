## QC-137: 公眾號草稿箱直傳（官方 API）

**Priority:** P2 | **Assignee:** qc-backend ＋ qc-frontend ＋ qc-prototype | **Tags:** M3, backend, frontend

使用者 2026-11-29 記入，參考本機 `/Users/feature/code/PopText`（AGPL-3.0，只參考做法，不引入程式碼）。做法：Mac 服務以公眾號官方 API 建草稿：`cgi-bin/token` 取 access_token；正文圖片用 `media/uploadimg` 傳到微信圖床並換掉 `src`；封面用 `material/add_material` 取 `thumb_media_id`；`draft/add` 建草稿，只建草稿、不發表。可解決 QC-136 本機圖片後台抓不到的問題；排版沿用 QC-136 的轉換器；接 M4 預留的 `PublicationTask`／`PlatformAdapter`。開工前提（使用者確認）：一、帳號在「設置與開發 → 接口權限」有草稿與素材接口；二、IP 白名單方案（家用寬頻出口 IP 是否固定、是否經使用者自己的固定 IP 伺服器轉送、IP 變動時提醒）；三、AppSecret 只存 Keychain，由使用者在設定頁親自輸入，不寫日誌、不給 Agent。每次傳送都是把內容送到第三方，屬範圍外新功能，要使用者明確同意並先出原型；測試一律用假微信服務。依賴 QC-136。

**既有部署（2026-11-29 查本機 Codex 記錄與 wrangler 日誌）:** 2026-06-29 Codex 已部署 PopText：Pages `poptext-6nr.pages.dev`、Worker `poptext-wechat-proxy.zhangqiu-ai.workers.dev`（Cloudflare 帳號 zhangqiu-ai）。Worker secrets 有 `API_TOKEN`、`PAGES_TOKEN`、`PAGES_URL`、`WX_ACCOUNTS`。公眾號「秋割有聲」取 access_token 成功，且建過一條測試草稿（`ok: true`）。2026-07-11 文章倉庫 `zhangqiu-ai/qiuge-content` 的「Sync to WeChat Draft」workflow 有成功上傳圖片並建草稿的紀錄。所以前提一（接口權限）已滿足；從 Cloudflare 出口呼叫可行，但從 Mac 直連的 IP 白名單仍未驗證。新版 gzh 排版（PopText PR #4）尚未部署。可選路線：A. Mac 直連微信 API（要解 IP 白名單，AppSecret 進 Keychain）；B. 經使用者自己的 Worker（Mac 只存 Worker 權杖；但 `/sync` 只收 Markdown、走 PopText 渲染，要用 QC-136 的 HTML 需給 Worker 加「以 HTML 建草稿」端點；Worker 的 `/token` 會回傳原始 access_token、CORS 為 `*`，需一併收緊）。

**方向（使用者 2026-11-29，已更正）:** 「發布感覺不對勁，應該是 Mac 連結 Cloudflare 部署的服務，➡️Cloudflare 來呼叫微信官方 API」，排版仍在本地。主路徑：Mac（本地排版、讀本機圖片 multipart 上傳）→ 使用者 Cloudflare 帳號上本專案自己的轉送 Worker（取權杖、uploadimg、add_material、draft/add、draft/update）→ 微信。AppID／AppSecret 存為 Worker secret，App 只轉交不保存；Mac Keychain 只存 Worker 網址＋權杖與 Cloudflare API Token。App 內含連接 Cloudflare、一鍵部署／重新部署（版本落後提示）、測試、更換 AppSecret、解除連接，屬第一版。不做 Mac 直連；不依賴 PopText 的部署，不引入其 AGPL 程式碼；Worker 只開必要端點，不回傳原始權杖、CORS 不開放。每次部署與傳送都由使用者親自按下。

**Started:** 2026-11-29（原型階段，PT-20261129-002；使用者要求提前，實作等 QC-136 合併後開始）

## QC-136: 公眾號排版主題與一鍵複製到後台

**Priority:** P2 | **Assignee:** qc-backend ＋ qc-frontend | **Tags:** M3, prototype, frontend

使用者 2026-11-29 看過 isjiamu/gzh-design-skill 的拆解後要求「開任務出原型」。目標：公眾號正文從「模擬」變成「排好版、能直接貼進公眾號後台」。範圍：在 `packages/platform-preview` 把 Markdown 轉成全內聯樣式的公眾號 HTML（不用 `<style>`、`div`、`class`/`id`、`position`、`float`、`grid`、CSS 變數、外部字體，文字包 `<span leaf="">`），以本專案自己的設計變數做幾套排版主題；公眾號預覽直接顯示這份 HTML（預覽＝貼上結果）；「複製到公眾號」以 `text/html` 寫入剪貼簿；圖片是本機檔案，後台抓不到，需設計處理方式；QC-086 的程式碼高亮、公式、圖表併入此卡。AI 加工（關鍵詞下劃線、英文章節標籤、引言卡提煉）只做選用，走 App 內 AI，首次告知雲端傳送。授權：該倉庫為 AGPL-3.0，只參考做法，不引入其程式碼、主題 HTML 或提示詞。先出原型（PT-20261129-001）由使用者核准，核准後才開實作；貼進真實公眾號後台的效果需使用者親測。

**Started:** 2026-11-29（原型階段）

**原型核准（2026-11-29）:** PT-20261129-001 使用者「照推薦核准」：圖片第一版用編號佔位加逐張複製／全部匯出，剪貼簿夾帶圖片做實驗開關；起步 4 套主題（素箋預設、清單、留白、墨線）；每件作品記自己的主題，新作品沿用上次選的；不開放自訂顏色；AI 加工第二批；官方 API 建草稿歸 QC-137。

**分工:** qc-backend 做主題欄位（公眾號平台版本）、「上次選的主題」偏好、API／MCP 同步；qc-frontend 做 Markdown→內聯 HTML 轉換器（含程式碼高亮、公式與 Mermaid 轉圖）、預覽、複製、待上傳圖片清單、各種狀態與 e2e。

## QC-126: e2e 提速（覆蓋不變）

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3

使用者 2026-11-28：「目前的 E2E 測試的時間好像都很久……在不影響測試功能的情況下提高測試效率，達到最快的速度。」現況：49 個 spec、`workers: 1`，每次先 build 再跑；交付規則要一般與 `QC_E2E_MOTION=on` 各跑一次全套（各約 5 分鐘），加上跨會話共用 `qc-fullsuite.lock` 排隊。目標：先量基準，再從平行化（每個 worker 各自的臨時資料目錄與埠）、fixture 重用、兩種模式合成一次執行、免重複 build、鎖的粒度等方向降總耗時，覆蓋不變。不准刪測試、放寬斷言、加長逾時或加重試；兩種模式的測試數與通過數要與基準一致；連跑多輪證明不變得不穩；e2e 仍不得搶前景。

**Started:** 2026-11-28

## QC-033: Mac 生產可用實機驗收

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3

QC-004 的驗收本體，依賴 QC-030–032。實機安裝後：重開機自啟、`kill -9` 自動恢復、備份還原演練、原稿保護抽查、MacBook 合蓋／接電源／電池下服務與長任務行為（使用者親自合蓋）、使用者在 App 設定頁親自輸入金鑰後 Gemini／Claude／GPT 各真實呼叫一次並記錄費用（子會話不碰金鑰）、日常使用一輪的問題清單。證據 `docs/evidence/qc033-*`。

**Started:** 2026-11-19（使用者「Approve install」同意真實安裝；qc-release 安裝，qc-test 驗收。安裝時 `~/CreatorHub` 尚不存在，為全新安裝）

**Status（2026-11-19）:** U0 備份通過；U2、U3 使用者豁免（未驗證）；U4 New API 真實呼叫通過，Gemini／Claude／GPT 使用者豁免（未驗證）。U1 已通過（2026-11-21 03:14 系統自行重開，服務開機後 119 秒自啟）。剩 U5 日常使用一輪。證據已合併到 main（`docs/evidence/qc033-*`）。此卡在開 QC-036 時被誤刪，2026-11-19 補回。
