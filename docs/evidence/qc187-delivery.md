# QC-187 交付：v2 頁面焦點、對話框下的側欄把手、雙擊重設

## Plan

1. 找出所有不經過側欄的換頁入口，補上換頁後的標題焦點。
2. v2 側欄把手在對話框、全螢幕時比照 v1（QC-130）不可見、不可聚焦。
3. v2 側欄把手雙擊回預設寬度，`aria-valuetext` 讀出寬度。
4. 每項加 e2e；`pnpm gate`。

## 1. 換頁焦點（`App.tsx`）

側欄換頁後 `focusPageTitle()` 會把焦點放到新頁的 `h1`；從頁面裡或編輯頁換頁的入口只呼叫 `setRoute`／`go`，沒有這一步，
焦點留在已經不在的按鈕（落到 BODY）。新增 `goFrom(route)`（`setRoute` 加 `focusPageTitle()`），把所有這類入口改成走它：

| 入口 | 去哪 |
| --- | --- |
| 作品庫：Agent 提案、匯入任務、項目的素材 | proposals、imports、assets（項目） |
| 素材庫頁首：匯入任務、設定 | imports、settings |
| 素材庫：回到項目 | 項目頁（`openScope` 後補 `focusPageTitle`） |
| AI 工作台：AI 服務、素材庫、Prompt 庫 | settings(ai)、assets、prompts |
| Prompt 頁：AI 服務 | settings(ai) |
| 匯入任務頁：Agent 設定 | settings(agents) |
| 編輯頁：AI 服務、Prompt、Agent 活動 | settings(ai)、prompts、settings(agents) |
| 搜尋面板（⌘K）：項目、Prompt、設定 | 項目頁、prompts、settings（`page` 本來就有） |

沒有加的：會打開素材檢視的入口（`focusAssetId`、`startAt`，檢視自己處理焦點）、上一頁／下一頁的歷史導覽（不是入口）。

## 2. 側欄把手在對話框、全螢幕下（`styles.css`）

QC-130 的規則 `:root:has([aria-modal='true']) :is(.sb__handle, .side__resize)`（與 `:fullscreen` 版本）只涵蓋 v1 的把手；
v2 的 `.v2-frame__handle` 仍在、仍可聚焦。兩條選擇器各加 `.v2-frame__handle`（`visibility: hidden`：看不到、滑不到、聚焦不到，
Tab 也不會落上去，對話框關閉淡出後自動回來，和 v1 同一個機制）。只改 `styles.css` 這兩條選擇器，沒碰 `frame-v2.css`。
v2 外框其他可聚焦元件（側欄項目、頂列按鈕）本來就被對話框的焦點陷阱擋住，e2e 以 Tab 走 12 次確認沒有落在把手上。

## 3. 雙擊重設寬度（`ShellV2.tsx`）

`ResizableHandle` 加 `onDoubleClick`：寬度回 `V2_SIDEBAR_DEFAULT`（208）並存起來（收成圖示列時不動）。把手原本只有
`aria-valuenow`（占視窗的百分比，例如 19），沒有 `aria-valuetext`，所以補了 `aria-valuetext="208 px"`（目前像素寬）。

## 測試

新增 `e2e/specs/frame-a11y-v2.spec.ts`（v2 專用，三條）：

1. 素材庫頁首「匯入任務」、AI 工作台「Prompt 庫」之後，焦點在新頁的 `h1`。
2. 項目設定對話框打開：把手 `visibility: hidden`、聚焦不到、Tab 12 次沒落在它上；關閉後回來。
3. ←×4 加寬後 `aria-valuetext` 有數字；雙擊後寬度回 208，重新載入後仍是 208。

修前（還原三個產品檔）三條都紅；修後都過。合入 main 後，測試專員改過的 `page-focus`、`overlay-layers`、`sidebar`
等 spec 在 v2 lane 也都過（known 5）。

## gate 結果

合併前（0f61878）：

```
gate:   ok   typecheck     23 s
gate:   ok   lint          65 s
gate:   ok   format        16 s
gate:   ok   e2e build      2 s
gate:   ok   unit          54 s  1842 passed / 0 failed / 1842 total, 12 packages
gate:   ok   e2e         1220 s
        normal: 245 passed, 0 failed, 0 flaky, 10 skipped, 255 total
        v2:     123 passed, 0 failed, 0 flaky, 29 skipped, 152 total
        motion: 246 passed, 0 failed, 0 flaky,  9 skipped, 255 total
gate:   2634 s in all
```

合入 origin/main（a3c8f2a）之後沒有重跑全套：`node e2e/run.mjs --mode v2` 150 passed / 0 failed / 29 skipped / 179 total
（known 5）；一般模式 `page-focus`、`overlay-layers`、`sidebar`、`frame-a11y-v2` 8/8。

## NOT_VERIFIED

- 全螢幕（視頻、大圖）下 v2 把手的隱藏：規則是同一條選擇器，e2e 沒有跑（只跑對話框）。
- 沒有逐一用鍵盤＋讀屏驗證每個換頁入口（e2e 只覆蓋素材庫→匯入任務、AI 工作台→Prompt 庫）。

## 設計參考庫

只修焦點與可及性行為，不改視覺；已查，無適用。
