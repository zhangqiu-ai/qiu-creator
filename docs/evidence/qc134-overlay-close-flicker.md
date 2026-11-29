# QC-134 關閉浮層閃兩下：驗收記錄

- 日期：2026-11-28
- 基準：origin/main `d441902`，與使用者回報的 e45eea9 程式相同（`git diff e45eea9 d441902 -- apps packages` 為空）
- 分支：`qc134-overlay-flicker`（worktree `/Users/feature/code/qiu-creator-qc134`），只提交、未推送
- 資料：每次 e2e 都用臨時 `CREATORHUB_HOME`，沒有碰 `~/CreatorHub`；沒有打包，也沒有執行 `launchctl`

## 使用者回報

在 e45eea9 打開「項目設置」對話框，按「取消」後畫面閃兩次。使用者要求連帶檢查其他場景。

## 根因

逐幀取樣（每個 `requestAnimationFrame` 記錄遮罩、面板的計算後不透明度、transform、動畫）找到三個根因和兩個相關缺陷。

1. **退場副本重播進場動畫（主因，閃兩下）**
   - `useExitFade` 在浮層卸載時留下一份靜態副本做淡出。副本保留原本的 class，所以插入 DOM 的那一刻，CSS 進場動畫又播了一次：`.scrim` 的 `qc-fade-in` 從 0 開始，`.scrim > .dialog` 的 `qc-dialog-in` 從 opacity 0、scale 0.97 開始。
   - 第一個副本幀，WAAPI 淡出還沒開始，CSS 動畫先生效：遮罩和面板都變成 0，整個對話框消失一幀（第一閃）。
   - 接著遮罩從 1 淡出，面板卻從 0 淡入到約 0.95 再跟著遮罩消失（第二閃），還伴隨 0.97 → 1 的縮放。
   - 取樣原文（修前，項目設定「取消」）：
     - 37 ms：副本 opacity `0`，面板 `0`，`matrix(0.97…)`；
     - 44 ms：副本 `0.98`，面板 `0.25`；
     - 102 ms：副本 `0.56`，面板 `0.83`；
     - 145 ms：副本 `0.07`，面板 `0.95`。
   - 減少動態效果時同樣會發生：那裡的規則 `.scrim > .dialog { animation: qc-fade-in … !important }` 一樣在副本上重播。
   - 所有走 `useExitFade`／`<ExitFade>` 的層都是同一個問題：對話框、確認框、右鍵選單、下拉選單、篩選 popover、大圖預覽、AI 面板、歷史面板、插入選單等。
   - 側欄收合留下的副本（`sidebar-morph.ts`）也一樣：展開側欄的標籤有 `qc-fade-in`，副本插入時標籤先歸零再淡入。
2. **Esc 用了兩次（底層跳動）**
   - 用 Esc 關掉多選後的確認框時，UI SDK 先關掉對話框；React 在同一個事件分派中就卸載了它。
   - 作品庫掛在 `window` 的 Esc 處理接著執行，`hasOpenLayer()` 已經看不到對話框，於是清空選取。
   - 選取列消失，卡片在淡出結束時上移 52 px。
   - 回收站和素材庫的 Esc 處理也有同樣的漏洞。
3. **側欄收合冒出捲軸（全動效）**：收合時內容從舊位置向右平移再滑回，過渡期間超出視窗寬度。視窗出現橫向捲軸（文件高度 900 → 885），結束後又消失，底部上下跳兩次。
4. **相關缺陷：對話框上按 ⌘W 會關掉整個視窗。** 在 Mac 上，⌘W 由選單列的快捷鍵接收。有對話框時，分頁指令回傳 false，程式就走到 `window.close()`。
5. **相關缺陷：服務狀態卡片（HoverCard）和工具提示關閉時沒有淡出，而是瞬間消失。** DESIGN.md 規定彈出層退場要淡出 `fast`。

## 修正

| 檔案 | 內容 |
| --- | --- |
| `apps/mac/src/renderer/motion.tsx` | 新增 `stillPicture()`：副本和所有子孫用行內 `animation: none !important` 關掉 CSS 動畫，蓋過減少動態效果的 `!important`。原本的清理流程抽成 `leaveWithCopy()`，`useExitFade` 改用它。新增 `exitFadeRef()`，給由函式庫自己移除的浮層（UI SDK HoverCard）用。 |
| `apps/mac/src/renderer/sidebar-morph.ts` | 側欄副本也呼叫 `stillPicture()`。 |
| `apps/mac/src/renderer/styles.css` | `.shell { overflow: clip }`，平移中的內容不會讓視窗冒出捲軸。`.tip` 關閉時用 `opacity`＋`overlay`／`display` 的 `allow-discrete` 轉場淡出 `fast`／`in`；減少動態效果和 lite 模式保留這幾個屬性的轉場。 |
| `apps/mac/src/renderer/LibraryPage.tsx`、`LibraryTrash.tsx`、`AssetsPage.tsx` | 頁面層的 Esc 遇到 `defaultPrevented`（UI SDK 已用來關掉一層）就跳過。 |
| `apps/mac/src/renderer/ui-sdk-fixes.ts`、`EditorTabs.tsx` | 新增 `closeTopLayer()`。有對話框或選單時，⌘W（鍵盤和選單列都算）只關最上層，等同 Esc，並沿用 UI SDK 自己的 Esc 規則，所以 `closable={false}` 的對話框不會被關掉。 |
| `apps/mac/src/renderer/Sidebar.tsx` | 服務狀態卡片接上 `exitFadeRef()`，淡出 `fast`。 |
| `DESIGN.md` | 新增「關閉浮層（QC-134）」一節，工具提示一節加上收起淡出。 |

