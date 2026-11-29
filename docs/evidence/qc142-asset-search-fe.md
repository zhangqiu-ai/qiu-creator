# QC-142（前端）素材庫搜尋第一層：驗收記錄

- 日期：2026-11-29
- 分支：`qc142-search`，worktree `/Users/feature/code/qiu-creator-qc142-fe`，從 origin/main `698377a` 開出（後端已在 main，合併點 8304917）。之後合併了後端補件 `3488a87` 和 origin/main `273908a`（補件已在 main），合併本分支不會帶入 main 以外的程式碼。只提交、未推送。
- 原型：PT-20261129-005，使用者「照推薦核准」，畫布第 50 版的 6 張「v20」畫板，截圖在 `docs/evidence/qc142-prototype/`；帳本讀了 `approval`、`adjustmentsFromBrief`、`decisions`、`boards`、`notVerified`。
- 資料：
  - e2e 一律用臨時 `CREATORHUB_HOME`，圖中文字用 e2e 夾具裡假的辨識器，不呼叫 Vision。
  - 沒有任何網路請求，沒有碰 `~/CreatorHub`、7420 或已安裝的服務。

## Plan

1. 純函式 `asset-search.ts`：
   - 篩選膠囊 → 查詢參數：`ai_generated`、`referenced`、`created_from`／`taken_from`，有搜尋時加上 `sort`；
   - 命中片段切段標記；
   - 組頭列出的命中欄位。
2. 素材庫頁：
   - 搜尋時改成「符合」結果組：兩排、顯示全部、排序選單；每張卡加一行命中原因；
   - 沒有結果的狀態；
   - 「索引中」說明；
   - ⌘F 和 Esc。
3. 第二排：
   - 類型分段右邊放三個篩選膠囊（UI SDK Menu），生效時變藍、顯示值、可用 × 清掉；
   - 最右邊放索引狀態，點開是彈出層（UI SDK Popover），看各層進度、重建索引。
4. 素材資訊（⌘I）：在網格右邊打開，不離開結果，用和檢視器同一張資訊卡。資訊卡加上：
   - 拍攝資訊（EXIF：拍攝時間、相機，位置一律不讀）；
   - AI 提示詞的「複製提示詞」；
   - 命中字的標記。
5. 三語文案、DESIGN.md、單元測試、e2e（加假辨識器和帶 EXIF 的 JPEG 夾具），最後是截圖和這份記錄。

## 範圍與做法

| 項目 | 做法 | 檔案 |
| --- | --- | --- |
| 搜尋框 | 提示可以搜名稱、標籤、提示詞、圖中文字；⌘F 聚焦，Esc 清空。結果不含回收站。 | `AssetsPage.tsx` |
| 符合 | 「符合 · N 個 · 標籤、圖中文字…」：列出命中最多的 5 個欄位。<br>依相關度排序，可在選單切成「最新」。<br>先顯示 12 個（兩排），再「顯示全部 N 個」；超過已讀取的數量時，沿用「載入更多」。<br>搜尋時不再依資料夾分組，←→、空白鍵預覽和檢視器都照相關度的順序。 | `AssetsPage.tsx`（`SearchResults`） |
| 命中原因 | 每張卡一行：欄位圖示與名稱、命中處前後的片段，命中字用服務端給的 `highlights` 標記，和 `mark.hit` 同一個樣式。<br>有多個原因時顯示 +n，滑過可以看全部。網格的欄數不變。<br>命中 AI 生成資訊（`ai_meta`）時，服務端的片段是索引用的原文，所以改用 `ai_source` 組成「模型 · 用途 · 平台」，再在前端標記命中字（後端建議的做法）。 | `MatchLine`、`asset-search.ts`（`snippetParts`、`MATCH_FIELD`） |
| 篩選膠囊 | 三個膠囊：<br>- AI 生成：不限、全部 AI 生成；<br>- 時間：今天、最近 7 天、最近 30 天、今年，可切「依匯入時間／依拍攝時間（EXIF）」；<br>- 更多篩選：被作品引用；選「未引用」就直接切到上方的範圍分段，不另設控制項，照原型帳本的調整。<br>生效的膠囊變藍並顯示值（例如「時間 · 最近 7 天」），× 只清掉那一個。 | `AssetFilters.tsx`（`AssetFilterChips`） |
| 沒有結果 | 「沒有找到「…」」，加上說明；提供「清除 N 個篩選」（類型、範圍也算在內）和「在回收站找」（同一組字切到回收站）。 | `AssetsPage.tsx` |
| 索引狀態 | 第二排最右邊：「索引中 · 還有 N 個」帶轉圈，或「索引完成」。<br>點開可以看：<br>- 名稱等文字和圖中文字兩層進度；<br>- 這台 Mac 沒有辨識器時的說明；<br>- 「還沒建好的素材仍可用名稱找到」；<br>- 上次重建時間；<br>- 「重建索引…」（先確認）。<br>工作中每 4 秒讀一次，素材有變動時也會重讀。 | `AssetFilters.tsx`（`IndexStatus`、`useSearchIndex`） |
| 索引未完成 | 搜尋時如果還有素材沒建好索引，結果上方一行說明：它們只能用名稱找到，建好後會自動補上。 | `SearchResults` |
| 素材資訊 | ⌘I 在網格右邊打開，結果留在原處；開著時點卡片就換成那個素材，⌘I 或 Esc 關閉。<br>用和檢視器同一張資訊卡（`InfoCard`）：名稱、標籤、替代文字、備註可以改，帶 revision，衝突照舊處理。<br>新增：<br>- 拍攝資訊（EXIF 拍攝時間、相機；位置寫「不讀取、不顯示（GPS 一律略過）」）；<br>- AI 生成資訊的「複製提示詞」；<br>- 相機、提示詞裡的命中字也標出來。 | `AssetsPage.tsx`（`InfoAside`）、`AssetViewer.tsx`（`CaptureInfo`、`CopyButton`） |
| 三語 | `assets` 文案區新增搜尋、篩選、索引、拍攝資訊、素材資訊的文案；搜尋框提示改寫。 | `packages/i18n/src/catalog/assets.ts` |
| e2e 夾具 | 桌面夾具加上可設定的假辨識器 `ocrText`（依檔名回文字）。`services/mac-server/test/fixtures.ts` 加上帶 EXIF（拍攝時間、相機、GPS）的 JPEG 產生器 `exifPhotoBytes`，只用在測試。 | `e2e/fixtures/desktop.ts`、`services/mac-server/test/fixtures.ts` |

