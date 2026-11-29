# QC-143 語意搜尋向量查詢基準（假模型）

- 日期：2026-11-29，Mac（Apple Silicon），系統負載約 5。
- 指令：`corepack pnpm --filter @qiu-creator/mac-server exec tsx scripts/bench-semantic-search.ts`。預設 5,000 個素材，每個查詢跑 40 次，前 3 次暖身不計。
- 資料：用臨時 `CREATORHUB_HOME`，固定亂數種子。85% 是圖片（各 1 個向量），15% 是影片（各 3 個關鍵畫格向量）。向量寬度 768，和預設模型 SigLIP 2 B/16 相同，是隨機正規化的 float32。
- 量的範圍：服務自己的工作，包括向量快取、全量比對、篩選 SQL 和組回應。假模型在 0 ms 內回一個隨機向量，所以**真模型產生文字向量的時間不在裡面**。SigLIP 2 文字編碼器在 CPU 上要多久，NOT_VERIFIED，這次開發沒有下載真模型。
- 目標：p95 < 100 ms。**結果：通過，最慢的 p95 是 14.9 ms。**

```
assets: 5000, vectors: 6498 × 768 float32, runs per query: 40
seed: 1361 ms, first load of all vectors into memory: 20 ms

| 查詢 | p50 ms | p95 ms | max ms |
| --- | ---: | ---: | ---: |
| 最近鄰掃描（nearText，不含篩選） | 4.1 | 14.9 | 15.2 |
| 搜尋＋語意相近（searchList, q, limit 50, semantic 12） | 9.1 | 9.5 | 9.6 |
| 語意相近＋篩選（kind=image, created_from） | 8.7 | 9.2 | 9.7 |
| 語意相近＋窄篩選（kind=video，約 15%） | 8.4 | 8.7 | 8.8 |
| 找相似（similar, limit 50） | 6.6 | 9.7 | 12.2 |

worst p95: 14.9 ms — target < 100 ms: PASS
```

## 備註

- 所有向量第一次查詢時才載入記憶體，約 20 ms，佔用約 6,500 × 768 × 4 B ≈ 20 MB。之後索引器新增或更新向量時，直接更新記憶體裡的快取。
- 比對方式是全量點積，約 5,000,000 次乘加。素材量到 10 萬時估計約 0.3 秒（推論），到那時再改用 sqlite-vec 或近似索引。
- 窄篩選時（例如只看影片），會從最相近的開始，每批 400 個交給 SQL 篩選，直到湊滿數量，所以符合條件的結果不會漏掉。
