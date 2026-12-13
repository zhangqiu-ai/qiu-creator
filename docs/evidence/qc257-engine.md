# QC-257 本地記憶引擎對照

**決策為 REJECT，保留 SQLite，不把 Hindsight 接入正式資料流。** 在 12 題主測語義題，Hindsight 對 SQLite 的 Hit@3 增益為 0 個百分點，未達 +10。4 題應棄答中仍有 3 題取了無關來源。補充題顯示中文向量檢索能找回低字面重疊的改寫，但無法彌補主測棄答失敗。

**主測不是盲測。** 核心開發者確認看過主測範例，在完整結果出爐前調整過 SQLite 領域詞表。主測滿分只能說明這批案例已被覆蓋。補充六題在 `0ce4df1f` 固定，首次結果封存在 `203defcf` 前未向核心開發者提供題目或結果，也未以此調整詞表。這是對詞表調整者保留的測試，題目在共用倉庫，沒有技術存取隔離。此後重跑均視為公開回歸。

### 實測對照

下表來自 2026-12-12 19:01 PST，以核心 `0446507524c056591086cf53746b123d6292f24b` 回放，起始一分鐘負載 14.22。與 18:59 首次補充試驗（14.46）逐題比對，三組全部 34 題的前三來源與排序均相同。首測時 service.ts 尚未提交（blob `b5f84e6c`），重跑為 `a2636b8f`，兩次 retrieval.ts 都是 `9f53bd64`。判準在 `386803e0` 固定。

| 主測指標 | 近期 6 | SQLite | Hindsight |
| --- | ---: | ---: | ---: |
| 有答案 Hit@3 | 13/24 | 24/24 | 24/24 |
| 首條來源正確 | 8/24 | 24/24 | 22/24 |
| 語義題 Hit@3 | 5/12 | 12/12 | 12/12 |
| 應棄答卻有回答 | 1/4 | 0/4 | 3/4 |
| 原始候選中曾出現撤回來源的題數 | 3/28 | 0/28 | 0/28 |
| 取文回答 p95（ms） | 0.025 | 5.403 | 36.601 |
| 寫入、重送與刪除合計（ms） | 0.062 | 59.755 | 822.043 |
| **另計補充題 Hit@3** | **1/6** | **0/6** | **6/6** |
| 補充題首條來源正確 | 1/6 | 0/6 | 5/6 |

- 三組主測均無跨範圍、舊版、未知或重複候選（各 0/28），錯誤個人化 0/1。最後引用跨範圍、舊版和已撤回來源均為 0/28。SQLite 和 Hindsight 通過更正、刪除、重送同版及重啟後核驗。近期組只模擬歷史讀取，不測寫入冪等。
- Hindsight 在第 13、17 題把價格與來賓排到正解之前。第 4 題查無琥珀卻回傳同項目經費，第 25、26 題刪除集合點後回傳受眾。三題都是無關回答，未見被刪原文復活。首次補充試驗的 Hindsight p95 為 75.558 ms、冷啟動 25.441 秒；負載和快取會影響單次量測。
- 服務 ready 後計時，包含首次查詢及重啟後查詢，不含啟動。SQLite 初始化含匯入、migration 和建立專案，耗時 1.388 秒。Hindsight 從啟動 pg0 到 ready 為 16.044 秒，重啟為 3.518 秒。使用已安裝檔案和空白資料目錄，未清系統頁快取。
- 每 100 ms 取樣啟動器、API、pg0/PostgreSQL 與子程序。兩段峰值 RSS 分別 772.3、553.1 MiB，CPU 約 8.433、3.830 秒。短命程序可能漏計，共享頁可能重複計。獨立 venv 加試驗目錄最多 1,010.0 MiB（含額外解壓檢查的套件副本，不含 uv 快取），其中模型與分詞檔 24,560,715 bytes。近期與 SQLite 回放結束時同一 Node 程序 RSS 為 68.4、173.2 MiB，回放 CPU 0.922、90.121 ms，非獨立程序峰值。
- 同步 retain 23 次（22 個版本與 1 次重送），23 份 usage 合計 0 個 LLM token。模型 API 費用合計 US$0。以該版 tokenizer 對合成文字含特殊符號另計，寫入 398、主測問句 315、補充問句 86 tokens，僅為輸入規模，未推定內部快取命中或實際 embedding 執行次數。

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

## 引擎與資料邊界

