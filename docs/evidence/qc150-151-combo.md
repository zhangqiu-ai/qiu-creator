# QC-150 前端 + QC-151 合併後的驗收（跟上 QC-154）

- 組合：分支 `qc150-151-combo` = `qc150-fe`（c6401e2，已合入 origin/main 04a1069）再合入 `qc151-fulltext`（3585704，已合入同一個 origin/main）。全套在合併提交 `9c8b2f0` 上跑。
- 合併：兩個分支跟上 origin/main 時都沒有衝突；組合合併也沒有衝突（`semantic-search.spec.ts` 自動合併，後端那一行和 QC-143 的回歸步驟都在）。

| 項目 | 範圍 | 結果 | 當時負載（1／5／15 分鐘） |
| --- | --- | --- | --- |
| `pnpm typecheck` | `qc151-fulltext`、`qc150-fe`、組合各一次 | passed | 約 12 |
| `pnpm lint`（根目錄 `eslint .`） | 同上 | passed，0 problems | 約 12 |
| `pnpm test` | 組合 | 12 個套件，1730 passed / 0 failed / 1730 total | 開始 4.70／7.79／9.48 |
| 全套 e2e（一般） | 組合 | 125 passed / 0 failed / 10 skipped（135 total） | 開始 8.75／8.27／9.53，結束 11.45／9.55／9.26 |
| 全套 e2e（`QC_E2E_MOTION=on`） | 組合 | 126 passed / 0 failed / 9 skipped（135 total） | 開始 11.45／9.55／9.26，結束 14.24／15.91／13.73 |

- 等 1 分鐘與 5 分鐘負載都低於 8 才開始。跑的途中其他會話讓負載升到 11–16，但沒有逾時或失敗，所以結果照記。
- 這一輪沒有重跑：每個套件只跑一次。