## 盤點與檢查結果

持久 e2e：`e2e/specs/overlay-close-flicker.spec.ts`。

- **怎麼跑**：
  - e2e 預設關掉動效，所以這條測試先透過 App 自己的 `creatorhub:motion-mode-changed` IPC（Mac 降溫時用的同一條）切回完整動效。
  - 每種關法分別在一般和減少動態效果下跑：先等進場結束，再逐幀取樣 0.7 秒。
- **檢查項目**：
  - 每個部件的可見不透明度（自身乘上所有祖先）只降不升，容差 0.02；
  - 可見時大小不變（±1 px）；
  - 底層錨點完全不動（±0.5 px）；
  - 中途至少有一幀介於 0.05 和 0.95 之間，也就是確實是淡出，不是瞬間消失；
  - 結束後沒有殘留。
- **設定** `QC134_TRACE=<dir>` 可以另外存下每個場景的逐幀 JSON。

| 場景 | 修前（e45eea9 程式）一般 | 修前 減少動態 | 修後 一般 | 修後 減少動態 |
| --- | --- | --- | --- | --- |
| 項目設定「取消」 | 回升 14、尺寸變 7 | 回升 16 | 通過 | 通過 |
| 項目設定「儲存」 | 回升 16、尺寸變 8 | 回升 12 | 通過 | 通過 |
| 項目設定 ⌘W（選單列） | **整個視窗被關掉**（測試在這裡中止） | 同左 | 通過，只關對話框 | 通過 |
| 確認框（多件刪除）Esc | 回升 16、尺寸變 7、**卡片上移 52 px** | 回升 16、卡片上移 | 通過 | 通過 |
| 右鍵選單 Esc | 回升 7 | 回升 7 | 通過 | 通過 |
| 下拉選單（新建）Esc | 回升 7、尺寸變 4 | 回升 8 | 通過 | 通過 |
| 篩選 popover Esc | 回升 7、尺寸變 5 | 回升 7 | 通過 | 通過 |
| 篩選 popover 點外面 | 回升 7、尺寸變 4 | 回升 8 | 通過 | 通過 |
| 篩選 popover 再按一次「篩選」 | 回升 7、尺寸變 4 | 回升 7 | 通過 | 通過 |
| 篩選 popover 選一個選項後點外面（選項本身不關閉，類型與狀態可連選） | 回升 7、尺寸變 4 | 回升 7 | 通過 | 通過 |
| 大圖預覽 Esc | 回升 7 | 通過 | 通過 | 通過 |
| 服務狀態卡片（HoverCard）離開 | 瞬間消失 | 瞬間消失 | 通過 | 通過 |
| 工具提示（收合側欄）離開 | 瞬間消失 | 瞬間消失 | 通過 | 通過 |
| Toast ✕ 關閉 | 通過 | 通過 | 通過 | 通過 |
| 側欄收合 | 標籤回升 4、**視窗冒捲軸** | 標籤回升 5 | 通過 | 通過 |

- **修前的數字怎麼來的**：
  - 把同一條 spec 放到 e45eea9 的臨時 worktree 跑，失敗在「⌘W 關掉視窗」。
  - 再用一份拿掉 ⌘W 場景的臨時副本跑完其他場景，表中數字是違規的幀數。
  - 兩份臨時檔都沒有提交，worktree 也已刪除。
- **修後的數字**：修正後的 worktree 通過，一般模式和 `QC_E2E_MOTION=on` 下各單獨跑一次，都是 1 passed（約 47 s，28 種關法）。
- 篩選 popover 是總監後來補充的必測場景：使用者回報收起時「來回兩次」，截圖 54.webp。根因同第 1 點：`.pop` 的 `qc-pop-in`（opacity 0、scale 0.96）在副本上重播，popover 先消失一幀，再縮小出現、淡出。四種關法在 e45eea9 上全部失敗，修後全部通過。
- **沒有另外改的項目**：
  - **點遮罩**：一般對話框照設計不會關閉（`closeOnOutsidePress={false}`），沒有東西要淡出。
  - **大圖預覽點遮罩、對話框內的其他按鈕**：都走同一個卸載和 `useExitFade` 路徑，由上表的 Esc、取消、儲存場景涵蓋。
  - **全螢幕**：影片全螢幕由瀏覽器原生 `<video>` 控制，App 沒有自己的退場動畫，這次沒改。進出全螢幕由既有的 `video-fullscreen.spec.ts` 涵蓋。真實 Space 切換的畫面沒有在本機手動看過，標 `NOT_VERIFIED`。
  - **Lite 模式（Mac 過熱）**：沒有在 e2e 切換，標 `NOT_VERIFIED`。它和減少動態效果共用同一組 CSS 覆寫，副本修正（行內 `!important`）同樣適用。

