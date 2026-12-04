# QC-199 交付：prompts-page 搜尋高亮 e2e 偶發失敗

- 分支 `test/qc199-prompts-search`，從 origin/main a4b8b314 開。
- 測試專員，2026-12-04。

## 結論

**是產品 bug，已修產品。** 測試觀測的時機沒有問題，斷言、逾時都沒有改。

## 根因

`PromptsPage.tsx` 的 ⌥↑／⌥↓（`onRowKey`）依序做三件事：

1. 存順序（`PUT /api/v1/ai/prompts/order`）；
2. 重新載入清單（`GET /api/v1/ai/prompts`）；
3. 在下一個畫格對移動的那一列 `focus()`。

第 3 步不管焦點當時在哪裡都會執行。

e2e 那支（`prompts-page.spec.ts:91`）是這樣撞上的：

- 「排序」那步的 poll 讀的是服務端的順序。第 1 步一存好，它就通過了，這時第 2、3 步還沒做完。
- 下一步「搜尋」接著 `fill('口吻')`，再 `fill('')`。Playwright 清空欄位分兩段：先在頁面裡 `select()`，再另外送一個 Delete 鍵。
- 延遲的 `focus()` 落在這兩段之間，Delete 就送到那一列上。搜尋框留著「口吻」，清單停在篩選結果，正是看到的症狀。

QC-198 失敗那次的 trace 可以印證：

- 「排序」的 poll 第一次就通過；
- 從 `fill('口吻')` 到 `fill('')` 只隔 19 ms；
- 失敗快照裡搜尋框的值還是「口吻」（`qiu-creator-qc198/tmp/playwright/prompts-page-…/error-context.md`）。

時間窗只有幾毫秒，所以跟負載無關：負載 2.9 也會中；單跑 70 次全過，則是碰巧沒落進窗口。

這也是真實使用者會遇到的問題：按 ⌥↑ 之後立刻點搜尋框打字，焦點會被拉回那一列，打的字就不見了。

## 修正

`onRowKey` 在畫格裡先看焦點：只有焦點因為那一列被搬動而掉到 `body`（或沒有焦點）時，才把焦點還給那一列。使用者已經移到別處（搜尋框或其他地方）時，就不動。

連續按 ⌥↑ 的行為不變：焦點本來就在那一列上，或搬動後掉到 `body`，都會還回來。

## 穩定重現

新 spec：`prompts-page.spec.ts`「⌥↑ 之後馬上搜尋：清單重新載入時焦點留在搜尋框（QC-199）」。

- 在測試服務端把 order 之後的第一個 `GET /api/v1/ai/prompts` 扣住（做法同 `mode-early-v2.spec.ts` 的 `holdWorkFetch`；App 的請求走 IPC，攔不到 page 的 fetch）。
- 扣住期間，在搜尋框輸入「口吻」。兩條自訂指令都命中，移動的那一列還在清單上。
- 放行之後，等清單變成新順序，再等兩個畫格。
- 這時搜尋框必須還有焦點，按兩下 Backspace 要清空搜尋、內建指令要回來。

| 情況 | 指令 | 結果 |
| --- | --- | --- |
| 修前（把修正反向套用、重新建置） | `node e2e/run.mjs --mode normal --workers 2 -- e2e/specs/prompts-page.spec.ts -g "QC-199" --repeat-each 10`，負載 6.57 | **0 passed／10 failed**，10 次都在 `toBeFocused`（Received: inactive） |
| 修後 | `node e2e/run.mjs --mode all --workers 2 -- e2e/specs/prompts-page.spec.ts --repeat-each 5`，負載 4.24 | 一般 30／0、v1 30／0、動效 30／0（整支 6 條 × 5，含原本會偶發失敗的 :91） |

## 閘門

`node scripts/gate.mjs`（`pnpm gate`）在 a946ee1a 上跑，2026-12-04 14:50，開跑負載 2.73：

```text
gate: summary
gate:   ok   typecheck     20 s  load 2.73 → 3.74
gate:   ok   lint          39 s  load 2.73 → 3.37
gate:   ok   format        13 s  load 2.73 → 3.63
gate:   ok   e2e build      0 s  load 2.73 → 2.73
gate:   ok   unit          44 s  load 3.37 → 6.81  1846 passed / 0 failed / 1846 total, 12 packages
gate:   ok   e2e         1160 s  load 6.81 (when the lanes started) → 7.95  normal passed: 240 passed, 0 failed, 0 flaky, 11 skipped, 251 total; 662 s on 3 workers; v1 passed: 174 passed, 0 failed, 0 flaky, 10 skipped, 184 total; 397 s on 3 workers; motion passed: 240 passed, 0 failed, 0 flaky, 11 skipped, 251 total; 1160 s on 3 workers
gate:   1243 s in all
```

一般和動效的 total 一樣，都是 251；三條 lane 都是 0 failed。各 lane 都比 main 多 1 條，就是新的 QC-199 spec。
