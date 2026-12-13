# Mac 創作 Bot 的本機 LoopX

Mac 服務持續排程、執行和取消工作。LoopX 在本機保存工作認領、進度和結案證據。Mac 和手機共用同一個服務，手機無須安裝 LoopX。服務只在啟動時檢查指定的安裝。未設定、版本標記錯誤或缺少啟動檔時，`available()` 回傳 `false`，新工作可走原生排程。已指定 LoopX 的工作遇到執行錯誤會通知主控，不會假裝結案。

## 臨時安裝與測試

從倉庫根目錄執行。需要 macOS 的 `sandbox-exec`、Python 3.11.15、`uv` 及 Node 22.23.3（SQLite 3.51.3）。預設 Node 路徑是 `~/.nvm/versions/node/v22.23.3/bin/node`，可用 `--node` 指定同版本。主服務的 Node 版本無須切換。

```sh
base=$(mktemp -d /private/tmp/qc-loopx.XXXXXXXX)
export CREATORHUB_HOME="$base/host"
export CREATORHUB_LOOPX_DIR="$base/runtime"
mkdir -m 700 "$CREATORHUB_HOME"
python3.11 -I scripts/loopx/runtime.py install --dir "$CREATORHUB_LOOPX_DIR"
python3.11 -I scripts/loopx/runtime.py doctor --dir "$CREATORHUB_LOOPX_DIR"
QC_TEST_LOOPX_DIR="$CREATORHUB_LOOPX_DIR" pnpm --filter @qiu-creator/mac-server exec vitest run test/bot-loopx.test.ts
```

安裝必須明確給未存在的專用目錄，放在創作資料目錄之外。只下載指定的 PyPI wheel。離線安裝可在 `install` 後加 `--wheel /path/to/loopx-2.4.2-py3-none-any.whl`。安裝器先核對 SHA-256，再以離線、無額外依賴模式裝進專用 venv 並複製 Node。保留原 Python 安裝，venv 仍會使用它。安裝器在完成診斷後才寫版本標記。更新橋接腳本時請另建新目錄驗證，沿用舊安裝會執行舊腳本。

啟動測試用 mac-server 時，讓該程序繼承上面兩個 `CREATORHUB_*` 變數。若測試框架自行建立臨時主庫，只要另傳 `CREATORHUB_LOOPX_DIR`。以本機問候等不需模型的工作驗證，確認工作 `engine` 是 `loopx`。查詢時使用服務實際的 `CREATORHUB_HOME` 和工作 UUID。

```sh
python3.11 -I scripts/loopx/runtime.py inspect --dir "$CREATORHUB_LOOPX_DIR" --job "$job_id"
```

`doctor` 使用獨立的臨時 Goal，跨程序核對認領、讀取租約、結案、讀回收據與證據，之後清掉該 Goal。`inspect` 查既有工作。測試結束後先停止該服務，再清理本次測試目錄。不要刪除仍需復用的安裝或狀態。移除環境變數後重啟服務即可停用。

## 工作與證據

同一主庫共用 `creator-jobs` Goal 和註冊代理 `creator-bot`。本機以主庫實際路徑的 SHA-256 選取 `state/<雜湊>`。重啟要沿用同一安裝與主庫位置。每次呼叫都會啟動短命子程序，跨呼叫復用 LoopX 的 SQLite 狀態。無需雲端、模型、帳號、背景連接埠或 Git 工作樹。

| 主控操作 | LoopX 寫入與驗證 |
| --- | --- |
| `claim(id)` | `bootstrap`、`register-agent` 建立或復用 Goal。以 `job-<uuid>` 作為 `todo add` 的操作 ID，再讀取當前狀態。用 `todo claim` 取得硬租約，依該次授權執行 `todo update`，記錄 `running`。 |
| `finish(id, outcome, digest)` | 以原始操作收據查出 Todo，重新確認租約。用 `todo complete --no-follow-up` 原子結案和釋放租約，讀回 `note` 和 `evidence`。 |
| `reconcile(id, outcome, digest)` | 認領或結案回覆遺失時，先查 `job-<uuid>` 的建立收據，再讀取現況。只處理既有 Todo，不建立 Goal 或 Todo，也不執行創作工作。 |
| `close()` | 中止當前子程序、拒絕排隊呼叫。已提交的 LoopX 狀態保留，下一次可依 UUID 重查。 |

