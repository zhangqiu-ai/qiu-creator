# QC-161 v2 版面檢查接手與穩定性驗證（測試專員）

- 分支：`test/qc161-v2-layout`，基於 `origin/main` dc2890f（M2-3 合併後）
- 範圍：`e2e/specs/layout-matrix-v2.spec.ts`（M2-3 由前端建立，現由測試專員維護）、共用的 `e2e/fixtures/layout-matrix.ts` 和 `e2e/fixtures/layout.ts`，新增 `e2e/specs/shell-v2-sidebar-width.spec.ts`
- 不改產品程式。發現的產品問題 A、B、C 已回報總監，由前端在 M2-4 修正

## Plan

1. 從最新的 `origin/main` 開 worktree，先跑一次 M2-3 交付時的 v2 spec，作為基準。
2. 對照 `shell-v2-prefs.ts`（208／180–320／rail 52）和 DESIGN.md V-07，找出漏檢的地方，補上，不放寬判定。
3. 用 `QC_SHELL=v2` 連跑三輪一般模式、三輪動效模式（`QC_E2E_MOTION=on`），確認每輪違規一致。
4. spec 抓不到的 C，另外寫一支持久 e2e 重現，先標 `test.fail`。
5. 確認 v1 矩陣和 v1 全套不受影響；跑閘門，然後只提交。

## spec 的修改與原因

| 修改 | 原因 |
| --- | --- |
| 側欄除了 208，還用拖曳把寬度設成 180（L窄）和 320（L寬）。頁面用 L開／L窄／L寬／L關，編輯頁加上 L寬-Rpreview、L窄-Rpreview | M2-3 版只檢查預設 208，使用者能拖到的寬度範圍沒有覆蓋。A 和 B 都只在 180 或 320 出現 |
| 加入矮視窗 1024×768 和 760×640（`SHORT_SIZES`，`sweep()` 改成接收尺寸清單） | DESIGN.md V-07 要求檢查矮視窗，M2-3 版只檢查 900 高 |
| `sweep()` 每個尺寸至少要有一個變體真的設定成功，否則失敗 | 若所有變體都回 false（例如 setLeft 判斷錯誤），該寬度會在沒檢查的情況下通過 |
| `setLeft()` 讀按鈕狀態前先 `settle()` | 剛把視窗縮到 900 以下時，框架還沒轉成 rail，按鈕名稱仍是「收起側欄」，被誤判成已打開。第一次擴充後 6 支全部卡在「sidebar 208, Received 156」 |
| `setSidebar()` 拖不到目標寬度就失敗，不跳過 | 避免拖曳壞掉時被當成「這個變體不存在」 |
| `settle()` 等動畫結束後，再等所有可見控件的位置連續兩幀不變 | 動效模式下，作品卡片格線的版面動畫由 JS 驅動，`document.getAnimations()` 看不到，會在動畫中途檢查，誤報 overlap（library-grid、project 卡片在 1728 L開、1024×768）。改後沒有再出現 |

判定沒有放寬：沒有加例外、沒有加長逾時、沒有加重試；v2 仍然沒有例外清單。

## 三輪一般模式加三輪動效模式

指令（worktree 根目錄，報告寫到臨時目錄）：

```sh
QC_LAYOUT_REPORT=<臨時目錄> QC_SHELL=v2 npx playwright test --config=e2e/playwright.config.ts layout-matrix-v2
QC_E2E_MOTION=on QC_LAYOUT_REPORT=<臨時目錄> QC_SHELL=v2 npx playwright test --config=e2e/playwright.config.ts layout-matrix-v2
```

| 輪次 | 結果 | 時間 | 負載（開始 → 結束，1 分鐘） |
| --- | --- | --- | --- |
| 一般 1 | 5 failed、1 passed | 8.9 min | 4.46 → 3.80 |
| 一般 2 | 5 failed、1 passed | 8.8 min | 3.80 → 3.64 |
| 一般 3 | 5 failed、1 passed | 8.9 min | 3.64 → 4.06 |
| 動效 1 | 5 failed、1 passed | 19.3 min | 4.06 → 3.39 |
| 動效 2 | 5 failed、1 passed | 19.2 min | 3.39 → 3.87 |
| 動效 3 | 5 failed、1 passed | 19.3 min | 3.87 → 3.57 |

