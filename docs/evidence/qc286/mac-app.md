# QC-286 Mac 端：Bot 回覆畫面

依原型 [mac.html](../../design/prototype/html/bot/mac.html)（PT-20261217-002）。服務端還沒實作，畫面用契約的假資料（`@qiu-creator/contracts/fixtures/bot`）經過真正的 App、IPC 和事件串流擷取。

## 怎麼重做

```bash
QC_BOT_CAPTURE_DIR=/tmp/qc286 node e2e/run.mjs --mode both --workers 2 -- specs/creator-bot-replies.spec.ts
```

一般模式出截圖（簡中、英文，寬 1180 與 760，淺色與深色），動效模式出兩段錄影：`waiting-and-writing.mp4`、`stop-and-retry.mp4`。

## 和原型的差異

| 差異 | 原因 |
| --- | --- |
| 「不再提這類」沒有出現 | 契約還沒有對應的端點（QC-288） |
| 今天的時間只寫「14:30」，不寫「今天 14:30」 | 沿用全 App 的時間格式 |
| 下次提醒寫日期加時間，不寫「下次是明天」 | 同上 |
| 作品類型寫「文章」，原型寫「長文」 | 沿用 App 現有名稱 |
| 「停止」帶一個方塊圖示 | 和「傳送 →」等寬，換按鈕時位置不跳 |
| 說到一半再送一句：先停，再送 | 照原型；手機端是否相同由手機端決定 |
| 提醒、記憶清單卡片 | 原型沒有畫，用同一種列 |
| 舊服務的回覆（沒有 `attempt`） | 重試仍先核對目標，再另送一則 |

## 檢查結果

- 單元測試：Mac 864 項、i18n 33 項全過；型別、eslint、prettier 通過。
- Bot 的四支 e2e：一般、動效、v1 各 23 項全過（開始負載 14.75、9.90、7.46）。之後只改了未來時間的寫法，`creator-bot-replies` 重跑一般與動效各 7 項全過（開始負載 14.49）。

## 設計參考庫

qiuge-design `40f2fed`，關鍵字：逐字、串流、streaming、思考中，標籤 `ai-chat`。

| 卡片 | 採用的做法 |
| --- | --- |
| `cases/kubai-999-030-streaming-text` | 一次出一個詞，出現過的字不動 |
| `cases/fuwang-chat-growing-response-scroll` | 回答變長時，問題留在畫面裡 |
| `cases/kubai-999-012-message-bubble` | 只有使用者的話有底色 |
| `cases/agent-toolcall-inline-status-rendering` | 步驟收起來，要看才展開 |
| `cases/beautifului-agent-approval-task-components` | 確認卡先寫影響，按鈕用具體動詞 |

## 未驗證

- NOT_VERIFIED：接真的服務端與真的模型（QC-285 實作後再驗）。
- NOT_VERIFIED：真實剪貼簿、VoiceOver、打包版、整套 gate。
