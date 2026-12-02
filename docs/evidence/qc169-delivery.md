# QC-169 交付：editor-v2.spec.ts:66 動效模式下素材磁磚位置對不上

## Plan

1. 重現（`QC_E2E_MOTION=on --repeat-each`），分清是測試量太早還是產品版面跳動。
2. 從根因修好，不放寬斷言、不加長逾時、不加重試。
3. 動效模式連跑至少 20 次；`pnpm gate`。

## 根因（產品版面跳動，v1、v2 都有）

失敗是 `top(i)` 在磁磚剛出現的前約 100–150 ms 量到的位置（y=609），之後才變成 y=226。
逐 frame 記錄（`requestAnimationFrame`）抽屜與同層元素：

```
d=517,383  grid 605+258   ← 抽屜只有半高
d=134,766  grid 222+641   ← 約 150 ms 後跳成整高
```

383 + 383 = 766：切到「素材」分頁時，UI SDK `Tabs` 讓離開的分頁面板留在頁面裡直到退場動畫結束
（`data-ending-style`、`inert`），兩個 `.side__pane`（都是 `flex: 1`）在 `.side__body` 裡各分一半高度，
離開的收掉後，新的才跳成整高。那一下是真實的版面跳動，人也看得到（所有切檢查器分頁的地方，動效開時）。
不是測試少等：把等待加長只會讓它更常藏起來。

## 修正

`apps/mac/src/renderer/editor-side.css`：`.side__body` 設 `position: relative`；離開中的分頁
`.side__pane[data-ending-style]` 脫離版面（`position: absolute; inset: 0; pointer-events: none`），
淡出時疊在原處，新分頁一開始就是整高。只動這個檔案，沒有碰 v2 專屬檔案。

## 測試

- `e2e/specs/editor-v2.spec.ts`「素材」步驟：切到素材分頁前開始逐 frame 記錄抽屜的 y 與高度 800 ms，
  之後斷言整段記錄只有一種值（抽屜從第一個 frame 起就不動、不變高）。原本的磁磚位置斷言不動。
- 無修正（還原 CSS）：動效模式 `--repeat-each=6`：4 失敗（新斷言抓到跳動）。
- 修正後：動效模式 `--repeat-each=24 --workers=3`：24/24 通過。

## gate 結果

```
gate:   ok   typecheck     26 s
gate:   ok   lint          57 s
gate:   ok   e2e build      3 s
gate:   ok   unit          58 s  1820 passed / 0 failed / 1820 total, 12 packages
gate:   ok   e2e         1109 s
        normal: 187 passed, 0 failed, 0 flaky, 10 skipped, 197 total
        v2:      41 passed, 0 failed, 0 flaky, 29 skipped,  70 total
        motion: 188 passed, 0 failed, 0 flaky,  9 skipped, 197 total
gate:   1225 s in all
```

gate 在本機暫存了測試專員 578c4e7 的 `QC_E2E_UI_SDK_DEV=on`（沒有提交）下跑，`[ui-sdk]` 警告 0 則。

## 範圍外

v1 的「歷史」等其他檢查器分頁共用同一個修正，沒有另外逐一量測（NOT_VERIFIED：只量了素材分頁的前後）。

## 設計參考庫

只改切分頁時舊面板的版面歸屬，視覺目標不變；已查，無適用。
