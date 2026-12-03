# QC-176 交付：AI 寫入後在正文按 ⌘Z 復原這次寫入

## Plan

1. 先用 e2e 量現況：寫入 → ⌘Z。
2. 設計：⌘Z／⇧⌘Z 的規則，v1、v2、視覺、原始碼都一致。
3. 實作；e2e：寫入 → ⌘Z → 正文與伺服器版本都回到寫入前；gate。

## 現況（修前）

原本的 ⌘Z 只在兩種情況有效：焦點在 AI 面板／檢查器裡（`AiPanel`、`AiRewriteV2`），或這次寫入是從選取工具列發起、
原位的結果列還在（`InlineAi` 自己接 ⌘Z）。**從 AI 面板／檢查器發起的寫入，焦點回到正文後按 ⌘Z 沒有任何作用**
（編輯器自己的復原不知道這次寫入是服務端做的）。新 e2e 在修前 v1、v2 都紅：伺服器仍是改寫後的文字。

## 規則

- **⌘Z（焦點在正文：視覺或原始碼）**：只要正文還是這次寫入留下的樣子，就整批撤回這次寫入，和結果卡的「復原」
  完全相同——寫入前的版本以新的 `restore` 版本恢復，伺服器端也退回（先存檔、409 照舊走衝突流程），寫入前的快照
  本來就在。
- **寫入之後自己打了字**：正文和寫入留下的不同，⌘Z 交給編輯器，先撤自己的輸入；撤回到正好是寫入的樣子之後，
  下一次 ⌘Z 才撤 AI 寫入。順序和一般編輯器一樣。
- **⇧⌘Z**：只在「剛用 ⌘Z 或『復原』撤回這次寫入，之後沒打字也沒存檔（還在撤回產生的那一版上）」時，把這次寫入
  放回來（新增一個 `restore` 版本，內容是那次寫入；結果卡回來，可以再 ⌘Z）。其餘情況交給編輯器自己的重做。
- 輸入法組字中、標題輸入框、⌘⌥ 組合、不在作品正文裡：不處理。
- 範圍：改寫（選取工具列、AI 面板、v2 AI 檢查器）。AI 配圖插入的「復原」另有自己的流程，這張沒動（NOT_VERIFIED：
  配圖寫入後在正文按 ⌘Z 沒有處理）。

## 實作

- `ai-session.ts`：`RewriteDone.written`（寫入後正文的樣子）、`RewriteState.redo`、
  `canUndoByKey()`、`canRedo()`、`redo()`；`undo()` 成功時記下 redo。
- `EditorPage.tsx`：視窗層的 keydown（capture，先於編輯器）處理 ⌘Z／⇧⌘Z，只在焦點在正文區時；撤回後焦點放回編輯器。
- `InlineAi.tsx`：拿掉自己的 ⌘Z（改由上面統一處理，Esc 照舊），避免兩條路。
- `DESIGN.md`：快捷鍵表的「已知問題」改成現在的規則。

## 測試

- `e2e/specs/ai-undo-shortcut.spec.ts`（v1、v2 各一組，原始碼模式也有）：
  - 選取工具列寫入 → ⌘Z：正文與伺服器版本都回到寫入前（修訂來源是 `restore`）→ ⇧⌘Z：放回來。
  - 從 AI 面板／檢查器寫入，焦點回正文 → ⌘Z：整批撤回。
  - 寫入後在別段打一個字 → ⌘Z 先撤那個字（AI 寫入還在、伺服器也是）→ 再 ⌘Z 撤 AI 寫入 → 又打字後 ⇧⌘Z 不放回。
  - 原始碼模式：寫入 → ⌘Z → ⇧⌘Z。
  - `QC_SHELL=v2` 的 lane 也過（測試依實際殼選流程，不依命名）。
- `apps/mac/test/ai-session.test.ts`：`canUndoByKey` 隨打字與退回改變、undo → redo、redo 之後再 undo、
  打字或存檔後 `redo` 回 `blocked`。

## gate 結果

```
gate:   ok   typecheck    154 s
gate:   ok   lint         290 s
gate:   ok   format        53 s
gate:   ok   e2e build      0 s
gate:   ok   unit          63 s  1841 passed / 0 failed / 1841 total, 12 packages
gate:   ok   e2e         1916 s
        normal: 216 passed, 0 failed, 0 flaky, 10 skipped, 226 total
        v2:      87 passed, 0 failed, 0 flaky, 29 skipped, 116 total
        motion: 217 passed, 0 failed, 0 flaky,  9 skipped, 226 total
gate:   3497 s in all
```

第一次 gate 在高負載（啟動前 14～27）失敗：我的 spec 在 e2e 裡直接用了 `MouseEvent`（e2e 沒有 DOM 型別，
typecheck／lint 擋下），以及 `v1` 命名的測試在 v2 lane 用了 v1 的流程；兩者已修。動效模式另有 agent-live、
asset-viewer 各失敗一次，單獨連跑 18/18 通過，是負載造成，這次 gate 全過。

## 設計參考庫

沒有新介面；快捷鍵語意照一般編輯器的撤銷順序，已查，無適用。
