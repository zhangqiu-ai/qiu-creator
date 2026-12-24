# QC-161 M0 方案 23.3 核實事項

> **歷史文件（QC-161）。** 當時的紀錄，不再更新。現行資料見[文件索引](../../README.md)。

- 基準：origin/main `8e78086`。證據多半來自程式碼（檔案:行）；畫面部分用開發版 App 搭配臨時資料實測截圖，截圖在 [shots/](shots/)。
- 縮寫：`R/` = `apps/mac/src/renderer/`；`S/` = `services/mac-server/src/`；`main/` = `apps/mac/src/main/`。
- 逐項細節見 [inventory/](inventory/)。查不清楚的標 `NOT_VERIFIED`。

## 0. 倉庫、技術棧與狀態管理

- 單一 pnpm monorepo。
  - Mac App 是 Electron 加 React（`apps/mac`）。
  - 本機服務是 Fastify 加 SQLite（`services/mac-server`），由 launchd 常駐，和 App 分開執行，預設只監聽 `127.0.0.1:7420`（`S/config.ts:19`；`packages/installer/src/ops.ts`）。
  - 共用套件：`packages/contracts`（zod 契約）、`api-client`、`platform-preview`、`design-tokens`、`i18n`、`markdown-editor-web`、`agent-sdk`（MCP）。
- 編輯器：`@qiu-creator/markdown-editor-web`，底層是 `@mdxeditor/editor` 4.5 加 Lexical 0.48（`packages/markdown-editor-web/package.json`）。
- 狀態管理：沒有全域 store 框架。每個領域各有一個 class 型 session 或 store，React 用 `useSyncExternalStore` 訂閱。例子：`WorkSession`、`OverrideSession`、`ExtractSession`、`SideStore`、`TabsModel`、`projects-store`。資料以服務為準，經 SSE（`/api/v1/events`）推送變更。
- 互動元件：UI SDK `@ui-sdk/core` 加 `@ui-sdk/react`（beta，版本釘死）。
- 帳號與同步：**第一期沒有使用者帳號、雲端同步或遠端存取。**
  - 服務只認主權杖與可撤銷的 Agent 權杖。
  - Tailscale 與裝置配對列在第二期（`docs/decisions.md`；`R/SettingsPage.tsx:110`）。
  - 「發布帳號」是公眾號草稿用的 Cloudflare 憑證，不是使用者帳號。
- 版本歷史：每次寫入（使用者、AI、Agent、恢復）都產生一個新版本。恢復也是新增版本，不會刪掉其他版本（盤點 02 §5）。
- 新增資料欄位或遷移：M0 沒有發現需要新增的欄位。方案要的東西（模式、檢查器、同步入口）都能用現有 API 做出來。唯一要注意的是「多欄位同步」：現有 `variants/apply` 一次只送一個欄位，介面可以逐欄呼叫。這是 M4 的範圍，M0 不下結論。

## 1. 頂部「跟隨」是什麼意思

- 位置：預覽分頁右上角的切換鈕，`aria-pressed`（`R/PreviewPanel.tsx:605-616`）。
- 預設：開。
- 保存：會記住，存在 localStorage `qc.preview.v2` 的 `follow` 欄位；讀取時只要不是 `false` 就當成開（`R/preview/preview-prefs.ts:107-155`）。
- 實際作用：只控制正文畫面要不要跟著捲動。
  1. 文章編輯器把游標位置傳給預覽（`R/EditorPage.tsx:1312`）。
  2. 預覽算出游標落在哪個段落。
  3. 開著時，段落一變就把模擬手機的「正文」畫面捲到那一段，位置在頂端往下 160px（`R/preview/PreviewStage.tsx:228-239`）。
- 和「跟隨原稿」**完全無關**。「跟隨原稿」是平台欄位的繼承，見 §3。

和說明文字不一致、或沒有作用的情況（都已對照程式碼）：

- 說明文字寫「正文捲到同一段並**高亮**」（`previewPanel.followHint`）。實際上高亮不管開關都會出現，開關只管捲動（`R/preview/PhoneScreens.tsx:342`）。
- 只有文章編輯器有作用。貼圖、視頻編輯器沒有傳游標位置，按了沒效果。
- 公眾號的 Markdown 文章顯示的是排版後的 HTML，裡面沒有段落標記，所以捲不動。
- 在「發布資料」「刷到時」畫面上看不出任何作用。
- e2e 只驗了預設是開、會高亮，**沒有驗關掉後不捲動**。

## 2. 平台分頁上的「3/4」、紅點、對勾

判斷邏輯在 `R/PreviewPanel.tsx:556-600`；完成度在 `R/publish/publish-model.ts:46-79`。

