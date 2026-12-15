# launchd 常駐服務（範本）

`com.qiu-creator.mac-server.plist` 讓 Mac 服務獨立於 Electron 常駐：登入即啟動、崩潰自動重啟，關掉 Electron 視窗不影響 API。

> 範本由 `deploy/qc.sh` 渲染與載入。正式建置、安裝與 `launchctl` 由「項目發版」會話在使用者明確要求時執行（見 AGENTS.md「發版邊界」）。開發與測試不要載入它。

## 安裝形式（2026-11-18 使用者決定，QC-030）

服務以**建置產物**安裝，和倉庫分開：改程式碼不影響正在用的版本，升級靠重新建置與安裝。

| 位置 | 內容 |
| --- | --- |
| `~/Library/Application Support/qiu-creator/loopx/` | 創作 Bot 的 LoopX 專用目錄，包含 `lib/`、`version` 和 `state/`。升級、回滾和解除安裝都保留它。 |
| `~/Library/Application Support/qiu-creator/server/` | 建置產物：`server.mjs`、`node_modules/`（原生模組）、`bin/node`、`build-info.json`、Agent CLI `creatorhub.mjs` 與 `bin/creatorhub`（QC-094）、圖中文字辨識 `bin/qc-ocr`（QC-142）、公網中轉的隧道程式 `bin/frpc` 與 `bin/frpc.LICENSE` |
| `~/CreatorHub/` | 資料（`CREATORHUB_HOME`）：原稿、媒體、`data/creatorhub.sqlite`、`backups/` |
| `~/Library/Logs/qiu-creator/` | 日誌 |
| `~/Library/LaunchAgents/com.qiu-creator.mac-server.plist` | 本範本替換佔位符後的檔案 |

建置產物不靠 tsx，也不靠倉庫的 `node_modules`：

- `server.mjs` 是 esbuild 打包的服務，包含所有純 JS 依賴與 `@qiu-creator/*` 套件。
- `node_modules/` 只放不能打包的套件和它們的依賴：原生模組 better-sqlite3、@napi-rs/keyring、sharp（含 libvips），會從自己套件目錄讀檔的 @fastify/swagger-ui，以及執行期才 import `strtok3` 的 file-type。複製時解開所有符號連結。
- `bin/node` 是建置時用的 Node（目前 24），和原生模組的 ABI 一致。Homebrew 升級 Node 不會弄壞已安裝的服務。
- `bin/qc-ocr` 是建置時用 `xcrun swiftc` 編譯的 macOS Vision 辨識器（建置機需要 Xcode 或 Command Line Tools）。缺少它時安裝器拒絕這份建置。
- `bin/creatorhub` 是 Agent 用的 CLI（`creatorhub mcp` 是 MCP 伺服器），用 `bin/node` 執行打包好的 `creatorhub.mjs`。它在 `server/` 裡，所以升級和回滾會跟著服務一起換。安裝器的報告會印出這條路徑和 MCP 設定；App 的「設定 › Agent 與 MCP › 複製 MCP 設定」也會帶出它（QC-094）。

`/health` 會回 `version`、`commit`（工作目錄有未提交修改時，結尾是 `-dirty`）和 `built_at`。

## 創作 Bot 的 LoopX

launchd 透過 `CREATORHUB_LOOPX_DIR` 指向上表的固定目錄。服務只在啟動時檢查。安裝器不會安裝 LoopX，缺少執行環境時服務仍可能健康並使用原生排程。請在第一次升級前完成以下檢查。執行環境與 `server` 同層，不能放在創作資料夾、工作樹、暫存目錄或 `server*` 裡。

從核准的候選原始碼根目錄執行。使用 [LoopX 安裝器](../../scripts/loopx/runtime.py) 固定的 2.4.2 wheel 與 SHA-256、Python 3.11.15、`uv`、Node 22.23.3（SQLite 3.51.3）及 macOS `sandbox-exec`。保留穩定安裝的 Python，venv 會連回它。服務本身仍用產物內的 Node 24。

```sh
(
  set -eu
  runtime="$HOME/Library/Application Support/qiu-creator/loopx"
  if [ ! -e "$runtime" ] && [ ! -L "$runtime" ]; then
    # First installation only. Use --wheel for a verified local copy.
    python3.11 -I scripts/loopx/runtime.py install --dir "$runtime"
  fi
  test ! -L "$runtime"
  test "$(cat "$runtime/version")" = 2.4.2
  for file in run worker.py worker.sb; do
    cmp "scripts/loopx/$file" "$runtime/lib/$file"
  done
  python3.11 -I scripts/loopx/runtime.py doctor --dir "$runtime"
)
```

