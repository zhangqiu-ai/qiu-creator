# QC-138（前端）「發布資料」面板：驗收記錄

- 日期：2026-11-29
- 分支：`qc138-publish-data`，worktree `/Users/feature/code/qiu-creator-qc138-fe`，從 origin/main `aa03e26` 開出（已含後端 6359afc），之後合併了 origin/main `43edf3d`（含標題方向補件 7d9702d），只提交、未推送。
- 原型：PT-20261129-003，使用者「照推薦核准」，畫布第 47 版的 6 張「v18 · 發布資料」畫板，截圖在 `docs/evidence/qc138-prototype/`；帳本讀了 `boards`、`adjustmentsFromBrief`、`approval`。
- 資料：
  - 測試和 e2e 一律用臨時 `CREATORHUB_HOME`，文字 AI 用假的 Claude／GPT，圖片用假的 New API。
  - 沒有任何真實的第三方請求，沒有碰 `~/CreatorHub`、7420 或已安裝的服務。

## Plan

1. **資料層**
   - `OverrideSession` 加上摘要（`summary`）。
   - 新增：
     - `publish/publish-model.ts`：完成度、超限、找出某欄最後一次 AI 寫入、套用到其他平台的預覽列、項目常用標籤；
     - `publish/extract-session.ts`：從正文提取、停止、單欄撤銷與重做、全部撤銷；
     - `publish/suggest-session.ts`：標題候選、摘要和標籤的淡色建議，取代 `preview-titles.ts`。
2. **畫面**
   - 「發布編輯」改名「發布資料」：這一頁不顯示手機，換成卡片，手機只負責「刷到時」「正文」。
   - 「AI 從正文提取」放在畫面分頁右側，原本的縮放位置。
   - 四張卡片：標題、摘要／描述、標籤、封面，加上底部的小「刷到時」。
   - 封面用 UI SDK ImageCropper 畫裁切框，有四個來源分頁。
   - 「套用到其他平台」確認單。
   - 平台分頁顯示完成度。
3. **移除舊的手機發表頁**：見下方「舊發表頁的處理」。
4. **三語文案、DESIGN.md、測試**：單元測試、新 e2e，並更新既有 e2e。最後是截圖和這份記錄。

## 範圍與做法

### 分頁

「發布編輯」改名「發布資料」，拿掉手機外框；「刷到時」「正文」照舊在手機裡。

- 在發布資料時，原本縮放的位置換成「AI 從正文提取」，快捷鍵 ⌥⌘E。
- 刷到時、正文點標題、封面或標籤，會跳回發布資料並聚焦那一欄。

檔案：`preview/PreviewStage.tsx`、`phone-model.ts`（`PHONE_SCREENS`）

### 平台切換的完成度

全部填好顯示 ✓；有缺項顯示「n/總數」加琥珀點；超出上限換成紅點。

- 超出上限仍算已填。
- 小紅書沒有摘要，所以只算 3 項。

檔案：`PreviewPanel.tsx`、`publish-model.ts`（`completionOf`）

### AI 從正文提取

- 第一次會先說明送出正文（字數）和圖片縮圖，以及用哪個模型；可勾「之後不再說明」。
- 一欄一欄出現：「排隊中」→「寫入中…」→「AI 填入 · 撤銷」，封面寫「AI 挑選」；可以停止。
- 結束後顯示一行說明：「剛剛 AI 填入 n 欄。標籤沒動，因為你改過。封面還沒有……」，旁邊有「全部撤銷」（revert 到 `before_revision`）。
- 單欄撤銷之後顯示「已撤銷 · 重做」。
- 從歷史也找得到要撤銷的那次 AI 寫入：`aiWriteOf`，往回找最新改過這一欄、且來源是 `ai` 的 revision。
- 跳過的欄位（`user_edited`）會另外請 AI 給淡色建議，不覆蓋。

檔案：`publish/extract-session.ts`、`PublishData.tsx`

### 部分失敗

已填的保留。頂部說明哪幾欄沒有產生，提供「重試這 n 欄」（`fields` 只帶失敗的欄）；失敗那張卡片也有「重試」。

檔案：同上

### 標題卡

- 字數條，超限變紅，只提示不擋。
- 「跟隨原稿｜自訂」用 UI SDK RadioGroup；一改字就切成自訂。
- 「AI 候選標題」三條，用 UI SDK Listbox，點一下換上，換上的那條從列表消失。
- 方向小標籤「更口語／帶數字／提問式／換一批」只重做候選，不動輸入框；方向參數用後端補件 7d9702d 的 `direction`，已併入本分支。
- 視頻作品的 Gemini 標題建議也一起列出。

