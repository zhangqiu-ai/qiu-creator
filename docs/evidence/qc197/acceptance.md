# QC-197 驗收記錄：階段扇形（變體 A）與作品分頁只在編輯時顯示

- 規格：[qc197.md](qc197.md)、原型 `docs/design/prototype/qc197/stage-fan.html`、原型帳本 PT-20261204-001。
- 設計參考庫：qiuge-design `6e474ab` 重查（`navigation`、`content-editing`、`feedback`、`visual`；關鍵字：扇形、radial、階段、分頁、tab overflow）。02d0377 之後的新卡片都不適用，沿用 qc197.md 已引用的卡片。
- 環境：臨時 `CREATORHUB_HOME`、隱藏視窗、合成資料（三篇作品），`QC_SHELL=v2`、`QC_E2E_MOTION=on`。

## 怎麼重做

```sh
QC_SHELL=v2 QC_E2E_MOTION=on pnpm exec playwright test --config=e2e/baseline/playwright.config.ts qc197-shots
QC_SHELL=v2 QC_E2E_MOTION=on pnpm exec playwright test --config=e2e/baseline/playwright.config.ts qc197-record
```

## App 截圖（`app/`，1440×820 或 760×820，和原型同名）

| 檔名 | 內容 |
| --- | --- |
| 01／02 | 創作，收合／展開 |
| 03／04 | 適配，收合／展開 |
| 05／06 | 發布，收合／展開 |
| 07 | 適配，左欄原稿捲到底 |
| 07b-760-適配-發布資料-捲到底 | 窄於 860：發布資料是主欄，捲到底時最後一張卡片在收合扇形上方（底部留白 88、`scroll-padding-bottom` 72） |
| 08／08b | 760、圖示列，展開／收合 |
| 09-…-0／60／120／200／400ms | 從作品庫回到作品頁，分頁從按鈕展開（頂部 120px；截圖本身要花幾十 ms，檔名是目標時間） |
| 10／11 | 深色，收合／展開（適配） |
| 12／12b | 作品庫：頂列只剩「已開 3 個作品 ⌄」，以及它的選單 |
| 14 | 760 展開：紅底虛線是命中區（`.v2-fan__hit` 的 clip-path） |
| 15 | Tab 進來後按 →：焦點環在「適配」，選中仍是創作 |
| 17／17b | toast：760 往右讓開扇形；1440 照常置中 |
| 18b | 圖示列＋右側面板 |
| 18c | 斜線選單 |
| 18d | 拖檔案進正文，扇形淡到 35% |
| 20／20b | 減少透明度（CDP 模擬 `prefers-reduced-transparency: reduce`），展開／收合：不透明、沒有模糊 |
| 21 | 減少動態效果，展開 |

## 原型對 App 並排（`compare-app/`，左原型、右 App）

逐張看過，差異：

1. **作品內容不同**：原型的正文是手寫範例，App 用合成資料；字數、標題重複、捲動位置不同。不影響扇形。
2. **側欄內容**：App 側欄多了快捷鍵提示、回收站、項目區（QC-191 以後的實際側欄），原型是簡化版。扇形位置照主欄左緣，兩邊一致（208 時 App 量到 x = 208.86，Resizable 百分比四捨五入）。
3. **適配的平台列與狀態列**：App 平台列還沒有品牌圖標（QC-198 `packages/platform-icons` 未合併，見下）；原型有。
4. **深色玻璃**：App 收合時透出後面正文的模糊字形，原型背後剛好是空白。材質數值相同。
5. **18c 斜線選單**：1440 時選單開在正文欄，碰不到扇形；「選單畫在扇形之上」由 `stage-fan-v2.spec.ts`（「＋」的新建作品選單打開時懸停不展開，且選單在上層）驗證。
6. **toast 文案**：原型用「已恢復到 14:02 的版本」，App 用關閉分頁的「已關閉「未命名」」；位置與讓位規則一致（左緣距收合扇形右緣 ≥ 12）。
7. **原型的 18a（側欄隱藏、扇形貼視窗左緣）不適用**：v2 左側欄只有展開和圖示列，沒有隱藏狀態。
8. **變體 B（13、13b）、慢動作（16、fan-slow）**：沒實作 B；慢動作是原型專用，App 沒有。

## 錄影（`video/`）

- `app-fan-normal.mp4`：一般速度。
- `app-fan-reduced.mp4`：減少動態效果。

內容依序：滑入展開 → 點適配 → 移出收合 → 鍵盤（聚焦、→、Enter、←←、Enter、Esc）→ ⌥⌘1 → 中途打斷（移入、移出一半、再移回）→ 到作品庫（分頁收進按鈕、打開選單）→ ⌘1 回來（分頁展開）。錄法同 QC-191：CDP screencast 逐格存檔，ffmpeg 依時間戳組成 mp4。

