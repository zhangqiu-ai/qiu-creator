# QC-198 交付：四個平台一律用平台自己的圖標（PlatformIcon）

## Plan

1. 盤點所有指認小紅書、微信公眾號、抖音、微信視頻號的地方。
2. 新增共用套件 `@qiu-creator/platform-icons`：`<PlatformIcon platform size status? label? />`，Simple Icons 16.39.0（CC0）字形，視頻號暫代。
3. 逐處換上；完成狀態用圖標右下角的點（綠點＋勾、橙點＋驚嘆號）加原有文字。
4. DESIGN.md 規則、`docs/dependencies.md`、單元測試、e2e、前後對照圖、gate。

## 來源與授權

- Simple Icons **16.39.0**，CC0 1.0；`xiaohongshu`、`wechat`、`tiktok` 三個 SVG，2026-12-04 使用者同意、只下載這三個，來自 `cdn.jsdelivr.net/npm/simple-icons@16.39.0/icons/<slug>.svg`，原檔收進 `packages/platform-icons/src/svg/`，執行時不抓網路。版本和 QC-197 原型（`docs/evidence/qc197/qc197.md` 第 11 節）相同，SHA-256 也相同；單元測試會比對檔案雜湊與 `glyphs.ts` 的路徑。
- 抖音：用 TikTok 字形，黑底加青／紅錯開的音符（抖音配色）。
- **視頻號：沒有開源圖標，目前是暫代（公眾號字形放在視頻號橘底，`data-stand-in`）。使用者的官方圖標還沒收到。** 換上時只改 `packages/platform-icons/src/channels.ts` 一個檔案，並在 `docs/dependencies.md` 補官方來源與使用條件。**NOT_VERIFIED。**
- 授權、版本、替代方案記在 `docs/dependencies.md`「平台圖標（QC-198）」。

## 盤點（每一處的處理）

| # | 地方 | 檔案 | 處理 |
| --- | --- | --- | --- |
| 1 | 適配／發布的平台分頁（v2 橫跨工作區） | `PreviewPanel.tsx`、`adapt-v2.css` | 圖標＋名字＋「n/4 已填」；原本的 ✓／! 改成圖標右下角的狀態點，文字照舊 |
| 2 | 平台分頁（v1 預覽面板、v2 編輯器小分頁） | `PreviewPanel.tsx` | 圖標＋名字（14）；原有的超出、衝突、未填標記照舊 |
| 3 | 適配的狀態列：現在這個平台與其他三個 | `WorkFrameV2.tsx` | 每個平台圖標＋名字＋狀態＋狀態點 |
| 4 | 發布的狀態列「公眾號：1 項建議 · 0 項阻塞」 | `WorkFrameV2.tsx` | 圖標（狀態點）＋原文字 |
| 5 | 發布檢查標題右側的平台名 | `PublishCheck.tsx` | 圖標＋名字 |
| 6 | 預覽畫面右上角「模擬」標示 | `preview/PreviewStage.tsx`、`PlatformPreview.tsx`（共用套件） | 單獨的圖標，`role=img`、`aria-label`＝平台名，旁邊仍是「模擬」 |
| 7 | 同步到其他平台：來源、每個目標、逐項比較的標題 | `SyncDialog.tsx` | 圖標＋名字（勾選列的 `aria-label` 不變） |
| 8 | 套用到其他平台的對話框與結果列 | `ApplyDialog.tsx` | 圖標＋名字 |
| 9 | 封面候選的平台篩選（AI 圖片） | `publish/CoverCard.tsx` | 圖標＋名字 |
| 10 | 素材庫的 AI 平台篩選選項與已選晶片 | `AssetFilters.tsx` | 選項圖標＋名字；晶片的圖示換成該平台圖標 |
| 11 | 素材檢視的 AI 來源「平台」欄 | `AssetViewer.tsx` | 圖標＋名字 |
| 12 | 圖片與影片作品的「小紅書 9/18 張」晶片 | `ImagePostEditor.tsx`、`VideoWorkEditor.tsx` | 圖標＋原文字 |
| 13 | 影片作品封面裁切預覽的說明 | `VideoWorkEditor.tsx` | 圖標＋名字＋比例 |
| 14 | 發布一覽的平台列 | `PublishGlance.tsx` | 圖標（狀態點）取代原本的狀態圖示，文字照舊 |
| 15 | 作品卡的草稿標記 | `draft/DraftChip.tsx` | 公眾號圖標取代原本的箭頭；失敗版帶橙色驚嘆號點；字樣與 QC-195 的收縮規則不變 |
| 16 | 草稿箱：沒有連接公眾號的引導與設定頁標題、帳號列的「公眾號」標籤 | `draft/DraftEntry.tsx`、`draft/PublishSettings.tsx` | 圖標＋文字 |
| — | 句子裡的平台名（錯誤訊息、傳送步驟說明、公眾號排版的說明文字、`workV2.adaptState` 這類整句、toast） | `packages/i18n` | **不適用**：整句文字不拆開插圖標；同一畫面的標題或分頁已有圖標 |
| — | 素材搜尋命中的 AI 來源摘要「gpt-image-2 · 封面 · 小紅書」 | `AssetsPage.tsx` | **不適用**：是帶高亮的搜尋片段文字 |
| — | 預覽衝突橫幅「小紅書的標題被改了」 | `PreviewPanel.tsx` | **不適用**：整句警示，旁邊的分頁有圖標 |
| — | 手機模擬畫面「裡面」的平台介面 | `PhoneScreens.tsx`、`templates.ts` | **不適用**：模擬畫面不放平台官方標誌（DESIGN.md 原則，已改寫成只限畫面內） |
| — | 設定頁的帳號、轉送服務、匯入任務、歷史、平台規則、MCP／Agent 給的平台名 | `SettingsPage`、`ImportsPage`、`HistoryPanel` | 這些畫面目前沒有指認平台的元件（只有公眾號草稿設定，已在 #16）；Agent 傳來的是平台 id，經 `platformName` 顯示的地方都已涵蓋 |