檔案：`PublishData.tsx`（`TitleCard`）、`suggest-session.ts`

### 摘要／描述卡

- 公眾號叫「摘要」，有 120（參考）和「留空時自動擷取」的說明；抖音、視頻號叫「描述」；小紅書沒有這張卡。
- 不跟隨原稿。
- 「重新提煉」：沒改過的直接提取；使用者改過的只給 AI 建議和「用這個」。

檔案：`SummaryCard`

### 標籤卡

- 已選的標籤塊可刪；↩ 或逗號加入，⌫ 刪最後一個。
- AI 建議用淡色虛線；「『項目名』項目常用」取自這件作品第一個項目裡其他作品的標籤。
- 數量依平台顯示「n / 上限」，或「n 個 · 無上限」。

檔案：`TagsCard`、`publish-model.ts`（`frequentTags`）

### 封面卡

- 裁切框用 UI SDK ImageCropper：拖曳移動、拖右下角縮放、方向鍵移動，標籤是中文。框存成 0–1 的比例，原圖不裁。
- 公眾號另有 1:1 框（`crop_square`）。
- 來源分頁（UI SDK Tabs）：
  - 正文圖片：貼圖作品是「貼圖」，點一張就排到第一；視頻作品是「影片畫格」，8 格，點一格當封面；
  - AI 生成：「這件作品生成過的封面」依平台、比例篩選（沿用 QC-139）；「生成新的…」先估價，生成後顯示「n 張已存進素材庫」；
  - 上傳；
  - 素材庫。
- 正文沒有圖片時，提示改用上傳或 AI 生成。
- 貼圖作品另外顯示圖片張數「n / 上限 張」，超過變紅。

檔案：`publish/CoverCard.tsx`

### 套用到其他平台

每張卡都有。確認單逐平台列出調整後的值與理由，預覽用 contracts 的 `adaptToPlatform`，和服務端同一個函式。

- 放得下的預先勾選（UI SDK Checkbox）；放不下的不能勾，並標紅。
- 目標平台使用者改過的欄位，會另外提醒「套用會取代它」。
- 封面：小縮圖上畫出新的裁切框；裁到邊緣的會註明。
- 送出前先存好來源平台還沒存的修改。
- 結果逐平台顯示，各自可撤銷（revert 到該平台的 `before_revision`）；`revision_conflict` 只標那個平台，並提供「重試」。

檔案：`publish/ApplyDialog.tsx`

### 刷到時縮圖

底部只看標題和封面搭不搭，附「點開『刷到時』分頁看完整模擬」。

檔案：`PublishData.tsx`

### 各種狀態

- AI 未設定：按鈕停用，說明加「前往 設定 › AI 服務」。三個編輯頁都把 `onOpenSettings` 傳進預覽。
- 正文為空（扣掉標題之後）：按鈕停用並說明。
- 離線（事件連線中斷）：AI 相關按鈕停用並說明，其餘照常。
- 409：原本是手機裡的面板，改成預覽上方的提示列，選「保留我的」或「使用對方的」。

檔案：`PreviewPanel.tsx`（`ConflictBanner`）

### 三語

新增 `publish` 文案區，三種語言都有；「發布編輯」在三語都改成「發布資料」。

檔案：`packages/i18n/src/catalog/publish.ts`、`previewPanel.ts`

互動行為都用 UI SDK：Tabs、RadioGroup、Listbox、Checkbox、ImageCropper，以及既有的 Dialog。沒有做 agent-ready。

`.seg` 原本只替 `aria-pressed` 畫選中狀態，用在 UI SDK Radio（`aria-checked`）的分段控制完全看不出選了哪個，QC-139 的張數選擇也是這樣。這次在 `styles.css` 一起補上，屬於同一個根因。

## 舊發表頁的處理（評估後移除）

- **`PublishScreen`**：舊的手機發表頁。新面板接手後，它只會在「發布資料」分頁出現，也就不會再被看到，所以移除，連同它專用的 `TitleField`、`ImageStrip`、`OwnRows`、`BodyMini`、`TagRow` 等元件。
- **`preview/image-strip.ts`**：舊發表頁的圖片拖曳排序，已沒有其他地方用，移除。貼圖作品要換封面，改成在封面卡點一張圖，它就排到第一。
- **`preview-titles.ts`、手機裡的 `TitleSheet`、`CoverSheet`、`Sheet`、`ConflictSheet`、`pv-undo` 復原列**：都移除。
  - 標題候選移到標題卡。
  - 選封面移到封面卡。
  - 409 改成提示列。
  - 改回原值改用「跟隨原稿」或欄位撤銷。
