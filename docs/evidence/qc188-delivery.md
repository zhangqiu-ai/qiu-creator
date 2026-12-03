# QC-188 交付：ai-undo-shortcut（⌘Z）間歇失敗

## Plan
重現失敗斷言 → 找根因（產品競態或測試時序）→ 修根因 → 兩種模式連跑 ≥30 次 → 合上 qc161-m7 同樣連跑 → gate。

## 根因（產品競態）
還原（restore）要走一趟服務。第一次 ⌘Z 的還原還沒被讀回，第二次 ⌘Z 就到了：此時 `rewrite.snapshot.done` 仍在、草稿仍等於 `written`，`canUndoByKey()` 為真，於是第二次又把同一次潤色撤一遍，沒有輪到更早的配圖。結果：圖還在、伺服器多 2 行（`spec:353`「先配圖、再潤色另一段」的第二次 ⌘Z）。真人快按兩下也會遇到；負載高（motion 模式）時第一次還原較慢，所以出現機率高。v1、v2 相同；與 QC-177 的重繪改動無關（m7 只是時序更緊）。

## 修正
`EditorPage.tsx` 的 ⌘Z／⇧⌘Z 處理：有一次還原在跑時，後到的按鍵排在它後面，等它結束再重新判斷「最近的 AI 寫入」才動作（`pick()` 重新取值）。沒有放寬斷言、加長逾時或重試。

## 測試
新增 `ai-undo-shortcut.spec.ts`「⌘Z 連按兩下」（v1、v2）：配圖、潤色後連按兩次 ⌘Z，要回到 BODY。舊版必定失敗，修正後通過。

連跑（`run.mjs --workers 2`，`--repeat-each 30`，12 個測試 × 30）：
- 修前 origin/main（motion，10 次）：4/100 失敗，全是 QC-183 配圖案例。
- 修後 main 基底：normal 360/360、motion 360/360 通過。
- 修後 + qc161-m7（b3fda68，臨時分支，已刪）：normal 360/360、motion 360/360 通過。M7 沒有加劇。

## Gate（`pnpm gate`，worktree 根）
typecheck、lint、format 皆 ok；單元 1842 passed / 0 failed / 1842 total（12 套件）；e2e normal 249 passed / 0 failed / 11 skipped / 260；motion 250 passed / 0 failed / 10 skipped / 260；v2 lane 156 passed / 0 failed / 30 skipped / 186。總 1354 s，負載 ≤ 6.9。

## NOT_VERIFIED
真實使用者手動連按（只有自動測試）。

## 設計參考庫
無介面視覺變更，不適用（只改鍵盤處理時序）。
