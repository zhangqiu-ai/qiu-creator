# QC-286 Bot 回覆原型的證據

- 原型：[說明與全部畫面](../../design/prototype/html/bot/index.html)。狀態：等待使用者核准。
- 截圖、三段錄影和兩張連續畫面在 `docs/design/prototype/html/bot/shots/`：iPhone 402 × 874、Mac 1440 × 900，淺色與深色，部分有繁體與英文。
- Mac 的視窗沿用 QC-277 擷取的 App 畫面（`app-snapshots/mem-botsources.js`），只換對話內容。

## 怎麼重做

在 worktree 根目錄執行：

```bash
node docs/design/prototype/html/tools/bot-shots.mjs
```

只跑點擊檢查時在後面加 `flow`，只錄影加 `film`。點擊檢查涵蓋 iPhone 與 Mac：

- 問今天發了幾個、等待、2 件、點開平台資料、複製。等待時沒有步驟、模型名或「处理」。
- 失敗、原地重試、成功；訊息數維持 1。
- 作品改過要先確認、選是哪一件、記住、停止。
- 真的等 24 秒，8 秒和 20 秒各出現一句（iPhone）。
- 沒有網路請求、沒有腳本錯誤、沒有內容橫向超出。

## 設計參考庫

qiuge-design `40f2fed`，關鍵字：標籤 `ai-chat`、等待／thinking／loading、生成式／generative ui／genui、重試／retry／失敗恢復。

| 卡片 | 採用的做法 |
| --- | --- |
| `patterns/waiting-feedback` | 等待和結果用同一個位置；不假造進度；能停止 |
| `cases/kubai-999-028-layout-shift`（concept） | 狀態切換時不突然跳版 |
| `cases/beam-orbs-labeled-ai-waiting-feedback`（concept） | 小而安靜的等待動態，並有靜態替代 |
| `cases/pi-generative-ui-progressive-widget-render` | 先有框架再補內容；未知值不顯示為 0 |
| `cases/mono-bookkeeping-conversation-cards` | 使用者那句話下面直接給結果卡 |
| `cases/nowdex-error-recovery-next-action`（concept） | 失敗先說人話，技術細節另外放 |
| `cases/openbot-daily-brief-action-summary` | 分清等待確認和已完成 |
| `cases/kubai-999-020-choice-controls`（concept） | 需要說明的選項直排 |
| `cases/kubai-999-022-empty-states`（concept） | 沒有結果時說明原因，不硬塞卡片 |

## 未驗證

- NOT_VERIFIED：iPhone 照元件程式碼和既有截圖手繪，沒有在模擬器逐張對照。
- NOT_VERIFIED：真機、VoiceOver、iPad 版面。
- 等待時間和 AI 回答都是示意。
