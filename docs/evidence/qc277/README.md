# QC-277 記憶原型的證據

- 原型：[說明與全部畫面](../../design/prototype/html/memory/index.html)。狀態：等待使用者核准。
- `app/`：現在的 Mac App，用臨時資料目錄、假 AI 和合成作品擷取（`tools/memory-capture.spec.ts`）。
- `mac-*.jpg`：左邊是現在的 App，右邊是原型，1440 × 900，淺色與深色。
- 原型自己的截圖在 `docs/design/prototype/html/memory/shots/`：Mac 1440 與 1280、iPhone 402 × 874、繁體與英文。

## 怎麼重做

在 worktree 根目錄執行：

```bash
npx playwright test -c docs/design/prototype/html/tools/playwright.config.ts memory-capture
```

```bash
node docs/design/prototype/html/tools/memory-shots.mjs
```

第二個指令也會點過整條主流程：記住、起草、看到沒守住、縮短、到設定忘記。只跑流程時在後面加 `flow`。

## 設計參考庫

qiuge-design `40f2fed`，關鍵字：標籤 `ai-chat`、記憶／memory、引用來源／參考來源／citation、偏好／preference。

| 卡片 | 採用的做法 |
| --- | --- |
| `cases/dsh-noema-memory-settings`（concept） | 記憶在設定裡看得到、能逐條管理 |
| `cases/mika-learning-feedback-memory-controls` | 「已記住」只在真的存好後出現 |
| `cases/llm-wiki-file-skill-chat-context` | 範圍放在輸入的地方；「相關」和「真的用到」分開 |
| `cases/mono-bookkeeping-conversation-cards` | 使用者那句話下面直接給結果和更正 |
| `cases/agent-risk-confirmation-button-semantics` | 按鈕用具體動詞，先說後果 |
| `patterns/agent-action-visibility-control` | 狀態用安靜的行內文字，不把狀態說成事實 |

## 未驗證

- NOT_VERIFIED：iPhone 照元件程式碼和既有截圖手繪，沒有在模擬器逐張對照。
- NOT_VERIFIED：真機、VoiceOver、iPad 版面。
- 費用、等待時間和 AI 產出都是示意。