## 無障礙與狀態

- 旁邊有名字時圖標是裝飾（`aria-hidden`），不重複朗讀；單獨出現時（預覽角標）給 `label`＝平台名，`role=img`＋`aria-label`。
- 完成狀態：圖標右下角的點（綠點＋白勾／橙點＋白色驚嘆號，淺深色各一組色）；文字（「全部已填」「3/4 已填」）一直都在，色弱也分得出形狀。參考庫 `/Users/feature/code/qiuge-design` 提交 `02d0377`，關鍵字 `brand icon`、`platform`、`logo`、`tab`、`status badge`：QC-197 原型已核准這個做法（圖塊加狀態點），沒有更合適的新卡片。
- 未知平台 id：灰色圓角方塊加白點，不拋錯。

## 測試

- 單元（`packages/platform-icons`）7 個：四個平台都畫得出來且顏色各異；名字旁是裝飾、單獨時有 `aria-label`；未知平台的備援；狀態點只在要求時出現且勾與驚嘆號不同；只有視頻號是暫代；字形路徑與 SVG 檔相同；三個 SVG 雜湊不變。
- e2e `platform-icons.spec.ts`（淺色、深色各一輪，假轉送服務與假公眾號 API）：作品卡草稿標記的公眾號圖標；適配四個分頁各有自己的圖標與狀態點；適配狀態列四個平台各出現一次；同步對話框的來源與目標；發布的分頁、發布檢查標題、發布狀態列、預覽角標（`role=img` 與每個平台的 `aria-label`）。
- 回歸：`adapt-v2`（抓到並修好同步對話框逐項比較標題的 `aria-label`）、`publish-data`、`wechat-draft`、`work-v2`、`library-draft-chip`、`library-draft-overlap`（QC-195）normal 與 motion 皆綠。

## 前後對照

`docs/evidence/qc198-shots/{light,dark}-{1-draft-chip,2-adapt-tabs,3-adapt-status,4-sync-dialog,5-publish}.webp`，左 before（QC-198 之前的 main）、右 after。

## NOT_VERIFIED

- 視頻號官方圖標（暫代，見上）。
- 抖音圖標以 TikTok 字形加抖音配色，是否合用待使用者看過。
- 12px 在 1x 螢幕的辨識度只在 2x 截圖上看過。
- 打包版 App、iPad（第二期）。