首次安裝會核對 wheel、複製 Node 與橋接檔，離線診斷通過才寫入版本標記。已存在的目錄只做比對及診斷。任一步失敗就停止升級，保留原目錄；不要複製測試用 venv 或清空 `state/`。橋接檔變動時另行準備新安裝，停服後備份並保留同一主庫的狀態，再驗證切換。詳見 [LoopX 執行與隔離](../../docs/loopx-runtime.md)。

升級前以臨時主庫及隔離的 LoopX 測試安裝，驗證候選服務的本機問候工作回報 `engine=loopx`。升級後以 `plutil -extract EnvironmentVariables.CREATORHUB_LOOPX_DIR raw "$HOME/Library/LaunchAgents/com.qiu-creator.mac-server.plist"` 核對路徑。正式環境的工作驗收由使用者在 App 觸發。

## 啟動標記（QC-152）

範本設了 `CREATORHUB_LAUNCHED_BY=launchd`，服務靠它判斷可以開真實的 `~/CreatorHub`。

- **規則：** 服務在兩種情況會拒絕啟動（結束碼 2，原因寫在 stderr）：沒有 `CREATORHUB_HOME`；或 `CREATORHUB_HOME` 是真實的 `~/CreatorHub`，卻沒有這個標記。
  - 起因：2026-11-29 有人 `import('./server.mjs')`「檢查」建置產物，沒設 `CREATORHUB_HOME`，結果開了真實資料並遷移到 0030。
- **upgrade 與 rollback 要用含標記的 checkout 執行**：plist 由執行 `qc.sh` 的那份 checkout 的範本渲染。從 QC-152 之前的舊 checkout 跑 rollback 換回新版，寫出的 plist 沒有標記，新版會被拒絕啟動，而手動 rollback 不會自動換回。
- 為了這個標記，upgrade 和 rollback 都改成先重寫 plist，再交換 `server`。這樣交換途中當機或重開機，launchd 也會用新 plist 啟動新版；舊版不看這個變數，先寫入不影響舊版。
- **建置產物不要直接執行**：`bin/node server.mjs` 或 `import('./server.mjs')` 都會啟動服務。要確認建置能啟動，用 `tsx services/mac-server/scripts/smoke-artifact.ts <產物資料夾>`：`HOME`、`CREATORHUB_HOME` 都用新的臨時資料夾，埠用 0，查 `/health` 後停掉並刪除臨時資料夾。
  - 手動煙霧測試用 `HOME=$tmp CREATORHUB_HOME=$tmp bin/node server.mjs` 也可以（不是真實資料夾，不需要標記）。

## 佔位符

| 佔位符 | 例子 | 說明 |
| --- | --- | --- |
| `__USER_HOME__` | `/Users/me` | 使用者家目錄；XML 跳脫後替換所有出現處 |
| `__HOST__` | `0.0.0.0` | 服務監聽位址（`--host` 或環境變數 `CREATORHUB_HOST`，預設 `0.0.0.0` 供同 Wi-Fi 區網 iPhone／iPad 連線與探索區網位址） |
| `__PORT__` | `7420` | 服務埠（`--port`） |

## 日誌

| 檔案 | 內容 | 上限 |
| --- | --- | --- |
| `mac-server.log` | 服務日誌（JSON 行），由服務自己寫（`CREATORHUB_LOG_FILE`） | 每檔 10 MB（`CREATORHUB_LOG_MAX_BYTES`），保留 `.1`–`.5` 五份舊檔，總共約 60 MB |
| `mac-server.err.log` | launchd 的 stdout／stderr：只有在日誌系統之外的輸出，例如啟動前崩潰、原生模組中止 | 啟動時超過 10 MB 就清空 |

launchd 不會輪替日誌，所以輪替由服務自己做，不用 newsyslog（需要 root）。日誌不含權杖、金鑰、簽名網址的簽名或使用者原文。

## 權杖

沒有設定 `CREATORHUB_TOKEN` 時，服務第一次啟動會在 `CreatorHub/data/api-token` 建立隨機權杖（權限 0600），之後沿用。Electron 與 Agent 從這個檔案讀權杖；不要把權杖寫進 plist 或提交進倉庫。

## 安裝、升級、回滾（QC-032）

