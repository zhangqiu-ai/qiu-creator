# QC-286 Bot 回覆原型的證據

- 原型：[說明與全部畫面](../../design/prototype/html/bot/index.html)。狀態：使用者 2026-12-17 已核准。
- 截圖、四段錄影和三張連續畫面在 `docs/design/prototype/html/bot/shots/`：iPhone 402 × 874、Mac 1440 × 900，淺色與深色，部分有繁體與英文。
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
- 逐字出現：新字一直增加，已出現的第一行位置和高度不變；停止後不再增加，「继续」接著說；說到一半問別的，各有各的回答。
- 幾件事一起：等待時補一句仍只有一則回答；看改動、只撤銷一件、設定提醒。做到一半停止再繼續；一件沒成只重試那一件。
- 簡報標為已發布、不再提這類；點編號打開對應的來源；批次確認能看到全部作品。
- 定期工作：確認卡列出時間、送出內容、模型、最高費用；換模型時費用跟著變；改完仍要確認；暫停、恢復；說一句改時間；Mac 沒開的那次現在做。
- 設定：對話裡停掉的種類可恢復；關掉簡報保留選擇；刪除定期工作可撤銷；更改時間。
- 全部狀態用英文開一次，程式填的文字沒有中文（作品名和引號裡的原文除外；Mac 設定頁外框是簡體擷取，不在這項）。
- 真的等 24 秒，8 秒和 20 秒各出現一句（iPhone）。
- 沒有網路請求、沒有腳本錯誤、沒有內容橫向超出。

## 設計參考庫

qiuge-design `40f2fed`，關鍵字：標籤 `ai-chat`、等待／thinking／loading、生成式／generative ui／genui、重試／retry／失敗恢復、逐字／streaming、插話／打斷、每日簡報／主動、引用來源／citation、撤銷／undo、定期／每天／每週／scheduled／cron、暫停、開關／switch。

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
| `cases/kubai-999-030-streaming-text`（concept） | 中文以詞為單位出現；已讀的不重播；往上捲就不跟；停止和送出同一個位置 |
| `cases/grok-bot-watch-voice-session` | 同一個角色從打開對話到等待一路延續 |
| `cases/hark-chat-persistent-data-cards` | 網路資料寫明來源和讀取時間 |
| `cases/jackywine-progressive-disclosure-briefing` | 簡報沒人理就不再追 |
| `cases/agent-risk-confirmation-button-semantics` | 確認按鈕位置固定，用具體動詞 |
| `patterns/agent-action-visibility-control` | 做完才說做了什麼，並附撤銷 |
| `cases/kubai-scheduled-payment-accordion-continuity`（concept） | 排程在同一張卡裡展開更改，收起後回到摘要 |
| `cases/loopx-global-attention-goal-task-context` | 排好的工作和等你處理的分開；沒執行就明說 |
| `cases/kubai-999-022-empty-states`（concept） | 沒有結果時說明原因，不硬塞卡片 |

## 未驗證

- NOT_VERIFIED：iPhone 照元件程式碼和既有截圖手繪，沒有在模擬器逐張對照。
- NOT_VERIFIED：真機、VoiceOver、iPad 版面。
- 等待時間、費用和 AI 回答都是示意。
