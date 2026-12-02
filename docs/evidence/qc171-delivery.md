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

修正：前端在 M6 第一批（a649d84）用同樣的方式修過（`flashing` 進 React 的 class 列表，`animationend` 才結束），
合併時衝突，**EditorTabs.tsx 以 main 的版本為準**，我的版本不保留。main 的版本涵蓋我發現的情況（class 被
洗掉、動畫被截斷），不需要補。

## 測試

- `editor-tabs.spec.ts` 新增「重複開啟後分頁的閃動不被之後的狀態變化洗掉（QC-171）」：重新開啟後右鍵開該分頁的
  選單，`tab--menu` 與 `tab--flash` 同時在（動效下 flash 0.9 s 後合法結束，所以不等到之後）。在 main 修正之前的
  程式上失敗（`tab tab--active`，flash 被洗掉）；在 main 的實作上通過。
- `image-post.spec.ts`：量位置前等兩則提示靜止。
- 合併 main 之後，image-post＋editor-tabs 動效模式 `--repeat-each=12 --workers=4`：108/108；一般模式 `--repeat-each=8`：72/72。

## gate 結果（合併 origin/main 之後）

```
gate:   ok   typecheck     60 s
gate:   ok   lint          79 s
gate:   ok   format        36 s
gate:   ok   e2e build      5 s
gate:   ok   unit          43 s  1832 passed / 0 failed / 1832 total, 12 packages
gate:   ok   e2e         1087 s
        normal: 200 passed, 0 failed, 0 flaky, 10 skipped, 210 total
        v2:      65 passed, 0 failed, 0 flaky, 29 skipped,  94 total
        motion: 201 passed, 0 failed, 0 flaky,  9 skipped, 210 total
gate:   2259 s in all
```

## NOT_VERIFIED

- 沒有在一般模式重現過 editor-tabs 的原始失敗（60 次沒出現）；根因是由程式碼推論，並用「class 被洗掉」的新測試證實機制。
- 提示堆疊在真機慢機器上的「重疊」只用 CPU 節流模擬。

## 設計參考庫

不改視覺；不適用。
