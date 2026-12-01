# QC-167 交付：Esc 之後選取工具列又冒出來

## Plan

1. 用探針量動效模式下 Esc 之後 `.ftb` 的時間線，分清是產品還是測試。
2. 修根因，不動斷言、逾時、重試。
3. 補持久測試（v1、v2），修前必紅、修後連跑全綠。
4. `pnpm gate`。

## 根因（產品時序問題）

`pnpm gate` 動效模式下 `selection-toolbar.spec.ts:167`（QC-140）偶爾卡在 `selectAt()` 開頭的
`expect(.ftb).toHaveCount(0)`。測專的 trace 已被覆寫，改用探針（`MutationObserver` 加 `selectionchange` 計時）：

```
  2 ms  keydown Escape（在工具列按鈕上）
 13 ms  selectionchange        ← backToText() 還原選取
126 ms  .ftb 0 個（退場動畫結束）
217 ms  .ftb 1 個              ← 200 ms 的 TOOLBAR_DELAY_MS 後 show() 又叫出來
```

`backToText()` 先 `hide()`，再把選取範圍放回去；放回去會觸發 `selectionchange`，工具列沒有「這段選取已被
Esc 收掉」的記號，就在延遲後重新出現。一般模式沒有退場動畫，中間有空檔，`toHaveCount(0)` 看得到；動效模式
退場動畫把空檔壓成約 90 ms，輪詢偶爾錯過，負載低時也會發生。這不是測試少等一步，是 Esc 沒有真正收掉工具列。

## 修正

`apps/mac/src/renderer/SelectionToolbar.tsx` `backToText()`：還原選取之後，把當時的選取記進 `used`
（`run()` 本來就這麼做），同一段選取不再顯示工具列，選取一改變就照常顯示。記號要在還原之後取：按 Esc 當下
DOM 選取可能是空的（Prompt 清單關掉後），先取會對不上（第一版就因此沒效，探針抓到）。

## 測試

- 新增 `e2e/specs/selection-toolbar.spec.ts`「在工具列裡按 Esc…（QC-167，v1／v2）」：⌘J 進工具列、Esc、
  確認 0 個，等過 600 ms 仍是 0，選取還在，新選取仍能叫出工具列。v2 用 `switchToV2()`。
- 修前（還原修正）：動效模式 6/6 失敗，都在等待後的 0 個檢查。
- 修後：`selection-toolbar.spec.ts` 整檔動效 `--repeat-each=5` 40/40 通過；一般模式 `--repeat-each=3` 24/24。

## 範圍外

無。

## 設計參考庫

純行為修正（鍵盤收起），無介面變更；已查，無適用。

## gate 結果

```
gate:   ok   typecheck    134 s  load 9.82 → 24.59
gate:   ok   lint         194 s  load 9.82 → 16.05
gate:   ok   e2e build      9 s  load 9.82 → 11.18
gate:   ok   unit          50 s  load 6.71 → 11.10  1818 passed / 0 failed / 1818 total, 12 packages
gate:   ok   e2e          916 s  load 11.10 → 11.06
        normal: 178 passed, 0 failed, 0 flaky, 10 skipped, 188 total
        motion: 179 passed, 0 failed, 0 flaky, 9 skipped, 188 total
gate:   1859 s in all
```