互動行為都用 UI SDK：篩選膠囊和排序是 Menu（MenuRadioGroup、MenuItem），索引狀態是 Popover。沒有做 agent-ready。

既有 e2e 的更新：`ai-images-library`（QC-139）原本的「AI 生成」是切換按鈕，現在改成膠囊選單，測試改為選「全部 AI 生成」，再檢查膠囊上的值。沒有放寬斷言。

## 補上的後端缺口（3488a87）

動工時一次問過後端。後端補完第 1–5 項後，本分支合併進來並接上：

- **資訊欄的「圖中文字」**：讀單筆素材的 `ocr_text`／`ocr_status`。
  - 唯讀顯示，命中字會標出來，可以「複製文字」。
  - 「重新辨識」走 `recognizeText`：先顯示「辨識中…」，收到 `asset.updated` 再讀回結果。
  - 沒有辨識器、辨識失敗、沒有文字各有一句說明；錯誤文案用服務端的錯誤碼。
- **「AI 生成」細篩**：選單分成模型、用途、平台三組，一次只選一個，膠囊上顯示所選的值。
- **「更多篩選」**：有圖中文字、有備註、有標籤三個勾選項（UI SDK MenuCheckboxItem），可以和引用一起用。
- **數量**：每個選項旁的數字來自 `facets`，依目前的搜尋和其他篩選計算，不套用自己這一組。

## 這一層沒做的

- 時間篩選的「自訂範圍…」：只有固定的四個範圍。
- 「用這個提示詞再生成…」：要跳到 AI 圖片面板並帶入提示詞，沒做，只有「複製提示詞」。
- 右鍵選單「素材資訊」：目前從 ⌘I 打開（網格原本就沒有右鍵選單），檢視器裡照舊按 I。
- QC-143：「語意相近」、找相似、語意模型下載與設定。
- QC-145：「複製圖片」由 qc-bugfix 接上。

## 設計參考庫