## Gate 摘要


最終 `pnpm gate`（第 4 次，worktree 根目錄，exit 0，全綠）：

- typecheck ok（23 s）；lint ok（45 s）；format ok（17 s）
- unit：1853 passed / 0 failed / 1853 total，13 個套件
- e2e normal：238 passed / 0 failed / 0 flaky / 11 skipped / 249 total
- e2e motion：238 passed / 0 failed / 0 flaky / 11 skipped / 249 total（與 normal 總數相同）
- e2e v1：175 passed / 0 failed / 0 flaky / 10 skipped / 185 total
- 負載：開始 15.32（typecheck），e2e 開跑 10.92，結束 11.71；全程 1296 s。

### 前三次 gate 的失敗（都與圖標無關）

| 次 | 結果 | 負載 | 失敗項目 | 單跑結果 |
| --- | --- | --- | --- | --- |
| 1 | e2e motion 1 failed（normal 238／v1 175 皆綠） | 峰值 26（單元測試步驟）；e2e 開跑 5.8 | `asset-viewer.spec.ts:81` 逾時 30 s | 重跑 normal＋motion 都通過；QC-192 的 gate 也曾在高負載下失敗過同一支 |
| 2 | e2e normal 1 failed（motion 238／v1 175 綠） | e2e 開跑 2.9，結束 7.9 | `prompts-page.spec.ts:91` 的「搜尋：命中的字標出來」：清空搜尋框後，列表還停在「口吻」的篩選 | `--repeat-each 8` 40/40 通過 |
| 3 | e2e normal 1 failed（同上，同一步驟） | e2e 開跑 8.8，結束 10.3 | 同上 | 另在 3 workers＋10 個 CPU 吃滿程式下再跑 30 次全過 |

- 這個改動沒有碰 Prompt 頁（`PromptsPage.tsx` 的搜尋框是同步的受控輸入，沒有計時器），也沒有 `.pi` 之類會撞名的 CSS（已搜尋）。`prompts-page` 在單跑共 70 次全過；只在整套 gate 裡偶發，第 1、4 次 gate 都過。我判斷是既有的偶發問題，**不是本次改動造成**，沒有改它；只是沒有證據排除，列為 NOT_VERIFIED，建議開張任務查。

## 合併 QC-196 後的重跑（2026-12-04，rebase 到 5cf3400a）

- 衝突：`WorkFrameV2.tsx` 的 `StatusBar`。兩邊都保留：左邊是各平台的圖標（`.v2-status__left`），右邊是儲存狀態含重試、對照（`.v2-status__right`，QC-196）。e2e 新增兩條斷言：適配時右邊有「已儲存」、左邊有四個平台圖標；發布時右邊有「已儲存」。
- 補拍：`docs/evidence/qc198-shots/{light,dark}-3-adapt-status`、`-5-publish`（及其餘三組，全部換成合併後的版本）；圖標在左、「已儲存」在右。對照圖的 before 是 QC-196 與 QC-198 之前的 main。
- 最終 `pnpm gate`（第 7 次，exit 0，全綠，開跑負載 4.1）：
  - typecheck ok（25 s）；lint ok（42 s）；format ok（18 s）
  - unit：1853 passed / 0 failed / 1853 total，13 個套件
  - e2e normal：241 passed / 0 failed / 0 flaky / 11 skipped / 252 total
  - e2e motion：241 passed / 0 failed / 0 flaky / 11 skipped / 252 total（與 normal 總數相同）
  - e2e v1：175 passed / 0 failed / 0 flaky / 10 skipped / 185 total
  - 負載：e2e 開跑 9.6，結束 8.5；全程 1265 s。
- 這次之前的兩次 gate 各失敗一支，都和本次改動無關，單跑都通過：第 5 次 normal `prompts-page.spec.ts:91`（e2e 開跑負載 2.6；QC-135 已記為偶發），第 6 次 motion `data-protection.spec.ts:114`（30 s 逾時，e2e 開跑負載 14；單跑 normal＋motion 各 25/25 通過）。
