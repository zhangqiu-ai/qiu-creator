# QC-136（前端）公眾號排版、預覽與複製到公眾號：驗收記錄

- 日期：2026-11-29
- 分支：`qc136-wechat-layout`，worktree `/Users/feature/code/qiu-creator-qc136-fe`，從 origin/main `7d4c920` 開出，只提交、未推送。
- 原型：PT-20261129-001，使用者已核准；畫布第 43 版，7 張「v16 · 公眾號排版」畫板，截圖在 `docs/evidence/qc136-prototype/`。
- 資料：e2e 一律用臨時 `CREATORHUB_HOME`，沒有碰 `~/CreatorHub`。沒有任何真實的第三方請求，沒有打包，也沒有執行 `launchctl`。

## Plan

1. `packages/platform-preview`：寫 Markdown → 公眾號 HTML 的純函式轉換器和四套主題，平台規則都寫成單元測試。
2. 主程序：剪貼簿（HTML 加純文字、單張圖片）、全部匯出、另存成 HTML 檔。圖片網址只接受本機服務自己的。e2e 背景模式不碰系統剪貼簿、不跳原生對話框。
3. 渲染端：
   - 公眾號「正文」畫面加上排版列（主題選單、複製到公眾號、⌘⇧C）、首次說明、待上傳圖片清單和各種狀態；
   - 手機裡顯示轉換器的輸出；
   - 公式用 MathJax、圖表用 Mermaid，畫成 SVG 後轉 PNG。
4. 三語文案、`docs/dependencies.md`、DESIGN.md、e2e、截圖。
5. 接上後端 `layout_theme` API：後端分支 `feat/qc136-be-layout-theme`（`33e5205`，尚未合併到 main）已在本機合併進本分支。

## 範圍與做法

| 項目 | 做法 | 檔案 |
| --- | --- | --- |
| 轉換器 | `renderWechatArticle(markdown, { theme, mode, labels, image, math, diagram, embed })`：純函式，同一份輸入永遠得到同一份輸出。回傳 `html`、`text`、`uploads`、`chars`、`empty`、`onlyImages`。`preview` 模式顯示 App 給的圖片；`clipboard` 模式把圖片、公式、圖表換成編號佔位。 | `packages/platform-preview/src/wechat/render.ts` |
| 平台規則 | 全部內聯樣式；沒有 `<style>`、`div`、`class`／`id`、`position`、`float`、`grid`、CSS 變數、外部字體、漸層。文字都包在 `<span leaf="">`。正文用全形標點，程式碼、數字、網址不改。圖片 `max-width:100%`。只用平台允許的標籤。 | 同上；`punct.ts` |
| 主題 | 素箋（預設）、清單、留白、墨線，各是一整組元件：章節編號、引用、表格、程式碼底色。顏色全部取自 `palettes`，單元測試逐一比對。 | `themes.ts` |
| 程式碼高亮 | lowlight（highlight.js 語法）切成 token，再依主題換成內聯顏色；不認得的語言用純色。 | `highlight.ts` |
| 公式與圖表 | 公式用 MathJax 轉 SVG（字形是 path，不必載字型），圖表用 Mermaid（`htmlLabels:false`）。預覽直接顯示；「複製圖 n」和全部匯出時以 2 倍大小轉成 PNG。兩個套件都在第一次遇到時才動態載入。 | `apps/mac/src/renderer/preview/wechat-figures.ts` |
| 預覽 | 公眾號「正文」顯示轉換器的 HTML；角標寫「預覽＝貼進後台的樣子」。 | `PhoneScreens.tsx`、`PreviewStage.tsx`、`PreviewPanel.tsx` |
| 排版列 | 主題選擇鈕（色票加名稱）。選單用 UI SDK Menu，依日常／教程／隨筆分組，每項附說明與適合的文章，底部註明「只改排版產物，不改原稿」。 | `WechatLayout.tsx`、`wechat-layout.css` |
| 複製到公眾號 | 同時寫入 `text/html` 和 `text/plain`。第一次使用顯示說明（三步、只寫本機剪貼簿、下次不再顯示）。成功時按鈕原位顯示「已複製」2 秒，不跳 toast。失敗時原位說明原因，提供「再試一次」和「另存成 HTML 檔…」。預覽聚焦時可按 ⌘⇧C。 | 同上；`apps/mac/src/main/wechat-copy.ts`、`main.ts` |
| 待上傳圖片（方案 A） | 常駐清單：逐張「複製圖 n」，複製過的打勾；「全部匯出…」存成 `01-檔名`；檔案遺失的那一列標出來，不能複製。清單下方有方案 B 的實驗開關（剪貼簿夾帶圖片），預設關。 | 同上 |
| 主題記憶 | 由服務端存：讀公眾號版本的 `layout_theme_effective`（伺服器依序看作品自己的、上次選的、素箋）。選了就立刻顯示，並單獨 PATCH `layout_theme`，帶 `base_revision`。遇到 409 時重新讀取，再送一次這個選擇；這次 PATCH 只改主題。若這時還有未儲存的其他修改，只採用新的主題欄位、不採用新 revision，那些修改照樣會碰到 409，不會蓋掉別處的版本。新作品沿用上次選的，由服務端決定。 | `override-session.ts`（`setLayoutTheme`）、`wechat-article.ts`、`PreviewPanel.tsx` |
| 狀態 | 空正文、超過 20,000 字、只有圖片、外部掛載作品圖片遺失（原檔與 .md 都不動）、本機服務未回應、複製失敗。 | `WechatLayout.tsx` |
| 圖片遺失偵測 | `WorkMediaResolver.lookup()` 回傳網址或沒有網址的原因；`resolve()` 改用它，行為不變。 | `apps/mac/src/renderer/media.ts` |

