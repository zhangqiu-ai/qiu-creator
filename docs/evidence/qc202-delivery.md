# QC-202 交付：QC-199 新測試的偶發失敗

- 分支 `test/qc202-prompts-reload`，從 origin/main 7f70d9ee 開。
- 測試專員，2026-12-04。

## 結論

**是測試的攔截範圍不夠，不是產品問題。** 只改測試，沒有放寬斷言、加長逾時或加重試。

產品沒有別條路徑會搶焦點：會呼叫 `focus()` 的只有 ⌥↑／⌥↓ 那一條，QC-199 已經修好。

## 根因

按 ⌥↑ 之後，清單會重新載入兩次：

1. **頁面自己的重新載入**：`onRowKey` → `reorder()` → `loadPrompts()`，順序一存好就發出。
2. **變更事件的重新載入**：
   - 存順序時，服務記一筆 `system` 的 `prompts.changed`（`prompt-service.ts:617`）。
   - `App.tsx` 的 `useRefreshOn(['system'])`（QC-140）收到之後，**防抖 200 ms** 再 `loadPrompts()`。

QC-199 的測試只扣住順序存好後的**第一個** GET，也就是第 1 個。第 2 個大約 200 ms 後到，直接放行，新順序就提早顯示出來。

那支測試在扣住期間要做兩件事：先 `fill('口吻')`，再驗「第一列還是週報」。這段在一般 lane 通常少於 200 ms，所以會過；動效 lane 比較慢，超過 200 ms 就會看到「小紅書口吻」排第一。這正是 QC-201 動效 lane 的失敗。

頁面自己的重新載入一直是扣住的，所以 QC-199 的情境本身沒有失效，錯的只是那句「還是舊順序」的觀測。

## 修正

- `holdReloadsAfterReorder`：順序存好之後，`GET /api/v1/ai/prompts` 全部扣住，照到達順序排隊。
- 測試先等兩個都扣住：先到的是頁面自己的，約 200 ms 後到的是事件的。
- 搜尋並確認還是舊順序。這時沒有任何重新載入被回應過，所以是確定的。
- 依序放行：
  - 先放頁面自己的那個，等服務回應完。焦點那一步就在它回來後的下一個畫格。
  - 再放事件的那個。新順序由它畫出來。
  - 所以看到新順序、再等兩個畫格時，焦點那一步一定已經跑過了。
- 服務端順序的檢查移到放行之後。測試用戶端自己的 GET 也會被扣住，放在扣住期間會卡死；這只是挪位置，檢查的內容和強度不變。

## 重現證據

修前和修後都在第一次 `fill` 後面插一行 `waitForTimeout(300)`，模擬慢的 lane。這只用在臨時複本，沒有提交。

| 情況 | 指令（一般 lane，`--repeat-each 5`，負載 3.14） | 結果 |
| --- | --- | --- |
| 修前：舊測試＋慢 300 ms | `zz-qc202-old-slow.spec.ts -g "QC-199"` | **5／5 失敗**：`toContainText` Expected「週報」、Received「小紅書口吻把 {選取}…」，和 QC-201 的失敗一模一樣 |
| 修後：新測試＋慢 300 ms | `zz-qc202-new-slow.spec.ts -g "QC-199"` | 5／5 通過 |
| 新測試仍抓得到 QC-199：把 a946ee1a 的產品修正反向套用 | `prompts-page.spec.ts`＋慢版，`-g "QC-199"`，負載 3.18 | **10／10 失敗**，都在 `toBeFocused`（Received: inactive） |
| 修後整支 | `node e2e/run.mjs --mode all --workers 2 -- e2e/specs/prompts-page.spec.ts --repeat-each 5`，負載 3.01 | 一般 30／0、v1 30／0、動效 30／0 |

## 閘門

`node scripts/gate.mjs`（`pnpm gate`）在 e2a774b8 上跑，2026-12-04 17:30，開跑負載 2.39：

```text
gate: summary
gate:   ok   typecheck     20 s  load 2.39 → 3.43
gate:   ok   lint          35 s  load 2.39 → 3.34
gate:   ok   format        12 s  load 2.39 → 3.21
gate:   ok   e2e build      0 s  load 2.39 → 2.39
gate:   ok   unit          44 s  load 3.34 → 7.13  1853 passed / 0 failed / 1853 total, 13 packages
gate:   ok   e2e         1348 s  load 7.13 (when the lanes started) → 11.50  normal passed: 242 passed, 0 failed, 0 flaky, 11 skipped, 253 total; 901 s on 3 workers; v1 passed: 176 passed, 0 failed, 0 flaky, 10 skipped, 186 total; 414 s on 3 workers; motion passed: 242 passed, 0 failed, 0 flaky, 11 skipped, 253 total; 1348 s on 3 workers
gate:   1427 s in all
```

一般和動效的 total 一樣，都是 253；三條 lane 都是 0 failed。