## backdrop-filter 量測（`app/backdrop.json`）

扇形反覆展開／收合，各量 240 幀（`QC_E2E_MOTION=on`，隱藏視窗）：

| | 中位數 | p95 | 最長 | > 20ms |
| --- | --- | --- | --- | --- |
| 模糊 `blur(18px) saturate(180%)` | 16.7 | 18.5 | 18.7 | 0 |
| 不模糊（減少透明度） | 16.7 | 18.5 | 18.6 | 0 |

量不出模糊的成本。不模糊的退路有兩個：減少透明度（不透明、`--fan-blur: none`），以及 `data-motion='lite'`（Mac 過熱時，92%／88% 半透明、不模糊）。隱藏視窗的合成可能和前景不同，前景與 Retina 的數字是 NOT_VERIFIED。

## 既有 spec 的改動（都沒有放寬）

| spec | 改了什麼 | 為什麼 |
| --- | --- | --- |
| `stage-pill-v2` → `stage-fan-v2`（`git mv`） | QC-191 的作品列、⌥⌘0／⌃⌘、提示三步原樣保留，另加檢查：頂列沒有 radiogroup、沒有 `.v2-pill`。其餘步驟換成扇形的新驗收（含適配窄於 860 的發布資料底部留白） | 藥丸拿掉了，換成扇形 |
| `layout-matrix-v2` `setMode` | 按 ⌥⌘ 之後，先等扇形 `data-open` 出現再消失，才 `settle` | ⌥⌘ 會讓扇形展開 900ms，這是計時器，`settle()` 看不到；不等的話版面檢查會在扇形展開時量到。總監指定這樣做 |
| `motion-v2` | 換階段改成 `openFan`＋`pickStage`；「選中背景用 transform 滑動」改成「扇形底盤用 transform 長大」 | 同一條規則（只動 transform／opacity），換了元件 |
| `shell-v2` 分頁步驟 | 「右界在中線左 46」改成「右界 = 頂列右緣 − 12」；新增「＋」一定在列上；760 時「⌄」不再含新建作品，改點「＋」開新建作品選單 | QC-197 拿掉中間的藥丸和「＋」收進選單（qc197.md §8） |
| `shell-v2` 頂列步驟 | 「分頁在每一頁都看得到、從別頁點分頁回去」改成「別頁分頁隱藏、只有『已開 N 個作品』，從它的選單回到作品，回來後分頁出現、按鈕消失」；⌘N 那步的 `before` 在素材庫數，改成連隱藏的分頁一起數（並要求 > 0） | QC-197 的核心改動：分頁只在作品頁 |
| `library-actions` | 「在新分頁開啟」後，v2 改成打開「已開 N 個作品」選單，確認有「冬至食譜」，Esc 關掉；作品庫仍在前面 | 同上 |
| `palette-v2` | 「新建文章」前的分頁數在設定頁數，改成連隱藏的一起數；之後照樣要求看得到的分頁 +1 | 同上 |
| `rail-top-bar-v2` | 從作品庫回作品頁改按 ⌘1，並確認頂列回到 `data-editor` | 同上；⌘1–9 在任何頁都能用 |
| `states-v2` | 從設定回作品改走「已開 N 個作品」選單 | 同上 |
| `window-chrome` | 作品庫（沒開作品）頂列可點的控制項 4 → 3；素材檢視 6 → 4（v2）；作品庫改驗「＋」隱藏，「＋」的 no-drag 移到作品頁那步驗 | 「＋」與分頁只在作品頁（qc197.md：分頁收起時「＋ 跟著淡出」），別頁多一顆「已開 N 個作品」。v1 的數字不變 |
| `fixtures/side.ts` | `stagePill` 換成 `stageFan`、`openFan`、`pickStage`；`showStage` 走扇形 | 同上 |
| `v1-lane.json` | `v2Only` 的檔名改成 `stage-fan-v2.spec.ts`，原因寫明 | 同上 |
| 刪除 `e2e/baseline/qc191-shots`、`qc191-record` | 用的是已拿掉的 `stagePill`；QC-191 的截圖和錄影已經提交在 `docs/evidence/qc191/` | 證據產生器，不是測試 |

## PlatformIcon

QC-198 的 `packages/platform-icons` 還沒合併到 `main`，照指示不在 QC-197 複製一份。平台列、預覽角標、發布檢查、狀態列的品牌圖標：**NOT_VERIFIED／待 QC-198 合併後補**。

## NOT_VERIFIED

- VoiceOver 實際朗讀（radiogroup「工作階段」、手動啟用、「已開 N 個作品」）。
- 真正打開 macOS「減少透明度」（只用 CDP 模擬）。
- 中文輸入法候選窗靠近扇形時的位置。
- Retina／前景視窗的 backdrop-filter 幀時間。
- PlatformIcon（見上）。
