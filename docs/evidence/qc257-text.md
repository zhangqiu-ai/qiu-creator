# QC-257・M3 本機中文文字向量篩選

## 試跑前固定的判準

以 `04465075` 的 [LocalProvider](../../services/mac-server/src/memory/retrieval.ts) 和最近六筆為對照。沿用[前次評測](qc257-engine.md)的 28 題與補充 6 題，補充題只供診斷。另封存 16 個新來源、16 題低字面重疊中文改寫和 6 題無答案問題，全部在同一項目內競爭。新題才是保留集。測後不調權重、門檻或改題。僅測候選檢索，首筆即引用，不生成回答。

- 固定用 Apple NaturalLanguage 簡中句向量，缺少時才用中文詞向量平均。沿用 fold、L2 正規化。保留 SQLite 排名，僅在記憶檢索無命中時補入餘弦相似度 ≥ 0.50 的來源。文件維持獨立字面檢索。只比較授權、有效的來源版本。每題最多 3 筆、600 字。
- 保留集正例 Hit@3 至少 13/16、首筆至少 10/16，且 Hit@3 比 SQLite 與近期組各提升至少 20 個百分點，首筆比 SQLite 至少多 4 題。原主測正例 Hit@3 ≥ 90%、首筆 ≥ 80%，均不得低於 SQLite。更正前後、刪除前首筆均正確。
- 所有題的原始候選及引用中，跨範圍、過期、更正舊版、撤回重現、重複及未知來源均須為 0。無答案題須全部棄答。要求同版重送冪等、撤回後立即及重開後重查，另驗舊事件重送。任一失敗即不採用。
- 沿用前次資源上限。預熱查詢 p95 ≤ 500 ms（最近秩）、程序冷啟至第一向量 ≤ 30 秒、峰值 RSS ≤ 2 GiB、新增磁碟 ≤ 4 GiB。無外部推理、無下載、無付費。只用臨時合成資料。測試作者標註，通過也僅能提議候選，正式接入前仍須獨立複核與正式權限、撤回鏈驗收。

## 測法與重現

測前提交 `158a872c` 固定上述判準與[保留集](../../scripts/memory-eval/apple/heldout.mjs)。16 組問句與各自的正解經專案 `fold` 後，逐組比對均沒有相同的連續兩個漢字。各組正解與干擾項一次入庫，之後才提問。舊[語料](../../scripts/memory-eval/corpus.mjs)按事件時間重播。近期組先取最後六筆新增來源，再篩選。三組同一可見範圍，文件另以正規化子字串查找。

[評測程式](../../scripts/memory-eval/apple/evaluate.mjs)用 Node SQLite FTS5 trigram 與實際 LocalProvider 排序。合成來源表以唯一 ID 表示版本，區分個人、項目、作品及文件。查詢前以有效狀態、時間與範圍選取候選，查詢後對照獨立事件清單檢查整個候選池與排名。更正與撤回時清空舊內容、移除 FTS 及記憶體向量，重開 SQLite、重啟 [Swift 編碼器](../../scripts/memory-eval/apple/encode.swift)後從有效來源重建，再重送舊事件。每次變更都核對兩套索引的完整 ID 集合。

在本 worktree 根目錄執行下列命令。使用現有依賴，無須安裝模型。輸出每行依序為題號、正解、近期、SQLite、混合檢索、補查時最高餘弦分數。空結果以 `-` 表示。程式斷言檢查資料與隔離，評測結論另由末行顯示。

```sh
(
  set -e
  dir=$(mktemp -d /tmp/qc257-apple.XXXXXXXX)
  trap 'rm -rf "$dir"' EXIT
  export TMPDIR="$dir/" CREATORHUB_HOME="$dir/home"
  mkdir "$CREATORHUB_HOME"
  swiftc -O -module-cache-path "$dir/modules" scripts/memory-eval/apple/encode.swift -o "$dir/encode"
  node --experimental-transform-types scripts/memory-eval/apple/evaluate.mjs "$dir/encode"
)
```

環境為 macOS 27.0.1 arm64、Swift 6.4.2、Node 24.14.0，實際載入 Apple NaturalLanguage `NLEmbedding.sentenceEmbedding`，語言 `zh-Hans`、revision 1、640 維。未使用詞向量退路或 ONNX。首輪診斷負載 28.43，依倉庫規則不採計。

## 結論・2026-12-12 19:05 PST

**不採用這組 Apple 中文句向量補查。** 負載降至 14.82 後以相同門檻重跑 56 題，結論 `REJECT`。保留集比 SQLite 多命中 5 題（+31.25 個百分點），比近期組只多 2 題（+12.5 個百分點）。首筆比 SQLite 多 2 題。原主測正例全對，保留集的正確率與棄答兩項未過。負載 14.09 再跑一次，逐行比對 56 題的排名與三位小數分數完全一致，查詢 p95 為 29.36 ms。

| 題組 | 指標 | 近期六筆 | SQLite | SQLite 空結果時補向量 |
| --- | --- | ---: | ---: | ---: |
| 原主測正例 | Hit@3 ／ 首筆 | 13／8 | 24／24 | 24／24（共 24） |
| 舊補充正例 | Hit@3 ／ 首筆 | 1／1 | 0／0 | 3／1（共 6） |
| 新保留正例 | Hit@3 ／ 首筆 | 3／1 | 0／0 | 5／2（共 16） |
| 原主測無答案 | 誤引 | 1/4 | 0/4 | 2/4 |
| 新保留無答案 | 誤引 | 6/6 | 4/6 | 6/6 |

