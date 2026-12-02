# QC-171 交付：兩則提示堆疊的測試偶發失敗，與分頁閃動偶爾沒出現

## Plan

1. 分清 image-post.spec.ts:217「兩則提示同時出現時上下堆疊，不重疊」是測試量太早，還是產品進場時真的重疊。
2. 一併查 editor-tabs.spec.ts 的 `tab--flash` 偶爾沒出現。
3. 從根因修，不放寬斷言、不加長逾時、不加重試；`pnpm gate`。

## 一、提示堆疊（測試問題；產品的暫時重疊人看不到）

逐 frame 記錄兩則提示的位置、不透明度與 transform（動效模式）：

- 正常負載：兩則的間距從 17 px 單調縮到 8 px，沒有重疊。
- 用 CDP 的 CPU 節流重現：4 倍時最小間距約 −0.06 px，8 倍時最多重疊約 17 px。**但重疊發生的那幾個
  frame，新那則的不透明度是 0**（`opa=1/0`）；等它看得見時，彈簧已經把間距拉開。
- 原因：新的一則用 `y: 150%` 的彈簧進場，舊的一則用 layout 彈簧往上讓位，兩個彈簧差一個 frame 開始
  （`motion.tsx` 的註解就這麼說）；機器忙時差得更多，位置有短暫重疊，視覺上是看不見的。
  gate 失敗的 0.75 px 就是這種瞬間量到的。

所以不改產品。測試改成量位置前等兩則都靜止（`transform: none`、`opacity: 1`），跟 QC-140 的
`settledRow` 同一種做法。斷言本身（上面那則的底 ≤ 下面那則的頂）原封不動，逾時沒加長。

## 二、分頁閃動（產品問題）

`TabItem` 的 `className` 由狀態算出，flash 卻是 effect 裡用 `classList.add('tab--flash')` 手動加的。
只要這個分頁的 class 之後有任何變化（`tab--unsaved` 存好後消失、`tab--unloaded` 載入完、`tab--menu`
開關），React 就把整個 `className` 重寫成不含 `tab--flash` 的字串：flash 被洗掉，動畫也被截斷。
editor-tabs 那步重新開啟的「甲篇長文」正好有未存的草稿，存好的時機一到就洗掉；test 的 5 秒輪詢就偶爾看不到。
這是人看得到的 bug：動畫跑一半被打斷。

修正（`apps/mac/src/renderer/EditorTabs.tsx`）：`TabItem` 加 `flashed` 狀態，effect 觸發 flash 時重啟動畫並
`setFlashed(true)`，`tab--flash` 進 React 渲染的 class 列表。

## 測試

- `editor-tabs.spec.ts` 新增「重複開啟後分頁的閃動不被之後的狀態變化洗掉（QC-171）」：重新開啟後開關該分頁
  的右鍵選單（`tab--menu` 出現又消失），flash 還在。無修正：失敗（`tab tab--active`，flash 被洗掉）；修正後通過。
- `image-post.spec.ts`：量位置前等兩則提示靜止。
- 修正後，image-post＋editor-tabs 動效模式 `--repeat-each=10 --workers=4`：90/90；一般模式同樣 90/90。

## gate 結果

```
gate:   ok   typecheck    158 s
gate:   ok   lint         237 s
gate:   ok   format        96 s
gate:   ok   e2e build     13 s
gate:   ok   unit          71 s  1830 passed / 0 failed / 1830 total, 12 packages
gate:   ok   e2e         1123 s
        normal: 193 passed, 0 failed, 0 flaky, 10 skipped, 203 total
        v2:      58 passed, 0 failed, 0 flaky, 29 skipped,  87 total
        motion: 194 passed, 0 failed, 0 flaky,  9 skipped, 203 total
gate:   4652 s in all（含等負載 < 15）
```

## NOT_VERIFIED

- 沒有在一般模式重現過 editor-tabs 的原始失敗（60 次沒出現）；根因是由程式碼推論，並用「class 被洗掉」的新測試證實機制。
- 提示堆疊在真機慢機器上的「重疊」只用 CPU 節流模擬。

## 設計參考庫

不改視覺；不適用。
