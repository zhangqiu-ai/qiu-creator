# QC-122 驗收記錄：頁首固定

使用者在實機（c3cceee）的素材庫回報：「頁面滾動的時候，頂部的菜單欄不應該跟隨滾動，不僅僅是這個頁面」。

## 原因

`.page` 是 `overflow: auto` 的捲動容器，頁首（`.page__header`）也在裡面。所以標題、搜尋、篩選、新建／上傳會跟著內容一起捲走，捲軸也從頁首開始。素材庫的 `.page__main` 也是同樣的結構。

## 做法

- 用結構調整，不用 sticky 加背景蓋住內容：
  - `.page` 和素材庫的 `.page__main` 改成不捲動。
  - 頁首之後的內容放進新的 `PageScroll`（`.page__scroll`），由它捲動。捲軸因此從頁首下方開始。
- **分隔線**：`PageScroll` 在 scroll 事件裡直接設 `data-scrolled`，不觸發重新渲染。
  - 內容捲到頁首下方時，捲動區上緣出現 1px 的 `--qc-line` 細線；捲回頂端就消失。
  - 線上方有捲動區的頁首，原本常駐的底線改成透明。
- **項目頁分組段首（QC-114）**：沿用 `position: sticky; top: 0`。現在以捲動區為準，所以停在固定頁首的正下方，沒有改 `project-groups.css`。
- **素材庫**：
  - 類型分段（全部／圖片／視頻…）和頁首一起固定。理由：它是這一頁的篩選，作用和作品庫頁首的「篩選」一樣，捲到哪裡都要能切換。
  - 多選時的「已選 N」動作列本來就是頁首，所以自然固定。原本為了讓它停在上方而加的 sticky 已經拿掉。
  - 項目篩選條和上傳提示條跟內容一起捲動。它們說明的是目前的結果，不是操作入口。
- **窄視窗**：頁首換行變高時，捲動區跟著縮短，不會重疊或蓋住內容。
- DESIGN.md 新增「頁首固定（QC-122）」全域規則，並在「窄視窗」補一條。

## 頁面盤點

| 頁面 | 元件 | 改前 | 處理 |
| --- | --- | --- | --- |
| 全部作品、未分類、項目、回收站（作品） | `LibraryPage.tsx` 的 `main.page` | 頁首跟著捲 | 內容放進 `PageScroll` |
| 素材庫（全部、未引用、回收站） | `AssetsPage.tsx` 的 `.page__main` | 頁首跟著捲；多選列靠 sticky | 內容放進 `PageScroll`，類型分段固定，拿掉多選列的 sticky |
| 匯入任務 | `ImportsPage.tsx` | 頁首跟著捲 | 內容放進 `PageScroll` |
| 設定 | `SettingsPage.tsx` | 頁首已經固定（`.set-body` 自己捲） | `.set-body` 改用 `PageScroll`，加上捲動分隔線 |
| Agent 提案 | `ProposalsPage.tsx`（`.pr-page`） | 已經固定，兩欄各自捲 | 不變，保留常駐分隔線 |
| AI 工作台 | `AiWorkbenchPage.tsx`（`.page--aiw`） | 已經固定，兩欄各自捲 | 不變 |
| Prompt | `PromptsPage.tsx`（`.page--prompts`） | 已經固定，列表與編輯區各自捲 | 不變 |
| 文章、貼圖、視頻編輯頁 | `EditorPage.tsx`、`ImagePostEditor.tsx`、`VideoWorkEditor.tsx`（`.editor`） | 頂列已經固定，正文與側欄各自捲 | 不變 |
| 載入中、錯誤狀態 | `App.tsx`、`EditorTabs.tsx`（`.page--center`） | 沒有頁首 | 不適用 |

多欄頁有好幾欄各自捲動，常駐的分隔線同時分開頁首和每一欄，所以不改成隨捲動出現。

## 不變的行為

- ⌘F 仍然聚焦固定頁首裡的搜尋框（e2e 驗證）。
- 捲動位置：作品庫、素材庫的捲動區在切換分頁或打開素材檢視時都不卸載，位置照舊保留。素材檢視回到網格時，捲動位置不變（`asset-viewer.spec.ts`）。
- 焦點還原、右鍵選單在捲動時關閉（`library-status-menu.spec.ts`）、捲到底自動載入下一頁（`library-paging.spec.ts`）都照舊通過。這幾個 e2e 只把捲動容器的選擇器從 `main.page`／`.page__main` 改成 `.page__scroll`，斷言沒有改。

## 截圖（`docs/evidence/qc122/`）

| 改前 | 改後 | 內容 |
| --- | --- | --- |
| `qc122-before-library-bottom.png` | `qc122-library-bottom.png` | 全部作品捲到底 |
| `qc122-before-assets-bottom.png` | `qc122-assets-bottom.png` | 素材庫捲到底（改後頁首與類型分段仍在） |
| `qc122-before-project-sticky.png` | `qc122-project-sticky.png` | 項目頁捲進「北區」：改前頁首捲走；改後段首停在頁首下方 |
| — | `qc122-project-bottom.png` | 項目頁捲到底 |
| — | `qc122-assets-picking.png` | 素材庫捲到底後 ⌘ 點選：「已選 1」動作列在原位 |
| — | `qc122-settings-bottom.png` | 設定「AI 服務」捲到底 |
| — | `qc122-narrow.png`、`qc122-narrow-library-bottom.png` | 720px 寬：頁首換行，第一排卡片在頁首下方，捲到底頁首仍在 |

改前截圖用同一份 e2e，在未修改的 origin/main（67d1536）建置上拍。拍完後斷言失敗，正好證明問題存在。

## 自動測試

- e2e：`e2e/specs/fixed-page-headers.spec.ts`，涵蓋全部作品、設定、窄視窗、素材庫（含多選列）、項目頁（含分組段首 sticky）。
  - 以實際在捲動的元素為準，捲到底後確認頁首的位置不變且完整可見，捲動區從頁首下方開始。
  - 確認分隔線在捲動時出現、回到頂端時消失。
- 單元：`apps/mac/test/page-scroll.test.ts`（`isScrolled`）。