- **`phone.css`**：發表頁專用的 51 個 class 共 79 條規則一併移除，用 postcss 確認只刪不增。
- **`phone`、`previewPanel` 文案區**：發表頁專用的 28 個鍵，三語都移除。
- **既有 e2e 的更新**（沒有放寬斷言，只把位置換到新畫面）：
  - `editor-preview`：
    - 標題自訂、跟隨原稿；
    - 標籤；
    - AI 候選標題：換上之後，用「跟隨原稿」改回，取代舊的復原列；
    - 封面從正文圖片選；
    - 刷到時點標題跳回並聚焦；
    - 409 提示列；
    - 三語分頁名。
  - `video-work`：發布資料的標題自訂；手機在這一頁改為隱藏。
  - `image-post`：「10 / 9」改在封面卡檢查。
  - `ai-images-library`（QC-139）：在封面卡的 AI 生成分頁生成；重開作品後回看並換上。
  - `e2e/fixtures/side.ts`：側邊欄分頁只認 `.side__tab`，因為封面卡也有一個名稱以「AI」開頭的分頁。

## 設計參考庫

- 參考庫 commit：`c8e0f02`（動工前重新查過，和原型當時相同，沒有新卡片）。
- 關鍵詞：`裁切`、`crop`、`撤銷`、`Undo`、`完成度`、`摘要`、`標籤輸入`、`AI 填入`；標籤 `content-editing`、`ai-chat`、`data-display`、`feedback`。
- 採用的卡片沿用原型帳本：
  - `/Users/feature/code/qiuge-design/cases/wechat-cover-multiple-crop-safe-area/case.md`：公眾號 2.35:1 和 1:1 兩個框，各自調整。
  - `/Users/feature/code/qiuge-design/cases/kubai-ai-writing-panel/case.md`：候選就放在標題輸入框下方，點一下換上。
  - `/Users/feature/code/qiuge-design/cases/siri-contextual-card-editing/case.md`：第一次說明送出了什麼；每欄撤銷，頂部全部撤銷。
  - `/Users/feature/code/qiuge-design/cases/palmier-agent-editable-timeline/case.md`：AI 直接寫進欄位，逐欄出現，可以停止。
  - `/Users/feature/code/qiuge-design/cases/kubai-999-017-waiting-states/case.md`：還沒輪到的欄位標「排隊中」；失敗的欄位就地重試。
  - `/Users/feature/code/qiuge-design/cases/kubai-999-020-choice-controls/case.md`：平台和跟隨原稿用分段控制；標籤用可刪的塊。
  - `/Users/feature/code/qiuge-design/cases/one-click-post-source-destination-transfer/case.md`：平台切換上顯示完成度。
  - `/Users/feature/code/qiuge-design/cases/maitian-cross-platform-dashboard-calendar/case.md`：四個平台用同一套卡片順序。

## 和原型的差異

- **封面 AI 生成分頁裡的回收站項目**：原型標「回收站 · 可還原」，這裡沒有列，只列使用中的封面。回收站的封面在素材庫還原（QC-139）。
- **提取時逐字出現的游標動畫**：沒有做；欄位寫入後直接顯示整段。

## 驗證

全部在 commit `8807fef`（含 origin/main 合併）上執行；全套 e2e 照 role-sessions 規則：開跑時負載低於 15，並持有 `qc-fullsuite.lock`。

| 項目 | 結果 | 負載 |
| --- | --- | --- |
| `pnpm typecheck` | passed（全部套件加 `e2e/tsconfig.json`） | 約 7 |
| `pnpm lint`（根目錄 `eslint .`，含 `e2e/`） | passed，0 個問題 | 約 7 |
| `pnpm test`（12 個套件，一次一個） | 1619 passed／0 failed／1619 total | 9.9 → 22.9 |
| 全套 e2e 一般模式（`pnpm test:e2e`） | 98 passed／0 failed／10 skipped／108 total，6.8 分鐘 | 開跑 12.9，結束 11.2 |
| 全套 e2e `QC_E2E_MOTION=on` | 99 passed／0 failed／9 skipped／108 total，8.5 分鐘 | 開跑約 7，結束 9.8 |

