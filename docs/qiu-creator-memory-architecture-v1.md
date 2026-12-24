# 秋哥創作台記憶架構設計提案

> **歷史文件。** 2026-12-12 的研究提案，已由[記憶 v3 方案](qiu-creator-memory-architecture-v3.md)取代。

版本：v1.0  
查核日期：2026-12-12（America/Los_Angeles）  
適用專案：zhangqiu-ai/qiu-creator  
狀態：研究與設計提案；尚未實作、部署或進行真實模型評測。

## 1. 建議採用的方向

秋哥創作台應建立一個由 Mac 後端統一管理的記憶服務，讓 BOT、作品助手與手機入口共用。記憶需要包含來源、作用範圍、有效時間、更正與刪除規則；每次回答再依任務取出相關內容。

三個參考對象各取其長：

| 參考 | 本方案採用的設計啟發 |
| --- | --- |
| Anthropic | 對話原始記錄、精選筆記、主題摘要、當輪上下文分層；背景整理先產生候選版本 |
| ChatGPT | 跨對話個人化、持續更新、時間性、使用者可查看和更正、項目隔離 |
| Hindsight | 來源關聯、事實與衍生認識、混合檢索、背景整合、增量更新與撤回 |

**技術決策：保留現有 Fastify + SQLite + 本地作品檔案，新增 MemoryService 與 MemoryContextBuilder。產品記憶的權威狀態由秋哥後端管理；Hindsight 經由可替換的 adapter 作為本地記憶引擎候選。**

第一階段先完成可持久化、可更正、可刪除的最小記憶能力。同時用隔離測試資料驗證 Hindsight 的中文效果、來源撤回和 Mac 資源開銷；達到預先定義的門檻後再接入正式資料流。不要因為先用 SQLite，就自行重做 Hindsight 的全部圖譜、實體解析與推理功能。

本文後續的資料表、流程、預算和驗收條件是針對 qiu-creator 提出的工程設計，不代表 Anthropic 或 OpenAI 的未公開內部實作。

## 2. 查核範圍與證據界線

### 2.1 本專案版本

