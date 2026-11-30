# QC-159 e2e 自動版面檢查（多寬度、shell v1／v2）

- 日期：2026-11-30
- 執行：qc-test
- 依據：DESIGN.md「自適應收合」「驗收」、QC-161 M2 計畫（共用筆記 `qc161-m2-plan.md`）。
- 範圍：只改 e2e 的 fixture、spec 和例外清單，沒有改產品程式。全程用臨時資料，Electron 不搶前景（desktop fixture）。

## Plan

1. 檢查器：列出可見的違規元素，附畫上紅框的截圖。
2. 固定資料：塞爆版面的內容，v1 和 v2 共用。
3. 寬度矩陣：側欄、檢查器（右側邊欄）開關，再乘三種語言。
4. 第一輪產出現況違規清單，當作 v1 的基線和例外清單；v2 沒有例外。
5. 接上 v2：等 M2-3 交付後再做。

## 檔案

| 檔案 | 用途 |
| --- | --- |
| `e2e/fixtures/layout.ts` | 檢查器 `checkLayout()`，十條規則（見下）；`settle()` 等版面穩定；`shootViolations()` 截圖並標號 |
| `e2e/fixtures/layout-stress.ts` | 塞爆內容的固定資料 `seedStress()`：超長標題、12 個標籤、超長項目名與分組名、長檔名的圖片與視頻、長描述、長 prompt 名、回收站項目；`setLanguage()` 切換三種語言 |
| `e2e/fixtures/layout-matrix.ts` | 共用的矩陣：寬度 760／1024／1280／1440／1728、`sweep()` 逐寬度逐變體檢查、`verdict()` 判定；`SHELL` 依 `QC_SHELL` 決定 |
| `e2e/specs/layout-matrix.spec.ts` | shell v1 的矩陣：17 個頁面加 3 種編輯頁，三種語言，共 6 條測試。`QC_SHELL=v2` 時跳過 |
| `e2e/layout-exceptions-v1.json` | v1 的例外清單（19 項），每項連到修正任務，只能減少 |
| `e2e/fixtures/desktop.ts` | 把 `QC_SHELL` 傳給 Electron，讓 v2 能在 e2e 打開 |

## 規則

每條都依 DESIGN.md「自適應收合」的禁止結果和最低尺寸：

| 規則 | 抓什麼 | 不算違規 |
| --- | --- | --- |
| overlap | 兩個可見的互動元素重疊，兩個方向都超過 2px | 不同圖層的重疊（抽屜、浮層、浮動列）；刻意疊上去的小元件（卡片上的選取框、分頁的關閉鈕，以絕對定位整個放在對方裡面） |
| page-hscroll | 頁面本身出現橫向捲軸 | |
| hscroll | 一般區塊出現橫向捲動 | 寬表格、grid，以及 `[data-layout-scroll-x]` 標記的區塊 |
| clipped | 互動元素被 overflow hidden 的容器裁掉 | 捲動容器裡被捲走的部分 |
| text-clip | 文字被裁切，卻沒有省略號、line-clamp 或提示（`data-tip`、`title`、`aria-label`） | |
| text-spill | 文字溢出自己的框，超過 4px | |
| lone-wrap | 換行後最後一行只剩一個互動元素，或只剩「＋」「、」這類標點 | |
| input-short | 單行輸入框低於 32px | 無框的輸入框放在有框的容器裡時，量容器的高度 |
| textarea-rows | 多行輸入框顯示不到 3 行 | |
| textarea-scroll | 多行輸入框的內容要在框內捲動才看得到 | |

每項違規都有一個 `key`（規則加上 class 路徑），不受語言和寬度影響，例外清單就用它比對。

## 矩陣（shell v1）

- **頁面**：
  - 作品庫（網格、列表）、項目頁、回收站；
  - 素材庫、匯入任務、AI 工作台、Prompt；
  - 設定的 9 個分類。
- **變體**：側欄展開或收成圖示列。視窗窄到側欄自動變成圖示列時，展開那一組會自動略過。
- **編輯頁**：文章、貼圖、視頻三種。左側欄的開關，再配上右側邊欄的五種狀態：預覽、AI、歷史、素材任一分頁，或收起。頁面沒有的分頁會略過，例如貼圖沒有 AI。
- **寬度與語言**：寬度都用 760、1024、1280、1440、1728，三種語言都跑。

## 第一輪結果（v1 基線）

在 shell v1、一般與 motion 兩種模式下，都找到同一組 19 項（依 page 與 key 去重），全部列入 `e2e/layout-exceptions-v1.json`：

- 18 項連到 QC-161：新外殼會取代這些 v1 畫面。
- 1 項連到 QC-160：MDXEditor 格式工具列的橫向捲軸。

明細與截圖見 `docs/evidence/qc159-layout-round1/`。

暫停前的 README 寫「18 項」，是因為那次只跑完一部分語言。完整跑完後多出「素材索引」按鈕在 1024 也單獨一行，所以是 19 項。

主要的違規：