## 修前／修後錄影

以正常速度錄製（CDP screencast，見 `e2e/fixtures/screencast.ts`），錄製用的 spec 是臨時檔，沒有提交。每張膠片是按下關閉後的連續 10 幀，約 16 ms 一幀，從左到右、從上到下。

- 項目設定「取消」：
  - 修前：`qc134-shots/qc134-before-settings-cancel.mp4`、`qc134-shots/qc134-before-settings-cancel-filmstrip.png`。第 2 格整個對話框和遮罩消失，第 3 格起遮罩和面板又出現再淡出。
  - 修後：`qc134-shots/qc134-after-settings-cancel.mp4`、`qc134-shots/qc134-after-settings-cancel-filmstrip.png`。一次單調淡出。
- 確認框 Esc：
  - 修前：`qc134-shots/qc134-before-confirm-esc.mp4`、`qc134-shots/qc134-before-confirm-esc-filmstrip.png`。同樣閃兩下，最後卡片上移。
  - 修後：`qc134-shots/qc134-after-confirm-esc.mp4`、`qc134-shots/qc134-after-confirm-esc-filmstrip.png`。

- 篩選 popover 點外面：
  - 修前：`qc134-shots/qc134-before-filter-outside.mp4`、`qc134-shots/qc134-before-filter-outside-filmstrip.png`（只截右上角）。第 2 格 popover 消失，第 3 格以縮小的樣子回來，再淡出。
  - 修後：`qc134-shots/qc134-after-filter-outside.mp4`、`qc134-shots/qc134-after-filter-outside-filmstrip.png`。一次淡出；最後一格是空白格位。

## 設計參考庫

- 參考庫 commit：`c8e0f02`。
- 關鍵字：`exit`、`退場`、`閃爍`、`flicker`、`flash`、`modal`、`dialog`、`對話框`、`transition`、`淡出`。
- 採用的卡片：
  - `/Users/feature/code/qiuge-design/cases/kubai-999-011-animation-easing/case.md`（concept）：退場用 ease-in，入場、退場各自一次。這次落實為「副本只播自己的淡出」。
  - `/Users/feature/code/qiuge-design/cases/app-shell-stable-sidebar-toggle/case.md`（concept）：側欄開關時版面保持穩定。這次落實為「不冒捲軸」。
- 看過但沒有採用的卡片：`kubai-999-015-continuity`、`transitions-dev-state-preserving-components`、`kubai-999-009-overlay-selection`。它們講的是入場、連續性和浮層選型，不是關閉閃爍。
- 缺口：參考庫沒有專講「關閉閃爍」或「退場副本」的卡片。

## 驗證

| 項目 | 結果 |
| --- | --- |
| `corepack pnpm typecheck`（根目錄，含 e2e） | 通過（exit 0） |
| `corepack pnpm lint`（根目錄 `eslint .`） | 通過（exit 0）；改動檔案也通過 `prettier --check` |
| `corepack pnpm test`（一次跑一個套件） | 1503 passed / 0 failed / 1503 total：contracts 26、design-tokens 6、domain 58、i18n 30、installer 42、api-client 22、markdown-editor-web 62、platform-preview 27、mac-server 612、mac 561（新增 2）、agent-sdk 57 |
| 全套 e2e 一般模式（`pnpm test:e2e`，現行 runner） | 86 passed / 0 failed / 10 skipped，共 96（4.7 分鐘；負載 6.91 → 7.26） |
| 全套 e2e `QC_E2E_MOTION=on` | 87 passed / 0 failed / 9 skipped，共 96（6.6 分鐘；負載 7.26 → 7.95） |
| `overlay-close-flicker.spec.ts`（加入篩選 popover 三種關法後）單獨跑兩種模式 | 各 1 passed |

- 全套跑的是加入篩選 popover 三種關法之前的 spec 版本，其餘程式相同；新版 spec 已在兩種模式下單獨跑過。
- 兩次全套都持有 `/private/tmp/claude-501/qc-fullsuite.lock`，在背景執行，視窗沒有出現在前景。沒有放寬斷言、沒有加重試；這條 spec 有 28 種關法，每種都取樣 0.7 秒，所以在測試裡把時限設為 120 秒。

## 收尾

- 基準 worktree `qiu-creator-qc134base`（e45eea9，是 origin/main 的祖先）已刪除。暫時用的錄影和基準 spec 都沒有提交。
- 沒有留下伺服器、Electron 或埠，鎖已釋放。
