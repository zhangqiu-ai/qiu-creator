# QC-124 驗收記錄：Mac 端全面改用 UI SDK

決策見 [docs/decisions.md](../decisions.md) 2026-11-28。使用者本人選了「一次全面替換」，並要求保留回滾的可能。

- **回滾**：總監已在改動前的 3ec0771 打了 tag `pre-ui-sdk`。本分支分階段提交，最後以 `--no-ff` 合併，必要時可以整個 revert。
- **完整 Plan**：盤點、對照表、設計卡對照，在會話筆記 `qc124-plan.md`。本檔記錄結果。

## 分階段提交（分支 `qc124-ui-sdk`）

| commit | 階段 | 內容 |
| --- | --- | --- |
| `fae90bc` | 1 依賴與 skill | `@ui-sdk/core`、`@ui-sdk/react` 釘死 `0.1.0-beta.19`；skill 放進 `.agents/skills/ui-sdk`（另有 `.claude/skills/ui-sdk` symlink）；`docs/dependencies.md`；`@layer ui-sdk;` |
| `bb2e93b` | 2 選單、彈出層 | ContextMenu（全部右鍵與 ⋯ 選單）、新建選單、插入選單、斜線指令（Command）、全部分頁（Popover＋Command）、篩選（Popover＋RadioGroup）、Agent 浮層（Popover） |
| `b776a30` | 3 對話框、大圖 | Dialog 和 ModalShell（含 ConflictDialog）、Lightbox、預覽手機裡的 sheet（Dialog inline） |
| `7756b2c` | 4a 欄位、分頁、選擇、清單、工具列 | 改名欄位（Input）；四處分頁（Tabs）；七個單選組（RadioGroup）；項目標籤（Combobox multiple）；模型欄位（Autocomplete）；Prompt 快選（Command）；語言、模型、AI 標題清單（Listbox）；選取工具列、側欄 rail、批次列（Toolbar） |
| `fe9030f` | 5 拖放 | `drag.tsx` 以 UI SDK 的 `bindDrag`、`createAutoScroll` 取代 dnd-kit；手機圖片列改用 `createReorder` primitive（支援鍵盤） |
| `18149f2` | 4b 素材抽屜 | 抽屜的兩欄格線改成 UI SDK roving focus primitive（`drawer-grid.ts`） |
| `80e21c8` | 6 移除 dnd-kit | 移除 `@dnd-kit/*`，更新 dependencies.md、DESIGN.md、architecture.md |
| `95c50f6` | 整合 | merge origin/main（QC-123、QC-127、text-script 修正） |
| `56caf80` | 補 | 預覽畫面切換（Tabs）、縮放選單（Menu＋單選），這兩處在盤點時漏掉 |

## UI SDK 做不到、用小修補保住原行為的地方

都集中在 `apps/mac/src/renderer/ui-sdk-fixes.ts`，升級 UI SDK 時逐條檢查是否還需要。

1. **選單核取項沒有 mixed 狀態**：`MenuCheckboxItem` 只有開與關。項目歸屬選單（QC-062）需要 `aria-checked="mixed"`，用 ref 在每次 render 後補回（`mixedCheckbox`）。
2. **名稱被換成別的元素的名稱**：UI SDK 會把彈出層的名稱指到觸發器（「新建作品」變成「新建」），把建議清單的名稱指到欄位的 label（「中轉站提供的模型」變成欄位名）。用 ref 改回自己的名稱（`ownName`）。
3. **由程式打開的選單不會聚焦第一項**：⌘N、右鍵這類由 App 打開的選單，以及部分點擊打開的選單，UI SDK 不會移動焦點。原本的選單一律從第一項開始，所以用 hook 補上（`focusFirstItem`、`useFirstItemFocus`）。
4. **自訂 primitive 的 slot prop 不能用 `kind: 'key'`**：`createParts` 會去呼叫只有內建元件才有的 `api.internal.keyOf`，直接當掉。改用 `'string'`。文件沒有寫明這一點。
5. **Listbox 選回同一項不觸發**：再選目前已選的模型或語言時，`onValueChange` 不會觸發，但原本會（這樣才會記住「上次用」）。只在已選的那一項補上 click 與 Enter（`AiChoices.tsx` 的 `again`）。

