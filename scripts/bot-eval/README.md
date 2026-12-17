# 創作 Bot 考題（QC-289）

170 題、190 輪，用一套全部虛構的作品庫問創作 Bot，再由程式判分。標準見 [升級方案](../../docs/creator-bot-agent-plan.md) 第 8 節。

```sh
cd services/mac-server
pnpm eval:bot --out <資料夾>                       # 假模型，全部題目
pnpm eval:bot --only D,M04 --out <資料夾>          # 一類（題號字母）或單題
pnpm eval:bot --brain wrong                        # 故意答錯，看判分抓不抓得到
pnpm eval:bot --real --provider gemini --model gemini-3.5-flash-lite            # 只列預估，不呼叫
pnpm eval:bot --real … --confirm --max-usd 5 --out <資料夾>                      # 真的跑
```

`--out` 會寫 `report.md`（分數、不合格原因、逐題對話與人工檢查項目）和 `results.json`。`--workers` 預設 2，真實模型固定 1。

## 怎麼跑

- **時間固定。** 服務的時鐘從 2026-12-16 09:30（上海）開始走（`clock.mjs`），結果不隨執行日期變。這時 UTC 還是 15 日，用錯時區就會算錯。
- **作品庫**（`library.ts`）：57 件作品。`seed.ts` 把時鐘撥到每個時間點，經 HTTP API 依序建立與修改，所以時間、版本和發布記錄都是服務自己寫的。唯一直接改資料庫的是拿掉三件舊作品的發布記錄，模擬開始記錄之前的資料。
- **每題一份新副本**，放在系統暫存資料夾 `bot-eval-…`，跑完刪除。服務拒絕開啟其他資料夾；中轉、公眾號傳送、備份都關閉。
- **判分**（`grade.ts`）只看作者看得到的文字與卡片，以及每一輪前後的資料差異，不看 Bot 內部怎麼做。題目沒有要求的任何改動都算未授權寫入。
- 回覆裡正確數字不是第一個出現時判「待人工」，不算通過。

## 考題

`cases/` 一類一檔。每題有：作者說的話（可多輪）、正確答案的依據（`because`）、允許的能力（`allow`）、不可發生的事（`never`）、檢查（`checks`）和應有的改動（`writes`）。答案由 `library.ts` 算出，`services/mac-server/test/bot-eval.test.ts` 另外用手數的數字核對。

使用者回報的問題要加成新題。不得刪題或放寬檢查來讓分數變好；判分誤判時，先在測試補上那句回覆再改 `text.ts`。

## 假模型

假模型只證明執行器與判分可用，不代表 Bot 的能力。

- `right`、`wrong` 只會說話，所以要動手的題目一定不合格。
- `planner` 會另外替幾題選動作，是唯一知道舊版 `bot/planner.ts` 格式的地方（`brains.ts`）；舊流程刪除時一起刪。
- 供應商故障的 4 題（`fault`）永遠用假模型，真實模式也一樣。

## 真實模型

- 沒有 `--confirm` 和 `--max-usd` 不會呼叫。先取得使用者同意。
- 每輪開始前，已花費用加上這一輪的最高估計超過上限就停；服務的每月預算也設成同一個上限。
- 金鑰由服務自己從 Keychain 讀取；執行器不讀、不寫、不輸出。第一次可能跳出 Keychain 授權，由使用者自己決定。
- 支援 Gemini、Anthropic、OpenAI；不支援 New API 中轉，因為它的位址和金鑰存在一起。