一個入口：`deploy/qc.sh <install|upgrade|rollback|uninstall> [選項]`。**不加 `--yes` 只印出會做什麼（乾跑）**，加了才真的執行。

本機建置、打包和 gate 不要求先提交或工作樹乾淨。服務建置讀取 Git HEAD 和 `git status --porcelain`，無法取得 Git 資訊時記為 `null`。多人協作時固定同一份候選原始碼，納入核准的未追蹤檔並記錄檔案雜湊。排除生成的 `apps/mobile/ios/`，避免根目錄 Prettier 掃到 Pods。保留原工作樹的 iOS 工程。驗收後直接安裝同一批產物。

```sh
set -eu
corepack pnpm --filter @qiu-creator/mac-server build    # services/mac-server/dist/
corepack pnpm --filter @qiu-creator/mac package          # apps/mac/release/mac-arm64/qiu-creator.app（ad-hoc 簽名，未公證）
corepack pnpm --filter @qiu-creator/mac-server exec tsx scripts/smoke-artifact.ts dist
corepack pnpm gate --app apps/mac/release/mac-arm64/qiu-creator.app
```

驗收通過後按安裝狀態選一項，先乾跑並核對目標，再加 `--yes` 執行。

| 操作 | 乾跑 | 執行前確認 |
| --- | --- | --- |
| 首次安裝 | `deploy/qc.sh install` | 尚未安裝，LoopX 診斷通過 |
| 升級 | `deploy/qc.sh upgrade` | 已安裝，LoopX 診斷通過，備份及 0034 回退方案就緒 |
| 回退 | `deploy/qc.sh rollback` | 資料庫與目標版本相容，且 `.prev` 是目標版本 |

選項：`--server-build <dir>`、`--app <path>`（預設是上面兩個建置位置）、`--applications <dir>`（預設 `/Applications`）、`--host <addr>`（預設讀 `CREATORHUB_HOST` 或 `0.0.0.0`）、`--port <n>`（預設 7420）、`--home <dir>`（預設真實 HOME）。指定其他 `--home` 只會跳過 launchd 操作。隔離測試還要指定臨時 `--applications`、測試服務和獨立埠。

### install 做什麼

先檢查，任何一項不過就停下、什麼都不改，並說明原因：埠已被佔用（例如開發中的服務）、launchd 已載入同名服務、plist／server 資料夾／.app 已存在（不覆蓋，請改用 upgrade 或先 uninstall）、建置產物不完整。通過後：服務複製到 `~/Library/Application Support/qiu-creator/server`，.app 放到 Applications 目錄，渲染 plist（`__USER_HOME__`、`__HOST__`、`__PORT__`）寫入 `~/Library/LaunchAgents`，`launchctl bootstrap`，最後等 `/health` 回報剛安裝的版本、commit 與建置時間（30 秒）。

### upgrade 做什麼

1. 讀 `~/CreatorHub/data/api-token`，呼叫 `POST /api/v1/backups`，要 201 且 `integrity: ok`。**備份失敗就中止，什麼都不改**（服務沒在跑、沒有權杖、備份失敗都算）。
2. 新版服務與新 .app 先複製到暫存位置（`server.next`、`.qiu-creator.app.next`）。
3. 停服務（`launchctl bootout` 送出訊號就回傳，服務要等行程結束才從 launchd 移除，所以會輪詢 `launchctl print` 到服務消失，最多 10 秒；10 秒後還在就中止並說明「舊版仍在原位、可以重跑」，此時什麼都還沒換），先重寫 plist（QC-152），再把舊版改名為 `server.prev`（舊 .app 放在 `app.prev/`），換上新版，然後 `bootstrap`。
4. 等 `/health` 回報新版。啟動或健康檢查失敗時，安裝器嘗試換回舊程式、重新載入並驗證。它不會還原資料庫或 LoopX 狀態。請先記下步驟 1 的備份 ID，舊版也啟動失敗時，最後的錯誤可能沒有 ID。

### rollback

手動回滾會重寫 plist、互換 `server`／`.app` 與上一版並重新啟動。自動回滾可能已移除失敗的產物。先核對目前與上一版的 `build-info.json`、App 及服務載入狀態，避免重複交換。

#### 0033 ↔ 0034 的備份與回退