- 參考庫 commit：`c8e0f02`（動工前重新查過，從 11-29 起沒有新卡片，和原型當時相同）。
- 關鍵詞與標籤沿用原型帳本：`搜尋`、`search`、`篩選`、`標籤`、`索引`；`search`、`data-display`、`feedback`。
- 採用的卡片（原型帳本的 7 張，這一層用到的部分）：
  - `/Users/feature/code/qiuge-design/cases/noax-peek-search-style-directions/case.md`：結果組標數量。描述畫面搜尋屬 QC-143。
  - `/Users/feature/code/qiuge-design/cases/kubai-lumno-search-input/case.md`：拼音、首字母和全形半形，由服務端索引處理；命中字照樣標記。
  - `/Users/feature/code/qiuge-design/cases/app-icon-shelf-detail-color-index/case.md`：資訊開在網格右邊，不離開結果。
  - `/Users/feature/code/qiuge-design/cases/kubai-999-017-waiting-states/case.md`：索引進度只用真實的數字。
  - `/Users/feature/code/qiuge-design/cases/kubai-999-022-empty-states/case.md`：沒有結果時給出口（清除篩選、在回收站找）。
  - `/Users/feature/code/qiuge-design/cases/kubai-999-020-choice-controls/case.md`：範圍和類型維持分段；多值篩選收進膠囊選單，值顯示在膠囊上。
  - `/Users/feature/code/qiuge-design/cases/eagle-visual-preference-evidence-loop/case.md`：找相似和相似度屬 QC-143，這一層沒用到。

## 驗證

在 commit `07972cc` 上執行。之後只合併了 origin/main 的 `.tasks` 兩個檔案（`f899137`），沒有程式碼變動。全套 e2e 照 role-sessions 規則：開跑時負載低於 15，並持有 `qc-fullsuite.lock`。

| 項目 | 結果 | 負載 |
| --- | --- | --- |
| `pnpm typecheck` | passed（全部套件加 `e2e/tsconfig.json`） | 約 8 |
| `pnpm lint`（根目錄 `eslint .`，含 `e2e/`） | passed，0 個問題 | 約 8 |
| `pnpm test`（12 個套件，一次一個） | 1651 passed／0 failed／1651 total | 8.3 → 7.8 |
| 全套 e2e 一般模式（`pnpm test:e2e`） | 106 passed／0 failed／10 skipped／116 total，5.8 分鐘 | 開跑 7.8，結束 4.4 |
| 全套 e2e `QC_E2E_MOTION=on` | 107 passed／0 failed／9 skipped／116 total，7.7 分鐘 | 開跑 4.4，結束 6.1 |

- skipped 是既有的、依模式跳過的測試。
- 單元測試的輸出裡有一行「text recognition failed … Vision failed」，那是後端測試故意製造的辨識失敗紀錄，不是失敗。
- **新增的單元測試**：`apps/mac/test/asset-search.test.ts` 5 個，涵蓋：
  - 時間範圍，以本機日期計算；
  - 篩選轉成查詢參數（含 AI 模型、用途、平台、有圖中文字等；排序只在搜尋時帶）；
  - 篩選計數；
  - AI 選單的值和篩選互相轉換；
  - 命中片段切段（標記重疊或超出範圍時不重複、不越界）；
  - 命中欄位統計。
- **新增的 e2e**：`e2e/specs/asset-search.spec.ts` 1 個，涵蓋：
  - ⌘F、標籤和圖中文字的命中原因與標記；
  - 兩排與顯示全部；
  - 時間膠囊、AI 生成膠囊、沒有結果與「清除 2 個篩選」、× 只清一個；
  - 有圖中文字和它的數量；
  - 排序；
  - 在回收站找；
  - 索引彈出層；
  - ⌘I 資訊欄：EXIF 與位置不讀、改備註、點別的結果就換、圖中文字與重新辨識；
  - Esc 清空、三語、深色。
- **更新的 e2e**：`ai-images-library.spec.ts`（QC-139）加了：
  - 「全部 AI 生成」膠囊；
  - 依模型篩選和它的數量；
  - 搜模型名稱時，命中原因顯示「模型 · 封面 · 小紅書」。

## 截圖（`docs/evidence/qc142-shots/`）

| 檔案 | 內容 |
| --- | --- |
| `qc142-01-results.png` | 「符合 · 2 個 · 標籤、圖中文字」，每張卡的命中原因 |
| `qc142-02-none.png` | 沒有結果：清除 2 個篩選、在回收站找；膠囊顯示值 |
| `qc142-03-index.png` | 索引狀態彈出層 |
| `qc142-04-info.png` | 素材資訊（⌘I）：拍攝資訊、位置不讀，結果留在左邊 |
| `qc142-04b-ocr.png` | 素材資訊的圖中文字：命中標記、複製文字、重新辨識之後的新結果 |
| `qc142-05-en.png`、`qc142-05-zh-Hans.png`、`qc142-05-dark.png` | 英文、簡中、深色 |

## NOT_VERIFIED

- 真實的 macOS Vision 圖中文字辨識：e2e 用假的辨識器，後端已有實機測試。
- 大量素材時，打字後多久更新結果：原型的 150ms 是目標值，前端沒有量測。
- 上面「這一層沒做的」都沒有做，也沒有驗證。