- skipped 是既有的、依模式跳過的測試。
- 同一個 commit 的前一輪，`pnpm test` 和一般模式 e2e 各有 1 個偶發失敗，都和本分支無關：
  - mac-server `card-images` 的 ffmpeg 抽影格逾時；
  - Prompt 頁「搜尋：命中的字標出來」那一步。

  兩個單獨重跑都是 3/3 通過；整輪重跑之後，兩項都 0 failed（上表）。總監已把它們記進 QC-135。
- 再前一輪抓到一個真的問題：英文文案裡留了「公眾號」，被 catalog 測試擋下，已修正（`8c6a49e`）。
- **新增的單元測試**：
  - `apps/mac/test/publish-data.test.ts`，9 個，涵蓋：
    - 完成度、超限；
    - `aiWriteOf`；
    - 套用預覽：超限不勾、標籤只取前 N 個、使用者改過的提醒、封面重裁和裁到邊緣；
    - 項目常用；
    - 裁切框移動、縮放；
    - ExtractSession 接真的服務：填入、單欄撤銷、重做、全部撤銷（基準過期時回衝突）、手改跳過、部分失敗重試、從歷史撤銷、AI 未設定。
  - `preview-ai.test.ts`：SuggestSession 的候選和方向參數。
- **新增的 e2e**：`e2e/specs/publish-data.spec.ts` 4 個測試，涵蓋：
  - 卡片與完成度；
  - 第一次的說明；
  - 逐欄提取、單欄撤銷與重做、全部撤銷；
  - 手改不覆蓋和建議；
  - ⌥⌘E；
  - 套用標題（超限不勾、逐平台撤銷）、套用封面；
  - 裁切框方向鍵；
  - 部分失敗重試；
  - AI 未設定、正文為空；
  - 三語、深色；
  - 貼圖和視頻的封面。

## 截圖（`docs/evidence/qc138-shots/`）

由 `QC138_SHOTS=<目錄>` 執行 `e2e/specs/publish-data.spec.ts` 產生，全部是假 AI。

| 檔案 | 內容 |
| --- | --- |
| `qc138-01-cards.png` | 公眾號：四張卡片、完成度、跟隨原稿 |
| `qc138-02-intro.png` | 第一次用 AI 從正文提取的說明 |
| `qc138-03-running.png` | 提取中：停止，排隊中 |
| `qc138-04-filled.png` | 填入後：每欄「AI 填入 · 撤銷」、封面「AI 挑選」，兩個裁切框，頂部全部撤銷 |
| `qc138-05-undone.png` | 摘要「已撤銷 · 重做」 |
| `qc138-06-kept-yours.png` | 手改過的標籤沒有覆蓋，改給 AI 建議 |
| `qc138-07-apply.png` | 套用標題：小紅書、抖音預先勾選，視頻號超限不勾並標紅 |
| `qc138-08-applied.png` | 套用結果，抖音已撤銷 |
| `qc138-09-crop.png` | 方向鍵移動裁切框 |
| `qc138-09b-apply-cover.png` | 套用封面：各平台重裁後的框 |
| `qc138-10-partial.png` | 部分失敗：摘要沒有產生，重試這 1 欄 |
| `qc138-11-no-ai-empty.png` | AI 未設定、正文為空、封面提示上傳或 AI 生成 |
| `qc138-11-en.png`、`qc138-11-zh-Hans.png`、`qc138-11-dark.png` | 英文、簡中、深色 |
| `qc138-12-image-post.png` | 貼圖：封面＝第一張，換封面＝排到第一 |
| `qc138-13-video.png` | 視頻：影片畫格當封面 |

## NOT_VERIFIED

- 真實的 AI 提取（真的 Claude／GPT／Gemini）和真實的圖片模型：只用假服務驗過。
- 離線狀態：程式依事件連線狀態停用 AI 按鈕並顯示說明，但 e2e 沒有模擬斷線。
- 套用到其他平台遇到某個平台 409 時的「重試」畫面：服務端逐平台處理衝突，由後端測試驗證。前端要在畫面已同步之前搶先送出，才會碰到，e2e 不容易穩定重現，所以沒有驗。
- 公眾號摘要上限 120 和「留空時自動擷取正文開頭」，以及抖音、視頻號描述上限 1000：都是 contracts 的參考值（後端標了 NOT_VERIFIED）。
- 套用封面時「裁到邊緣」只用中心偏移判斷，沒有主體偵測（原型的 NOT_VERIFIED 項）。
