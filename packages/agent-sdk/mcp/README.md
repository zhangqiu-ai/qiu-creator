# MCP adapter（`creatorhub mcp`）

給外部 Agent（Claude Code、Codex、Claude Desktop）在本機啟動的 stdio MCP 伺服器。設計見 [MCP 規劃](../../../docs/mcp-plan.md)，設定範例見[架構說明](../../../docs/architecture.md)的「MCP」一節。

## 啟動

```sh
CREATORHUB_TOKEN=<agent 權杖> creatorhub mcp                      # 全部工具
CREATORHUB_TOKEN=<agent 權杖> creatorhub mcp --toolsets works,assets
```

服務位址用 `--server` 或 `CREATORHUB_URL` 指定。工具組有 `works`、`assets`、`projects`、`platforms`；`server_status`、`changes_since`、`agent_status_report` 一直開著。

## 能做什麼

共 51 個工具，以 `tools.ts` 為準。權杖只能用它的 scope（`read`／`import`／`write`／`propose`）允許的工具，`server_status` 會回報哪些可用。

- **讀取**：作品、版本與差異、素材、項目、平台版本與發布檢查、平台規則、提案、匯入任務。
- **匯入與寫入**：建立作品、匯入素材、改中繼資料、回收站移入與還原、整理項目與分組、改平台版本。
- **改正文**：有 `write` 的權杖用 `work_update_body` 直接寫入 Markdown 或描述。要帶 `base_revision`，舊版本留快照，新版本標明 Agent，衝突回 409。只有 `propose` 的權杖用 `work_propose_edit`，由使用者接受或捨棄。
- **Resources**：`creatorhub://works/{id}`、`creatorhub://projects`、`creatorhub://platforms/{platform}/rules`。

不提供：永久刪除、接受或捨棄提案、對外發布與存草稿、雲端 AI、創作 Bot、記憶與提醒、備份、權杖、裝置配對、公網中轉。逐條原因見 `coverage.ts`。

## 規則

- 只呼叫 `@qiu-creator/api-client`，不直接碰檔案系統或 SQLite。權限、驗證與 409 都由 Mac 服務決定。
- 用可撤銷的 Agent 權杖（`CREATORHUB_TOKEN`）。
- 每條 `/api/v1` 路由都要在 `coverage.ts` 分類（有工具、排除並寫原因，或 pending）；沒分類時 `test/mcp-coverage.test.ts` 會失敗。工具的 `access` 要等於服務對該路由的要求。
- 輸入用嚴格 schema，多出的欄位是錯誤。錯誤附重試提示：409 用 `details.current_revision` 重做；冪等鍵只在重送同一請求時沿用。
- Agent 寫入的中文會依權杖的簡繁設定用 OpenCC 轉換。

## 檔案

`define.ts`（工具定義、結果、重試提示）、`*-tools.ts`（各組工具）、`tools.ts`（總表）、`server.ts`（工具、resources、工具組）、`stdio.ts`、`coverage.ts`、`diff.ts`、`index.ts`。