六輪抓到的違規完全相同，只有 A、B 兩項。每輪的 5 個失敗都來自 `verdict()` 的版面違規斷言，沒有逾時、找不到元素或其他錯誤。通過的那支是 `v2-pages-en`（B 只出現在中文）。

| 頁面 | 規則 | 語言 | 出現的尺寸與變體 |
| --- | --- | --- | --- |
| editor-article | hscroll | zh-Hant、zh-Hans、en | 1280 L窄-Rpreview、1440 L寬-Rpreview |
| prompts | lone-wrap | zh-Hant、zh-Hans | 1024 L寬、1024×768 L寬 |

## 產品問題（已回報總監，指派前端 M2-4）

- **A：文章編輯器工具列出現水平捲動。**
  - `div.mdxeditor-toolbar[role=toolbar]` 內容寬 632。可見寬度在 1280、側欄 180、右側預覽打開時是 564；在 1440、側欄 320、右側預覽打開時是 584。
  - 三種語言都會出現。
  - 重現：v2，1280×900，把側欄拖到 180，打開文章，右側切到預覽。
- **B：Prompt 頁的「插入 {語言}」單獨折到第二行。**
  - 元素是 `button.pl__var`。在 1024 寬（900 高和 768 高）、側欄 320 時出現，只在 zh-Hant、zh-Hans。
  - 重現：v2，1024×900，把側欄拖到 320，AI 工作台 → Prompt。
- **C：經過窄視窗後，側欄寬度掉到 180。**
  - 重現：收起側欄再展開 → 把視窗縮到 900 以下（變成 rail）→ 再拉寬。側欄變成 180，不是原本的 208 或使用者拖過的寬度。
  - 矩陣 spec 抓不到，因為它每次都先把寬度設好再檢查。
  - 新增 `e2e/specs/shell-v2-sidebar-width.spec.ts` 重現，兩支測試：預設 208、拖到 280。
  - 先拿掉 `test.fail` 跑過：兩支都只在最後一步失敗（Expected 208／280，Received 180），前面的步驟都通過。
  - 現在標成 `test.fail`（註明 QC-161 M2-4），M2-4 修好後改回一般測試。
  - 這支 spec 會自己切到 v2，所以放在預設的 v1 全套裡跑。

合併後，在 M2-4 修好 A、B 之前，`QC_SHELL=v2` 的版面矩陣會是紅的。這是預期結果，它是 M2-4 的閘門。v1 全套會跳過 v2 spec，所以不受影響。

## v1 不受影響

共用的 `settle()` 和 `sweep()` 改了。v1 矩陣 `layout-matrix.spec.ts` 加上 `shell-v2-sidebar-width.spec.ts` 的結果：

| 模式 | 結果 | 負載 |
| --- | --- | --- |
| 一般 | 8 passed（6 個矩陣測試，加上 2 個預期失敗、計為通過）2.4 min | 3.61 → 4.02 |
| 動效 | 8 passed，8.5 min | 4.02 → 3.65 |

## 閘門

- `pnpm test`（`--workspace-concurrency=1`，12 個套件）：1763 passed／0 failed／1763 total。負載 4.56 → 13.79
- 全套 e2e 一般模式（`pnpm test:e2e`，預設 v1）：136 passed、16 skipped、0 failed／152 total，11.3 min。開始時負載 13.79，結束 4.35
- 全套 e2e 動效模式（`QC_E2E_MOTION=on`）：137 passed、15 skipped、0 failed／152 total，19.2 min。負載 4.00 → 4.42
  - skipped 包含預設 run 會跳過的 v2 版面矩陣
  - `shell-v2-sidebar-width` 的兩支預期失敗都算在 passed 裡
- `pnpm lint`：exit 0
- `pnpm typecheck`（含 `tsc -p e2e/tsconfig.json`）：exit 0
- `pnpm format:check`：exit 1。只有 `docs/qc161/m0/shots/1024x768/failures.json` 和 `docs/qc161/m0/shots/1440x900/failures.json` 不符，這兩個檔案在 main 上本來就這樣，不在本任務範圍，沒有改。本任務修改的檔案都通過 prettier。
