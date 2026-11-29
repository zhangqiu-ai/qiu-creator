# QC-141 頂欄融合與前進／後退：前端交付記錄

- 分支：`qc141-titlebar`（worktree `/Users/feature/code/qiu-creator-qc141-fe`，從 `f0867b4` 開）
- 原型：PT-20261129-004，使用者「照推薦核准」，畫布第 48 版的 6 張「v19」畫板，截圖在 `docs/evidence/qc141-prototype/`。帳本讀了 `approval`、`adjustmentsFromBrief`、`boards`、`decisions`、`dataModel`、`keyboard`、`notVerified`、`openQuestions`、`references`。
- 設計參考庫：重新查過。commit 仍是 `c8e0f02`，和原型時相同。關鍵字：標題列、titlebar、頂欄、前進、後退、歷史、紅綠燈、traffic、側欄收合，以及標籤 `navigation`、`visual`。採用原型已選的 4 張：`app-shell-stable-sidebar-toggle`、`batuhan-sidenav-page-overlay`、`kubai-999-015-continuity`、`lencx-sidebar-learned-width-snap`。沒有新卡片或更新過的卡片。標題列融合和瀏覽歷史，參考庫裡仍然沒有直接可用的卡片，照原型依 macOS 慣例做。

## Plan

1. 讀任務卡、原型帳本與截圖，查參考庫，讀外殼相關程式：`main.ts`、`menu.ts`、`App.tsx`、`Sidebar.tsx`、`EditorTabs.tsx`、`EditorSide`、各頁的頁首。
2. 視窗外框：
   - `titleBarStyle: 'hiddenInset'`，`trafficLightPosition` 設在 (16, 16)。
   - 進出全螢幕時，主程序通知頁面。
   - 選單列加「前往」，選單項的停用狀態跟著目前視窗。
3. 頂列：
   - 側欄頂部、作品分頁列、右側邊欄分頁列、各頁頁首都改成 44px，下方一條細線，空白處可拖曳。
   - 側欄收合和 ‹ › 改成固定在 x=84 的按鈕群；側欄收起或視窗變窄時，頁面頂列讓出位置。
4. 拿掉側欄品牌列，服務狀態移到側欄底部；拿掉作品頁標題左邊的 ‹。
5. 前進／後退：
   - 純邏輯的歷史模型（`nav-history.ts`）和 App 的「地點」定義（`app-places.ts`）。
   - 記錄規則、⌘[ ⌘]、滑鼠側鍵、選單、右鍵或長按的歷史清單、捲動位置恢復。
   - 已關閉分頁放回原位，回收站作品顯示說明頁，永久刪除的直接略過。
6. 單元測試、e2e（新增 `window-chrome.spec.ts`），更新受影響的舊規格；DESIGN.md。
7. 實機確認 NOT_VERIFIED 項目，跑全套檢查與兩種模式的全套 e2e。

## 做了什麼

### 視窗外框與頂列

- **主程序**（`apps/mac/src/main/main.ts`）：
  - 用 `hiddenInset`，紅綠燈在 (16, 16)。
  - 進出全螢幕會通知頁面（`creatorhub:window-state`）。`enter-full-screen`／`leave-full-screen` 要等 macOS 動畫結束才來，所以動畫中的 `resize` 也會回報，值有變才送。
  - 頁面用 `getWindowState` 取得初始狀態。
- **按鈕群**（`WindowChrome.tsx`）：
  - 依序是側欄收合、‹、›，固定在 x=84，每個 28px，間隔 3px，中心在頂列中線（22px）。全螢幕時移到 x=12（`:root[data-fullscreen]`）。
  - 收合按鈕從側欄 LOGO 移到這裡。側欄的寬度與收合狀態移到 `useSidebarState()`，由 App 持有，收合動畫照舊（QC-068）。窄視窗時按鈕用 `aria-disabled` 停用，提示照舊說明原因。
- **44px 頂列**：
  - 側欄頂部（空白，給紅綠燈）、作品分頁列、右側邊欄分頁列、各頁頁首（`.page__header`、`.pr-page__head`、素材檢視列）都是 44px，同一條底線。
  - 每段和下方區塊同色，深色跟著主題換色。頁面標題改 15px。
  - 右側邊欄分頁改成置中的膠囊。
- **拖曳**：頂列都是 `-webkit-app-region: drag`。按鈕、輸入框、分頁、搜尋、分段控制等互動元素是 `no-drag`。分頁仍可拖曳排序（e2e 驗證）。
- **側欄收起或窄視窗**：按鈕群不動，頁面頂列加左內距，從按鈕群右邊 12px 開始。
- **新增層級 token** `chrome: 13`：在寬度把手之上、浮層之下。
- **側欄**：
  - 品牌列拿掉。
  - 服務狀態移到底部、設定下方：綠點加「本機服務正常」。異常時變紅，寫出哪裡異常；還原中為黃。圖示列只留點。浮層與按鈕和以前相同。
  - 按鈕的可及名稱就是它顯示的那行字。
