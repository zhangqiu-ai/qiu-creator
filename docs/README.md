# 文件索引

規則以 [AGENTS.md](../AGENTS.md) 為準，文件與程式不一致時以程式和測試為準。

## 現行

| 文件 | 內容 |
| --- | --- |
| [README.md](../README.md) | 功能概覽、開發啟動、AI 供應商 |
| [AGENTS.md](../AGENTS.md) | 倉庫規則與任務路由 |
| [DESIGN.md](../DESIGN.md) | 視覺與互動規則 |
| [產品與技術實施方案](AI创作内容工作台_产品与技术实施方案_v1.0.md) | 產品基線（2026-11-15）；之後的變更看決策記錄 |
| [decisions.md](decisions.md) | 使用者與總監的決定 |
| [architecture.md](architecture.md) | 拓撲、資料、API、各功能怎麼做 |
| [creator-bot.md](creator-bot.md) | 創作 Bot、記憶、提醒使用說明 |
| [creator-bot-agent-plan.md](creator-bot-agent-plan.md) | Bot Agent 方案與驗收標準 |
| [qiu-creator-memory-architecture-v3.md](qiu-creator-memory-architecture-v3.md) | 記憶 v3 方案 |
| [mcp-plan.md](mcp-plan.md) | 外部 Agent 的 MCP 設計與邊界 |
| [mobile-relay-plan.md](mobile-relay-plan.md) | 公網中轉設計 |
| [m4-embedded-publishing-plan.md](m4-embedded-publishing-plan.md) | 內嵌瀏覽器存草稿 |
| [m4-feasibility.md](m4-feasibility.md)、[m4-live.md](m4-live.md) | M4 本機實驗與實站驗證紀錄 |
| [dependencies.md](dependencies.md) | 依賴、授權與選型 |
| [release-automation.md](release-automation.md) | TestFlight 與本機更新 |
| [loopx-runtime.md](loopx-runtime.md) | LoopX 安裝與診斷 |
| [design/mobile-liquid-glass.md](design/mobile-liquid-glass.md) | 移動端設計規範 |
| [deploy/launchd/README.md](../deploy/launchd/README.md) | 常駐服務安裝形式 |
| [MCP adapter](../packages/agent-sdk/mcp/README.md)、[Bot 考題](../scripts/bot-eval/README.md)、[記憶驗收](../scripts/memory-accept/README.md) | 工具的用法 |

## 歷史

只供查當時的情況，內容不再更新。

| 文件 | 內容 |
| --- | --- |
| [handoff-2026-12-17.md](handoff-2026-12-17.md) | 2026-12-17 交接 |
| [qiu-creator-memory-architecture-v1.md](qiu-creator-memory-architecture-v1.md) | 記憶研究提案 |
| [qiu-creator-UI-UX-optimization.md](qiu-creator-UI-UX-optimization.md) | v2 重構方案 |
| [platform-rules.md](platform-rules.md) | 2026-12-16 四平台規則的來源查證；目前的值看 `packages/contracts/src/platform-rules.ts` |
| [qc161/](qc161/) | v2 重構的盤點、缺口與發布說明 |
| [design/mobile/bot-parity/spec.md](design/mobile/bot-parity/spec.md) | iPhone Bot 對話頁規格 |

`evidence/` 是各任務的驗收紀錄，`design/prototype/` 是原型與帳本，兩者不在本索引逐一列出。