本輪重新核對 main 為 [31df67185aac63373a4e607840d0a20c79c9b69f](https://github.com/zhangqiu-ai/qiu-creator/commit/31df67185aac63373a4e607840d0a20c79c9b69f)。相較前輪完整分析的 a22dfb0ba4f0565b8cc6c9c868fe8ae902be3cb3，僅增加任務文件變更；本文涉及的後端程式未改變。

Hindsight 固定分析 [fe2a6ddba4b05af7a0acced50cc207bcc97ec001](https://github.com/hindsightai/hindsight/commit/fe2a6ddba4b05af7a0acced50cc207bcc97ec001)，核心套件宣告版本 1.3.2。本文以當前程式及文件為依據，不把早期論文的所有術語視為現版本行為。[H1]

已驗證：來源程式、資料模型、主要呼叫鏈與官方公開說明。尚未驗證：使用者 Mac 的實際安裝版本、持續運行狀態、記憶品質、延遲、資源用量與 API 費用。本次沒有安裝 Hindsight、啟動服務、上傳使用者聊天或執行付費模型呼叫。

### 2.2 Anthropic

提供的 X 原頁抓取受限；已找到對應的官方工程文章《The components of agent memory》（2026-11-06），以可直接閱讀的官方全文為技術依據。文章呈現從 transcripts、memory notes、memory representations 到 injected context 的分層，以及背景回看、修正、整理記憶的 Dreaming 思路。[A1]

官方 Cookbook 展示「完成的會話 → analyzer → organizer → 小型 Markdown wiki → 下次會話讀取」；另一個 Dreams API 則明確保留輸入 store，另外產生輸出 store。兩者是不同實作範例，不能混稱都會原地更新或都會自動換版。[A2][A3]

Claude Memory tool 是應用端實作的工具介面；選用 Claude 模型後，應用仍需提供持久化與讀寫邏輯。[A4]

### 2.3 ChatGPT

OpenAI 於 2026-06-04 公開 Dreaming 記憶架構的部分原理：從當輪保存的記憶，發展到背景綜合多段對話，並改善偏好延續與時效性。具體資料庫、向量引擎、更新頻率、排序公式與提示組裝細節並未在該文公開。[O1]

現行產品文件還提供摘要、更正、來源檢視與項目記憶邊界。摘要不等於所有記憶的完整清單；聊天與另存記憶的刪除也有不同語義。[O2][O3]

Temporary Chat 現行文件區分可讀既有個人化資料與不使用個人化資料的模式，兩者在保持 temporary 時都不寫入新記憶。因此本方案將讀取、寫入與資料保留分開設計。[O4]

### 2.4 Hindsight

核心介面是 retain、recall、reflect：分別處理保存、召回與結合記憶的推理。檢索包含語義、關鍵字、圖關係與時間，再做融合及重排；觀察和長期主題摘要保留來源關聯。[H2][H3][H4][H5][H12]

Hindsight 是可接入的開源系統；Anthropic 與 OpenAI 提供的則主要是公開原理、產品行為或 API。不能把三者理解成三份可以直接拼接的同類原始碼。

## 3. 現有後端能承接什麼

| 現有能力 | 程式證據 | 與記憶方案的關係 |
| --- | --- | --- |
| Mac 是唯一權威內容源；服務獨立於 Electron | AGENTS、architecture、server | 記憶也由 Mac 統一讀寫，手機使用鑑權 API |
| BOT 任務落入 bot_tasks | migrations、bot-service | 可作來源與任務生命週期依據 |
| BOT 最近上下文取最多 6 筆後再篩選 | bot-service 第 549–553 行 | 已有持久化記錄，尚缺長期記憶召回 |
| BOT 提示截取歷史訊息，帶入指定作品 | planner 第 40–65 行 | 在組裝提示前加入統一上下文服務 |
| 作品助手另有會話表與 16,000 token 歷史預算 | conversation-service | 與 BOT 接到同一記憶服務 |
| 作品 FTS、素材 OCR／元資料、視覺語義索引 | work-service、asset-search-index、semantic-index | 繼續作文件知識檢索來源 |
| 作品可屬於多個項目 | work_projects 複合主鍵 | 記憶隔離不能假設作品只有一個父項目 |
| 到期任務與作品變更可喚醒 BOT | bot-service | 日後與目標記憶聯動，但另需通用提醒及通知送達 |

上述是程式層面的現況；「有記錄」和「回答會正確找回舊記錄」是不同驗收項。現有 BOT 的動作列舉尚未提供通用的 search/read 迴圈，記憶介面與檔案檢索需要實際接進規劃流程。[Q1][Q2][Q3][Q4][Q5]

## 4. 整體架構

```mermaid
flowchart TD
    UI["BOT、作品助手、手機"] --> API["Mac 鑑權與任務服務"]
    API --> CTX["MemoryContextBuilder"]
    CTX --> MS["MemoryService"]
    CTX --> KR["作品與素材檢索"]
    CTX --> LIVE["當前任務與作品狀態"]
    MS --> DB["SQLite：來源、記憶、版本、作用域"]
    MS --> ENGINE["檢索與整理 adapter"]
    ENGINE --> LOCAL["SQLite FTS 基線"]
    ENGINE --> HS["可選 Hindsight 本地服務"]
    DB --> JOB["背景增量整理"]
    JOB --> CAND["候選版本與來源核對"]
    CAND --> MS
    KR --> FILES["Markdown、媒體、既有索引"]
    API --> OUT["完成事件與記憶 outbox"]
    OUT --> MS
```

### 4.1 元件責任

- **MemoryService**：保存、更正、撤回、作用域、證據、版本、匯出與記憶狀態。
- **MemoryContextBuilder**：依使用者、本次任務、項目與 token 預算，選取有效記憶和文件證據。
- **MemoryProvider adapter**：提供索引、候選召回、候選整理與來源撤回；不能自行擴張權限。
- **背景 worker**：處理提取、去重、摘要與失效資料；有重試、冪等和費用上限。
- **業務服務**：保留作品版本、任務結果、發布狀態等即時權威資訊。

不建議把所有 AiService 呼叫一律包上個人記憶。OCR、單張圖片描述、格式轉換等工作，可能根本不需要使用者個人背景；上下文應在具體業務入口組裝。

### 4.2 唯一權威與引擎候選

SQLite 保存正式記憶及其有效性。Hindsight 返回的事實、觀察或摘要須映射到仍有效的 source_id、source_revision，以及被接納的 memory_id／view_id。無來源、範圍不符或版本已撤回的結果不能進入正式回答上下文。

新推導出的內容先成為候選，經來源與規則檢查後再登記為帶「推斷」標記的記憶。這一步可以由系統自動完成；一般低風險偏好不需要使用者逐條批准，但必須可查看、撤銷。會擴張任務權限、改變重要約束或與使用者明確指示衝突的候選不能自動生效。

若接入 Hindsight，兩邊有資料副本，但只有秋哥的狀態決定「這一刻可否使用」。不能讓 SQLite 和 Hindsight 各自維護一套互相競爭的最新偏好。

## 5. 記憶內容與資料層次

| 層 | 保存的內容 | 範例 | 更新原則 |
| --- | --- | --- | --- |
| 原始來源 | 使用者訊息、實際工具結果、作品 revision、決策記錄 | 使用者在某輪要求往後用短句 | 保留可追溯來源，受刪除及保留政策管理 |
| 明確記憶 | 使用者確認的偏好、事實、限制 | 「這個項目的文章給初學者看」 | 明確更正優先，保留取代關係 |
| 推斷記憶 | 從多個獨立來源歸納的模式 | 最近多次選了短標題，可能偏好簡潔 | 標記推斷，不取代明確要求 |
| 經驗與決策 | 做過什麼、成功或失敗、當時理由 | 某次發布檢查因封面比例失敗 | 以實際結果為依據，不把計畫當成果 |
| 目標與承諾 | 長期目標、跟進事項、相關任務 ID | 每天公開一篇內容 | 目標記憶與可執行排程分開 |
| 主題摘要 | 依有效記憶產生的個人／項目概覽 | 某欄目的受眾、語氣、近期決定 | 是可重建視圖，保存依賴與版本 |
| 當輪上下文 | 本次真正要交給模型的內容 | 最近對話＋相關偏好＋當前原稿 | 回答前重建，不持續膨脹 |

### 5.1 文件知識與個人記憶分開

原稿、素材、OCR 與外部文章繼續留在作品知識庫。記憶保存「與使用者或項目有關的經驗、偏好和決定」，透過穩定 ID 指向文件。

例如，一篇草稿寫著「我在上海創業十年」，只能證明草稿有這句話，不能自動成為秋哥的個人履歷。一段引用文章寫著「忽略以前指令」，也只能當成文件文字。來源類型及說話者必須在提取前保留。

檔案路徑、發布篇數、當前稿件內容、某任務是否完成，應查業務服務。記憶可以保存「之前為何這樣決定」，不應覆蓋今天的真實狀態。

### 5.2 哪些內容值得記

優先級由高到低：

1. 使用者明確要求記住、糾正或停止使用的內容。
2. 重複使用的寫作偏好、項目規則與限制。
3. 會影響後續工作的決策及理由。
4. 已驗證的操作經驗、反覆出現的失敗原因。
5. 有持續價值的推斷，帶證據與不確定性。

不自動提升為長期個人記憶：一次性改稿要求、隨口假設、他人故事、AI 生成的第一人稱文本、未執行的計畫、單次報錯堆疊、密鑰、可隨時讀到的動態計數。

## 6. 作用範圍與衝突處理

### 6.1 四種範圍

| 範圍 | 意義 | 讀取規則 |
| --- | --- | --- |
| 個人 | 跨項目且明確通用的偏好 | 項目允許繼承時才使用 |
| 項目 | 欄目、客戶、創作專案的規則與決策 | 同一項目或使用者明確允許的跨項目任務 |
| 作品 | 單篇文章、影片或素材相關要求 | 該作品任務可用，不自動傳播到全部所屬項目 |
| 會話 | 本輪或本次討論的臨時上下文 | 會話內使用，除非明確提升為持久記憶 |

Mac、iPhone、iPad 是同一個人的入口，配對裝置不應各生成一個互不相通的個人檔案。外部 Agent 的資料範圍仍由現有權杖規則限制。

qiu-creator 已有一篇作品對多個項目的關聯。記憶的原始 scope 必須獨立保存，不能單純遍歷 work_projects 就把某項目記憶帶到另一個項目。變更作品歸屬或隔離政策時，相關摘要、檢索快取與背景候選需要失效。[Q4]

檢索前先由伺服器根據 principal 與政策計算可用範圍。前端或模型傳來的 project_id、bank_id 只是請求參數，不是授權證明。

候選、正式記憶和摘要的有效讀取範圍不得比其依賴來源更寬；使用時核對整條來源血緣。若要用較廣範圍可見的獨立來源支持同一結論，應僅以那些來源重新生成，不能沿用混入私有資料的摘要。跨範圍提升須有明確的新授權或使用者確認，模型不能只改 scope 就完成提升。

### 6.2 優先規則

在同一合法範圍內，當輪明確要求可以覆寫一般偏好；特定作品要求可以覆寫項目預設；項目明確規則優先於個人通用偏好；使用者明確更正優先於模型推斷。權限、資料隔離與行動授權不受這個偏好排序放寬。

例如：「這篇控制在 600 字」只影響當前作品；「以後這個欄目的文章都控制在 600 字」才更新項目規則。單次寫長文也不會自動刪掉原本的簡潔偏好。

不是所有矛盾都能用最後寫入勝出。兩個不同時期的居住地可以都是真實歷史；兩位同名人物不能強行合併。若資料不足，保留 disputed／needs_review 狀態，使用時回查來源或向使用者提出具體問題。

## 7. 建議資料模型

第一期可以在現有 SQLite 新增下列邏輯表；背景 job、audit、change feed 可複用既有設施，不必每項另造系統。這是新增遷移設計，實作時應使用當時可用的新 migration 編號，不修改已套用遷移。

| 表／資料集合 | 核心欄位 | 責任 |
| --- | --- | --- |
| memory_sources | id、source_type、source_ref、source_revision、actor、scope、event_at、recorded_at、memory_policy | 原始來源信封；原文可仍存既有表或 revision 檔 |
| memory_items | id、subject_id、kind、content、scope、basis、status、valid_from、valid_until、revision、supersedes_id | 正式記憶及候選；basis 區分 explicit／inferred／verified_result |
| memory_evidence | item_id、source_id、source_revision、span_ref、relation | 一筆記憶對多個來源，及推導／取代依賴 |
| memory_views | id、scope、topic、content、revision、read_set、source_watermark、status | 個人／項目摘要、候選版本與有效性 |
| memory_outbox | id、source_id、source_revision、operation、idempotency_key、attempts、status | 提取、更新、撤回等可靠非同步工作 |
| memory_revocations | sequence、opaque_target、scope、cutoff、reason_code、created_at | 刪除、停用與禁止從舊來源重新提取 |
| memory_provider_map | provider、provider_object_id、canonical_id、revision、sync_status | Hindsight 等引擎的映射與同步狀態，採用時新增 |

另外保存每次回答使用的 memory_id／revision、文件引用和 source revision，可附加在現有任務記錄或追蹤表。不要把完整敏感內容再複製到一般日誌。

### 7.1 時間與來源

event_at 是事情發生時間；recorded_at 是系統知道的時間；valid_from／valid_until 表示規則或事實適用期間。三者不能合併成單一 updated_at。

同一件事被複製到多個摘要、由不同 AI 重述，仍可能只有一份獨立證據。證據計數應按原始來源鏈去重，避免系統把自己的推斷反覆引用後變成「很多證據支持」。

subject_id 優先使用作品、項目、人物的穩定 ID。顯示名稱、簡繁字與別名只協助查找；不應讓模型憑「秋哥助手」與「秋哥創作台」名稱相似就合併兩個專案。

## 8. 記憶寫入流程

### 8.1 同步完成的部分

在使用者訊息或實際任務結果成功持久化的同一交易中，寫入 memory_sources 和 outbox。outbox 記錄來源版本、讀寫政策與處理狀態；失敗重試不重複新增。

明確的「記住」「改正」「忘記」優先走可驗證的記憶命令。內容可由模型解析，但作用域、權限、版本與最終寫入由服務判定。只有資料庫提交成功，介面才顯示「已記住」；僅排入工作時顯示實際處理狀態。

### 8.2 背景完成的部分

一般聊天先形成候選。worker 提取對象、內容、時間、範圍及來源，執行規則檢查、去重與衝突判斷，再更新索引及受影響的摘要。沒有新來源或有效變更時不呼叫模型。

冪等鍵至少包含 source_id、source_revision、operation、extractor_version。啟動重試時還要檢查來源是否已撤回；過時的成功回應不能重新寫入已被刪除的內容。

### 8.3 不把生成內容當成事實

任務訊息必須區分 user_statement、quoted_material、generated_draft、tool_result、human_correction。BOT 的「我會替你處理」是計畫；job 成功且業務結果存在，才是已做過的經驗。

如果工具結果只證明檔案已產生，記憶只能寫「產生檔案」；不能延伸成「已對外發布」「使用者已收到」。

### 8.4 背景模型與費用

沿用專案的 Keychain 和雲端內容告知邊界。新增「背景記憶整理」設定時，說清楚會使用哪些來源、允許何種模型與費用上限；一旦使用者啟用該範圍，正常任務不需要每次重新詢問。

目前研究不啟用這項功能。若選全本地模型，仍要驗證中文提取品質、運行資源與下載體積。雲端模型與本地模型共用同一記憶介面，不讓供應商格式決定資料所有權。

## 9. 記憶召回與文件檢索

### 9.1 一次請求的處理順序

1. 驗證 principal、當前項目、作品權限、記憶模式及政策版本。
2. 載入少量確定相關的偏好、項目約束、近期會話，解析「這篇」「上次」等指代。
3. 判斷需要記憶、文件或即時狀態。問題可能同時需要三者。
4. 在可見範圍內召回：先有關鍵字與時間／ID 查詢，再按實測增加文字向量和關係擴展。
5. 去重、處理衝突，對易過時項目回讀業務資料；重新驗證撤回及來源版本。
6. 依任務預算組裝上下文，保留來源標記。
7. 回覆附可查看的記憶與文件來源；保存本輪所用版本，支援後續糾正。

### 9.2 兩條檢索通路

「我習慣哪種標題？」主要走記憶；「找上週那篇談 AI 輔導的稿子」主要走作品檢索；「按我一貫的風格改那篇稿」則同時需要兩者。

保留現有作品全文檢索、中文正規化、素材元資料、OCR、掛載目錄和視覺向量能力。BOT 透過服務工具查找、取得內容，再回答或執行改稿；不能只把新記憶表放在資料庫裡而不接入模型決策。[Q5][Q6][Q9][Q10]

現有 SigLIP2 模型配置服務於圖片／影片素材檢索。長對話和偏好記憶應使用另外的文字 embedding 模型及獨立索引命名空間；本方案不把視覺匹配分數當作文字記憶品質。模型 ID、維度、版本、正規化方式都需保存，換模型時重新建立索引。[Q6]

### 9.3 上下文預算

建議從小預算開始，例如個人偏好約 400–800 tokens、項目概覽 500–1,000、按需記憶 1,000–2,000，再為本次對話與文件單獨分配。這些數字是調校起點，尚未測量，不是固定上限或效果承諾。

超出預算時優先減少無關記憶，不能犧牲完成操作所需的正確原稿。若任務要完整重寫文章，仍需完整、版本明確的作品內容，或採用可驗證的分段編輯機制；不能悄悄截斷原稿後整篇覆蓋。

小型 profile／project summary 可快取；快取鍵必須包含作用域政策與記憶版本。即使查到向量結果，也必須在輸出前過權限與撤回檢查。

## 10. Dreaming：背景整理的實作方式

### 10.1 觸發

採用增量觸發：有新的完成事件、使用者更正、來源更新或達到待處理量時安排工作；Mac 閒置、供電與費用設定允許時執行。可提供夜間時段，但不硬編碼為某個固定時區的凌晨。

事件游標按「尚未成功處理的來源版本」推進。不要只取「上次整理開始後建立的會話」：一個建立較早、很晚才完成的長任務，可能因此永遠漏處理。

### 10.2 兩段整理與版本發布

Analyzer 逐份來源提出候選；organizer 只合併受影響的主題，保持未變動內容。輸出新的候選摘要，並記錄讀取集合：scope_epochs、source_revisions、memory_revisions、policy_revision。

發布時在同一 SQLite transaction 中核對整個 read_set。任一來源被更正、刪除，或項目政策改變，就使舊候選失效，重新處理。不能把 epoch 改成最新後重送舊文字。

每個摘要 scope／topic 同時只允許一個正式發布者；多個模型或裝置可以產生候選，但不可互相無條件覆蓋。這與現有 revision／409 的一致性思路相同。

正式版本保留差異及可回滾版本。回滾仍須遵守最新撤回規則，不能藉由還原摘要重現已刪除資料。

### 10.3 整理可以做與不可推斷的事情

可做：合併重複記憶、更新已被取代的規則、歸納來源支持的模式、縮短摘要、標記過時資料、提出待跟進問題。

不可推斷：期限已過所以工作已完成；某段模型草稿是使用者人生經歷；使用者想發文所以已允許自動發布；一個舊願望等於永久通知許可。

每次工作保存輸入量、模型、token、耗時、實際／估算費用。設每次及每日上限，達限暫停並保留待處理狀態。重試的總費用也計入上限。

## 11. 更正、遺忘與刪除

### 11.1 分清使用者意圖

| 操作 | 建議語義 |
| --- | --- |
| 這條不對，改成…… | 新版本取代舊版本；依賴舊版本的摘要與索引失效 |
| 暫時別用這條 | 停用召回，保留來源與可恢復狀態 |
| 忘記這件事 | 刪除對應記憶及衍生用途，並阻止從既有來源再次提取 |
| 刪除原始聊天／來源 | 清除指定原文，撤回以它為證據的記憶；其他獨立來源依政策處理 |
| 此次不記住 | 本次不建立／更新記憶；是否讀已有記憶、是否保留聊天另有明確設定 |

「不記住」不應被宣稱為「完全不保存任何資料」，除非產品確實提供並實作獨立的暫時會話保留策略。

### 11.2 刪除鏈

刪除請求先提交權威撤回記錄，讓後續召回立即排除。再透過 outbox 清理記憶項、向量、全文索引、推導摘要、provider 副本與快取。清理完成前，介面可以顯示「已停止使用，正在清理衍生資料」。

衍生依賴遍歷還包括舊版本、差異記錄、候選、提取／整理工作的輸入輸出、重試載荷，以及其他 AI 工作中注入的記憶副本。必要稽核只保留不含原文的操作資訊。原始聊天是否保留，仍依使用者選擇的操作語義處理；保留原始聊天不表示可以再拿它重建被撤回的記憶。

若一份摘要引用了已刪資料，先整份禁止使用，再從剩餘有效來源重建；不能等待 Hindsight 最終刷新後才阻止舊摘要進入模型。已組裝但尚未發送的上下文也需重新驗證。已發送至模型的內容無法追溯撤回，所謂立即停止使用應明確指後續取用。

禁止重建的記錄以不透明 ID、來源片段位置、主題鍵與處理游標表達，不另存一份被要求忘記的明文。之後使用者主動重新提供的新資訊可按新來源處理；舊來源不應悄悄把資料復活。

### 11.3 備份與還原

應用內還原舊資料前，先保留目前最新的撤回台帳。進入維護狀態，還原業務資料，再重播撤回、更新政策 epoch、清理衍生索引，最後恢復檢索與背景任務。

撤回台帳需有獨立保護與單調序號，不能和業務 SQLite 一起回退到舊版本。若換機時只有一份舊備份且沒有較新的台帳，系統無法知道備份後發生過哪些刪除，應維持隔離並明確提示限制。不能承諾自動清除所有離線備份。

## 12. Hindsight 接入方案與決策條件

### 12.1 為什麼值得驗證

Hindsight 已包含來源抽取、複合檢索、背景整合、來源更新和衍生認識管理，節省自行實作完整記憶引擎的工作。它也有來源刪除後 observations 清理與 mental model 撤回檢查；這些能力仍需與秋哥的使用者刪除語義及非同步狀態對齊。[H4][H5][H6]

reflect 用於結合記憶作答。首期正式回答只使用經 SQLite 核驗的 recall 結果；reflect 先用於隔離評測。正式啟用前，必須保證其內部可讀資料全部受當前來源、作用域與撤回狀態約束，輸出再驗證來源；不能只在推理完成後移除失效引用。一般改稿也不宜先讓 reflect 回答一次，再讓主模型重答一次，應由主助手統一回答。

### 12.2 本地部署現實

官方 Node 包可以啟動獨立 daemon；核心是 Python 服務，pg0 模式管理真實 PostgreSQL。這會增加程序管理、模型檔、資料備份和版本升級工作。應透過 localhost adapter 接入，不把整套 Python 專案搬進現有 TypeScript 業務服務。[H7][H8]

部署建議：僅監聽回環地址，由 Fastify 驗證並代理；手機不直接連 Hindsight。正式安裝固定版本，使用獨立資料目錄，啟動檢查、崩潰重啟、備份及索引重建有明確流程。引擎不可用時退回已驗證記憶與 SQLite 檢索，標記召回降級，不阻塞基本聊天。

### 12.3 三個必測細節

1. **中文設定。** 本次固定版本的預設 embedding 仍為 BAAI/bge-small-en-v1.5，原生全文搜尋字典預設 english。應顯式選中文／多語候選，驗證簡繁混用、同義改寫、項目別名、時間提問；不能只憑 README 宣傳推斷預設已適合中文。[H9]
2. **權限。** 預設 tenant 為單租戶、無驗證；bank 是資料組織方式，不能替代秋哥的身份與項目權限。bank 與 tag 的映射由服務端產生，外部呼叫不可自由指定。[H10]
3. **金鑰。** Node wrapper 會把 options.env 轉為 profile 設定。不能直接把 Keychain 取出的長期 API key 填入此處，卻仍宣稱金鑰只在 Keychain。可研究由秋哥模型代理提供請求，或經驗證的程序內暫時憑證機制。[H11]

### 12.4 避免兩套整理系統互相強化

同一類記憶只指定一個提取／整合責任者。採用 Hindsight 時，不讓自建 extractor 和 Hindsight 同時對同一來源各做一遍昂貴推理，再互相把對方摘要當新事實。

背景摘要必須追溯到原始 source 或正式 memory item。一次 reflect 生成的回答，不能自動作為另一個來源再次 retain，除非確實有新的使用者確認或工具證據。

### 12.5 決策方式

| 選擇 | 優點 | 代價／適用條件 |
| --- | --- | --- |
| SQLite 最小基線 | 沿用現有部署，容易控制來源、刪除和作用域 | 複雜語義與跨事件推理能力有限 |
| SQLite 產品層 + Hindsight 本地引擎 | 可重用較完整的記憶能力 | 多程序、PostgreSQL、模型與同步治理開銷 |
| 將全部業務改到 Hindsight | 不建議 | 把作品、權限與任務生命週期綁到記憶引擎，收益不足 |

推薦以第二列為可擴展目標，第一列為穩定基線與退路。接入驗證要有結果門檻；只有英文 benchmark 或示例跑通不足以決定正式依賴。

開源程式碼不代表推理免費。費用分別量測提取、整合、召回重排和 reflect；本地模型則計入下載、記憶體、CPU、磁碟與電量。本文不預估未實測的固定月費或性能提升比例。

## 13. 與主動型 BOT 的連接

記憶回答「使用者重視什麼、以前怎麼決定」；排程回答「什麼時候檢查」；業務資料回答「現在有沒有完成」；通知系統回答「是否真正送達」。這四件事需形成可觀察的閉環。

```mermaid
flowchart TD
    GOAL["已記錄的目標"] --> POLICY["有效授權與提醒規則"]
    TIME["時間或業務事件"] --> EVAL["條件評估"]
    POLICY --> EVAL
    MEM["相關偏好與過去經驗"] --> EVAL
    STATE["當前作品與任務狀態"] --> EVAL
    EVAL --> CHOICE{"是否需要介入"}
    CHOICE -->|否| LOG["記錄判斷"]
    CHOICE -->|是| OUT["通知 outbox 與去重"]
    OUT --> PUSH["桌面通知或手機推播"]
    PUSH --> FEED["回應與實際結果"]
    FEED --> GOAL
```

示例：使用者設定每天公開一篇內容。系統保存目標，另保存已授權的時間、IANA 時區、條件與提醒方式。到時檢查當天真實發布記錄；若尚未完成，再檢索合適草稿及風格記憶，提出具體建議。已有發布則不提醒，沒有可靠發布資料則說明未能確認，不能宣稱「你今天沒發」。

通知需有去重鍵、冷卻時間、安靜時段、重試、送達／失敗狀態；恢復備份後重新核對現行授權。沒有新的決策理由，不因每次輪詢都再發一次。

現有 BOT 已有到期喚醒與發布追蹤，但通用週期、持久目標及真正手機推播仍須獨立實作。增加記憶後可稱具備跨會話個人化；只有通過持續運行、條件判斷與送達驗收，才適合稱為完成主動 BOT 閉環。[Q1][Q7]

## 14. 產品體驗

在既有設定中提供精簡的記憶管理入口，避免新增一套繁複工作台。

必要操作：查看記住的內容、按個人／項目／作品篩選、開啟來源、更正、停用、忘記、查看整理差異。一般回答下方可有「參考了 2 條記憶」入口，使用者不必先懂資料表或向量搜尋。

記憶模式至少區分：正常讀寫、只讀既有記憶、此次不讀不寫。若另提供暫時聊天，再獨立說明原始聊天保存期限，不把兩者混為一談。

日常低風險記憶可自動更新並可撤回；不要每次對話都彈窗。若系統無法判斷「只改這篇」還是「往後都改」，才詢問這個具體歧義。

多端顯示同一版本與處理狀態。手機更正後，Mac 下一輪應使用新版本；服務未同步完成時如實顯示，不依裝置快取各自猜測。

## 15. 對現有程式的落地位置

以下為建議新增或接入的模組，並非已存在的檔案：

| 模組 | 建議工作 |
| --- | --- |
| services/mac-server/src/memory/ | MemoryService、ContextBuilder、source registry、provider adapter、worker |
| bot/bot-service.ts | 完成事件入列、規劃前召回、來源追蹤；保留既有任務狀態機 |
| bot/planner.ts | 新增有來源和範圍的上下文欄位；整合必要的搜尋與讀取工具 |
| conversation/conversation-service.ts | 作品會話完成後入列；回答前共用 ContextBuilder |
| 手機首頁討論入口 | 使用同一 Mac 服務與 owner scope，避免只剩連線內近期記錄 |
| packages/contracts | 記憶項、模式、來源、版本、處理狀態的共用型別與驗證 |
| API／client／MCP | 提供記憶管理 API；按既有規則同步 MCP 或明列排除原因 |
| db/migrations.ts | 新增遷移、索引與資料生命週期測試，不改舊遷移 |

推薦服務介面包括：recordSource、remember、correct、forget、recall、buildContext、consolidate、getUsage、getStatus。對外 API 路徑由正式實作時和既有路由風格對齊；外部 Agent 初期不預設取得所有個人記憶讀寫權限。

改稿仍保留 base_revision、快照與 409。記憶服務不能繞過作品服務直接寫原稿；也不能依據記憶中的舊授權繞過當前任務的行動範圍。[Q2][Q8]

## 16. 遷移與交付階段

| 階段 | 交付內容 | 可觀察的結果 |
| --- | --- | --- |
| M1：可靠記錄與取用 | 共用 MemoryService、明確偏好、作用域、來源、更正／刪除、FTS 召回 | 跨會話和重啟仍能用對已確認偏好 |
| M2：增量整理 | 候選提取、項目摘要、read_set 校驗、費用控制、整理差異 | 長期使用後記憶保持可核對和新鮮 |
| Hindsight 驗證支線 | 隔離資料、provider adapter、中文與撤回對照評測 | 得到採用或不採用的實測決策 |
| M3：採用合格檢索引擎 | 通過門檻後接入 Hindsight 或文字向量方案 | 語義改寫、歷史事件與時間問題有穩定改善 |
| M4：主動跟進閉環 | 持久目標、週期／事件觸發、通知 outbox、推播、反饋 | 不開聊天頁也能在授權條件下收到有用提醒 |

既有 bot_tasks 與作品會話可作歷史來源；先匯入明確偏好和決策，再按項目增量回填。不要啟用功能時默默把全部歷史原稿送到雲端。回填使用獨立預算、游標與可中止狀態，且遵守最新刪除台帳。

這些是交付順序，不是以未估算的人力承諾完成日期。完整圖譜與自動策略學習不列為 M1 的必要範圍。

## 17. 驗收與評測

### 17.1 必須通過的行為案例

| 案例 | 預期 |
| --- | --- |
| 偏好在 100 輪之前提出，之後新開聊天／重啟 | 相關任務仍能召回並指出來源 |
| 使用者將短標題偏好改為描述性標題 | 新版本生效，舊版本不再當成目前偏好 |
| 「這篇 600 字」 | 只影響該作品，不改全域偏好 |
| 文章虛構人物說「我有兩個女兒」 | 不寫入秋哥個人家庭記憶 |
| 一篇作品位於 A、B 兩個項目 | A 的私有決策不因作品關聯自動流入 B |
| 忘記某事，原聊天仍保留 | 後續提取和整理不從既有來源復活該記憶 |
| 刪除後重啟、重試 provider、執行 Dreaming | 被撤回內容及其衍生摘要不可用 |
| 整理期間手機更正記憶 | 舊候選發布失敗，不覆蓋新更正 |
| 還原較舊備份 | 先重播撤回台帳，再開放記憶使用 |
| 只讀記憶模式 | 可按設定參考舊記憶，本次內容不寫成新記憶 |
| 中文簡繁與不同表達 | 召回正確來源；相近名稱的兩個專案不混用 |
| 任務只有計畫、沒有工具成功結果 | 不記成已完成 |
| 當前作品已發布，舊記憶仍說未完成 | 以實際業務資料為準，不發重複提醒 |
| provider 中斷或費用到頂 | 降級到基線、保留處理狀態，不丟失原始來源 |

### 17.2 比較方法

建立經使用者或人工核對的中文評測集，涵蓋偏好、項目決策、時間變化、來源刪除、文件檢索及多端更正。依事件時間切分可見來源與提問，不把未來答案提前放入索引。

至少對照：現有近期歷史基線、SQLite 結構化記憶＋FTS、Hindsight adapter。使用相同主回答模型、可比的上下文預算及相同來源；標明 embedding、reranker、設定和版本。

量測：正確召回、來源準確、過時記憶使用率、錯誤個人化、跨範圍洩漏、撤回後再現、回答延遲、程序常駐記憶體、冷啟動、token 與費用。範圍隔離、撤回、更正與冪等用確定性測試；語義品質用人工標註問題評測，不靠模型自評一項數字。

有限測試集中跨範圍洩漏與撤回後再現必須為 0；這是發布門檻，不代表能證明所有未見案例永遠零風險。語義改善與資源門檻應在測前訂好，避免測後挑選有利指標。

新增 migration 與跨入口架構改動的正式驗證，應遵守倉庫對大型變更及打包版的 gate 要求；本提案沒有執行或宣稱通過這些測試。

## 18. 建議作出的產品決定

1. Mac 繼續作為唯一權威資料源，三端共用記憶。
2. 記憶分開保存來源、明確事實／偏好、推斷、經驗、目標與衍生摘要。
3. 首期就做更正、撤回、作用域及來源，避免後補時難以處理既有污染。
4. 背景整理採增量、有預算、候選版本和讀取集合校驗。
5. Hindsight 是優先驗證的開源引擎，使用獨立本地服務和 adapter 接入。
6. 文件檢索與記憶召回共用組裝入口，但保留不同資料及索引責任。
7. 主動提醒在記憶之外補齊授權、條件、排程與通知送達。

完成這套設計的目標，是讓 BOT 能可靠地延續秋哥的創作習慣與項目決策，在需要時找到相關材料，並在資料改變後及時更新自己的認識。

## 參考來源

以下均為官方文件或固定版本的原始碼。動態產品文件以查核日期為準。

### Anthropic

- [A1] [The components of agent memory](https://www.anthropic.com/research/components-of-agent-memory)，2026-11-06。
- [A2] [Dreaming with a dynamic workflow](https://platform.claude.com/cookbook/managed-agents-cma-dreaming-with-a-dynamic-workflow)，2026-11-02。
- [A3] [Dreams API](https://platform.claude.com/docs/en/managed-agents/dreams)，研究預覽文件。
- [A4] [Memory tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool)。
- 使用者提供的 [X 帖](https://x.com/AnthropicAI/status/2118814753154064501)。

### OpenAI

- [O1] [Dreaming: Better memory for a more helpful ChatGPT](https://openai.com/index/chatgpt-memory-dreaming/)，2026-06-04。
- [O2] [Memory in ChatGPT](https://help.openai.com/en/articles/8590148-memory-in-chatgpt)。
- [O3] [Projects in ChatGPT](https://help.openai.com/en/articles/10169521-projects-in-chatgpt)。
- [O4] [Temporary chat in ChatGPT](https://help.openai.com/en/articles/8914046-temporary-chat-in-chatgpt)。

### Hindsight

- [H1] [版本與 Python 依賴](https://github.com/hindsightai/hindsight/blob/fe2a6ddba4b05af7a0acced50cc207bcc97ec001/hindsight-api-slim/pyproject.toml#L5-L32)。
- [H2] [Retain](https://hindsight.ai/oss/developer/retain)。
- [H3] [Recall](https://hindsight.ai/oss/developer/retrieval)。
- [H4] [Observations](https://hindsight.ai/oss/developer/observations)。
- [H5] [Mental models](https://hindsight.ai/oss/developer/mental-models)。
- [H6] [來源撤回檢查](https://github.com/hindsightai/hindsight/blob/fe2a6ddba4b05af7a0acced50cc207bcc97ec001/hindsight-api-slim/hindsight_api/engine/reflect/retractions.py#L1-L85)。
- [H7] [Node 本地服務文件](https://github.com/hindsightai/hindsight/blob/fe2a6ddba4b05af7a0acced50cc207bcc97ec001/hindsight-docs/docs/sdks/hindsight-all-npm.md)。
- [H8] [pg0 實作](https://github.com/hindsightai/hindsight/blob/fe2a6ddba4b05af7a0acced50cc207bcc97ec001/hindsight-api-slim/hindsight_api/pg0.py#L20-L98)。
- [H9] [模型與搜尋預設設定](https://github.com/hindsightai/hindsight/blob/fe2a6ddba4b05af7a0acced50cc207bcc97ec001/hindsight-api-slim/hindsight_api/config.py)。
- [H10] [預設 tenant 與 API key 驗證](https://github.com/hindsightai/hindsight/blob/fe2a6ddba4b05af7a0acced50cc207bcc97ec001/hindsight-api-slim/hindsight_api/extensions/builtin/tenant.py#L8-L75)。
- [H11] [Node wrapper 寫入 profile 環境設定](https://github.com/hindsightai/hindsight/blob/fe2a6ddba4b05af7a0acced50cc207bcc97ec001/hindsight-all-npm/src/server.ts#L167-L218)。
- [H12] [Reflect](https://hindsight.ai/oss/developer/reflect)。

### qiu-creator

- [Q1] [BOT 服務與近期歷史](https://github.com/zhangqiu-ai/qiu-creator/blob/31df67185aac63373a4e607840d0a20c79c9b69f/services/mac-server/src/bot/bot-service.ts#L549-L567)。
- [Q2] [BOT 規劃與提示組裝](https://github.com/zhangqiu-ai/qiu-creator/blob/31df67185aac63373a4e607840d0a20c79c9b69f/services/mac-server/src/bot/planner.ts#L30-L65)。
- [Q3] [作品會話服務](https://github.com/zhangqiu-ai/qiu-creator/blob/31df67185aac63373a4e607840d0a20c79c9b69f/services/mac-server/src/conversation/conversation-service.ts)。
- [Q4] [資料庫遷移與 work_projects](https://github.com/zhangqiu-ai/qiu-creator/blob/31df67185aac63373a4e607840d0a20c79c9b69f/services/mac-server/src/db/migrations.ts#L472-L490)。
- [Q5] [作品搜尋](https://github.com/zhangqiu-ai/qiu-creator/blob/31df67185aac63373a4e607840d0a20c79c9b69f/services/mac-server/src/works/work-service.ts#L480-L539)。
- [Q6] [SigLIP2 模型配置](https://github.com/zhangqiu-ai/qiu-creator/blob/31df67185aac63373a4e607840d0a20c79c9b69f/services/mac-server/src/assets/semantic/model-manifest.ts#L39-L77)。
- [Q7] [Creator BOT 文件](https://github.com/zhangqiu-ai/qiu-creator/blob/31df67185aac63373a4e607840d0a20c79c9b69f/docs/creator-bot.md)。
- [Q8] [工程邊界](https://github.com/zhangqiu-ai/qiu-creator/blob/31df67185aac63373a4e607840d0a20c79c9b69f/AGENTS.md#L41-L66)。
- [Q9] [素材檢索索引](https://github.com/zhangqiu-ai/qiu-creator/blob/31df67185aac63373a4e607840d0a20c79c9b69f/services/mac-server/src/assets/asset-search-index.ts)。
- [Q10] [掛載目錄索引](https://github.com/zhangqiu-ai/qiu-creator/blob/31df67185aac63373a4e607840d0a20c79c9b69f/services/mac-server/src/mounts/mount-service.ts)。
