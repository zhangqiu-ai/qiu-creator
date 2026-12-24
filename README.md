# qiu-creator

Local-first AI content management, editing, preview and publishing for macOS, iPhone and iPad.

個人用的內容創作工作台。素材和 Markdown 原稿放在常開的 Mac 上，iPhone／iPad 透過鑑權 API 讀寫同一份內容。Mac App 在 `apps/mac`（Electron），手機與平板 App 在 `apps/mobile`（Expo），常駐服務在 `services/mac-server`（Fastify＋SQLite）。

## 現在能做什麼

- **作品與素材**：長文、貼圖、影片三種作品；Markdown 編輯、版本歷史與還原、回收站；項目與分組；素材匯入與搜尋；掛載既有資料夾就地索引。
- **四個平台**：小紅書、微信公眾號、抖音、視頻號的版本、預覽與發布前檢查，可逐欄複製。
- **AI**：起草、改寫、標題建議、平台欄位補齊、生成圖片、影片理解（僅 Gemini）。AI 直接寫入正文，歷史裡可復原。
- **創作 Bot**：用一句話查詢、寫稿、整理、設提醒、搜尋網頁、每日簡報與定期工作，見[使用說明](docs/creator-bot.md)。
- **記憶與提醒**：記住偏好、依排程或事件提醒。記憶 v3 的真實模型效果尚未驗收。
- **存草稿**：公眾號可用官方 API 傳到草稿箱；Mac 內嵌瀏覽器可把公眾號文章、小紅書圖文存成草稿，手機可發起（由 Mac 執行）。兩者都不會代你發布。內嵌瀏覽器在實站上由 App 全程完成存稿尚未驗證。
- **手機遠端**：Tailscale，或使用者自己主機上的加密中轉。
- **外部 Agent**：`creatorhub` CLI 與 MCP。

不做：Android、Windows、Web 公開版、App Store 上架、自動對外發布。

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

### 啟動 iPhone／iPad App

需要 Xcode 與 iOS Simulator。先啟動服務，再建置並開啟：

```sh
corepack pnpm --filter @qiu-creator/mobile ios
```

在 Mac App 的設定裡配對裝置後才能讀寫內容。TestFlight 與正式安裝只在發版時做，見[發版自動化](docs/release-automation.md)。

### AI 供應商與預設模型

在 Mac App「設定 → AI 服務」填入金鑰並確認使用告知。金鑰只存在 Mac 的鑰匙圈。首次送出前要同意把內容傳給該供應商，之後的費用以供應商帳單為準。

| 供應商 | 預設文字模型 | 影片理解 |
| --- | --- | --- |
| Gemini | `gemini-3.8-flash` | `gemini-3.8-flash` |
| Anthropic | `claude-opus-5-5` | 不支援 |
| OpenAI | `gpt-5.5` | 不支援 |
| New API（中轉站） | `gpt-4o-mini` | 不支援 |

模型可在設定裡更換。New API 需要以 `/v1` 結尾的 HTTPS Base URL，而且中轉站與模型都要支援 Chat Completions 的結構化 JSON 輸出；Bot 還需要模型支援工具呼叫，中轉站不支援網路搜尋。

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
corepack pnpm typecheck
corepack pnpm lint            # 不要用 pnpm -r lint，它不含 e2e/
corepack pnpm test
corepack pnpm test:e2e
corepack pnpm format:check
corepack pnpm gate            # 以上全部，只在大改動與發版前跑
```

`pnpm test` 一次只跑一個套件（`--workspace-concurrency=1`）：各套件的 vitest 本來就會用滿所有核心，pnpm 預設同時跑 4 個套件會讓行程數超過核心數數倍，CPU 密集的測試（例如編輯器首次載入）在負載高時會逾時（QC-018）。

## 文件

所有文件的索引在 [docs/README.md](docs/README.md)。常用入口：

- [AGENTS.md](AGENTS.md)：倉庫規則與任務路由
- [DESIGN.md](DESIGN.md)：視覺與互動規則
- [docs/architecture.md](docs/architecture.md)：拓撲、目錄、資料流
- [docs/creator-bot.md](docs/creator-bot.md)：創作 Bot 使用說明
- [docs/release-automation.md](docs/release-automation.md)：發版
- [deploy/launchd/README.md](deploy/launchd/README.md)：常駐服務範本（只在發版時安裝）