| 標記 | 意思 | 條件 |
|---|---|---|
| `n/total`（例如 3/4）加琥珀色點 | 「發布資料」填了幾欄 | 小紅書 total＝3（標題、標籤、封面）；其他平台 total＝4（多摘要／描述）。跟隨原稿的標題算已填，作品封面也算已填；超出上限仍算已填。 |
| 綠色對勾 | 發布資料全部填好 | `filled === total`。這時不顯示數字和琥珀點。 |
| 紅點（`pv-tab__warn`，無障礙名稱「超出上限」） | 有內容超出這個平台的參考上限 | 只檢查四項：標題字數、正文字數、圖片張數、標籤數（`R/PreviewPanel.tsx:190-198`）。**不檢查摘要**。有紅點時不顯示琥珀點。 |
| 紅點（`pv-tab__bad`，無障礙名稱「版本衝突」） | 這個平台存檔時遇到 409 | `OverrideSession` 進入 conflict 狀態。和「超出上限」同色，可以同時出現兩個紅點。 |

- 分頁的 tooltip：「{平台} · 已填 n／total[ · 超出上限]」，不提版本衝突。
- 側邊欄「預覽」圖示上的點：任一平台超出上限時出現。
- 實測：1024×768 截圖 `P05-preview-publish-xhs.png` 看得到「小紅書 ✓」「公眾號 3/4 ●」。示例作品有 1 個作品標籤，所以標籤欄已填。

已對照程式碼、但和預期不一致的地方：

- 紅點的圖片上限用 `limits.imagesMax`，沒有用 `imagesLimit(platform, work.type)`。所以公眾號貼圖的 20 張參考上限不會讓分頁亮紅點（封面欄有用 `imagesLimit`）。
- 沒有測試驗琥珀點、綠勾或分頁上的版本衝突點。

## 3. 「跟隨原稿／自訂」目前涵蓋哪些欄位

儲存模型（QC-084，`packages/contracts/src/variants.ts:483-539`）：平台版本只存覆蓋值，`null` 就是跟隨作品。

| 欄位 | 預設 | 怎麼變自訂 | 介面上怎麼改回跟隨 |
|---|---|---|---|
| 標題 | 跟隨作品標題（包括還沒存的草稿） | 打字，或點「自訂」 | 有：標題卡的「跟隨原稿｜自訂」 |
| 標籤 | 跟隨作品標籤 | 加入或刪除任一個 | **沒有入口**。只能靠 AI 撤銷、套用後撤銷，或 API 送 `tags:null` |
| 封面 | 跟隨作品封面（貼圖是第一張圖） | 挑圖、裁切、AI 生成、上傳、素材庫 | 沒有單獨的跟隨按鈕 |
| 圖片順序 | 跟隨作品 | 預覽裡只有貼圖挑封面時會改 | 預覽裡沒有 |
| 摘要／描述 | **不跟隨**，沒寫就是空（小紅書沒有這欄） | 打字或「用這個」 | 清空即可 |
| 正文 | 永遠由原稿即時推導，不能自訂（API 回 400 `body_not_editable`） | — | 舊資料覆蓋過正文時顯示橫幅「改回跟隨原稿」 |
| 公眾號排版主題 | 沒選時用上次選的主題，再沒有就用素箋 | 從選單挑一套 | 預覽裡沒有 |

- 每個欄位都有對應的 `*_source`：`work` 或 `override`。
- `field_marks` 記錄標題、摘要、標籤、封面最後是誰設定的，值是 `ai` 或 `user`。AI 提取不覆蓋 `user` 的欄位。
- 結論：介面上能「改回跟隨原稿」的只有標題（加上舊正文的橫幅）。方案 10.3 要的「繼承控件」目前只做到這一欄。

## 4. 各平台實際的交付動作

`PublicationTask`／`PlatformAdapter` 只出現在文件裡，程式碼沒有這兩個介面。發布模型的 `PublishPlatformSchema` 只有 `wechat_mp`（`packages/contracts/src/publishing.ts:169`）。

| 平台 | 交付動作 | 有沒有送到真實平台 |
|---|---|---|
| 小紅書 | 沒有。只有預覽，加上存在本機服務的發布資料 | 否 |
| 公眾號（Markdown 文章） | 複製到公眾號（⇧⌘C，HTML 加純文字寫入剪貼簿）、複製圖 n、全部匯出圖片、另存 HTML（只在剪貼簿寫入失敗時出現）、傳到草稿箱（⇧⌘D） | 只有「傳到草稿箱」會。路徑是本機服務 → 使用者自己 Cloudflare 帳號裡的 Worker → 微信官方 API。只建立或更新草稿，上傳正文圖片和封面素材，**不發表**：Worker 沒有呼叫任何發表介面（`services/wechat-relay/src/worker.ts:5-6`）。要先在「設定 › 發布帳號」連接 Cloudflare 與公眾號。 |
| 公眾號（貼圖、視頻作品） | 沒有（不顯示排版列） | 否 |
| 抖音 | 沒有 | 否 |
| 視頻號 | 沒有 | 否 |

