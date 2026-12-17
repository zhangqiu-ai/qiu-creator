# 真實模型測試的共用費用帳

使用者同意 Bot（QC-289）與記憶（QC-282）的真實模型測試合計最多 US$10（[決策記錄](../../docs/decisions.md)，2026-12-17）。所有 worktree、所有執行都記在同一本帳。

```sh
node scripts/ai-budget/cli.mjs status     # 已用多少、每次執行的明細
node scripts/ai-budget/cli.mjs init       # 只在第一次；已有的帳不會被覆蓋
```

帳在 `~/code/qiu-creator-notes/ai-budget/`，不進倉庫。帳不見時執行器會拒絕開跑，**不要重建**，先查清楚花了多少。

## 規則

- 上限 US$10 寫死在 `ledger.mjs`。第一輪合計只能用一半，另一半留給修正後重跑（`round: 'rerun'`）。
- 送出前先扣這次呼叫的最高費用，不夠就不送。收到回應後改成實際費用。
- 失敗、重試都算：被供應商拒絕的呼叫以送出的輸入計費；中斷或拿不到用量的，照最高費用算。所以帳可能偏高，不會偏低。
- 不准呼叫的：沒有價格的模型、這次執行以外的模型、沒有輸出上限的請求、生圖等其他端點。
- 網路搜尋每次另計 US$0.014，是參考價，沒有和帳單核對過。token 價格用 `AI_PRICE_TABLE`。

## 接到別的測試（記憶）

在**發出請求的那個程序**裡、建立服務之前裝上：

```ts
const ledger = openLedger();
ledger.start({ id: run, suite: 'memory', model, round: 'first', capUsd });
globalThis.fetch = metered(globalThis.fetch, { ledger, run, model });
// …跑完：
ledger.finish(run, { turns });
```

每題之後看 `ledger.refused(run)`，不是 null 就停。`metered` 只看網址、請求內容和回應的用量，不看標頭，所以碰不到金鑰。
