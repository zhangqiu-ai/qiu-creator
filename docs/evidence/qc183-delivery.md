# QC-183 交付：AI 配圖插入正文後，⌘Z 整批撤回

## Plan

1. 照 QC-176 的規則，讓 AI 配圖「插入正文」也能用 ⌘Z／⇧⌘Z；改寫與配圖都有時，最近的先撤。
2. 判斷「設為封面」要不要接。
3. 單元＋e2e（v1、v2）；`pnpm gate`。

## 現況（QC-179 順手查的結果）

配圖插入後在正文按 ⌘Z 沒有任何作用：畫面的圖還在、伺服器的 Markdown 還有圖、修訂來源仍是 `ai_accepted`。
⌘Z 只接了改寫（`RewriteSession`）；配圖的「復原」是 `ImageGenSession.undo()`，只在 AI 面板的按鈕上。

## 規則（同 QC-176）

- **⌘Z（焦點在正文）**：正文還是插入留下的樣子時，整批撤回這次插入（新增 `restore` 版本，伺服器退回，先存檔、
  409 照舊）；插入之後自己打了字，先撤自己的字，退回到插入的樣子後再按才撤圖。
- **⇧⌘Z**：剛撤回、之後沒打字也沒存檔時放回這張圖（新 `restore` 版本），放回後 ⌘Z 又可以撤。
- **改寫與配圖都有時**：兩個 session 共用一個遞增的寫入序號（`nextWriteSeq`），⌘Z 撤「最近的那一次」，
  再按一次撤前一次（⇧⌘Z 同理，放回最近被撤的）。

## 設為封面：不接 ⌘Z

理由：封面不在正文裡。插入一張圖會改正文，所以「正文還是它留下的樣子」是個有意義的條件，⌘Z 落在它身上很自然；
設封面不改正文，這個條件永遠成立，焦點在正文時按 ⌘Z 會在一個和封面無關的時刻（例如過了很久、人正想撤自己在別處
的修改）把封面拿掉，沒有任何線索預期得到。封面的「復原」鈕（AI 面板的結果列）照舊，它的 `undo` 也不產生 redo。
`canUndoByKey()` 對 `placement: 'cover'` 回 false，單元測試寫死。

## 實作

- `ai-session.ts`：`nextWriteSeq()`；`RewriteDone.seq`（寫入與 redo 時各取一個）。
- `ai-images.ts`：`ImageUndo`（寫入的版本、寫入後的正文、序號）、`ImageRedo`、`canUndoByKey()`、`canRedo()`、`redo()`；
  `undo()` 成功時，插入才留 redo。
- `EditorPage.tsx`：⌘Z／⇧⌘Z 的視窗層處理從只看改寫，改成在可撤的寫入裡挑序號最大的。
- `DESIGN.md`：快捷鍵表加上配圖與設封面的規則。

## 測試

- `apps/mac/test/ai-images.test.ts`：`canUndoByKey` 隨打字與退回改變、undo → redo、redo 後再 undo、撤回後打字或存檔後
  redo 回 `blocked`、封面不上按鍵也不留 redo。
- `e2e/specs/ai-undo-shortcut.spec.ts`（v1、v2 各一）：配圖插入 → ⌘Z（圖從正文和伺服器版本一起拿掉）→ ⇧⌘Z（放回）；
  寫入後在第一段尾打字 → ⌘Z 先撤字、再撤圖；先配圖、再潤色另一段 → ⌘Z 先撤潤色、再撤配圖。
  兩個 lane 各連跑 3 輪 30/30。
- 第一次 gate 的 v2 lane 失敗一次（高負載）：我只「瞬間檢查」費用提示對話框有沒有出現，機器忙時它晚到，
  被略過後圖就不會產生；改成第一次一定等它出現並確認（之後因勾了「不再提示」不再問）。

## gate 結果

合併 origin/main 8a3ef98 之後：

```
gate:   ok   typecheck     33 s
gate:   ok   lint          62 s
gate:   ok   format        21 s
gate:   ok   e2e build      3 s
gate:   ok   unit          71 s  1842 passed / 0 failed / 1842 total, 12 packages
gate:   ok   e2e         1412 s
        normal: 219 passed, 0 failed, 0 flaky, 10 skipped, 229 total
        v2:      99 passed, 0 failed, 0 flaky, 29 skipped, 128 total
        motion: 220 passed, 0 failed, 0 flaky,  9 skipped, 229 total
gate:   1545 s in all
```

## NOT_VERIFIED

- 設封面不接 ⌘Z 是設計判斷，沒有 e2e（只有單元）。
- AI 配圖的「面板」路徑（不從選取工具列發起）沒有另外的 e2e；規則在 session 層，單元涵蓋。

## 設計參考庫

沒有新介面；快捷鍵語意照 QC-176；已查，無適用。
