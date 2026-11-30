# qiu-creator
Local-first AI content management, editing, preview and publishing for macOS, iPhone and iPad.

## 開發啟動

需求：Node 24（見 `.nvmrc`）、corepack（Node 內建）。pnpm 版本由 `packageManager` 鎖定，用 `corepack pnpm` 執行，不必另外安裝。

```sh
corepack pnpm install
```

### 啟動 Mac 服務

開發一律使用臨時資料目錄，不碰真實的 `~/CreatorHub`。沒設定 `CREATORHUB_HOME` 時服務會拒絕啟動；指到真實的 `~/CreatorHub` 時，只有 launchd 啟動的服務能開（QC-152）：

```sh
export CREATORHUB_HOME="$(mktemp -d)"
corepack pnpm dev                       # http://127.0.0.1:7420，修改原始碼自動重啟
curl -s http://127.0.0.1:7420/health
cat "$CREATORHUB_HOME/data/api-token"   # 自動產生的 API 權杖
```

API 文件：<http://127.0.0.1:7420/docs>。

### 啟動 Mac App（Electron）

先照上一節啟動服務，再在另一個終端機用**同一個** `CREATORHUB_HOME`：

```sh
export CREATORHUB_HOME=<與服務相同的臨時目錄>
corepack pnpm --filter @qiu-creator/mac dev     # Vite 5180 + Electron
```

App 只透過 HTTP API 連 `127.0.0.1:7420`；服務沒開時顯示「服務未運行」，可按重試。關閉視窗或結束 App 不會停止服務。

### 接入 New API 中轉站

在 Mac App 開啟「設定 → AI 服務 → New API」。輸入以 `/v1` 結尾的 HTTPS Base URL 和中轉站的 API 金鑰，存到鑰匙圈，再確認使用告知。預設模型為 `gpt-4o-mini`，也可填入中轉站提供的模型 ID。中轉站與模型都需支援 Chat Completions 的結構化 JSON 輸出。

要產生標題、簡介、標籤或改寫候選，送出前選擇「New API」。App 會記錄中轉站回報的 token 用量。費用以中轉站帳單為準。

### creatorhub CLI

```sh
export CREATORHUB_TOKEN="$(cat "$CREATORHUB_HOME/data/api-token")"
node packages/agent-sdk/bin/creatorhub.js works create --title "第一篇" --file ./note.md
node packages/agent-sdk/bin/creatorhub.js works list
node packages/agent-sdk/bin/creatorhub.js import url https://example.com/clip.mp4 --wait
node packages/agent-sdk/bin/creatorhub.js jobs get <job-id>
node packages/agent-sdk/bin/creatorhub.js mounts add ~/Documents/寫作 --name 寫作   # 就地索引，不搬移檔案
node packages/agent-sdk/bin/creatorhub.js mounts list
# 回收站與批量（QC-053），需要 write 權限
node packages/agent-sdk/bin/creatorhub.js works delete <work-id> --base-revision <revision>
node packages/agent-sdk/bin/creatorhub.js works list --trash
node packages/agent-sdk/bin/creatorhub.js works restore <work-id> --use-current-revision
node packages/agent-sdk/bin/creatorhub.js works batch set-status <id>:<revision> <id>:<revision> --status ready
node packages/agent-sdk/bin/creatorhub.js works batch add-tags <id> <id> --tags 旅行,京都 --use-current-revision
# 項目（QC-062）：歸屬只存在 CreatorHub，不寫進檔案；改動需要 write 權限
node packages/agent-sdk/bin/creatorhub.js projects create --name 京都旅行 --color 3
node packages/agent-sdk/bin/creatorhub.js projects list
node packages/agent-sdk/bin/creatorhub.js projects add <project-id> <work-id> <work-id>
node packages/agent-sdk/bin/creatorhub.js projects remove <project-id> <work-id>
node packages/agent-sdk/bin/creatorhub.js works list --project <project-id>
node packages/agent-sdk/bin/creatorhub.js works list --unassigned
```

刪除與批量都要帶作品的版本（`--base-revision` 或 `<id>:<revision>`；版本用 `--json works list` 查）；別處改過就逐項回 `revision_conflict`。加 `--use-current-revision` 會改用伺服器上的目前版本，等於放棄這個保護。批量逐項成功或失敗，有任何一項失敗時退出碼是 1。CLI 刪除只會移到回收站（30 天內可恢復），掛載資料夾裡的檔案不會被動到；CLI 沒有永久刪除。

給外部 Agent 用時，請用主權杖建立權限受限、可撤銷的 Agent 權杖（`POST /api/v1/tokens`，`scopes` 為 `read`／`import`／`write`），不要把主權杖交給 Agent。Agent 權杖建立作品或匯入 URL 時必須帶 `Idempotency-Key`；CLI 預設每次產生新的鍵，要安全重試時用 `--idempotency-key` 指定同一個鍵。

### 檢查

```sh
corepack pnpm -r typecheck
corepack pnpm -r lint
corepack pnpm test
corepack pnpm test:e2e
corepack pnpm format:check
```

`pnpm test` 一次只跑一個套件（`--workspace-concurrency=1`）：各套件的 vitest 本來就會用滿所有核心，pnpm 預設同時跑 4 個套件會讓行程數超過核心數數倍，CPU 密集的測試（例如編輯器首次載入）在負載高時會逾時（QC-018）。

## 文件

- [AGENTS.md](AGENTS.md)：倉庫規則與任務路由
- [docs/architecture.md](docs/architecture.md)：拓撲、目錄、資料流
- [docs/dependencies.md](docs/dependencies.md)：依賴、授權與選型理由
- [deploy/launchd/README.md](deploy/launchd/README.md)：常駐服務範本（只在發版時安裝）
