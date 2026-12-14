# mobile-bot-scroll 交付：捲到真正的底部、換頁不卡

2026-12-14，前端設計會話。分支 `mobile-bot-scroll`，從 `origin/main` 0af989f7 切出。

## 1. 送出、收到回覆、回到最新時停在最新一則上方

### 根因

問題不在 `maintainVisibleContentPosition`，也不在 `viewport.reset`。

- RN 0.88 的 `VirtualizedList.scrollToEnd` 只算到最後一格：最後一格底 + footer − 可見高度。
- 它沒有算進 `contentContainerStyle` 的 `paddingBottom`。
- Bot 列表靠這段 padding（約 190pt）讓訊息停在輸入框和分頁列上方。
- 所以每次「捲到最後」都停在 padding 之前，最新一輪被壓在輸入框底下。

### 修正

在 `useChatViewport` 裡：
- 從列表自己的事件記下真正的內容高度和可見高度：`onContentSizeChange`、`onLayout`、捲動事件。
- 捲到底一律用 `scrollToOffset(endOffset(內容高, 可見高))`，涵蓋以下情況：
  - 送出後；
  - 內容長高時（回覆進來、執行中卡片換成回覆）；
  - 鍵盤升起；
  - 按「回到最新」。
- `SharedBotConversation` 不再直接呼叫 FlatList 的 `scrollToEnd`。綁定作品的對話列表也共用這個 viewport，一併修好。

### 往上讀時不拉回

沿用原本的跟隨規則：
- 使用者拖離底部後，`follow` 變成 false，內容再長也不捲動。
- 按「回到最新」或送出，才恢復跟隨。
- Simulator 實測：捲到上面停 4 秒，期間輪詢照常，畫面沒有被拉回。

## 2. 換頁卡頓，拿掉 120ms 延後

### 量測

用 React Profiler 暫時量測，量完已移除。debug 版每次在首頁和 Bot 之間切換：

| | 改前 | 改後 |
| --- | --- | --- |
| 整頁渲染 | 4 次，約 50ms JS | 0 次，只剩輪詢本來就有的 1–3ms |
| 其中同步的 `nested-update` | 2 次（首頁和 Bot 各一次） | 0 次 |

改前的來源：
- `ConversationTab` 在 `useFocusEffect` 裡 `setFocused`，焦點一變，兩個整頁都同步重渲染。
- 每次取得焦點都重抓模型清單，資料一樣也照樣 setState，又造成兩次渲染。

### 修正

- **焦點改成訊號**（`lib/focusSignal.ts`），不再是 React state。
  - 只有需要焦點的副作用會訂閱它：Bot 輪詢、取得焦點時重抓模型。
  - iPad 的 `PadSplitShell` 仍然傳布林值，內部包成同一種訊號。
- **模型清單**：資料沒變就保留舊值，不觸發渲染；已經有模型時重抓不再閃 loading。
- **分頁列**：拿掉 120ms 延後，換頁立即發生。

### 錄影量測（`tab-switch-no-head-start.mp4`）

連續切換 6 次：
- 每幀中位數 15ms，最長 38ms，超過 34ms 的只有 3 幀。
- 改前有 93ms 和 152ms 的停頓。

### 仍然存在

- 第一次進入 Bot 分頁時，要掛載整頁（約 30ms JS），這是 Tabs 延遲掛載的成本。
- 連線事件（例如 `bot.changed`）會讓兩頁一起更新一次，那是資料真的變了，不屬於換頁。

## 3. `useAnimatedStyle` 相依陣列警告

Reanimated 4 在 native 上會忽略相依陣列，而且每次都發警告。

- 拿掉了 9 處：`AiBotScreen` 1 處、`HomeWelcome` 4 處、`useChatViewport` 4 處（含一個 `useAnimatedReaction`）。
- 冷啟動並進入 Bot 頁後，Metro log 沒有任何 `[Reanimated]` 警告。

## 驗證

### 單元測試

新增 `test/chat-scroll.test.ts`，8 項：
- 落點包含 padding；
- 短列表不會捲過頭；
- 不再呼叫 FlatList 的 `scrollToEnd`；
- 往上讀不拉回；
- 焦點訊號的進入、離開、清理；
- 已經在焦點時立即啟動；
- 分頁不再用 state 存焦點，也沒有延後；
- Reanimated hook 不帶相依陣列。

mobile 全部 198／198 通過；typecheck、`eslint .`、prettier 都通過。

### Simulator 錄影

`send-reply-read-up-return.mp4`，iPhone 17 Pro，臨時資料目錄加假服務。依序：
1. 開頁就停在最新一輪，「好，有需要随时叫我。」完整出現在輸入框上方。
2. 送出：新訊息和「執行中」卡片完整可見。
3. 回覆進來：跟著捲到底。
4. 往上捲，停 4 秒不被拉回。
5. 按「回到最新」：回到真正的底部。

### 沒驗證到的

- 逐字串流：`NOT_VERIFIED`。假服務的回覆是一次整段進來，沒有逐字串流。內容長高時走的是同一條路（`onContentSizeChange` 觸發跟隨），但沒在畫面上實測。
- 鍵盤升起時的跟隨：這個 Simulator 接著硬體鍵盤，軟體鍵盤沒有升起。單元測試和程式路徑涵蓋，但畫面上 `NOT_VERIFIED`。

## 範圍外發現（沒有修）

- Metro 的 `(ADVICE) ... has a shadow set but cannot calculate shadow efficiently`：幾個玻璃元件的陰影沒有實心背景。
- expo-router 警告：
  - `unstable_settings.initialRouteName` 已棄用；
  - `(tabs)/_layout.tsx` 的 `backBehavior="history"` 和 anchor 互相衝突。
- `packages/api-client` 有循環 import 警告。
