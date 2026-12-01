# QC-165 交付：編輯器同一分頁出現兩個內容區

分支 `fix/qc165-double-editor`，基於 origin/main `60b358e`。

## Plan（完成）

1. 用臨時資料在 v1、v2 重現，記錄每個分頁的編輯器數量、DOM 元素與修訂紀錄。
2. 找根因，只在 `packages/markdown-editor-web` 修。
3. 補單元測試與 e2e，並確認它們在未修正時會失敗。
4. 前後截圖、全套驗證、提交。

## 重現步驟（修正前，v1 與 v2 都會）

1. 打開一篇內文是空的文章（新建，或把內文全部刪掉）。
2. 在那個分頁的 `.tab-pane` 裡查 `.qc-md-editor__content`，得到兩個。
3. 打一個字，變回一個；清空後又變回兩個。有內文的文章只有一個。

## 根因

不是掛了兩個編輯器。每個分頁自始至終只有一個 `.qc-md-editor`、一個 Lexical root。

MDXEditor 4.5.0（`dist/MDXEditor.js`）把 `contentEditableClassName` 同時套在可編輯區**和空白文件的佔位元素**上。佔位元素是一個 `div`：沒有 `contenteditable`、`position: absolute`、`pointer-events: none`、文字是空的。我們傳進去的 class 是 `qc-md-editor__content`，所以空白時看起來有兩個內容區。

## 影響範圍

探測了：新建空白、打字、清空、兩個分頁、重新載入、外部寫入非空內文、外部寫入空內文；v1、v2 結果一致。

- **沒有重複儲存**：1 版建立，之後每一次編輯或外部寫入各多 1 版，`parent_revision_id` 依序相接。
- **沒有兩份 `base_revision`、沒有 409**：只有一個編輯器和一個 `WorkSession`，過程中沒有出現版本衝突。
- 產品程式用 `querySelector` 取第一個符合的元素，也就是真正的可編輯區，所以使用者看不到差別。實際壞掉的是依賴這個選擇器的測試（嚴格模式抓到兩個，M2-3 用 `.first()` 繞過）。

## 修正

- `plugins.tsx`：新增 `contentClassPlugin`，用 Lexical 的 `registerRootListener` 只在 root 元素掛 `qc-md-editor__content`。root 一掛上就同步執行，早於畫面繪製。寫法比照同檔的 `altLinkShortcutPlugin`。
- `MarkdownEditor.tsx`：拿掉 `contentEditableClassName`。
- 沒有新依賴，沒有改任何路由、資料或樣式。

## 測試

- `packages/markdown-editor-web/test/editor.test.tsx`：空白文件、切到原始碼再切回視覺，都只有一個內容區且就是 Lexical root。未修正時失敗。
- `e2e/specs/editor-blank.spec.ts`（v1、v2 各一支）：新建空白文章只有一個可編輯內容區、樣式仍套用；打字與清空各只多一版（共 3 版）、沒有版本衝突；兩個分頁與重新載入後仍各一個。未修正時兩支都失敗（Expected 1、Received 2）。
- `e2e/specs/shell-v2.spec.ts`：拿掉當初繞過這個問題的 `.first()`（只改這一處）。

## 前後截圖

`qc165-shots/`：`before-` 與 `after-` 的 v1、v2 空白文章（1440×900，淺色）。兩組逐像素比對**完全相同**：多出來的元素本來就看不見，修正沒有改變畫面。

## 設計參考

qiuge-design `d07cabe`。關鍵字：placeholder、佔位、占位、空白文件、空狀態、empty；標籤 `content-editing`、`empty-states`。**已查，無適用**（沒有任何可見改動）。

## 範圍外發現（沒有修）

1. `SelectionToolbar.tsx:301`、`:305` 的 `backToText` 用 `document.querySelector` 找內文，開多個分頁時拿到的是文件中第一個分頁的編輯器，可能是隱藏的那個。根因不同（查詢範圍沒限定在目前分頁）。只讀過程式，**NOT_VERIFIED**。
2. v2 模式列的「創作／適配／發布」分段控制看起來貼齊模式列上緣（`after-v2-blank.webp`；修正前相同）。沒有追查，**NOT_VERIFIED**。

## 驗證

| 檢查 | 結果 |
| --- | --- |
| `pnpm format:check`、`pnpm lint`、`pnpm -r typecheck`、e2e 型別檢查 | 全部通過 |
| 根目錄 `pnpm test` | 1775 passed／0 failed（1775 total） |
| 全套 e2e，一般模式 | 139 passed／0 failed／16 skipped（155 total） |
| 全套 e2e，`QC_E2E_MOTION=on` | 140 passed／0 failed／15 skipped（155 total） |

- 全套在 `qc-fullsuite.lock` 下跑，開始時負載 3.9–7.6。動效模式這次花了 18.8 分鐘（一般模式 10.6 分鐘），沒有失敗，沒有加重試或逾時。
- skipped 是原本就有的：只在 `QC_SHELL=v2` 跑的矩陣，以及只在其中一種動效模式跑的測試。
- NOT_VERIFIED：打包後的正式版；VoiceOver 實機操作。

## 風險與回退

- 風險低：class 掛載時機從 React 屬性改為 Lexical root listener；MDXEditor 之後若改寫 root 的 `className`，單元測試和 e2e 會失敗。
- 回退：還原本提交即可，沒有資料變更。

## 清理

臨時資料目錄由 e2e fixture 自行刪除；探測用的暫時 spec 沒有提交，已移出倉庫。
