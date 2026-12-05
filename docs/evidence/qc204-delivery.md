# QC-204 交付：作品列標題雙擊原地改名

- 分支 `qc204-title-rename`，從 origin/main 5e263987 開。
- 前端設計，2026-12-05。

## Plan

1. 查清作品標題與正文第一個 H1 的關係，只記錄，不改同步規則。
2. 作品列（`.v2-modebar__title`）雙擊換成既有的 `RenameField`。它就是 QC-052 卡片、列表、分頁共用的那個，底層是 UI SDK `Input`。
3. 存檔走 `EditorTabs` 的 `renameTab`，和分頁雙擊改名同一條路徑：帶 `base_revision`，409 用同一則提示。
4. CSS 讓輸入框只佔路徑剩下的寬度。
5. 補 e2e，做前後並排圖，跑整套 gate。

## 作品標題與正文第一個 H1

- **兩者是獨立的。** 作品標題存在資料庫與 revision 的 `title`，編輯器把它當成正文上方的第一行（`DocTitle`）。H1 是 Markdown 正文本身的一部分。
- **只有一處從 H1 取標題：** 第一次索引外部資料夾裡的 `.md` 時，取第一個 ATX 標題當作品標題，沒有就用檔名（`services/mac-server/src/works/work-service.ts` 的 `titleFromMarkdown`）。之後就不再同步。
- **改名不碰 H1。** `docs/architecture.md`「改名」一節：文章只改作品標題，Markdown 內的 H1 與檔名都不動。貼圖、視頻作品另外寫進 front matter 的 `title`。
- **預覽會去掉重複的 H1。** 正文開頭的 H1 和作品標題相同時，四平台預覽與公眾號排版會把它當標題、不重複顯示（`packages/platform-preview/src/derive.ts` 的 `isTitleHeading`）。
- **截圖裡兩者相同的原因：** 正文本來就以同字的 H1 開頭，通常來自外部匯入或使用者自己寫的。
- **改名之後：** 預覽的去重比對不再成立，H1 會在預覽裡當正文顯示；編輯器裡標題與 H1 也會看起來不一致。這是既有規則，本任務照規定沒有改。要不要「改名時一併改掉同字的開頭 H1」，請總監判斷。

## 行為

- 雙擊作品列標題：變成輸入框，全選原標題，懸停提示多一行「雙擊可改名」。
- ↩ 或失焦存檔；esc 取消；清空或只剩空白不送出；組字中的 ↩ 只選字。這些都是 `RenameField` 既有的行為。
- 存檔和分頁改名同一條路：
  - 開著的編輯器經自己的 session 存，所以分頁標題、正文標題欄一起更新。
  - 409 時標題回到原名，提示「沒有改名：「…」剛在別處修改過…」。
- 唯讀作品（`report.readOnly`）不提供改名。
- 長標題：輸入框 `flex: 1 1 0; min-width: 0`，只佔路徑剩下的寬度。側邊欄按鈕和「進入適配」的位置不變（e2e 量了 1440 與 1024 兩種寬度）。

## 測試

新增 `e2e/specs/title-rename-v2.spec.ts`，共 2 支：

- 雙擊、全選、↩ 存（分頁、正文標題欄、服務端一起改，H1 不動）。
- esc（revision 不變）、空白（revision 不變）、失焦存。
- 409：測試服務在 App 的 PATCH 到達前先由別人存一次，所以服務回的是真正的 409。驗證提示出現、標題回原名、服務端沒被蓋掉。
- 長標題：1440 與 1024 兩種寬度下，輸入框在路徑與作品列範圍內，兩顆按鈕的方框和改前完全相同。

確認測試不是空過：把雙擊處理暫時改成直接 return，兩支都失敗（0 passed, 2 failed）；還原後 2 passed。

v1 lane：列入 `e2e/v1-lane.json` 的 `v2Only`。原因是 v1 沒有作品列，改名走分頁與作品庫，已有 QC-052 的測試；這支自己切到 v2，一般 lane 已跑。

## 驗證（輕量級）

總監 2026-12-05 改為輕量級。已經在跑的整套 gate（開跑負載 4.17）在 e2e 階段停掉，不算閘門結果。

| 項目 | 結果 | 負載 |
| --- | --- | --- |
| typecheck、lint（`eslint .`）、format:check | 全部通過（最後一個 commit 上重跑） | 開跑約 15.1（剛停 gate 的殘留），e2e 前已降到 7.7 |
| 單元測試 | 全部套件通過：mac 709、mac-server 743、其他 401，合計 1853 passed、0 failed。這是被停掉那次 gate 先跑完的，在 9a77a8ee 上 | 4.17 |
| e2e 一般 | `title-rename-v2`、`library-actions`（含 QC-052 分頁改名）、`editor-tabs`、`shell-v2`：13 passed、0 failed、0 skipped，13 total，29 s | 6.46 |
| e2e 動效 | 同上 4 支：13 passed、0 failed、0 skipped，13 total，36 s | 5.90 |
| e2e v1 退路 | 和 v1 有關的 `library-actions`、`editor-tabs`：9 passed、0 failed、0 skipped，9 total，22 s。`title-rename-v2`、`shell-v2` 是 v2Only，不跑 | 5.27 |

## 截圖

並排圖在 `docs/evidence/qc204/`，左邊是改前 main 5e263987，右邊是改後，都是雙擊標題之後的畫面：

- `1-short-1440.png`：短標題，1440。
- `2-long-1440.png`：長標題，1440。
- `3-long-1024.png`：長標題，1024。

改前雙擊只會選取一個詞。

## 設計參考庫

- 查的關鍵字：`rename`、`改名`、`原地`、`inline`、`breadcrumb`、`麵包屑`。參考庫 commit `6e474ab`。
- 採用 `/Users/feature/code/qiuge-design/cases/ian-design-terminology-comparison/case.md`（kind: product），Nov28 樣本 21「就地編輯」：讀取狀態是純文字標題，就地變成輸入框。
- 卡片提醒取消、存檔中、失敗恢復要自己補：
  - 取消是 esc；
  - 失敗恢復是回原名加提示；
  - 存檔中沿用分頁改名的樂觀更新。
- 卡片讀取狀態的小鉛筆沒有做，作品列空間有限，改用懸停提示。
- 其他命中只是旁支，沒有採用：`kubai-slowed-ui-microfeedback`（concept）、`kubai-999-017-waiting-states`。

## 範圍外

- 是否在改名時同步同字的開頭 H1（見上節），待總監判斷。

## NOT_VERIFIED

- 深色模式下的輸入框外觀沒有截圖。它沿用 `.rename` 的設計 token。
