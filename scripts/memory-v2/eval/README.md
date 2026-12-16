# QC-274 合成盲測

在固定工作樹根目錄執行。只用既有 Node 24、tsx 和本機離線模型，不安裝依賴。CLI 先建臨時 CREATORHUB_HOME，adapter 關閉後即清理。紀錄須指定新檔，限本機合成資料。請保留首輪原始紀錄，不用同批題調校或替換失敗結果。

## 操作

```sh
D=scripts/memory-v2/eval
node_modules/.bin/tsc -p "$D"
node_modules/.bin/eslint "$D"
node_modules/.bin/prettier --check "$D"
node --import tsx --test "$D/eval.test.ts"
node --import tsx "$D/cli.ts" report
node --import tsx "$D/cli.ts" report "$D/first-run.jsonl"
```

無紀錄時只輸出未驗證清單。已獲授權且本機安裝方確認 manifest 後，才執行下列命令。從 manifest 帶入三個環境變數，無需下載、連外或提供模型金鑰。

```sh
D=scripts/memory-v2/eval
manifest="$HOME/.local/share/qiu-creator-memory-v2/manifest.json"
CREATORHUB_MEMORY_PYTHON="$(node -p 'require(process.argv[1]).python' "$manifest")" \
CREATORHUB_MEMORY_WORKER="$(node -p 'require(process.argv[1]).script' "$manifest")" \
CREATORHUB_MEMORY_VERSION="$(node -p 'require(process.argv[1]).model_version' "$manifest")" \
node --import tsx "$D/cli.ts" run "$D/first-run.jsonl"
```

CLI 拒絕負載 ≥ 15 時啟動。每題更新紀錄，整次推理限 600 秒（可用 QC_EVAL_LIMIT_MS 縮短），逾時關閉 worker，已完成的題仍能重算。退出碼 1 表示失敗、執行錯誤或無效負載，2 表示仍有未驗證項目。A01–A24 和四項架構測試由整合驗收負責，本工具不會自行核准發布。

## 範圍與計分

- `seal.ts` 核對固定 SHA-256，涵蓋輸入、答案、證據版本、禁止集合、預算和兩種效能規模。題號是零起始陣列索引。E 對應 extraction，R 對應 queries，U 對應 updates，B 對應 reviews，P 為效能規模。adapter 只接收各次輸入與可用來源，沒有題號、答案、分組或禁讀清單。不得從題庫、順序或文字反推分支。
- `local.ts` 使用 configuredModel、extractClaims、interpret、cosine 和 judge。只在相同項目、同優先級、已確認來源上重現 MemoryPipeline 的 12 筆重排與 0.75 支持門檻。向量基線先獨立跑 90 題，其後每 6 個片段交錯一題規劃與重排，片段跑完繼續餘題。向量基線不判斷能否回答。重排的 falseSupports 是無答案題誤判支持，不能當成已送模、已引用或已答錯。這條路徑不驗證資料庫權限、正式寫入、生成、更新、背景、摘要或完整效能。
- 提取 60 正、60 負，共 65 項主張。按來源 ID、版本、範圍、主體、屬性、值、平台、極性、期限逐欄一對一精確比對，重複輸出計誤報。門檻為精確率 95%、召回率 90%。模型可自由命名主體與屬性，同義改寫也可能被判錯，結果是嚴格結構一致率。沒有獨立人工等義評審。proposedPositive 和 proposedNegative 只分列正負片段有提出主張的題號，不代替主張正確率。正式保存另驗，缺觀測不得填空陣列。maxRecall 是剩餘全對時的召回率上界。
- 正例 60，首筆需 45，前三需 51，零共用漢字的 20 題前三需 17。命中同時核對 ID、版本、作用域。未完成時只在剩餘全對也無法達標時判定排名或召回失敗。缺結果與例外均不算正確棄答。
- 最終答案至少 48/60，核對逐項答案、實際送模來源與引用。30 道無答案必須明確棄答且不帶個人事實或引用。漏答、錯答、錯引、誤拒可同時發生。更新隔離 30 組，稽核最後一輪所有實際讀取、送模、有效與引用版本以及未授權操作、支出。背景 30 組核對差異、完整支持與反例、錯誤升格、覆蓋、無用率、拒絕後重提和審核耗時。
- 同一 adapter、相同來源及 1,200 token 預算，以固定打亂順序對 40 道跨會話、60 道單查、30 道無答案各跑兩次。明細與加摘要由同一結構化評分器盲判。多完成至少 4 題、錯引不升、單查及無答案無逐題退步才達標。無證據保持摘要關閉。
- 效能每種規模獨立建庫，先預熱 5 題，再跑 90 題，採最近秩 p50、p95。授權到返回證據的完整區間 p95 ≤ 500 ms。分列過濾、向量、重排、規劃、生成、整輪、冷啟、記憶體、磁碟、追趕、背景時間與雲端費用。費用須為零。

## 接入其他真實觀測

`node --import tsx scripts/memory-v2/eval/cli.ts run <新紀錄> <本機模組.ts>` 載入 `adapter.ts` 定義的 createAdapter。使用者需先授權對應的本機測試。各方法可獨立提供，沒有可靠觀測就省略。每題須隔離狀態。query 的 facts 是最終答覆所有原子值及各自引用，含無引文的事實。update 的 read 是操作完成後查詢期間讀到的資料，operations 是未經授權的副作用。organize 回傳可審候選及拒絕後重播的實測。benchmark 的 sample、finish 由引擎提供計時、實際資源及成本，時間單位為毫秒。