互動行為都用 UI SDK：主題選單是 Menu、MenuRadioGroup 加 MenuGroup；首次說明是 Popover。說明框原本被 UI SDK 以觸發按鈕命名，改用倉庫既有的 `ownName` 修正。

## 設計參考庫

- 參考庫 commit：`c8e0f02`（與原型當時相同）。
- 關鍵詞：`公眾號`、`公众号`、`排版`、`剪貼簿`、`剪贴板`、`clipboard`、`複製`、`WeChat`；也看了 `content-editing` 標籤和 `patterns/`。
- 採用的卡片，沿用原型帳本：
  - `/Users/feature/code/qiuge-design/cases/gzh-design-theme-components-mobile-reading/case.md`：主題是一整組閱讀元件，不只換色。
  - `/Users/feature/code/qiuge-design/cases/wechat-format-preview-before-publish/case.md`：預覽放在一旁，主題分組。
  - `/Users/feature/code/qiuge-design/cases/one-click-post-source-destination-transfer/case.md`：只做「複製」，清單逐列打勾。
  - `/Users/feature/code/qiuge-design/cases/kubai-999-016-toast-vs-notification/case.md`：「已複製」留在原位；需要後續處理的事做成常駐清單。
  - `/Users/feature/code/qiuge-design/cases/kubai-999-022-empty-states/case.md`：每種狀態各自說明原因和下一步。
  - `/Users/feature/code/qiuge-design/cases/kubai-999-020-choice-controls/case.md`：選擇鈕上顯示目前的值，選項附說明。
  - `/Users/feature/code/qiuge-design/cases/kami-content-first-document-hierarchy/case.md`、`/Users/feature/code/qiuge-design/cases/kubai-999-007-typography/case.md`：主題的字級、間距和中文標點。
- 新看到的 `openwiki-clipboard-save` 講的是收集資料，不適用。

## 授權

公眾號的平台限制只參考 gzh-design-skill（AGPL-3.0）列出的規則清單。主題名稱、配色、元件與文案都是本專案自己重新設計的，沒有引入它的程式碼、主題 HTML、配色或提示詞。新增依賴與替代方案記在 `docs/dependencies.md`。

## 截圖（`docs/evidence/qc136-shots/`）

