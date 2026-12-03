# QC-179 交付：v2 預覽裡的「回原稿編輯」入口沒反應

## Plan

1. 列出預覽裡所有回原稿的入口，在 v2 逐一重現。
2. v2 先切模式（goEdit → 適配；editSource、markCut → 創作），等目標顯示後再聚焦、設選取。
3. `editor-preview` 兩則從 v2 lane 的 known 拿掉；`pnpm gate`。
4. 順手查：AI 配圖插入後，焦點在正文時 ⌘Z 能不能撤掉。

## 入口（逐一）

預覽（`PreviewPanel` → `PhoneScreens`）回到編輯的路只有三個動作，共 7 個按鈕：

| 動作 | 按鈕 | v2 要去哪 |
| --- | --- | --- |
| `goEdit('title')` | 刷到時、正文：編輯標題 | 適配，標題欄聚焦 |
| `goEdit('cover')` | 刷到時：編輯封面；正文（小紅書）：封面 | 適配，封面欄聚焦 |
| `goEdit('tags')` | 正文：編輯話題 | 適配，話題輸入框聚焦 |
| `editSource` | 正文：在原稿編輯 | 創作，游標在目前那段 |
| `markCut` | 正文：在原稿標出第 1,000 字 | 創作，游標在超出的那段 |

`onEditSource` 只有文章編輯頁（`EditorPage`）傳進去；貼圖與視頻作品的預覽沒有這個入口（沒有可編輯的文章正文），
這兩個編輯頁沒動。`onGoFix`（發布檢查）本來就會先切模式。

## 根因與修正

- **goEdit**：只做了 v1 的 `setPrefs({ screen: 'publish' })` 和 `setFocus`，v2 在發布模式看不到適配的欄位。
  `PreviewPanel.tsx`：v2 先 `frame.setMode(work.id, 'adapt')`（和 `onGoFix` 同一種寫法）。
- **editSource／markCut**：`EditorPage` 的 `onEditSource` 只呼叫 `restoreSelection`，但 v2 在適配、發布時正文
  編輯器是隱藏的。`EditorPage.tsx`：v2 先切到創作，等編輯器上了畫面（最多約 1 秒）再 `restoreSelection`（它同時聚焦）。
- **聚焦落空的第二個原因**（在 goEdit 修好之後才看到）：`PublishData` 找「第一個 textarea」去聚焦，但標題卡裡
  第一個 textarea 是 v2「標題來源」Select 的隱藏代理（class 為空、1 px），聚焦它會被導回 Select 的按鈕，所以焦點
  停在「標題來源」。改成 `textarea.pd-input, .pd-tags__input`，並且在剛切模式、舞台還沒顯示或還不能聚焦時，下一個
  frame 再試，直到真的聚焦成功（最多約 1 秒）。`onGoFix` 也走這條路。

## 測試

- 新增 `e2e/specs/preview-edit-entries.spec.ts`：7 個按鈕逐一按，v2 檢查模式切換，兩個殼都檢查焦點在哪個欄位／
  編輯器、游標在哪一段。修前（還原三個產品檔）在 v2 的第一個入口就紅；修後 v2 與 v1 都過。
- `e2e/v2-lane.json`：`editor-preview.spec.ts` 兩則拿掉（known 48 → 46）；兩則在 v2、v1 都過。

## 順手查：AI 配圖插入後在正文按 ⌘Z

**不能。** 探針（`ai-image-editor` 的配圖流程，插入正文後焦點在正文按 ⌘Z、等 1.5 秒）：畫面上的圖還在、
伺服器的 Markdown 也還有那張圖，修訂來源仍是 `ai_accepted`，沒有任何變化。原因：⌘Z 只處理改寫（QC-176 的
`RewriteSession`）；配圖的「復原」是 `ImageGenSession.undo()`，只在 AI 面板的按鈕上，沒有接 ⌘Z，編輯器自己的復原
對這次服務端寫入無感。所以和 QC-176 不一致（改寫可以 ⌘Z，配圖插入／設封面不行）。沒有動，請總監決定是否開卡。

## gate 結果

```
gate:   ok   typecheck     44 s
gate:   ok   lint          81 s
gate:   ok   format        28 s
gate:   ok   e2e build      4 s
gate:   ok   unit          63 s  1841 passed / 0 failed / 1841 total, 12 packages
gate:   ok   e2e         1428 s
        normal: 217 passed, 0 failed, 0 flaky, 10 skipped, 227 total
        v2:      93 passed, 0 failed, 0 flaky, 29 skipped, 122 total（known 46）
        motion: 218 passed, 0 failed, 0 flaky,  9 skipped, 227 total
gate:   1572 s in all
```

## 設計參考庫

只修入口的行為，不改介面；已查，無適用。
