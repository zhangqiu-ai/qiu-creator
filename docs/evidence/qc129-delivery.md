# QC-129 交付（qc-bugfix，2026-11-28）

分支 `fix/qc129-direct-delete`，程式碼 commit `a662808`（基底 `203a29a`）。只提交，未推送。

## Plan（已完成）

讀決策與刪除流程、UI SDK skill → 重查 qiuge-design → 寫測試看紅燈 → 實作與 DESIGN.md → 根目錄檢查與兩種全套 e2e → 提交。

## 做了什麼

- 單件託管作品：右鍵、批量列、⌘⌫ 都直接進回收站，只跳帶「復原」的提示。
- 多件，或單件外部作品且原檔還在（可選擇移到 macOS 垃圾桶）：保留確認框，焦點改在「取消」。
- 永久刪除、清空回收站不變。
- 選單與批量列：直接刪寫「刪除」，會先問寫「刪除…」。
- 每次刪除各有一個提示和 8 秒的「復原」，後面的刪除或其他提示不會蓋掉它。
- 刪除還沒回應時再按 ⌘⌫ 不重送（原本靠確認框擋住）。

## 請總監確認的取捨

1. **單件外部作品、原檔已不見或未掛載**：直接刪（沒有原檔可移，照「才保留確認框」的字面）。
2. **單件外部作品、原檔還在**：仍先問，因為「原檔也移到垃圾桶」的勾選只在這個框裡；預設不勾。
3. 提示超過三個時最舊的先收起（沿用共用佇列），仍可從回收站還原。
4. 只改作品刪除；素材、指令、項目、分組的刪除沒有動。

## 設計參考（qiuge-design commit `c8e0f02`）

查過：`刪除`／`删除`／`復原`／`撤銷`／`撤销`／`可撤销`／`undo`；`確認框`／`确认框`／`二次確認`／`二次确认`／`Popconfirm`／`危險操作`／`危险操作`。卡片在 `/Users/feature/code/qiuge-design/cases/`，都是 `concept`：

- `kubai-999-009-overlay-selection`：可撤銷先執行再給撤銷，批次或影響大才確認。採用。
- `kubai-999-016-toast-vs-notification`：可逆操作用帶 Undo 的 Toast，停留至少 5 秒。採用；位置與時長沿用本專案（底部、8 秒），不加倒數圓環。
- `kubai-999-014-card-deletion`：補失敗恢復、撤銷、焦點去向，檢查連續刪除。採用。
- `agent-risk-confirmation-button-semantics`：驗證鍵盤預設焦點與 Enter。採用：焦點在「取消」。

## 驗證

- 根目錄 `pnpm lint`、`pnpm -r typecheck`、e2e tsc、`pnpm format:check`：通過。`pnpm test`：1501 passed／0 failed／1501（11 套件）。之後只改了 `ui-sdk.spec.ts` 一行定位器，該檔 prettier、eslint、e2e tsc 重跑通過。
- 最終程式 e2e 全套：一般 85 passed／0 failed／10 skipped／95；`QC_E2E_MOTION=on` 86 passed／0 failed／9 skipped／95。
- 之前一輪動效全套 84 passed／2 failed（負載 27–32）：
  - `ui-sdk` 大圖預覽：本分支 9 次失敗 2 次，基底 24 次全過。trace 顯示 `.atile` 命中載入骨架（`atile--skeleton`），`focus()` 無效。定位器改成 `button.atile` 後 24 次全過。為什麼基底沒踩到沒有查明。
  - `ai-image-editor` 工具列按 Esc 沒收起：本分支重跑 8 次、基底 20 次都通過，原因未查明（本次沒改編輯器）。
- 沒有放寬斷言、改逾時或加重試。依需求改了舊斷言（單件刪除不再有對話框、選單文字、確認框焦點）；需要對話框的舊測試改用多件刪除。
- 修前紅燈：單元 3 failed／22 passed；`library-actions` 刪除流程與 `library-projects` 在舊版停在第一個直接刪除。

截圖在 `qc129-shots/`（01 改前取自 QC-125 體檢）。

NOT_VERIFIED：打包後的 App；真實使用者資料；外部原檔已不見的作品沒有 e2e（只有單元測試）；與 `origin/main` 新提交合併後的樹。

## 範圍外發現（未修）

- `library-actions.spec.ts` 第一條在設 `QC052_SHOTS` 時，截圖步驟 hover `.ctx-menu__item[data-sub]` 會逾時（平常不跑這一步）。

和 QC-128：它已合併到 `origin/main`（`083f82d`）。兩邊都改了 `DESIGN.md`，`git merge-tree` 無衝突；合併後的樹沒有跑測試。