- 測試全部用假服務：e2e 用假的 Cloudflare 和微信 API 跑真的 Worker 程式碼。
- 真實部署與真實建立草稿：**NOT_VERIFIED**（`docs/architecture.md` 也這樣標）。

## 5. 字數規則的來源與未核實項

- 唯一來源：`PLATFORM_LIMITS`（`packages/contracts/src/variants.ts:54-93`），服務端與 App 共用。
  - 檔頭寫明是參考值、可調整，沒有和平台核對過（`variants.ts:16-19`）。
  - 上限只提示，不擋儲存。
- 計數方式：`charCount` = `Array.from(text).length`，也就是 Unicode code point 數；中文、英文字母、emoji 都算 1。
  - 正文計數用推導後的可見文字，不算 Markdown 語法。
  - 公眾號排版器另有一套計數：去掉所有空白後再算。所以分頁紅點和排版列的 20,000 提示口徑不同。

| 平台 | 標題 | 摘要／描述 | 正文 | 圖片 | 標籤 | 封面比例 |
|---|---|---|---|---|---|---|
| 小紅書 | 20 | 無 | 1000 | 18 | 10 | 3:4 |
| 公眾號 | 64 | 120 | 20,000 | 文章不限；貼圖 20（暫用） | 不限 | 2.35:1 加 1:1 |
| 抖音 | 30 | 1000 | 1000 | 35 | 5 | 3:4（手機模板寫 9:16，刷到時寫死 3/4，三處不一致） |
| 視頻號 | 16 | 1000 | 1000 | 9 | 不限 | 6:7 |

- **全部都未核實。**
  - 程式註解、帳本（`docs/design/prototype/changes.json`）與 `docs/architecture.md` 都寫明是參考值或 NOT_VERIFIED。
  - 公眾號正文 20,000 與「摘要留空時自動擷取正文開頭」在**介面文案**裡直接寫著「作者說法，NOT_VERIFIED」（`packages/i18n/src/catalog/publish.ts:71`、`wechatLayout.ts:64`）。這也是方案要清掉的內部用語。
  - 封面比例沒有任何核實紀錄。
- 公眾號草稿確認單另有一組限制，同樣未核實：標題 64、作者 16、摘要 120、正文圖片 1 MB、封面 10 MB。
- 草稿的摘要預設取正文前 54 字，不是平台版本的摘要欄。
- 平台最新規則：**NOT_VERIFIED**（M0 沒有對外查證，也不在這張卡的範圍內）。

## 6. 現有快捷鍵，以及和方案 18.2 的比對

完整清單（選單列 accelerator 加各元件的 keydown，附檔案:行）在[盤點 01 §6](inventory/01-shell-nav-library-settings.md)。常用的整理如下：

| 範圍 | 快捷鍵 |
|---|---|
| 全域 | ⌘, 設定；⌘W 關分頁或視窗；⇧⌘W 關視窗；⌘[ ⌘] 後退、前進；⇧⌘[ ⇧⌘] 上一個、下一個分頁；⌘1–8 第 n 個分頁、⌘9 最後一個；⌃⌘S 收起或展開側欄；⌘Z ⇧⌘Z ⌘X ⌘C ⌘V ⌘A 用選單預設 |
| 編輯器 | ⌘S 存檔；⌘/ 視覺與原始碼切換；⇧⌘U 上傳圖片；空行 `/` 插入選單；有選取時 ⌘J 進入選取工具條、⌘K Prompt 快選；AI 寫入後 ⌘Z 撤回、Esc 收起；⌥⌘0 側邊欄；⇧⌘P 預覽；⇧⌘I 素材 |
| 預覽 | ⌥⌘E 從正文提取；⇧⌘C 複製到公眾號；⇧⌘D 傳到草稿箱；⌘0 ⌘＋ ⌘－、按住 Space 拖曳（指標或焦點在舞台內時） |
| 作品庫、素材庫、回收站 | ⌘N 新建選單（只在作品庫）；⌘F 搜尋；⌘A 全選；⌘⌫ 刪除（回收站裡是永久刪除，會先確認）；Esc 清除選取；素材庫另有 ⌘I 資訊、⇧⌘S 找相似、Space 快速預覽、⌘Z 復原刪除 |

和方案 18.2 的比對：