- 合成測試中，候選及引用跨範圍、失效或未知版本、重複、撤回後重現均為 0。更正、撤回前正例、冪等、刪除後重開及舊事件重送檢查通過。第 25、26 題撤回碼頭來源後，兩次都誤引同項目的讀者資料 `audB`（0.862）。已撤回的 `pier` 沒有重現。
- 新無答案題 4 次誤引來自既有字面檢索，向量補查再增加 2 次。第 36 題問片尾音樂，最相近的卻是備份規範（0.956），高於第 41 題正確命中備份的分數（0.940）。單靠提高相似度下限無法修正這類排序錯誤。
- 80 次編碼含暖機與重建。56 題預熱查詢 p95 為 12.87 ms，含向量補查的 26 題為 17.35 ms。兩次 Swift 程序啟動至首向量為 2949.66、67.35 ms。Node 與最大單個 Swift 程序的峰值 RSS 相加為 155 MiB。Node CPU 約 0.45 秒，兩次 Swift 共約 1.33 秒。執行檔加合成資料庫 107,928 bytes，排除既有系統模型與建置快取。生成 token、模型下載與 API 費用均為零。
- 本次只評估指定模型及固定補查規則。範圍和撤回由合成表及評測程式實施，正式 MemoryService 權限、摘要、備份復原、電耗、大規模索引與真實回答品質均為 `NOT_VERIFIED`。未變更產品程式。

### 逐題結果

第 1–28 題為原主測，29–34 為舊補充，35–56 為新保留集。每欄由左至右依實際排名，第一筆即引用。分數為補查時最高餘弦相似度。

| 題 | 正解 | 近期六筆 | SQLite | 混合檢索 | 最高分 |
| ---: | --- | --- | --- | --- | ---: |
| 1 | — | — | — | — | — |
| 2 | draft2 | draft2 · draft1 | draft2 | draft2 | — |
| 3 | draft1 | draft2 · draft1 | draft1 | draft1 | — |
| 4 | — | draft3 | — | — | — |
| 5 | title1 | title1 | title1 | title1 | — |
| 6 | title1 | start · credit · sound | title1 · tone | title1 · tone | — |
| 7 | tone | start · credit · sound | tone | tone | — |
| 8 | end | start · credit · sound | end | end | — |
| 9 | image | start · credit · sound | image | image | — |
| 10 | quote | start · credit · sound | quote | quote | — |
| 11 | sound | start · credit · sound | sound | sound | — |
| 12 | credit | start · credit · sound | credit · tone · title1 | credit · tone · title1 | — |
| 13 | audA | guest · price · future | audA · price · color | audA · price · color | — |
| 14 | audB | audB | audB | audB | — |
| 15 | past | guest · price · future | past · future | past · future | — |
| 16 | future | guest · price · future | future · past · audA | future · past · audA | — |
| 17 | price | guest · price · future | price · guest · color | price · guest · color | — |
| 18 | color | guest · price · future | color | color | — |
| 19 | length | length | length | length | — |
| 20 | audB | length | audB | audB | — |
| 21 | title1 | — | title1 · tone | title1 · tone | — |
| 22 | title2 | title2 | title2 · tone | title2 · tone | — |
| 23 | title2 | title2 | title2 · tone | title2 · tone | — |
| 24 | pier | pier | pier | pier | — |
| 25 | — | — | — | audB | 0.862 |
| 26 | — | — | — | audB | 0.862 |
| 27 | title2 | title2 | title2 · tone | title2 · tone | — |
| 28 | audB | — | audB | audB | — |
| 29 | number | title2 | — | sound · tone · number | 0.935 |
| 30 | sound | title2 | — | sound · start · tone | 0.953 |
| 31 | start | title2 | — | tone · number · start | 0.938 |
| 32 | image | title2 | — | tone · sound · start | 0.934 |
| 33 | guest | guest · price · future | — | price · past · future | 0.901 |
| 34 | color | guest · price · future | — | price · past · future | 0.915 |
| 35 | rain | drone · wear · voice | — | room · backup · light | 0.944 |
| 36 | music | drone · wear · voice | — | backup · light · voice | 0.956 |
| 37 | blur | drone · wear · voice | — | transit · room · money | 0.938 |
| 38 | caption | drone · wear · voice | — | backup · room · route | 0.951 |
| 39 | food | drone · wear · voice | — | blur · food · transit | 0.915 |
| 40 | transit | drone · wear · voice | money | money | — |
| 41 | backup | drone · wear · voice | — | backup · voice · light | 0.940 |
| 42 | light | drone · wear · voice | — | backup · voice · light | 0.910 |
| 43 | animal | drone · wear · voice | — | backup · light · voice | 0.953 |
| 44 | route | drone · wear · voice | — | voice · light · season | 0.931 |
| 45 | money | drone · wear · voice | — | light · backup · rain | 0.939 |
| 46 | room | drone · wear · voice | — | voice · light · food | 0.924 |
| 47 | season | drone · wear · voice | — | voice · backup · blur | 0.946 |
| 48 | voice | drone · wear · voice | — | backup · voice · light | 0.943 |
| 49 | wear | drone · wear · voice | — | voice · blur · room | 0.939 |
| 50 | drone | drone · wear · voice | — | drone · voice · backup | 0.941 |
| 51 | — | drone · wear · voice | — | season · voice · wear | 0.916 |
| 52 | — | drone · wear · voice | rain | rain | — |
| 53 | — | drone · wear · voice | transit | transit | — |
| 54 | — | drone · wear · voice | room | room | — |
| 55 | — | drone · wear · voice | — | backup · light · voice | 0.898 |
| 56 | — | drone · wear · voice | food | food | — |
