# QC-286 Mac 端：Bot 回覆畫面

依原型 [mac.html](../../design/prototype/html/bot/mac.html)（PT-20261217-002）。畫面用契約的假資料（`@qiu-creator/contracts/fixtures/bot`）經過真正的 App、IPC 和事件串流擷取。假資料裡的作品和素材真的建在臨時資料庫裡（`e2e/fixtures/bot-library.ts`）：封面是手繪的合成圖，視頻作品有真的視頻檔。

## 怎麼重做

```bash
QC_BOT_CAPTURE_DIR=/tmp/qc286 node e2e/run.mjs --mode both --workers 2 -- specs/creator-bot-replies.spec.ts
```

一般模式出截圖（簡中、英文，寬 1180 與 760，淺色與深色），動效模式出兩段錄影：`waiting-and-writing.mp4`、`stop-and-retry.mp4`。

## 和原型的差異

| 差異 | 原因 |
| --- | --- |
| 「不再提這類」沒有出現 | 契約還沒有對應的端點（QC-288） |
| 更早的作品寫「12/14」，不寫「12 月 14 日」 | 沿用全 App 的日期格式；今天和昨天帶時刻，和原型、手機一致 |
| 「下次…」只出現在重複的提醒 | 只提醒一次的，時間已經寫在前面。看契約的 `once`；舊回覆沒有這個欄位，就不寫 |
| 下次提醒寫日期加時間，不寫「下次是明天」 | 同上 |
| 作品類型寫「文章」，原型寫「長文」 | 沿用 App 現有名稱 |
| 「停止」帶一個方塊圖示 | 和「傳送 →」等寬，換按鈕時位置不跳 |
| 說到一半再送一句：先停，再送 | 照原型；手機端會改成一致 |
| 提醒、記憶清單卡片 | 原型沒有畫，用同一種列 |
| 舊服務的回覆（沒有 `attempt`） | 重試仍先核對目標，再另送一則 |

## 檢查結果

- 單元測試：Mac 867 項、i18n 33 項全過；型別、eslint、prettier 通過。
- `creator-bot-replies`：一般與動效各 8 項（開始負載 7.83）、v1 8 項（10.81）全過。新增一項，核對素材、作品清單、改稿卡的縮圖都解碼成功，視頻作品只有抖音和視頻號，貼圖在小紅書帶自己的描述。
- `creator-bot`、`creator-bot-confirmation`、`creator-bot-layout`：一般與動效各 16 項全過（開始負載 10.94）。跑在修「已複製」顏色之前，也沒有重跑 v1。
- 改用契約的 `once` 之後：`creator-bot-replies`、`creator-bot-confirmation` 一般與動效各 11 項全過（開始負載 13.41）；接真的服務看過，每天的提醒寫「下次」，只提醒一次的不寫。

## 接真的服務走一遍

qc-backend 的測試服務（`pnpm serve:bot`，提交 76b8f870 與 935d2e63）：真的服務和 API、合成作品庫、假模型逐字回答。Mac App 用正式建置、在畫面外執行，中間隔一個可以切斷的本機轉接。

| 走過的 | 結果 |
| --- | --- |
| 17 句問句，各種卡片 | 都出現，內容和作品庫一致 |
| 說到一半停止，再繼續 | 停止後 0.2 秒出現「已停止」；繼續接在原文後面，不多出訊息 |
| 想的時候補一句 | 併進同一則，回答裡提到補充 |
| 說的時候再送一句 | 先停舊的，0.2 秒後出現新的一則 |
| 失敗後重試 | 在原位重試成功 |
| 撤銷、重做改稿 | 都成功，卡片跟著換 |
| 確認、更改、取消提醒；記住一條 | 都成功，一次就好，不重複問 |
| 斷線 9 秒再連上 | 24 段文字不缺不重；斷線時寫「本機服務未響應」 |
| 複製全部 | 測試用的剪貼簿收到正確文字 |

修好一個問題：按下「複製全部」後，「已複製」是深綠字配近黑底，看不清。現在沿用按鈕自己的文字顏色，並補了測試。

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

- NOT_VERIFIED：真的模型（服務端用的是假模型）。
- NOT_VERIFIED：真實剪貼簿、VoiceOver、打包版、整套 gate。

## 先看再改的確認卡（2026-12-17）

接 `serve:bot` 的真服務走過，修了四個問題：

| 看到的 | 現在 |
| --- | --- |
| 每處改動是兩行粗體純文字，看不出哪幾個字變了 | 同一處合成一段，刪掉的畫線、換上的標色；兩句差太多就整句先舊後新 |
| 確認、失敗、被取代後，整份清單又重複一次 | 收起，按「看改動」才展開；做了什麼由改稿卡說明，撤銷也在那裡 |
| 取消、確認、撤銷後焦點掉到對話框外；過期時同理 | 撤銷後停在「重做」，其他回到輸入框（UI SDK 的 `createFocusRecovery`） |
| 作品已改過時，那一步的「重試」永遠只回「內容已在別處被修改」 | 按鈕改成「用最新內容重試」，會依最新原稿重新出確認卡，作者剛寫的字還在 |

取消後也改用服務的原話（「好，這次不做，什麼都沒動。」），中途停下時才看得到已經做了哪些。

- 真服務走過：待確認、取消、確認、撤銷、確認前作品已被改過、用最新內容重試、被新卡取代；寬 1180 與 760。
- 又用後端的測試服務（`qc285-serve-cards`，`f22a4b85`）走過五句：單篇先看再改、一次兩篇出兩張卡（先確認一張、再取消另一張）、改動列不完、確認時作品已變、真的等到過期。按鈕有焦點時自己過期只用 e2e 驗過。
- 這一輪多修一處：只有一處改動時，處理完也收起並寫出作品名（原本整句留著，過期和失敗時看不出是哪一篇）。
- 測試：Mac 單元 869／869；`creator-bot-replies`＋`creator-bot-confirmation` 一般、動效各 12／12（負載 9.47），v1 的 `creator-bot-replies` 9／9；型別、eslint、prettier 通過。
- 設計參考庫 `40f2fed`，關鍵字 確認、approval、diff、改動、改動前後。採用 `cases/codex-change-proposal-comparison-table/case.md`（`concept`，一處改動一列，原句和新句放在一起）、`cases/peek-ui-component-gallery/case.md`（`concept`，對象、影響、費用和按鈕集中在同一張）、`cases/agent-ui-copy-essential-information/case.md`（`concept`，做完後不重複說明）。窄版沒有用表格，維持單欄。
- `NOT_VERIFIED`：真模型、VoiceOver、打包版。