每筆 Todo 的工作是記錄該次交辦的最終結果。Agent Todo 沒有獨立的取消狀態。`status=done` 表示結案紀錄已完成，實際結果看 `note=succeeded|failed|cancelled`，`evidence=sha256:<64 位十六進位>`。這是主控提交的摘要，無法由 LoopX 獨立判定作品品質。停止模型或其他業務操作由主控負責，之後呼叫 `finish(..., 'cancelled', ...)`。關閉服務不等於取消工作。

同一控制器合併並行的相同請求，跨程序用檔案鎖序列化。租約上限 24 小時，下一次認領或結案時重新檢查。一般 `finish` 要求已有認領與 `running` 紀錄，已結案工作不能重新認領。相同結果和摘要可重送，衝突會拒絕。主控重送須沿用首次的摘要，排程重試時間等易變欄位應排除在摘要之外。主控仍負責避免重複執行模型或寫入正文。

列表、交辦重送和停止操作均按當前可見性傳回記憶引用。首次結案時固定當下任務回應的 SHA-256，僅保存摘要供對帳。引用日後撤回會從介面與重送回應移除，重啟後重試仍沿用原摘要。升級前待對帳的任務保留原本不含引用的計算方式。

## 認領失聯後的對帳

主控先確定最終結果與摘要，再呼叫 `reconcile`。它與 `claim`、`finish` 共用同一把跨程序鎖。若已有 Todo，但程序在認領或寫入進度前中斷，對帳會取得有效租約，直接按指定結果結案，不會把失敗或取消改記成功。

| 回傳值 | 判定 |
| --- | --- |
| `settled` | 已結案且有完成收據，結果和摘要一致。也包含本次復原租約並完成寫入、讀回核對的情況。 |
| `absent` | 尚未建立 Goal，或 LoopX 明確回覆沒有這筆建立收據。只代表目前安裝和主庫位置查無紀錄，不能據此重新送出付費工作。 |
| `conflict` | 已結案的結果、摘要或收據不符，或 Todo 處於其他狀態、由其他代理認領。保留原狀供主控核對。 |

查詢錯誤、登錄檔不一致、逾時、關閉或無法辨識的子程序回覆會拋出錯誤。主控可保留原始結果與摘要稍後重試。舊安裝的橋接腳本沒有 `reconcile`，請在獨立測試目錄安裝新版驗證。不同安裝的狀態不會自動共用。

## 隔離與來源

- 子程序只收固定命令、UUID、結果和雜湊。環境採白名單，使用獨立 HOME、TMPDIR 和工作目錄，`LOOPX_EFFECT_RUNTIME_TRANSPORT=stdio`、`LOOPX_USAGE_PING=0`、`DO_NOT_TRACK=1`。macOS 沙盒禁止網路、限制檔案內容讀取，持久寫入限於對應的狀態目錄。服務不轉送子程序輸出，每次執行上限 30 秒。
- [LoopX 2.4.2](https://pypi.org/project/loopx/2.4.2/) 採 Apache-2.0。wheel SHA-256 為 `e9548f3d71e3d2991eb3b8d9760426d3882602bc1ec8eb5602d0054575327fb2`。核對該版公開套件中的 `loopx/entrypoint.py`、`control_plane/coordination/todo_create.ts`、`task_lease_proof.ts` 和 `todo` CLI 說明。這條流程走本機 Todo 租約，未呼叫 quota 或 refresh-state，也不傳送交付工作樹。替代方案是原生本機排程。未增加 pnpm 依賴。