- 三個編輯器（文章、貼圖、視頻）拿掉標題左邊的 ‹ 返回，`onBack` 一路移除。

### 前進／後退

- **歷史模型**（`nav-history.ts`）：
  - 每個視窗一條，最多 50 筆。和目前同一個地點只更新、不加步。新地點會丟掉前方的步。
  - 永久刪除的標 `gone`：略過，清單裡變灰。
  - 清單最多 10 筆。捲動位置記在條目上，不算一步。
  - 不寫入磁碟，重開 App 沒有歷史。分頁照舊恢復，而且恢復完才開始記錄。
- **地點**（`app-places.ts`）：
  - 頁面：作品庫的全部作品、未分類、項目、回收站各算一個；素材庫（含某項目的素材）、匯入任務、AI 工作台、Prompt、Agent 提案、設定（分類不算）。
  - 作品，記下分頁位置。
  - 素材檢視：在檢視器裡換張不算一步。
  - 篩選、排序、搜尋字、右側邊欄、對話框、選單都不在地點裡，所以不會記。
- **操作**：
  - ‹ ›。
  - ⌘[ ⌘]：在 capture 階段攔下，所以 Lexical 與原始碼模式都有效。對話框或選單打開時不動作。
  - 滑鼠第 4、5 鍵（`button` 3、4）。
  - 「前往 › 後退／前進」，停用狀態跟著按鈕。
  - 右鍵或長按 500ms 打開歷史清單：UI SDK Menu（`ContextMenu`，加了標題、附註與圖示行），最下面是「目前」。
