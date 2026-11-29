## QC-136: 公眾號排版主題與一鍵複製到後台

**Priority:** P2 | **Assignee:** qc-prototype → qc-frontend | **Tags:** M3, prototype, frontend

使用者 2026-11-29 看過 isjiamu/gzh-design-skill 的拆解後要求「開任務出原型」。目標：公眾號正文從「模擬」變成「排好版、能直接貼進公眾號後台」。範圍：在 `packages/platform-preview` 把 Markdown 轉成全內聯樣式的公眾號 HTML（不用 `<style>`、`div`、`class`/`id`、`position`、`float`、`grid`、CSS 變數、外部字體，文字包 `<span leaf="">`），以本專案自己的設計變數做幾套排版主題；公眾號預覽直接顯示這份 HTML（預覽＝貼上結果）；「複製到公眾號」以 `text/html` 寫入剪貼簿；圖片是本機檔案，後台抓不到，需設計處理方式；QC-086 的程式碼高亮、公式、圖表併入此卡。AI 加工（關鍵詞下劃線、英文章節標籤、引言卡提煉）只做選用，走 App 內 AI，首次告知雲端傳送。授權：該倉庫為 AGPL-3.0，只參考做法，不引入其程式碼、主題 HTML 或提示詞。先出原型（PT-20261129-001）由使用者核准，核准後才開實作；貼進真實公眾號後台的效果需使用者親測。

**Started:** 2026-11-29（原型階段）

## QC-126: e2e 提速（覆蓋不變）

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3

使用者 2026-11-28：「目前的 E2E 測試的時間好像都很久……在不影響測試功能的情況下提高測試效率，達到最快的速度。」現況：49 個 spec、`workers: 1`，每次先 build 再跑；交付規則要一般與 `QC_E2E_MOTION=on` 各跑一次全套（各約 5 分鐘），加上跨會話共用 `qc-fullsuite.lock` 排隊。目標：先量基準，再從平行化（每個 worker 各自的臨時資料目錄與埠）、fixture 重用、兩種模式合成一次執行、免重複 build、鎖的粒度等方向降總耗時，覆蓋不變。不准刪測試、放寬斷言、加長逾時或加重試；兩種模式的測試數與通過數要與基準一致；連跑多輪證明不變得不穩；e2e 仍不得搶前景。

**Started:** 2026-11-28

## QC-033: Mac 生產可用實機驗收

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3

QC-004 的驗收本體，依賴 QC-030–032。實機安裝後：重開機自啟、`kill -9` 自動恢復、備份還原演練、原稿保護抽查、MacBook 合蓋／接電源／電池下服務與長任務行為（使用者親自合蓋）、使用者在 App 設定頁親自輸入金鑰後 Gemini／Claude／GPT 各真實呼叫一次並記錄費用（子會話不碰金鑰）、日常使用一輪的問題清單。證據 `docs/evidence/qc033-*`。

**Started:** 2026-11-19（使用者「Approve install」同意真實安裝；qc-release 安裝，qc-test 驗收。安裝時 `~/CreatorHub` 尚不存在，為全新安裝）

**Status（2026-11-19）:** U0 備份通過；U2、U3 使用者豁免（未驗證）；U4 New API 真實呼叫通過，Gemini／Claude／GPT 使用者豁免（未驗證）。U1 已通過（2026-11-21 03:14 系統自行重開，服務開機後 119 秒自啟）。剩 U5 日常使用一輪。證據已合併到 main（`docs/evidence/qc033-*`）。此卡在開 QC-036 時被誤刪，2026-11-19 補回。