是否把第 1、2、4 條回報給上游，依 skill 的規定先問使用者，不自行開 issue。

## 刻意保留或延後的部分（請總監決定是否另開任務）

- **歷史面板的「確認恢復」**：行內、非 modal 的確認。UI SDK 的 AlertDialog 一定是 modal，換過去會讓整個頁面變成 inert，行為改變，所以維持原樣。
- **編輯分頁列**：方向鍵切換分頁但不移動焦點，Enter 才把焦點移到內容；分頁本身是含關閉按鈕的 div；面板在另一個子樹。要換成 UI SDK Tabs，得把整個編輯區包進 Tabs root，並用 render 把分頁畫成 div，回歸風險高，這次沒做。拖曳排序已經換到 `drag.tsx`。建議另開任務。
- **作品庫與素材庫卡片的 ⌘／⇧ 選取**：卡片不是 ARIA 的選取元件，而是各自獨立的按鈕，規則是已有單元測試的純函式（`library-select.ts`）。改用 `createSelection` 必須把整個網格變成帶 roving focus 的 listbox，會改變 Tab 順序並新增方向鍵行為，所以維持原樣。
- **側欄服務狀態浮層與收合時的提示**：屬於 QC-128（統一 tooltip）。
- **原生控制項**：`<input type=checkbox role=switch>` 開關和原生 radio input 的鍵盤與焦點本來就由瀏覽器處理，不是手刻的，不換。

## 行為上的細小差異（UI SDK 的標準行為）

- **按鈕組成的單選組**：AI 配圖的比例與張數、封面挑選、項目顏色，以前每顆按鈕都是一個 tab 停點，現在是一個 tab 停點，用方向鍵切換。
- **toolbar**：選取工具列、側欄 rail、批次列改成一個 tab 停點加方向鍵。
- **停用的項目可以聚焦**：toolbar 與選單裡停用的項目依 APG 規定仍可聚焦，但按了沒有作用（`aria-disabled`）。以前會跳過。
- **子選單的斜向安全區**：UI SDK 內建，無法關閉，總監已核准。打開延遲維持 120 ms。

## 拖放的做法

- 底層是 UI SDK 的 `bindDrag` 與 `createAutoScroll`：
  - 4 px 才開始拖（`DRAG_ACTIVATION_PX`）。
  - Esc 取消。
  - 放下後吞掉那一次 click。
  - 靠近邊緣時自動捲動。
- 在這之上，`drag.tsx` 保留原本的畫面，API 形狀和原本的 dnd-kit 相同，各處拖放的寫法幾乎不用改：
  - 拖曳時浮起一份副本，其他項目讓位。
  - 放下時沿用 `dnd-motion.ts` 的三種落地動畫。
  - 用到的部件：`DragArea`、`useDraggable`、`useDroppable`、`useSortable`、`SortableList`、`DragOverlay`、`useDragMonitor`。
- 按住時擋掉瀏覽器原生的拖曳。dnd-kit 也有做這件事；少了它，卡片封面圖片會觸發原生拖曳，把指標搶走。
- 預覽手機的圖片列原本就要能用鍵盤排序，改寫成 UI SDK primitive（`preview/image-strip.ts`，`createReorder`）。

## 設計參考庫

- **查詢時參考庫的 commit**：`34ddf94`。
- **關鍵字**：選單、菜單、menu、彈出、popover、對話框、dialog、拖、drag、排序、reorder、選取、多選、selection、焦點、focus、lightbox、大圖、改名、rename、typeahead、安全區、浮層。另以標籤 navigation、feedback、content-editing、data-display 過濾。
- **採用的卡片**：
  - `kubai-999-002-menu-safe-triangle`：子選單安全區由 UI SDK 內建；不採用卡片的 220／360 ms，維持 120 ms 打開。
  - `kubai-999-005-drag-sort`：保留拿起後的副本、Esc 取消與還原、落入空位；不採用插入線與 0.7ⁿ 推開，維持原本的整格讓位。
  - `kubai-999-009-overlay-selection`、`kubai-999-015-continuity`、`kubai-999-020-choice-controls`：與現狀一致，沿用。
  - `kubai-999-025-hover-timing`：本任務不適用，tooltip 歸 QC-128。
  - `vercel-ui-sdk-composable-interaction-behaviors`：每個元件依它的契約（打開、跳選、確認、Esc、焦點返回）檢查。
  - `emil-dropdown-trigger-transform-origin`：現有下拉本來就從觸發處縮放，所以改用 UI SDK 的 `--transform-origin`，翻轉時也從觸發處展開。