| 檔案 | 內容 |
| --- | --- |
| `qc136-01-theme-menu.png` | 主題選單：分組、說明、預設、底部說明 |
| `qc136-02-theme-qingdan.png` … `qc136-05-theme-sujian.png` | 四套主題套在同一篇文章 |
| `qc136-06-copy-intro.png` | 第一次複製的說明框 |
| `qc136-07-copied-uploads.png` | 已複製（按鈕原位）與待上傳清單 |
| `qc136-08-uploads-copied.png` | 逐張複製後打勾、全部匯出 |
| `qc136-09-copy-failed.png` | 複製失敗：原位說明、再試一次、另存成 HTML 檔 |
| `qc136-10-state-empty.png` | 空正文 |
| `qc136-11-state-long.png` | 超過 20,000 字 |
| `qc136-12-state-only-images.png` | 只有圖片 |
| `qc136-13-state-external-missing.png` | 外部掛載作品圖片遺失 |
| `qc136-14-state-service-down.png` | 本機服務未回應 |

## 驗證

| 項目 | 結果 |
| --- | --- |
| `corepack pnpm typecheck`（根目錄，含 e2e） | 通過 |
| `corepack pnpm lint`（根目錄 `eslint .`） | 通過 |
| `corepack pnpm test`（一次跑一個套件） | 1548 passed / 0 failed / 1548 total：contracts 26、design-tokens 6、domain 58、i18n 30、installer 42、api-client 22、markdown-editor-web 62、platform-preview 56（新增 29）、mac-server 616、mac 572（新增 11）、agent-sdk 58 |
| 全套 e2e 一般模式（`pnpm test:e2e`） | 89 passed / 0 failed / 10 skipped，共 99（5.3 分鐘；負載 14.4 → 7.6） |
| 全套 e2e `QC_E2E_MOTION=on` | 90 passed / 0 failed / 9 skipped，共 99（7.1 分鐘；負載 7.6 → 6.5） |

- 新增 e2e：`e2e/specs/wechat-layout.spec.ts`，共 3 條，涵蓋主題、複製、待上傳清單與狀態。
- 新增單元測試：
  - `packages/platform-preview/test/wechat.test.ts`：平台規則、佔位、狀態、主題、標點、高亮。
  - `apps/mac/test/wechat-layout.test.ts`：主程序驗證與匯出、本機記憶、SVG 尺寸。
  - `apps/mac/test/override-session.test.ts`：主題的儲存，以及 409 時重送、不蓋掉未儲存的修改。
- 前一輪全套是在負載 23～38 下跑的，照規則不算數。那輪動效模式有 1 條 `agent-live.spec.ts:59` 失敗；這一輪負載正常，同一條通過。
- 跑完全套後只改了一行 lint（`this.disposed` 改成等價的 `this.isDisposed()`），行為不變，之後重跑了 typecheck、lint 和 `override-session` 測試（7/7）。
- 截圖是接上後端 API 之後，單獨跑 `wechat-layout.spec.ts` 時存下的（設 `QC136_SHOTS`）。

## 尚未完成與 NOT_VERIFIED

- **合併順序**：本分支在本機合併了後端提交 `33e5205`（`feat/qc136-be-layout-theme`），先合後端或先合本分支都可以。如果後端分支之後又改了，要先同步。本機 profile 只記「首次說明看過了」和方案 B 的開關。
- NOT_VERIFIED：貼進真實公眾號後台的效果，包括四套主題、`<span leaf="">`、全形標點、佔位框和暗色模式，由使用者親測。
- NOT_VERIFIED：「複製圖 n」寫入的 PNG 能否在後台直接貼成圖片；方案 B 的 data URL 會不會被後台保留。
- NOT_VERIFIED：公眾號正文上限 20,000 字。
- NOT_VERIFIED：公式與圖表 PNG 的解析度和大小是否合乎後台限制。
- e2e 的服務未回應狀態，是由主程序送出 `event-status: reconnecting` 模擬的，沒有真的關掉服務。
- 主題化的公眾號正文沒有「跟隨」高亮：其他平台和原本的區塊高亮不變，這一頁改為顯示轉換器的輸出。
- AI 加工照核准放到第二批，這次沒做；所以也沒有「網路離線只停 AI 加工」的提示。