- 新增標籤「＋」單獨掉到下一行，輸入框只有 24px。
- 標題輸入框 29px。
- 格式工具列、預覽的平台分頁、已開啟作品的分頁列出現橫向捲動。
- 素材庫、匯入任務的「上傳」按鈕單獨一行，「素材索引」按鈕也是。
- 貼圖頁的平台字數 chip 單獨一行。
- Prompt 頁有三個輸入框低於 32px。

沒有違規的頁面：作品庫（網格、列表）、項目頁、回收站、AI 工作台、設定的 9 個分類。這些頁面現在任何違規都會讓測試失敗。

## v2 怎麼接（M2-3 之後）

1. 用 `QC_SHELL=v2` 跑，fixture 會把開關傳給 App；v1 的 spec 會自己跳過。
2. 新增 `e2e/specs/layout-matrix-v2.spec.ts`，用同一套 `seedStress()`、`sweep()`、`verdict(found, name, 'v2')`，只換驅動：
   - 側欄 208 和收成 52 的圖示列；
   - 檢查器開和關；
   - 頁面導覽。
3. v2 沒有例外清單，任何違規都算失敗。

## 怎麼跑

```sh
pnpm --filter @qiu-creator/mac build
npx playwright test --config=e2e/playwright.config.ts e2e/specs/layout-matrix.spec.ts                  # shell v1
QC_E2E_MOTION=on npx playwright test --config=e2e/playwright.config.ts e2e/specs/layout-matrix.spec.ts # 動效模式
QC_LAYOUT_REPORT=<目錄> npx playwright test --config=e2e/playwright.config.ts e2e/specs/layout-matrix.spec.ts  # 另外輸出全部違規（含例外）的 JSON 和截圖
```

這個 spec 也包含在全套 e2e 裡。

## 驗證結果

驗證版本：合併 origin/main 95dbc10 之後的這個分支。

### 根目錄閘門

| 項目 | 結果 |
| --- | --- |
| `pnpm lint`（根目錄 `eslint .`） | exit 0 |
| `pnpm -r typecheck` | exit 0 |
| `tsc -p e2e/tsconfig.json` | exit 0 |
| `pnpm format:check` | exit 1 |

format:check 失敗的只有兩個檔案：`docs/qc161/m0/shots/{1024x768,1440x900}/failures.json`。這兩個檔案是 QC-161 M0 帶進 main 的，origin/main 本身就失敗，不是本任務的改動，所以沒有順手修。

### 單元測試

一次跑一個套件：

| 套件 | 結果 |
| --- | --- |
| mac | 648 passed / 0 failed / 648 total |
| mac-server | 709 passed / 0 failed / 709 total |
| agent-sdk | 60 passed / 0 failed / 60 total |
| api-client | 22 passed / 0 failed / 22 total |
| contracts | 26 passed / 0 failed / 26 total |
| design-tokens | 6 passed / 0 failed / 6 total |
| domain | 58 passed / 0 failed / 58 total |
| i18n | 30 passed / 0 failed / 30 total |
| installer | 44 passed / 0 failed / 44 total |
| markdown-editor-web | 62 passed / 0 failed / 62 total |
| platform-preview | 56 passed / 0 failed / 56 total |
| wechat-relay | 13 passed / 0 failed / 13 total |
| **合計** | **1735 passed / 0 failed / 1735 total** |

### 版面矩陣連跑三輪

| 模式 | 每輪結果 | 每輪耗時 | 負載（1 分鐘） |
| --- | --- | --- | --- |
| 一般 | 6 passed / 0 failed，連續三輪 | 2.3–2.8 分鐘 | 10.4–18.6 |
| motion | 6 passed / 0 failed，連續三輪 | 7.7–8.0 分鐘 | 7.0–14.2 |

一般模式第 2 輪結束時負載是 18.6，那一輪仍然通過。

### 全套 e2e

| 模式 | 結果 | 耗時 | 負載 |
| --- | --- | --- | --- |
| 一般 | 131 passed / 0 failed / 10 skipped | 12.2 分鐘 | 7.0 → 10.0 |
| motion | 132 passed / 0 failed / 9 skipped | 18.9 分鐘 | 10.0 → 7.0 |

版面矩陣讓全套多了 6 條測試：一般模式多約 2.5 分鐘，motion 模式多約 8 分鐘。

### 過程中修掉的穩定性問題（都在 spec，不在產品）

1. 讀側欄按鈕狀態時，可能剛好碰上它重新渲染。改成先讀到它的名稱，再決定要不要點。
2. 視窗窄到側欄自動變成圖示列時，按鈕點了也展開不了。這時那一組變體不存在，就略過，並把記住的設定改回原值。
3. 在窄視窗切換左側欄，可能讓 App 自己收起右側邊欄。現在讀右側邊欄的狀態之前，先等版面穩定。
4. 等動畫結束原本用 `waitForFunction`，在頁面裡 eval，被 App 的 CSP 擋下。改成從 Node 端輪詢。

### 收尾

- 自己開的 Electron 和服務已經關掉。
- e2e 鎖、全倉測試鎖都已釋放。
- 臨時的 `CREATORHUB_HOME` 已經刪除。
