# QC-174 交付：ai-workbench.spec.ts:98 動效模式下段落工具列偏差 3px

## Plan

1. 分清是測試在動畫結束前就量，還是產品的捲動／對齊不穩；確認 v2。
2. 從根因修，不放寬容差、不加重試；`pnpm gate`。

## 失敗是哪一行

總監留的 trace（6f64437）：失敗在 `ai-workbench.spec.ts:157`，「段落工具列（`.aiw__nav`）的頂端與結果欄的頂端差不超過 2px」，
實得 3。不是「左欄」，是結果欄裡 sticky 的段落工具列。

## 根因（測試量太早；產品是設計如此）

`.aiw__done`（結果）有「像新列表項一樣進場」的動畫：`animation: qc-item-in var(--qc-dur-base)`，`opacity 0 → 1`、
`transform: scale(0.98 → 1)`（styles.css，QC-065）。sticky 的段落工具列就在它裡面。這個框很高（約 1900 px），
縮放中心在它的正中央，所以頂端的位移 = (1 − scale) × 約 950 px：scale 在 0.9968 時就是 3px。

測試在「摘要」標題一可見（動畫剛開始，不透明度可能還是 0.4）就開始量，動畫跑到哪一格量到的就是哪一格。探針在
標題可見的那一刻讀到（動效模式，10 次）：

```
tr=scale(0.9875) op=0.376 navMinusColumn=33.03
tr=scale(0.9958) op=0.792 navMinusColumn=25.01
tr=scale(0.9978) op=0.890 navMinusColumn=23.13
tr=scale(0.99998) op=0.999 navMinusColumn=21.02      ← 靜止時是 21
```

捲到底後（工具列貼頂，靜止時差 0）再加上動畫殘餘的位移，就是 gate 裡量到的 3px。單獨跑會過，是因為動畫早就結束。
捲動本身穩定：逐 frame 記錄捲動後 1.5 秒（scrollTop、scrollHeight、工具列與欄頂的差），沒有任何抖動，捲到底立刻 d=0。

## 修正

`e2e/specs/ai-workbench.spec.ts`：量位置前先等進場結束——`.aiw__done` 的 `transform` 為 `none`、`opacity` 為 `1`
（和 QC-140 的 `settledRow`、QC-171 的提示堆疊同一種做法）。容許 2px 和所有斷言原封不動，逾時沒加長，沒有重試。
產品程式沒有改，所以不會和前端 M6 第二批（正在改 AI 工作台）衝突。

## v2

`ai-workbench.spec.ts` 不在 `e2e/v2-lane.json` 的 known 清單，v2 lane 本來就跑它。`QC_SHELL=v2` 動效模式
`--repeat-each=12`：12/12。v2 目前用同一份頁面與同一個 `.aiw__done` 進場動畫，所以有同樣的時序（已用同一道等待處理）。
前端 M6 第二批若改了結果區的進場，這道等待要跟著看一次。

## 驗證

- 修正前：標題可見當下量，偏差 21～33px，隨動畫變化（探針）。
- 修正後：動效 `--repeat-each=24 --workers=4`：24/24；一般 `--repeat-each=8`：8/8；v2 動效 `--repeat-each=12`：12/12。
- 我在動效模式沒能直接重現原始的 3px 失敗（約 100 次、含 8 worker 與 CPU 節流與高負載），機制是由探針量到的
  動畫殘餘位移證實，不是重現失敗本身。

## gate 結果

```
gate:   ok   typecheck     31 s
gate:   ok   lint          54 s
gate:   ok   format        20 s
gate:   ok   e2e build      2 s
gate:   ok   unit          64 s  1832 passed / 0 failed / 1832 total, 12 packages
gate:   ok   e2e         1197 s
        normal: 200 passed, 0 failed, 0 flaky, 10 skipped, 210 total
        v2:      72 passed, 0 failed, 0 flaky, 29 skipped, 101 total
        motion: 201 passed, 0 failed, 0 flaky,  9 skipped, 210 total
gate:   1315 s in all
```

## 設計參考庫

只改測試；不適用。
