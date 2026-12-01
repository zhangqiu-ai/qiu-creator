# QC-166 交付：publish-data.test.ts 偶發失敗

分支 `fix/qc166-publish-data-flaky`。

## Plan（完成）

1. 讀測試、`ExtractSession` 與它用的 `JobWatch`，找根因。
2. 先做能穩定重現的方法，再修產品程式。
3. 單元測試、重複執行、全套驗證、提交。

## 根因（產品程式）

`apps/mac/src/renderer/ai-session.ts` 的 `JobWatch.check()`：正在查任務狀態時再被叫一次，會直接回傳**進行中的那一次**。那一次可能是在任務完成**之前**送出的，回來仍是 `running`，而完成通知就這樣用掉了。

測試裡的順序：輪詢（每 10 毫秒）送出查詢 → `drain()` 把任務跑完 → `jobChanged()` 併進那次舊查詢 → 立刻斷言 `phase`，得到 `running`。機器忙、回應慢時才會撞上，所以是偶發。

測試專員推測的「jobId 還沒寫好」不是原因：`jobId` 在 `start()` 回來前就寫好了。

App 裡的影響：服務的 `ai_job.*` 事件剛好落在輪詢途中時會被吃掉，畫面要等下一次輪詢（預設 3 秒）才更新；不會永久卡住。`JobWatch` 由改寫、全文、圖片、封面、提煉、建議、視頻理解、Prompt 助手共用，這次一起修好。

## 修正

`check()` 現在保證：回傳的 promise 在「**呼叫之後才開始**的查詢處理完」（或停止追蹤）才完成。查詢途中再被叫，不管幾次，只在結束後補查一次；任務結束就不再查；查詢進行中不另外排輪詢，下一次輪詢從查完起算。沒有改測試的斷言、逾時或重試。

## 穩定重現（修正前）

兩種：

1. **持久測試** `apps/mac/test/job-watch.test.ts`（6 個）：每次查詢由測試決定何時回應，順序固定。修正前 3 個失敗、3 個通過（通過的是原本就對的行為：不重疊輪詢、結束後不再查、停止後不查）。
2. **重現原本那支測試**（臨時檔，不提交）：把第一個假 AI 回應延遲 150 毫秒，讓輪詢讀到進行中的任務；再把每個任務查詢的回應扣住 500 毫秒。在 `apps/mac` 執行下面的腳本後跑 `vitest run zz-qc166-repro -t "fills every field"`，跑完刪掉臨時檔。修正前 **5／5 失敗**，訊息就是 `expected 'running' to be 'done'`；修正後 **20／20 通過**。只扣住查詢、不延遲 AI 回應時 3／3 通過（任務在第一次輪詢前就跑完了），所以兩個延遲都要。

```python
# python3 -I qc166-repro.py
import pathlib
src = pathlib.Path('test/publish-data.test.ts').read_text()
a = "  const extract = new ExtractSession(s.client, work.id, new AiProviders(s.client), 10);\n"
b = "      json({ title: '京都紅葉提早了' }),\n      json({ summary: '今年京都的紅葉比往年早一週。' }),\n"
assert a in src and b in src
held = """  const realJob = s.client.ai.job.bind(s.client.ai);
  s.client.ai.job = async (id) => {
    const job = await realJob(id);
    await new Promise((resolve) => setTimeout(resolve, 500));
    return job;
  };
"""
slow = b.replace("json({ title: '京都紅葉提早了' }),", "{ ...json({ title: '京都紅葉提早了' }), delayMs: 150 },")
pathlib.Path('test/zz-qc166-repro.test.ts').write_text(src.replace(a, held + a).replace(b, slow, 1))
```

## 驗證

單元與 e2e 在本分支合到 `48ed544` 時跑；之後合入的 `eb6564b` 是 QC-163 的文案與文件，合入後重跑靜態檢查與下面的重複執行。

| 項目 | 結果 |
| --- | --- |
| `pnpm format:check`、`pnpm lint`、`pnpm -r typecheck`、`tsc -p e2e/tsconfig.json` | 通過 |
| `pnpm test` | 1810 passed／0 failed／1810 total |
| 定向 e2e（`ai-` 開頭的 spec、publish-data、video-work、prompts-page） | 21 passed／0 failed／3 skipped |
| 全套 e2e，一般 | 142 passed／0 failed／16 skipped（158） |
| 全套 e2e，`QC_E2E_MOTION=on` | 143 passed／0 failed／15 skipped（158） |
| `publish-data` 與 `job-watch` 連續跑 30 次 | 30／30 通過 |
| 同上，8 個行程同時跑，共 3 輪 | 24／24 通過 |
| 上面的重現腳本（修正前 5／5 失敗） | 20／20 通過 |

e2e 用臨時資料目錄與假服務，沒有出現在畫面上。

沒有可見的介面改動，所以沒有截圖，也沒有查設計參考庫。

## 風險與回退

- 事件密集時（例如視頻上傳進度），查詢會一個接一個，但同一時間仍只有一個，次數不超過事件數。
- 回退：還原本提交即可；沒有資料格式或 API 變更。