1. **升級前**暫停新工作和編輯，等正在執行的工作完成。確認升級備份成功且完整，記錄 ID 與版本。保留兩版候選產物。升級至 `0034` 後，在恢復寫入前另做一次完整性通過的備份。SQLite 備份不含 LoopX 的 `state/`，需在工作停止時另行保全。
2. **回退前**，舊版遇到未知的 `0034` 會拒絕啟動。新版線上還原舊備份後會重新套用遷移。不要直接執行 `rollback --yes`。先停服並防止 launchd 重啟，保全最新資料庫（含 WAL）、LoopX 狀態及升級後新增資料。在離線副本上驗證舊版能讀取的 `0033` 備份，核對完整性、裝置配對及升級後的差異。
3. **需要保留升級後的異動時**，可在副本上驗證 [`CREATOR_BOT_ROLLBACK_SQL`](../../services/mac-server/src/db/migrations.ts)。它會刪除 `bot_tasks` 和 `0034` 記錄；須先保留工作歷史。還原舊備份或刪表都可能遺失資料，取得明確授權後才可套用。若尚未確認資料取捨，保留 `0034`，優先修復相容的新版。
4. **恢復服務**前確認資料庫、程式與 plist 相容。若舊版已由自動回滾換回，直接按已安裝版本恢復載入；若仍是新版，確認 `.prev` 和載入狀態後才手動回退。核對 `/health` 的 commit 和建置時間，確認配對及工作狀態後再恢復寫入。

### uninstall

`launchctl bootout`，刪除 plist、`server*`、`app.prev`、Applications 裡的 .app，以及空的 `Application Support/qiu-creator`。**不刪 `~/CreatorHub`（原稿、媒體、資料庫、備份）與 `~/Library/Logs/qiu-creator`。**

### relay-import（公網中轉的隧道設定）

把中轉機的連線設定交給執行中的服務。先升級服務，再執行：

```sh
deploy/qc.sh relay-import          # 只檢查檔案
deploy/qc.sh relay-import --yes    # 匯入
```

- 預設讀 `~/.config/qiu-creator-relay/`，可用 `--from <資料夾>` 改。資料夾要 0700，檔案要 0600，都屬於自己，不能是符號連結。
- 檔案：`tunnel.json`（`server_ip`、`server_port`、`relay_host`、`relay_port`）、`ca.crt`、`client.crt`、`client.key`、`token`。
- 服務把機密存進 Keychain，位址存進服務設定。重跑會覆蓋舊的；外出連線若開著，會用新設定重新連線。
- 指令不印出機密，不刪來源檔案，也不會打開外出連線。開關在 App 的設定裡。

### .app 沒有簽章身分

`electron-builder.yml` 用 ad-hoc 簽名（`identity: '-'`）：Apple Silicon 要求可執行檔至少有簽章，未簽名的 Electron 一旦改過 Info.plist 就無法啟動。沒有 Developer ID、沒有公證，所以**從網路下載的複本會被 Gatekeeper 擋**；本機建置後用 `qc.sh`（`ditto`）複製不帶 quarantine 屬性，可以直接開。要傳給另一台 Mac 需另外處理（右鍵開啟，或 `xattr -dr com.apple.quarantine`）。

## 備份與還原（QC-030）

- 每日自動線上備份 SQLite 到 `~/CreatorHub/backups/`，每種（每日、手動、還原前）各保留最新 14 份，每份都做 `integrity_check`。
- 設定頁（或 `POST /api/v1/backups`）可以手動備份，也可以從某份備份還原。還原前會自動備份當前狀態，還原後服務在同一個行程裡重新開啟，不必重開 launchd。
- 只備份資料庫。`.md` 原稿、版本快照與媒體是磁碟檔案，請另外用 Time Machine 備份 `~/CreatorHub`。

## 睡眠

上傳、匯入或 AI 任務進行時，服務會執行 `caffeinate -i -w <服務 pid>`，避免 Mac 閒置睡眠；任務結束 60 秒後釋放。這只防閒置睡眠，不防合蓋睡眠（由系統決定），合蓋與電池下的行為留給 QC-033 實機驗證。

解除安裝見上面的 `uninstall`。

## 尚未驗證

以下 `NOT_VERIFIED`，留到 QC-033 實機驗證：

- 真實 launchd 載入（`launchctl bootstrap`／`bootout`）、開機自啟與崩潰重啟：QC-032 只用假的 launchctl 與臨時 HOME 驗證，沒有對真實使用者網域執行。
- 安裝到真實 `/Applications` 與真實 `~/Library/Application Support/qiu-creator`。
- MacBook 合蓋、接電源與電池下的服務與長任務行為。
