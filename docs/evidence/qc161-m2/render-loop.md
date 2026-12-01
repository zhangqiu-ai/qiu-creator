## 修正：v2 開發版啟動後無限重繪（QC-161）

分支 `fix/qc161-v2-render-loop`，從 origin/main 7823d5f。

### 根因

- **問題程式**：`apps/mac/src/renderer/publish/CoverCard.tsx` 的 `useImageSize`。
  - 圖片載入後，每次渲染都回傳一個新的 `{ width, height }` 物件。
  - `CropBox` 用它算 `fromFractions`（`useMemo([size, crop, ratio])`），再用 `useEffect([fromFractions])` 呼叫 `setPx`。
  - 結果是：新物件 → memo 重算 → effect 設新狀態 → 重新渲染 → 又是新物件……永遠不停。
- **何時觸發**：「發布資料」的封面卡片顯示裁切框時（作品有封面圖），從 QC-138 起就有。
- **為什麼 v2 一啟動就迴圈**（推論，沒有真實資料可以驗證）：
  - v2 的適配模式一直顯示發布資料。
  - 預覽元件在創作模式也一直掛著，只是看不到。v1 留下的預覽偏好如果停在「發布資料」，在看不見的地方也會渲染裁切框。
  - 所以使用者恢復的分頁只要有封面圖，啟動就會迴圈，不需要任何操作。
- **為什麼測試一直是綠的**：
  - e2e 跑的是正式版建置。React 正式版對 effect 造成的迴圈不印任何訊息，只會空轉。
  - 「Maximum update depth exceeded」只有開發版會印。
- **修正**：`useImageSize` 在圖片沒變時回傳同一個物件。全倉庫用同樣的 regex 掃過「effect 只做 set(依賴)」的寫法，只有這一處。

### 重現（只用臨時資料）

1. 只用使用者實況的分頁狀態冷啟動 v2，沒有重現：
   - 臨時 profile 寫入 4 個分頁（貼圖、視頻、兩篇文章），停在文章，簡體、淺色，1280×820；
   - 用的是開發模式建置。
2. 換成真正的 `pnpm dev`，也沒有重現：
   - 臨時 `CREATORHUB_HOME`、埠 7431、隱藏視窗；
   - 加上 seedStress、平台版本、Agent 提案與 Agent 直接寫入。
3. 在開發模式建置下跑 v2 版面矩陣，**重現了**：
   - 三支編輯頁測試各有 500 多則警告。
   - 攔截 `console.error` 取堆疊，指到 `CropBox`。
   - 迴圈出現在適配、發布模式；第一次出現在 760 寬、側欄收起、發布快覽抽屜開著的時候。
4. 修正後，同一套矩陣（開發模式建置）是 6／6 通過，0 則警告。

### v1 是否受影響（總監追問）

- **受影響。** 這是 v1 已安裝正式版本來就有的問題，不是 v2 才有。
  - 實測方式：暫時還原修正，用正式版建置加臨時資料，只跑 v1。
  - 結果：發布資料的封面裁切框一出現，一秒內就超過 600 次 React commit；大約 4 秒內觸發 3 次。
- **影響範圍**（推論）：正式版在作品有封面圖、預覽停在「發布資料」時，會一直空轉、吃 CPU，畫面看不出異常。修好後需要發版，才能修到正式版。
- **v1 的 e2e 防護**：新 spec 的第一步就是 v1 的這個情境（貼圖、預覽停在發布資料），修正前失敗、修正後通過。下面的 commit 計數器也套在所有 v1 spec 上。

### 迴圈期間有沒有大量請求或寫入

- **寫入：沒有。**
  - e2e 在迴圈發生前後比對每個作品的修訂數，以及每個平台版本的 revision，完全相同。
  - 修正前這一步就是通過的。
  - 原因：裁切框只有使用者拖曳結束才寫入；載入圖片時的 `image-load` 本來就被忽略。
- **請求：看起來沒有。**
  - 迴圈只重繪 `CropBox` 這個子樹（它自己的狀態），不會讓上層重新取資料。
  - 圖片網址不變。
  - NOT_VERIFIED：沒有逐一計算迴圈期間的 GET 次數（包含圖片快取命中）。

### 持久的防護

- **`e2e/fixtures/desktop.ts`：所有 spec、兩種外框都適用。**
  - console 或未捕捉的錯誤出現「Maximum update depth exceeded」，就算失敗。
  - 正式版 React 不印這句，所以 fixture 在 App 腳本執行前，先裝一個 React DevTools hook 的替身，數每秒 commit 次數：
    - 一秒內超過 600 次，就印出同樣的字，交給上面的規則判定失敗；
    - 正常打字、拖曳、動畫大約每幀一次，實測全套 e2e 兩種模式都沒有誤報。
  - 第一個視窗如果比 init script 早開始載入，fixture 會在 spec 開始前重新載入一次，並確認計數器已經裝好。重新啟動（relaunch）的視窗也一樣。
- **`e2e/specs/shell-v2-from-v1.spec.ts`（新）：v2 從 v1 用過的狀態啟動。**
  1. v1：開文章、視頻、貼圖三個分頁，預覽停在發布資料，看到裁切框。
  2. 切到 v2，冷啟動，恢復同樣的分頁。
  3. 依序切到適配、發布、創作模式，再縮到 760×640 的窄視窗。
  4. 最後確認服務端沒有多出任何修訂。
  - 這支在 `QC_SHELL=v2` 下會略過：它必須從 v1 開始。
- apps/mac 的單元測試是 node 環境，沒有元件渲染工具。加 jsdom 和 testing-library 等於新增依賴，所以沒有加，防護放在 e2e。

### 測試結果

在修正後的工作樹上跑，持全套鎖、低負載（load 2.4–3.2，單元測試開始時一度到 8.6）：

| 項目 | 結果 |
| --- | --- |
| `pnpm typecheck` | passed |
| `pnpm lint`（`eslint .`，含 `e2e/`） | passed |
| `pnpm test` | 1774 passed／0 failed |
| v1 全套 e2e，一般模式 | 138 passed／0 failed／16 skipped |
| v1 全套 e2e，`QC_E2E_MOTION=on` | 139 passed／0 failed／15 skipped |
| `QC_SHELL=v2` layout-matrix-v2，一般模式 | 6／6 passed |
| `QC_SHELL=v2` layout-matrix-v2，動效模式 | 6／6 passed |
| 開發模式建置：v2 矩陣 | 6／6 passed，0 則警告 |
| 開發模式建置：v1 的 shell-v2-from-v1、editor-preview、ai-images-library | 4／4 passed，0 則警告 |

- 開發模式建置那輪，我把 shell-v2-from-v1 也放進 `QC_SHELL=v2` 一起跑，它在第一步（必須是 v1）失敗。程式沒改，只是讓它在 v2 執行時略過；之後重跑：預設模式 1 passed、`QC_SHELL=v2` 1 skipped。

### 收尾

- 為了重現而開的臨時服務（埠 7431）、開發版 App（Vite 5180、CDP 9339）都已經關掉，埠已釋放，臨時資料目錄已刪。
- 為了比對狀態差異，看過使用者開發版 profile（`~/Library/Application Support/@qiu-creator/mac`）的這些部分：
  - localStorage 的鍵名；
  - preferences.json 的主題、語言，以及分頁的種類與編輯模式。
  - 沒有讀作品標題、內容、ID 或其他值，也沒有碰 `~/CreatorHub`。
