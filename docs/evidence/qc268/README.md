# QC-268：創作、適配、發布的 AI（原型）

- 原型：`docs/design/prototype/html/ai/index.html`，用 `file://` 直接打開。合成資料，淺色與深色都有。
- `app/`：現在的 App（`tools/ai-capture.spec.ts`，隱藏視窗、臨時資料目錄、假 AI）。
- `*-light.jpg`、`*-dark.jpg`：左邊是現在的 App，右邊是原型，同一份內容、同一個視窗大小。
- 重拍：`node docs/design/prototype/html/tools/ai-shots.mjs`。
- 示範標題的規則檢查：`node docs/design/prototype/html/tools/ai-titles.mjs`（規則見 `docs/platform-rules.md`）。

設計模型：Claude Opus 5.5。帳本 PT-20261216-001：Mac 適配頁已核准（使用者 2026-12-16）；創作、發布、iPhone 待核准。

## 參考卡片

設計參考庫 commit `f8f3a58`，搜尋 `content-editing`、`ai-chat`、`feedback`、「填充」「改寫」「字數」。

| 卡片 | 類型 | 借用的做法 | 調整 |
| --- | --- | --- | --- |
| `cases/kubai-ai-writing-panel` | concept | 結果旁就有字數和操作 | 不出候選，直接寫入、可撤銷 |
| `cases/nowdex-error-recovery-next-action` | concept | 問題和修復放在同一列 | 發布檢查每一列直接修 |
| `cases/kubai-999-028-layout-shift` | concept | 先留好狀態的位置 | 進度和結果固定在標題下一行 |
| `cases/one-click-post-source-destination-transfer` | product | 填入前後列出項目 | 補齊前先看清單、參考內容和費用 |
| `patterns/waiting-feedback` | 模式 | 不畫假的百分比，失敗在原位重試 | 只顯示「第幾項，共幾項」 |

## NOT_VERIFIED

- 費用、等待時間和 AI 寫出的內容都是示意。
- 沒有在真機或正式 App 上試過；iPad 沒有另外畫。
- 窄視窗只看過 1024 和 760；側欄在原型裡不會像 App 一樣收成圖示列。
- 鍵盤操作與讀屏只做了標籤和 ⌥⌘E、Esc，實作時要照 UI SDK 重做。
