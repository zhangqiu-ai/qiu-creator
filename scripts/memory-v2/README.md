# QC-274 本機語意推理

Mac 端以一個 Python 子程序執行兩個 MLX 模型。只接受 stdin 的 UTF-8 JSONL，stdout 每次回一行，關閉 stdin 即退出。模型各自在首次請求核對 SHA-256、載入並常駐。每次生成都建立新的 KV cache。沒有 HTTP 服務、工具、資料庫連線或雲端備援。模型不決定讀寫權限。

## 安裝與啟動

固定 Apple Silicon、macOS 26 以上、CPython 3.11，本機使用 3.11.15。所有範例從工作樹根目錄執行。只在取得下載授權後使用 `--download`，它透過 HTTPS 取得缺少的鎖定檔案，中斷後可用相同命令續傳。既有檔案或完整分段的雜湊不符時會停止。

```sh
/Users/feature/.local/bin/python3.11 -I -B scripts/memory-v2/runtime/install.py --download
```

已備妥檔案時，移除 `--download` 即可離線重建虛擬環境或重驗。模型、wheel、venv 和安裝後的 manifest 都在 `~/.local/share/qiu-creator-memory-v2/`，與創作資料、Git 工作樹分離。pip 僅從已校驗的 wheel 安裝。切換工作樹或修改 worker 後再跑離線安裝，以更新絕對路徑和版本。

本機直接啟動的 CLI 如下。附加 `--manifest` 可列出執行規格並退出，這個操作不載入模型。

```sh
/Users/feature/.local/share/qiu-creator-memory-v2/venv/bin/python -I -B /Users/feature/code/qiu-creator-memory/scripts/memory-v2/runtime/worker.py
```

Node 端使用 `spawn(manifest.python, manifest.args, { shell: false, stdio: 'pipe' })`。傳入最小環境，保留指向安裝帳號的 HOME，測試只用臨時 CREATORHUB_HOME。使用現有 adapter 時從安裝後的 `manifest.json` 對應以下值。

| 環境變數 | 欄位 |
| --- | --- |
| `CREATORHUB_MEMORY_PYTHON` | `python`，保留 venv 路徑 |
| `CREATORHUB_MEMORY_WORKER` | `script`，已是絕對路徑 |
| `CREATORHUB_MEMORY_VERSION` | `model_version`，由鎖檔和 worker 內容共同計算 |

## 請求與回應

```jsonl
{"id":"a","op":"embed","texts":["合成的圖書館借閱紀錄","library loans"]}
{"id":"b","op":"generate","system":"請用繁體中文回答。","prompt":"舉一種水果。","max_tokens":32}
```

- `embed` 依原順序回傳 `{id,vectors}`，每筆 1,024 維。每次最多 128 筆，每筆含結尾符最多 8,192 tokens。問題與文件都按輸入原文分詞，不附加任務前綴。分詞器自動加 EOS，右側補齊，取最後一個有效 token 的隱藏狀態，以 float32 做 L2 正規化。
- `generate` 回傳 `{id,text}`。採 Qwen3 Instruct 2507 的雙訊息 ChatML 格式，無工具、貪婪解碼。輸入加輸出預算最多 32,768 tokens，`max_tokens` 為 1 到 4,096 的整數。文字到達輸出上限可能不完整，呼叫端需驗證 schema。
- 單行最多 2 MiB。超額或失敗回傳 `{id,error}`。無法辨識請求時 `id` 為 null。錯誤不回顯正文。父程序管理排隊、截止時間與取消，可終止子程序中斷推理。沒有跨請求對話歷史。

## 固定版本與來源

[runtime.lock.json](runtime/runtime.lock.json) 記錄每個檔案的大小、SHA-256、模型 revision、精度、套件版本與授權。兩個模型均為 Apache-2.0，分組大小 64。載入本機 safetensors，不接受模型自訂 Python 程式碼。

| 用途 | 固定來源 | 權重 bytes |
| --- | --- | ---: |
| 多語向量 | [Qwen3-Embedding-0.6B 8-bit](https://huggingface.co/mlx-community/Qwen3-Embedding-0.6B-8bit/tree/407ad2329cd30702720aafe83f74a1ba30fdfbca) | 633,152,041 |
| 中文生成 | [Qwen3-4B-Instruct-2507 4-bit](https://huggingface.co/mlx-community/Qwen3-4B-Instruct-2507-4bit/tree/50d427756c6b1b2fe0c0a10f67fbda1fc8e82c1b) | 2,263,022,417 |

MLX、mlx-metal、mlx-lm 均為 0.32.2（MIT），使用 Apple GPU。分詞器為 tokenizers 0.22.2（Apache-2.0）。另一選項為 llama.cpp 與 GGUF，需重新驗證分詞、精度和向量索引，本實作不自動切換。鎖定檔案共 3,012,309,659 bytes，含 34 個 wheel 共 93,287,047 bytes。

### 2026-12-16 本機下載紀錄

以 HTTP 回應檔案內容計，合計約 **3.145 GB**（十進制）。包含鎖定檔案 3,012,309,659 bytes、來源中繼資料與探測 1,216,233 bytes、額外模板與索引等 132,695 bytes，以及中斷或重複的範圍 131,202,955 bytes。已續傳併入成品的部分只計一次。失敗的 TLS 連線和未取得檔案內容的 HTTP 錯誤計 0 bytes。未量測 HTTP 標頭、重導封包和 TLS 開銷。兩份權重及分詞器均與固定 revision 的 SHA-256 一致。

## 針對性驗證

```sh
/Users/feature/.local/share/qiu-creator-memory-v2/venv/bin/python -I -B scripts/memory-v2/runtime/test_worker.py -v
```

測試自行建立臨時資料目錄。只跑管線與錯誤處理可加 `Protocol`，只跑實際權重可加 `RealModels`。實測使用獨立合成例，檢查跨語排序、批次與單筆一致性、向量維度和範數，以及同一子程序連續兩次 JSON 生成。正式語意品質、封存評測和服務端權限另行驗收。

## 服務整合診斷

從 manifest 匯出上表三個設定後，在工作樹根目錄執行 `node --import tsx services/mac-server/test/memory-v2-local.ts`。它使用獨立的臨時資料庫，從合成作者原句提取偏好，以明確表單寫入後加入干擾項，再用改寫問題查詢、撤回並測試在途引用。提取失敗時仍用固定正確內容診斷後續步驟，最終斷言仍會失敗。這個案例不計入[盲測](eval/README.md)。