| 方案建議 | 現況 | 結論 |
|---|---|---|
| ⌘K 搜尋／快速命令 | 沒有全域指令面板。編輯器裡**有選取時**，⌘K 打開 Prompt 快選（capture 階段攔截，`R/SelectionToolbar.tsx:262-288`）。MDXEditor 的連結外掛也用 ⌘K；沒有選取時是誰接手：NOT_VERIFIED | **衝突**。要在 M1 決定：⌘K 改成全域，Prompt 快選換鍵；或全域命令只在編輯器以外生效。 |
| ⌘N 新建作品 | 只在作品庫頁有效，打開「新建」選單（文章、貼圖、視頻三選一）；選單列沒有 ⌘N | **範圍不同**。方案的意思是全域；現在是打開選單而不是直接建立，在編輯器裡按沒有反應。 |
| ⌘S 保存 | 編輯器立即存檔（平常 800 ms 自動存） | 一致 |
| ⌘Z、⇧⌘Z | 選單預設；AI 寫入後 ⌘Z 改成撤回 AI 寫入；素材庫在有可復原通知時 ⌘Z 復原刪除 | 一致；AI 的 ⌘Z 覆寫要保留 |
| Esc 關閉浮層 | 依情境：先關浮層，再清除選取或收起抽屜 | 一致 |
| `/` 插入命令 | 文章編輯器空行打開插入選單 | 一致（方案 23.2「如已有則保留」） |

- 方案沒指定鍵、但現況已經佔用的：⌃⌘S（側欄）、⌥⌘0／⇧⌘P／⇧⌘I（側邊欄）、⌘J、⌥⌘E、⇧⌘C、⇧⌘D。M1 若要給「模式切換」「檢查器」加快捷鍵，要避開這些。
- 輸入法：現有的鍵盤處理大多先檢查 `isComposing`。逐一確認是否全部做到：NOT_VERIFIED。

## 7. 深色模式與最小視窗

- 主題：外觀設定有淺色、深色、跟隨系統三種，預設跟隨系統。
  - token 有淺色與深色兩組（`packages/design-tokens/src/index.ts:40-84`），用 `@media (prefers-color-scheme: dark)` 加 `data-theme` 切換。
  - 介面元件都改吃 token。
- 刻意不跟主題的：模擬手機裡的平台畫面固定白底或黑底，只有手機外框在深色下調整（`R/preview/phone.css:1-14`）。
- 寫死顏色：`styles.css` 還有三處 `#fff`（`.vw__scrub-head`、`.ctx-menu__box--mixed::after`、`.imgslot__pager button`），深色下的觀感 NOT_VERIFIED。
- 實測：深色截圖在 `shots/*/V09a-dark-editor-preview.png`、`V09b-dark-library.png`。
- 最小視窗：`minWidth 760`、`minHeight 480`；預設 1280×820（`main/main.ts:699-711`）。決策維持 760。
- 窄視窗行為：
  - 視窗小於 900px：左側欄強制變成 56px 圖示列。
  - 編輯區小於 960px（正文至少 560 加上側邊欄 400）：右側邊欄變成蓋在正文上的抽屜，預設收著。
  - 另有多個頁面層級的 CSS 斷點（盤點 01 §5）。
  - `design-tokens` 裡的 `breakpoints`（1180、800）在 App 中沒有被引用。
- 實測：`shots/1024x768/V07-min-760-*.png` 是 760×768 的樣子。

## 8. 其他 23.3 項目

- **Agent 提案的生命週期**：狀態有 pending、accepted、partially_accepted、discarded；重疊程度有 none、stale、conflict；捨棄的提案保留 30 天。只有 `propose` 權限的 Agent 才走提案；有 `write` 權限的直接寫入，先留快照、可恢復（2026-11-28 決策）。詳見盤點 02 §7、04 §8。
  - 不一致：提案收件匣頁尾固定寫「Agent 只能提案，採用前不會改動原稿」，對有 `write` 權限的 Agent 已經不成立。MCP README 也還寫「No tool changes a work's text」。
- **匯入任務失敗重試**：
  - 手動：失敗的任務有「重試」；已取消的上傳是「繼續」。
  - 自動：可重試的錯誤（網路錯誤、5xx、408、429、逾時）最多自動重試 3 次，間隔 2 s × 2^(n-1)。
  - 冪等鍵：Agent 權杖一定要帶。
  - SSRF 防護：封鎖內網與特殊位址、DNS 解析後把連線釘在已檢查的 IP、每一跳重新導向都重新驗證，另有內容類型、大小與逾時限制。詳見盤點 04 §5。
- **平台發布是否接通**：見 §4。只有公眾號草稿箱接通，而且不發表。
