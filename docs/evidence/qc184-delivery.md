# QC-184 交付：v2 浮動層的邊界對比不足

## Plan

1. 列出 v2 所有浮動層，淺色與深色逐一量邊界對比（WCAG 1.4.11，≥ 3:1，QC-140）。
2. 邊框用 `--ui-border-control`，壓在最小範圍，不碰前端（QC-180、QC-182）正在改的 `ui.css`／`frame-v2.css`。
3. 加對比檢查（e2e）；`selection-toolbar` 那一則從 known 拿掉；附淺色／深色並排圖；`pnpm gate`。

## 浮動層清單與修前的量測

e2e 把每個浮動層打開，量它自己的邊框（或填色）對它邊緣外那一格的底色（`elementsFromPoint`）。修前：

| 浮動層 | 修前（邊框 對 底） | 修後 | 說明 |
| --- | --- | --- | --- |
| 選取工具列 | 淺 1.26／深 1.33 | 淺 3.33／深 3.27 | 白（深色時暗）底、`--ui-border-subtle` 邊框 |
| 「問 AI」清單 | 淺 1.26／深 1.33 | 淺 3.33／深 3.27 | 同上 |
| 工作區選單 | 淺 1.15／深 1.27 | 淺 3.05／深 3.11 | `.pop`，底是側欄 panel 色，所以略低但 ≥ 3 |
| 分頁的右鍵選單 | 淺 1.26／深 1.33 | 淺 3.33／深 3.27 | `.ctx-menu`（也是 `.pop`） |
| 下拉選單（標題來源） | 淺 1.26／深 1.33 | 淺 3.33／深 3.27 | UI SDK Select 的 `.pop` |
| 提示（toast） | 填色 淺 15.45／深 14.27 | 不變 | 文字色的反相實心底，靠填色分界，不加邊框 |

沒有列入量測：
- tooltip（`.tip`）同樣是反相實心底，沒有另外量；
- 對話框（`.dialog`）疊在變暗的遮罩上，沒量；
- 「全域搜尋面板」目前 main 上還是「全部作品頁的搜尋欄」，不是浮動層（前端 QC-180／177 在改），沒碰；
- 頁首搜尋框等常駐元件不動（QC-180 的「靜止時安靜」）。

根因：這些浮動層的邊框讀 `--qc-line`，在 v2 下被映到 `--ui-border-subtle`（分隔線用的 1.2～1.3:1 淡灰），它們不是分隔線，是要把浮動層和後面的頁面分開。

## 修正（最小範圍）

- 新增 `apps/mac/src/renderer/overlay-v2.css`（整檔都是新的，8 行規則）：
  ```css
  :root[data-shell='v2'] { --ui-border-overlay: var(--ui-border-control); }
  :root[data-shell='v2'] :is(.pop, .ctx-menu, .ftb:has(.ftb2), .ftb2__pop) {
    border-color: var(--ui-border-overlay);
  }
  ```
- `apps/mac/src/renderer/main.tsx`：1 行，`import './overlay-v2.css';`（接在 `import './pages-v2.css';` 之後）。
- **沒有動 `ui.css`、`frame-v2.css`、`editor-v2.css` 或 `styles.css` 的任何一行**，所以和前端 QC-182（加動效到 `ui.css`）不會衝突；
  合併時只有 `main.tsx` 的 import 清單可能多一行衝突。
- 陰影保留；`border-subtle` 仍是分隔線的 token。

## 測試

- 新增 `e2e/specs/overlay-contrast-v2.spec.ts`：6 個浮動層 × 淺色／深色，共 12 條，每條斷言「邊框對底，或填色對底，至少 3:1」。
  修前（拿掉 `overlay-v2.css` 的 import）：10 條紅、2 條（toast，靠填色）過；修後 12 條全過。
- `e2e/specs/selection-toolbar.spec.ts`「工具列和頁面分得開：淺色與深色（QC-140）」改成看實際殼：v1 量填色對頁面、
  v2 量邊框對頁面（且邊框要存在）；字對底仍 ≥ 4.5；v2 沒有的 `.tchip` 只在存在時才量。
- `e2e/v2-lane.json`：拿掉這一則（known 42 → 41）；同檔另 5 則「問 AI」改版的結構差異仍在 known。
- 並排圖：`docs/evidence/qc184-shots/qc184-<浮動層>.webp`，每個一張，上排修前、下排修後，左淺右深（lossless）。

## gate 結果

第一次 gate：lint 一個錯（我的新 spec 有 `async` 沒 `await`，已修），另外一般模式的 prompts-page、動效模式的 image-copy
各失敗一次，兩支單獨連跑 30/30、18/18，是負載造成。重跑：

```
gate:   ok   typecheck    185 s
gate:   ok   lint         267 s
gate:   ok   format       106 s
gate:   ok   e2e build      0 s
gate:   ok   unit          87 s  1842 passed / 0 failed / 1842 total, 12 packages
gate:   ok   e2e         3172 s
        normal: 231 passed, 0 failed, 0 flaky, 10 skipped, 241 total
        v2:     112 passed, 0 failed, 0 flaky, 29 skipped, 141 total（known 41）
        motion: 232 passed, 0 failed, 0 flaky,  9 skipped, 241 total
gate:   4638 s in all
```

## 設計參考庫

重新查過（qiuge-design `e60c1a6`）：關鍵字「浮層、彈出、popover、border」、標籤 `visual`。命中卡片
`kubai-999-010-liquid-glass`（concept，未經上線驗證，原文也沒有對比度數據）：只講透明材質在不同背景會失去邊界，
沒有可借鑑的做法。已查，無適用；以 QC-140／WCAG 1.4.11 和 DESIGN.md 的 token 對比規則為準。
