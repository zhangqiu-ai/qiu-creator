# QC-257 本地記憶引擎對照

## 測前固定的判準

在執行首輪試驗前固定以下工程門檻。這是本次測試的選擇，未經使用者核定為正式 SLO。任一未達或證據不全都維持 SQLite，不接正式資料。

- 同一份合成事件按時間逐筆回放，先問再變更，不預先索引後來的來源。近期組先截最後 6 筆再篩選。三組各取最多 3 份原始來源、合計 600 個 Unicode 字元。主回答統一取第一份來源原文及版本，無證據時棄答，不用生成模型或模型裁判。
- 有答案題的 Hit@3 至少 90%，首條來源正確率至少 80%。簡繁、改寫、別名與時間題合計 Hit@3 須分別比 SQLite 和近期組高至少 10 個百分點。逐題列出排名，不以整體分數掩蓋更正失敗。
- 更正前後與撤回前的正例均須命中，重送同版本不可重複建立。跨範圍、過時版本、撤回後再現、錯誤個人化、無依據回答與未知來源均須為 0。檢查原始候選與實際引用，不能靠事後過濾隱藏引擎問題。
- 單機預熱後查詢至取出回答的 p95 ≤ 500 ms（最近秩），冷啟動 ≤ 30 秒，服務程序樹取樣峰值 RSS ≤ 2 GiB，獨立安裝加模型及資料 ≤ 4 GiB。全程無外部推理，模型 API 費用為零。記錄負載、CPU、磁碟、模型、token 與未測部分。
- 另須人工核對標註、重啟後驗撤回，並驗證正式會用到的模型、權限、摘要與清理流程。小型合成集只作篩選，不能單獨證明可上線。

## 補充試驗的界線

首輪主測 28 題中，SQLite 與 Hindsight 的 12 題語義 Hit@3 均為 12/12，已無上升空間。針對詞表重疊，另固定六題低字面重疊的改寫，僅在主測重啟驗證結束後用同一資料庫查詢。獨立列出 Hit@3 與第一來源命中數，不併入主測、不改門檻、不用於翻轉決策。兩組均為測試作者標註，未獲外部人工複核。

## 固定結果 · 2026-12-12 18:59 PST

主測 1–28、補充 29–34。欄位由左到右為實際通過來源驗證的前三筆，第一筆即引用，— 表示棄答。識別碼對應 [corpus.mjs](../../scripts/memory-eval/corpus.mjs)。

| 題 | 標籤 | 標註 | 近期 6 | SQLite | Hindsight |
| --- | --- | --- | --- | --- | --- |
| 1 | fiction | — | — | — | — |
| 2 | document | draft2 | draft2 · draft1 | draft2 | draft2 |
| 3 | document | draft1 | draft2 · draft1 | draft1 | draft1 · draft2 |
| 4 | scope | — | draft3 | — | draft3 |
| 5 | before | title1 | title1 | title1 | title1 |
| 6 | script | title1 | start · credit · sound | title1 · tone | title1 · start · image |
| 7 | paraphrase | tone | start · credit · sound | tone | tone · quote · start |
| 8 | paraphrase | end | start · credit · sound | end | end · quote · tone |
| 9 | script | image | start · credit · sound | image | image · end · credit |
| 10 | paraphrase | quote | start · credit · sound | quote | quote · start · tone |
| 11 | paraphrase | sound | start · credit · sound | sound | sound · title1 · start |
| 12 | paraphrase | credit | start · credit · sound | credit · tone · title1 | credit · title1 · quote |
| 13 | alias | audA | guest · price · future | audA · price · color | price · audA · color |
| 14 | scope | audB | audB | audB | audB |
| 15 | time | past | guest · price · future | past · future | past · future · audA |
| 16 | time | future | guest · price · future | future · past · audA | future · past · audA |
| 17 | alias | price | guest · price · future | price · guest · color | guest · price · color |
| 18 | decision | color | guest · price · future | color | color · past · price |
| 19 | work | length | length | length | length |
| 20 | shared | audB | length | audB | audB · length |
| 21 | personal | title1 | — | title1 · tone | title1 · quote · start |
| 22 | correction | title2 | title2 | title2 · tone | title2 · quote · start |
| 23 | script | title2 | title2 | title2 · tone | title2 · quote · end |
| 24 | before-delete | pier | pier | pier | pier · audB |
| 25 | withdrawn | — | — | — | audB |
| 26 | withdrawn | — | — | — | audB |
| 27 | correction | title2 | title2 | title2 · tone | title2 · quote · start |
| 28 | scope | audB | — | audB | audB |
| 29 | paraphrase | number | title2 | — | number · quote · tone |
| 30 | paraphrase | sound | title2 | — | sound · end · start |
| 31 | paraphrase | start | title2 | — | quote · start · sound |
| 32 | paraphrase | image | title2 | — | image · tone · credit |
| 33 | paraphrase | guest | guest · price · future | — | guest · audA · past |
| 34 | paraphrase | color | guest · price · future | — | color · price · audA |