- **已查，不適用**：`drag-threshold-collapse`、`kubai-999-014-card-deletion`、`kubai-999-011-animation-easing`、`kubai-999-016-toast-vs-notification`。

## Bundle 大小（renderer，vite build）

| | origin/main `d9860ee`（無 QC-124） | QC-124 | 差異 |
| --- | --- | --- | --- |
| JS＋CSS 原始大小 | 4,634,925 B | 4,919,207 B | +284,282 B（+6.1%） |
| JS gzip | 1,485,382 B | 1,583,457 B | +98,075 B（+6.6%） |
| 主 chunk `index-*.js` | 3,167,742 B | 3,413,942 B | +246,200 B |

## 截圖（`docs/evidence/qc124/`）

由 `QC124_SHOTS=<dir>` 跑 `e2e/specs/ui-sdk.spec.ts` 產生。這個 spec 本身也斷言各部件是 UI SDK 的（`data-slot`）。

## 驗證

**最新一次（merge QC-130 之後，`484c981`）**：

- 根目錄 lint、`pnpm -r typecheck`、e2e tsc、format：都通過。
- apps/mac 單元測試：556 passed／0 failed（66 個檔，含 QC-130 的 `layers.test.ts`）。
- QC-130 的 `overlay-layers.spec.ts`：一般模式與 motion 模式各 3 passed。
- 全套 e2e：
  - 一般模式：85 passed／0 failed／10 skipped。
  - `QC_E2E_MOTION=on`：86 passed／0 failed／9 skipped。
  - 執行時 load 9–30。已知不穩的 editor-tabs「閃一下」（QC-131）這次沒有失敗。

**頂層與提示（`df86f8c`）**：

- UI SDK 的對話框、大圖、選單與浮層在瀏覽器頂層，z-index 蓋不過它們。
- 提示堆疊因此改成 UI SDK 的常駐層（`bindPersistentLayer`），本身放在頂層，之後打開的層一出現，它就回到最上面。
- 實測：先出現提示，再打開刪除對話框，提示位置最上層的元素仍是提示。
- DESIGN.md「層級」與 design-tokens 的說明已補上頂層的規則。
- 和 QC-130 層級表唯一的差異：提示現在也在右鍵選單上面。

**較早一次**（merge QC-130 之前）：

最後一次全套驗證在 `56caf80`（已 merge origin/main）上執行：

- 根目錄 `pnpm lint`（`eslint .`，含 e2e）：passed。
- `pnpm -r typecheck` 與 `tsc -p e2e/tsconfig.json`：passed。
- `format:check`：passed。
- apps/mac 單元測試 552 passed／0 failed（65 個檔）；新增 `drag.test.ts`、`drawer-grid.test.ts`；移除 `placeMenu` 的測試，因為選單位置改由 UI SDK 決定。
- 全套 e2e：
  - 一般模式：81 passed／0 failed／10 skipped。
  - `QC_E2E_MOTION=on`：83 passed／0 failed／9 skipped。
  - 跑全套時機器負載很高（load 12–30），兩種模式仍都是 0 failed。
- 新增的 `e2e/specs/ui-sdk.spec.ts` 在兩種模式各跑一次，都通過。

## 其他

- `pnpm remove @dnd-kit/*` 之後，本機的 node_modules 少了 `is-decimal`，build 失敗。用 `pnpm install --frozen-lockfile --force` 重裝後恢復。lockfile 本身沒有問題。
- pnpm 12 安裝時提示 `Agent skills awaiting approval: @ui-sdk/core. Run "pnpm approve"`。沒有執行：skill 已經複製進倉庫，approve 可能把它裝到倉庫外。
- `pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude`（只列 beta.19 這兩個版本）要等 2026-11-28 21:25 UTC，也就是 beta.19 滿一天之後才能移除。