- **提示**：沒有可去的步時，按鈕變淡，提示「還沒有可以後退的頁面」。有時寫出目的地，例如「後退到「全部作品」  ⌘[」。
- **特殊情況**：
  - 後退到已關閉分頁的作品：用 `TabsModel.openAt` 放回原來的位置並短暫標示。
  - 作品在回收站：停在說明頁，可「還原並打開」或「繼續後退／前進」。
  - 永久刪除（404）：標記後直接跳過。
  - ⌘W 本身不算一步，但關閉後顯示的分頁或頁面會記下，所以可以後退回剛關閉的分頁（原型「狀態 ③」）。
- **素材檢視**：`AssetsPage` 加了 `onViewerChange`（報告檢視中的素材）和 `viewRequest`（歷史要它開或關檢視器，網格不重載）。
- **捲動位置**：頁面捲動時記下；後退回到那一頁時，等內容夠高再捲回去，最多等 2 秒，使用者自己捲動或打字就停。

## 變更檔案

- **主程序與共用**：`apps/mac/src/main/main.ts`、`apps/mac/src/main/menu.ts`、`apps/mac/src/shared/bridge.ts`、`apps/mac/src/preload/preload.ts`。
- **介面**：
  - 新增：`WindowChrome.tsx`、`nav-history.ts`、`app-places.ts`、`history-scroll.ts`。
  - 修改：`App.tsx`、`Sidebar.tsx`、`ContextMenu.tsx`、`AssetsPage.tsx`、`tabs.ts`、`EditorTabs.tsx`、`EditorPage.tsx`、`ImagePostEditor.tsx`、`VideoWorkEditor.tsx`。
  - 樣式：`styles.css`、`editor-side.css`、`proposals.css`。
- **共用套件**：
  - `packages/design-tokens/src/index.ts`：新增 `chrome` 層級。
  - `packages/i18n`：`shell` 新增文案（三語），`main` 新增「前往」「後退」「前進」，移除不再用的 `editor.backToLibrary`。
- **文件**：`DESIGN.md`，改了這幾節：
  - 視窗外框與頂列、服務狀態、前進／後退；
  - 編輯頁版面；
  - 字級、間距、層級；
  - 頁首分隔線。
- **測試**：
  - 新增 `apps/mac/test/nav-history.test.ts`、`e2e/specs/window-chrome.spec.ts`。
  - 更新：
    - `apps/mac/test/language.test.ts`、`e2e/specs/i18n.spec.ts`：選單多了「前往」。
    - `sidebar.spec.ts`、`sidebar-motion.spec.ts`、`overlay-close-flicker.spec.ts`：收合按鈕移到頂列。
    - `overlay-layers.spec.ts`、`settings-theme.spec.ts`：服務狀態的位置與名稱。
  - 刪除 `e2e/specs/sidebar-logo-toggle.spec.ts`：QC-063 的「LOGO 即收合鈕」已被本原型取代，它的檢查（提示、⌃⌘S、圖示列、窄視窗）移到 `window-chrome.spec.ts`。

## 驗證

| 項目 | 結果 |
| --- | --- |
| `pnpm typecheck` | 通過 |
| `pnpm lint`（根目錄 `eslint .`，含 e2e） | 通過，0 錯誤 |
| `pnpm test` | 1679 passed／0 failed／1679 total（12 個套件，一次一個） |
| 全套 e2e（一般） | 111 passed／0 failed／10 skipped（121） |
| 全套 e2e（`QC_E2E_MOTION=on`） | 112 passed／0 failed／9 skipped（121），修正後重跑 |

- 第一次一般與動效全套 e2e 抓到的，都是本任務造成的預期變化，已更新規格（見上）：選單多了「前往」、收合按鈕與服務狀態換了位置。
- 動效模式另抓到一個：`window-chrome.spec.ts` 在側欄收合動畫途中讀分頁位置。改成等位置到定值（186、114 精確值），不是放寬斷言。修正後新規格在兩種模式都通過，動效全套重跑結果如上表。一般模式的全套是在這次修正之前跑的（當時已全過）；這次只改了規格的等待方式，修正後新規格單獨在一般模式也通過。
- 跑全套時持有 `/private/tmp/claude-501/qc-fullsuite.lock`，負載低於 15 才開始。

### 實機（可見視窗，臨時資料目錄與測試服務，不碰 `~/CreatorHub`、7420）

- **紅綠燈座標**：`getWindowButtonPosition()` 是 `{x: 16, y: 16}`；內容區高度等於視窗高度，沒有標題列。e2e 每次也檢查。
- **全螢幕事件時機**：
  - 修正前：進入後約 0.5 秒（動畫結束）按鈕才移到 x=12；離開時也晚 0.5 秒才回到 84，會短暫和回來的紅綠燈重疊。
  - 加上 `resize` 回報後：進出全螢幕的第一個 100ms 取樣，按鈕就已到位。
- **拖曳區與分頁拖曳排序並存**：分頁是 `no-drag`。e2e 把第二個分頁拖到第一個前面，順序正確。
- **系統設定讀值**：這台 Mac 的 `AppleActionOnDoubleClick` 是 `Maximize`。
- **⌘[ ⌘] 在 Lexical 與原始碼模式不被攔截**：e2e 在兩種模式都按了，都有後退和前進。

## NOT_VERIFIED

- **紅綠燈的實際外觀，以及雙擊頂列空白處的放大或縮到 Dock**：這兩項要在可見視窗上看和真的雙擊。本次請求螢幕存取時沒有人回應，所以沒做。雙擊交給 macOS 自己處理（拖曳區的原生行為），程式沒有另外處理。總監或使用者試一次即可：雙擊作品分頁列右側空白，視窗應照「系統設定 › 桌面與 Dock › 雙擊視窗標題列時」的選項放大或縮到 Dock。若沒有反應，需要加一段由主程序讀設定並執行的處理。
- **實體滑鼠第 4、5 鍵**：沒有這種滑鼠。e2e 用合成的 `mousedown`／`mouseup`（button 3、4）驗證處理邏輯。
- **捲動位置恢復**：e2e 驗證作品庫。其他頁照同一機制，但沒有個別測。選取狀態沒有恢復（原型寫「盡量而為」）。
- **三語版面**：原型沒有畫。英文、簡中只在文案層有測試，沒有截圖。

## 截圖（`docs/evidence/qc141-shots/`）

| 檔案 | 內容 |
| --- | --- |
| `qc141-01-library.png` | 非作品頁：頁面標題、搜尋、新建就在 44px 頂列；‹ › 停用；底部「本機服務正常」 |
| `qc141-02-editor-light.png` | 作品頁淺色：分頁列和右側邊欄分頁列同一條頂列；標題左邊沒有 ‹ |
| `qc141-03-rail.png` | 側欄收成圖示列：按鈕群在 x=84，分頁列從右邊開始 |
| `qc141-04-fullscreen.png`、`qc141-05-fullscreen-rail.png` | 全螢幕（按鈕群在 x=12），以及全螢幕加側欄收起 |
| `qc141-06-narrow.png` | 窄視窗 760px：側欄固定圖示列、右側邊欄收起、按鈕群不動 |
| `qc141-07-editor-dark.png` | 深色 |
| `qc141-08-history-menu.png` | 右鍵 ‹ 的後退清單：標題「後退」、作品標「作品」、最下面「目前」、附註 |
| `qc141-09-reopened-tab.png` | 後退到已關閉的分頁：放回原位並標示 |
| `qc141-10-gone.png` | 後退到回收站的作品：還原並打開／繼續後退 |

## 範圍外發現

- 素材檢視的「‹ 素材庫」返回鈕保留。原型只決定拿掉作品頁的 ‹。它和頂列 ‹ 同時存在，語義接近；之後若覺得重複，再另外討論。