- 近期組重現 BOT 的「先取六筆，再篩選」策略，按最近到最早排列。每次 put 視為成功的歷史事件，問句只讀，不回填為下一筆對話。三組共用合成事件、文件／記憶分流、可見範圍、撤回核對與純取文的回答器。這是策略對照，未啟動 BOT 或模型。近期組保留原聊天，原始候選出現已刪來源的 3 題均被共同驗證層攔下，實際引用 0 次。
- SQLite 透過 openDatabase 跑正式 migrations，用 ProjectService 建同名近似的兩項目、停用兩者個人繼承，WorkService 建跨項目作品。記憶走 recordSource、command、recall、delete_source，逐筆核對來源與版本，文件走 WorkService.list/get。重啟重開資料庫與服務。更正用 home 寫入、bot 查詢，代表通道切換，未使用實機。時間題辨識月份，未測跨時區推理。
- Hindsight 透過 Node HTTP 呼叫臨時 bank 的同步 retain、recall 與 documents GET/DELETE。每個版本有獨立 document_id。更正先刪前版，重送同一來源驗證只有一個 memory unit。撤回時及重啟後核對 404，另驗仍有效的正例。僅允許數值埠、固定 127.0.0.1、不跟重定向，bank 由測試產生，標籤由合成範圍與類型映射，使用 any_strict。這是隔離試驗 adapter，沒有生產授權或原子雙寫保證。
- 獨立 pg0 0.18.1（PostgreSQL 18.7）、32 MB shared_buffers、Hindsight API slim 1.3.2。測試以 PyPI 版為準，未比對提案所引 Git commit 的逐檔一致性。API 由 macOS sandbox-exec 限制對外 TCP 只連本次資料庫回環埠。清空服務繼承環境、停用 MCP、worker、生成與自動整合。首次嘗試讓沙箱內的 API 自管 pg0，60 秒內未就緒，改由隔離啟動器先開 pg0，再啟動 API。保留 30 秒冷啟動門檻。
- 中文 [BGE small zh v1.5](https://huggingface.co/BAAI/bge-small-zh-v1.5)（MIT）的 [Xenova ONNX 量化版](https://huggingface.co/Xenova/bge-small-zh-v1.5/tree/75c43b069aac4d136ba6bc1122f995fedcfd2781)，512 維、CLS、L2 正規化、無前綴。ONNX Runtime 1.32.0 CPU、Transformers 5.27.1、tokenizers 0.23.3。native FTS 字典 simple、chunks 模式、RRF 融合，未用神經重排。召回 budget=low、max_tokens=1000，之後套用相同取文上限。
- 未執行生成式抽取、observations、整合、reflect 或主模型，這些能力、費用、衍生資料清理、完整備份還原、長期電量與真實工作量均為 NOT_VERIFIED。只測來源檢索、原文引用及受控生命週期。沒有正式資料、連線權杖、外部推理或付費流量。

## 重跑

實測環境為 Mac17,4 arm64、macOS 27.0.1、Node 24.14.0、pnpm 12.21.0、Playwright 1.65.1、better-sqlite3 13.2.0（SQLite 3.54.1）、uv 0.11.25、CPython 3.12.13。使用專案已備妥的 Node 依賴。Python 套件由 [requirements.txt](../../scripts/memory-eval/requirements.txt) 固定實測的 195 個版本。只供隔離評測，未加入產品依賴。刻意未安裝上游宣告但本路徑未用的 claude-agent-sdk 和 github-copilot-sdk，故 uv pip check 仍會報這兩項。測試不載入雲端權杖。

從包含腳本的 checkout 根目錄用 zsh 執行。CORE 須指向含正式 MemoryService、migration 和依賴的 checkout。本次分開執行，合併後兩者可同為 `$PWD`。安裝階段只下載套件與模型，重跑不需要外部推理服務。開始負載須低於 15。

```sh
set -eu
TEST="$PWD"
CORE=/Users/feature/code/qiu-creator-memory
E="$TEST/scripts/memory-eval"
T="$(mktemp -d /tmp/qc257.XXXXXXXX)"
export CREATORHUB_HOME="$T/home" UV_CACHE_DIR="$T/cache" UV_NO_CONFIG=1
mkdir "$CREATORHUB_HOME"
uv venv --python 3.12.13 --no-python-downloads "$T/venv"
export QC_HINDSIGHT_PYTHON="$T/venv/bin/python"
uv pip install --python "$QC_HINDSIGHT_PYTHON" --no-deps -r "$E/requirements.txt"
mkdir "$T/venv/model"
revision=75c43b069aac4d136ba6bc1122f995fedcfd2781
for f in onnx/model_quantized.onnx tokenizer.json config.json tokenizer_config.json special_tokens_map.json vocab.txt
do
  curl -qfsSL "https://huggingface.co/Xenova/bge-small-zh-v1.5/resolve/$revision/$f" -o "$T/venv/model/${f##*/}"
done
(cd "$CORE" && pnpm exec tsx "$E/evaluate.mjs") > "$T/report.json"
cat "$T/report.json"
QC_MEMORY_ROOT="$CORE" "$TEST/node_modules/.bin/playwright" test \
  --config "$E/playwright.config.mjs" --output "$T/playwright"
```

輸出 JSON 的 screening.decision 是採用篩選結果。略去 QC_HINDSIGHT_PYTHON 只跑近期與 SQLite，會明列 NOT_RUN。腳本自動移除每輪測試資料、停掉自己的 API 和 PostgreSQL。看完輸出後可用 `rm -rf -- "${T:?}"` 移除本次 mktemp 目錄、venv、模型及報告。

針對性驗證使用上述 Playwright runner（起始負載 12.77，3/3 通過，35.8 秒），涵蓋回環與重定向、原始候選違規偵測、實際三組回放。ESLint、Prettier 和 uv 離線套件版本核對通過（起始負載 14.22）。沒有產品畫面、模擬點擊、正式服務或整套 gate。測試可重現不等於引擎符合採用條件。
