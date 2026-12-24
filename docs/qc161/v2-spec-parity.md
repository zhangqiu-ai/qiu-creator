# v1 spec 在 v2 下的對照清單（QC-161，給 M6 用）

> **歷史文件（QC-161）。** 當時的紀錄，不再更新。現行資料見[文件索引](../README.md)。

測試專員，2026-12-01。草稿，等總監看過再決定每一支怎麼處理。

## 怎麼量的

- 程式：main bdbd4ba（含 M3 與 QC-126），開發版建置。
- 命令：`QC_SHELL=v2 node e2e/run.mjs --mode normal --workers 6 --no-build -- e2e/specs`，持 `qc-e2e.lock`，負載 2.7 → 5.4，427 s。`QC_SHELL=v2` 讓每個測試一啟動就是 v2，v1 spec 一行沒改。
- 結果：186 個測試，**64 passed、93 failed（含 30 個逾時）、29 skipped**，失敗分散在 50 支 spec。
- 只跑一般模式。動效模式只多跑幾支 `*-motion` 測試，那幾支的失敗原因和一般模式相同（側欄、頂列），沒有另外量。
- 每個失敗我都看了第一個錯誤：卡在哪個定位器、哪一步。下面的原因是根據這些錯誤推斷的，不是逐支除錯；標「需確認」的是我判斷不了 v2 有沒有同等覆蓋。

## 失敗原因的四大類

| 類 | 原因 | 涉及測試數 | 修法 |
| --- | --- | --- | --- |
| A 入口搬家 | v1 側欄的「設定」「匯入任務」「Prompt」「回收站」按鈕，在 v2 改到工作區選單、素材庫、AI 工作台（shell-v2 的步驟就是這樣驗的） | 約 25 | 在 `e2e/fixtures` 加一個兩種殼層都能用的 `goTo(page, '設定' \| '匯入任務' \| 'Prompt' \| '回收站' \| …)`，spec 改呼叫它。功能本身和殼層無關，改完兩種殼層都跑 |
| B 右側邊欄 | v1 的 `section.side`（預覽、AI、歷史、素材分頁）與 `#preview-panel`，在 v2 變成檢查器（AI、屬性、歷史、素材、提案）和「適配」「發布」模式 | 約 30 | 讓 `fixtures/side.ts` 依殼層走：`showSideTab(page, 'AI')` 在 v2 開 AI 檢查器，`預覽`／發布資料在 v2 切到適配或發布模式。19 支 spec 已經都經過 side.ts，改一處就能帶過大半 |
| C 編輯器內的控制項 | 「原始碼」按鈕（v2 在狀態列與 ⌘/）、「插入」選單（v2 是斜線指令與素材檢查器）、`toolbar 'AI 工具'`（v2 是選取工具列的「問 AI」）、`.editor__words` 與儲存狀態的位置（v2 在狀態列）、視頻的 `main.vw` | 約 20 | 同樣抽成 fixture（`toggleSource`、`insertMenu`、`aiTools`、`saveChip`），逐支改 |
| D 只有 v1 才有的外框 | v1 側欄（`.sb__top`、`.sb__foot`、分組、收起圖示列）、v1 分頁列（`tablist '已開啟的作品'`）、側邊欄拖曳把手、v1 頁首 | 約 18 | 看 v2 有沒有同等的 spec：有就移除，沒有就改寫成 v2 版 |

## 逐支建議

「改寫」= 改成兩種殼層都跑（或 v2 版）；「移除」= v2 已有同等覆蓋，M7 切預設後刪；「只跑 v1」= 本來就是驗 v1 或切換。

### 已經在 v2 下通過（不用改）

agent-attached-media、agent-live、ai-workbench、asset-lightbox、asset-search、asset-viewer、assets、background-run、image-lightbox、library-status-menu、library-thumbnails、project-groups（3）、search-highlight（2）、semantic-search（3）、tab-restore（兩種殼層都有）、editor-v2、editor-v2-features、work-v2、ui-components、shell-v2-sidebar-width、layout-matrix-v2，以及只在動效模式跑的 image-post-motion、library-motion、overlays-motion、sidebar-motion（一般模式下它們只有一支在跑，通過）。

建議：M7 之前把這些加進一次 `QC_SHELL=v2` 的全套，避免之後的改動讓它們在 v2 壞掉（見最後一節）。

### 部分通過或全部失敗

| spec | v2 下 | 卡在 | 類 | 建議 |
| --- | --- | --- | --- | --- |
| agent-proposals | 2／3 | 設定 › Agent 與 MCP 那支：側欄「匯入任務」 | A | 改寫（goTo） |
| ai-candidate-layout | 0／1 | `toolbar 'AI 工具'` 的「擴寫」 | C | 改寫：v2 從選取工具列「問 AI」 |
| ai-image-editor | 0／2 | `section.side` | B | 改寫（side.ts） |
| ai-images-library | 0／1 | `#preview-panel` | B | 改寫 |
| ai-language-model-prompt | 0／2 | `section.side` | B | 改寫 |
| ai-model-fallback | 0／1 | `section.side` | B | 改寫 |
| ai-save-motion | 0／1 | `.save-status .save-chip` | C | 改寫：v2 儲存狀態在狀態列 |
| audit-fixes | 1／5 | 側欄「匯入任務」「Prompt」 | A | 改寫（goTo） |
| editor-blank | 1／2 | 「v1」那支在 v2 下量到 780 寬（M3 的閱讀欄） | — | 只跑 v1：它本來就兩種殼層各一支，v2 那支通過 |
| editor-insert | 1／2 | 「插入」選單 › 從素材庫 | C | 改寫：v2 用斜線與素材檢查器；editor-v2-features 只驗了分隔線與 ↩ 插入，**Finder 拖入、⌘V 貼上上傳、貼上失敗卡片、刪除已插入素材沒有 v2 對應** |
| editor-preview | 0／2 | `#preview-panel`、側邊欄「預覽」分頁 | B | 改寫：v2 是適配／發布模式；其中 **409「另一處改了標題」、超出上限的橘點與截斷線** work-v2 沒驗 |
| editor-scroll | 0／1 | `section.side` | B | 改寫 |
| editor-tabs | 1／6 | v1 分頁列、「原始碼」按鈕、側欄 | C、D | 改寫：v2 分頁在頂列，shell-v2 只驗了寬度與「⌄ n」；**切換保留草稿與游標、關閉未存分頁的詢問與重試儲存、最多 8 個編輯器、語言切換** 沒有 v2 對應 |
| fixed-page-headers | 2／3 | 側欄「設定」 | A | 改寫（goTo） |
| fulltext-results | 0／3 | `section.side` | B | 改寫；editor-v2-features 的 D3 只驗了一步，原本三支的情境要搬過去 |
| i18n | 0／1 | 側欄「設定」 | A | 改寫（goTo） |
| image-copy | 1／3 | `section.side` | B | 改寫 |
| image-post | 0／2 | 新建選單「視頻」、側欄「預覽」 | B、C | 改寫：v2 新建在 ⌘N（shell-v2 驗了文章），貼圖編輯器 editor-v2-features 的 C14 只驗外觀 |
| library-actions | 0／2 | v1 分頁列、`.sb__foot` 的回收站 | A、D | 改寫（goTo 回收站） |
| library-ia | 0／1 | v1 側欄分組 | D | 移除（需確認）：shell-v2 第一步驗 v2 側欄資訊架構；但這支還驗「一行頁首、篩選彈出層、結果數一致、項目標籤」，這幾段要搬去 v2 版 |
| library-paging | 0／1 | `.sb__foot` 回收站 | A | 改寫（goTo） |
| library-projects | 0／1 | `.ptags` 項目標籤 | B、D | 改寫：v2 項目在屬性檢查器（work-v2 驗了加入）；**拖放加入項目、刪除與復原** 沒有 v2 對應 |
| menu-open-keys | 0／1 | `section.side` | B | 改寫 |
| model-picker | 0／1 | 側欄「設定」 | A | 改寫（goTo） |
| new-api | 0／1 | 側欄「設定」 | A | 改寫（goTo） |
| overlay-close-flicker | 0／1 | 量到的淡出次數不符（v1 元素） | D | 改寫：v2 的對話框、選單一樣要驗不閃 |
| overlay-layers | 0／3 | 側欄、側邊欄拖曳把手 | D | 改寫：v2 側欄也有寬度把手（shell-v2-sidebar-width），對話框打開時碰不到這件事沒有 v2 對應 |
| page-focus | 0／1 | 側欄「匯入任務」 | A | 改寫（goTo） |
| projects-motion | 1／2 | v1 收起的側欄 | D | 移除（需確認）：work-v2 最後一步驗 v2 收起的側欄可捲動 |
| prompts-page | 0／5 | 側欄「Prompt」 | A | 改寫（goTo Prompt，v2 從 AI 工作台進） |
| publish-data | 0／4 | `#preview-panel` | B | 改寫：v2 在適配模式；work-v2 只驗了位置，**AI 提取與撤銷、手改不覆蓋、套用其他平台、裁切、部分失敗重試** 都要搬 |
| raw-syntax | 0／1 | 「原始碼」按鈕 | C | 改寫（⌘/ 或狀態列切換） |
| save-chip | 0／2 | `.editor__words` | C | 改寫：v2 狀態列；editor-v2-features 的 C3、C13 驗了衝突，**「已儲存」短暫出現再消失、字數不跳動** 沒有 v2 對應 |
| selection-toolbar | 0／6 | `toolbar 'AI 工具'`、側欄「Prompt」、`section.side` | A、B、C | 改寫：v2 選取工具列是「粗體 斜體 連結 \| 問 AI \| 更多」，Prompt 在問 AI 裡（editor-v2、shell-v2 驗了入口）；**工具列不移動、清單留在視窗內、自訂 prompt 即時跟上、語言** 要搬 |
| semantic-sources | 0／3 | 側欄「設定」 | A | 改寫（goTo） |
| server-text | 0／1 | 側欄「設定」 | A | 改寫（goTo） |
| settings-ai-motion | 0／1 | 側欄「設定」 | A | 改寫（goTo） |
| settings-theme | 0／1 | 側欄「設定」 | A | 改寫（goTo） |
| settings-v4 | 0／1 | 側欄「設定」 | A | 改寫（goTo） |
| shell-motion | 0／1 | v1 側欄收合、分頁拖曳 | D | 改寫：v2 的換頁焦點、收合、分頁拖曳排序沒有動效 spec |
| shell-switch | 0／1 | 驗「開發版預設 v1」 | — | 只跑 v1（本來就是驗切換） |
| shell-v2 | 0／1 | 驗頂列從無到有 | — | 只跑 v1 起步（它自己切到 v2，已在預設 e2e 裡通過） |
| shell-v2-from-v1 | 略過 | — | — | 只跑 v1（設計如此） |
| sidebar | 0／1 | v1 側欄 | D | 移除（需確認）：shell-v2 驗了 v2 側欄與寬度；**服務狀態點、記住收合狀態** 要確認 v2 有沒有 |
| layout-matrix | 18 略過 | — | — | 只跑 v1（v2 有 layout-matrix-v2） |
| text-script | 0／1 | 側欄「設定」 | A | 改寫（goTo） |
| ui-sdk | 0／1 | 側欄「設定」 | A | 改寫（goTo） |
| video-fullscreen | 0／1 | `main.vw` 的「從素材庫選」 | C | 改寫：視頻編輯器在 v2 結構不同 |
| video-work | 0／3 | `main.vw` | C | 改寫：editor-v2-features 的 C15 只驗打開；**選視頻、截封面、Gemini 理解、長視頻、2 GB、重試、金鑰後設** 都要搬 |
| wechat-draft | 0／4 | `section.side`、側欄「設定」 | A、B | 改寫 |
| wechat-layout | 0／3 | `section.side` | B | 改寫 |
| window-chrome | 1／6 | `.sb__top`、v1 頂欄、「原始碼」、側欄「匯入任務」 | A、C、D | 改寫：前進／後退、拖曳區、紅綠燈不被蓋住，v2 都要有；v2 頂列本身沒有對應 spec |

## 數字

| 建議 | spec 數 |
| --- | --- |
| 已在 v2 通過 | 25 |
| 改寫（兩種殼層或 v2 版） | 44 |
| 移除（需確認 v2 同等覆蓋） | 3：library-ia、projects-motion、sidebar |
| 只跑 v1 | 5（合計 77 支，就是 e2e/specs 全部）：editor-blank 的 v1 支、shell-switch、shell-v2（從 v1 起步）、shell-v2-from-v1、layout-matrix |

## 建議的做法

1. **先做 fixture，再改 spec**：`goTo`（A 類）與殼層感知的 `side.ts`（B 類）兩個 helper 就能救回大約 55 個測試，改動集中在 `e2e/fixtures`。C 類再加幾個小 helper。
2. **spec 不複製一份 v2 版**：改成依殼層走 helper，同一支 spec 兩種殼層都跑。這樣 M7 切預設時只要把 v1 那輪拿掉，不會留兩套。
3. **gate 加一條 v2 lane**（建議 M6 做）：`e2e/run.mjs` 現在有一般與動效兩條，可以再加 `QC_SHELL=v2` 一般模式一條。全部改寫完之前，用一份「已知在 v2 失敗」的清單略過，清單只能變短。這樣上面 25 支已經通過的不會再壞。
4. 上表粗體的部分，是 v1 有、v2 目前**完全沒有** e2e 的行為，改寫時優先。

## 資料保護 e2e（e2e/specs/data-protection.spec.ts）補上的部分

| v2 測試 | 對應的 v1 | 說明 |
| --- | --- | --- |
| 唯讀：外部掛載插入停用、原檔不見、放回原處、資料夾卸載 | editor-insert「外部掛載的作品」 | v1 只驗插入停用；兩種唯讀的橫幅、保留修改、放回後自動恢復，v1 和 v2 原本都沒有 e2e |
| 儲存失敗：狀態列「儲存失敗 · 重試」，輸入不遺失 | editor-tabs「關閉未存的分頁…重試儲存」的一部分 | 用服務端讓儲存失敗（App 經主程序連服務，page.route 攔不到） |
| 版本衝突：對照雙方、服務端不被覆蓋、保留雙方 | editor-preview「409」、save-chip「衝突時持續顯示」的一部分 | editor-v2-features 的 C3 只驗對話框出現；這支驗兩邊都沒丟 |
| Finder 拖入正文 | editor-insert「Finder 拖入」 | 插入位置、複製進作品、原檔不動；拖曳時捲動那段沒有搬 |
| AI 與 Agent 直接寫入：歷史標明是誰、從歷史恢復 | agent-proposals「直接修改…恢復上一版」的編輯頁部分 | editor-v2 驗了 AI 撤銷；這支驗從歷史恢復與 Agent 的標示 |

## publish-data 在 v2 的對照（總監 2026-12-02 決定採 A 方案）

一支 spec、依外殼走。v2 有自己做法的步驟，在 v2 下不執行，改在報告裡記一筆 `covered in v2 by`，指向下表的測試與行號；其餘步驟兩種外殼都實際跑。行號以這一版的 adapt-v2.spec.ts 為準。

| publish-data 的步驟（行號） | v2 | 對應／說明 |
| --- | --- | --- |
| :157 發布資料是卡片；平台切換顯示完成度 | 實跑 | 標題來源用 v2 的「標題來源」選單驗 |
| :176 AI 從正文提取：說明、逐欄填入、AI 填入 | 由別的測試涵蓋 | adapt-v2.spec.ts:140「E7：AI 智能完善只填空白與跟隨原稿的欄位；全部撤銷保留之後改過的欄位」 |
| :217 單欄撤銷、重做；全部撤銷 | 由別的測試涵蓋 | adapt-v2.spec.ts:172「E3：優化標題直接寫入…可撤銷」（單欄撤銷、重做）；全部撤銷在 :140 |
| :240 手改過的欄位不被覆蓋 | 由別的測試涵蓋 | adapt-v2.spec.ts:115「E3、E5：已手改、Agent 已改…」；AI 不填手改的欄位在 :140 |
| :270 套用標題到其他平台 | 由別的測試涵蓋 | adapt-v2.spec.ts:231「v2 同步到其他平台…」：:249 只填空白、:262 各平台撤銷、:269 逐項替換 |
| :300 封面：方向鍵移動裁切框、公眾號 1:1 框、套用到其他平台並依比例重裁 | 實跑 | v2 用模式列的「同步到其他平台」勾封面；確認抖音的封面帶自己的裁切框（重裁） |
| :357 部分失敗：已填的保留，摘要就地重試 | 實跑 | v2 用模式列的「AI 智能完善」 |
| :390 AI 未設定時停用並引導；正文為空時說明；三語 | 實跑 | v2 的按鈕名稱：AI 智能完善／AI fill-in |
| :446 貼圖：封面＝第一張 | 實跑 | v2 在適配 |
| :475 視頻：影片畫格當封面 | 實跑 | v2 在適配 |

總監要先實跑確認的 5 項缺口（裁切的方向鍵與 1:1 框、部分失敗就地重試、AI 未設定的引導、正文為空的說明、貼圖與視頻封面），加上封面依比例重裁，在 v2 都實際通過，沒有發現產品問題。

## v2 分頁在編輯器以外的「選取」（2026-12-02）

- library-actions 的「在新分頁開啟」：v2 的分頁列在每一頁都看得到。離開編輯器時，作品仍是 `aria-selected` 的分頁，但頂列沒有 `data-editor`，所以沒有分頁看起來在前景（frame-v2.css「Off the editor…」）。這是 v2 的設計，不是和 v1 不一致：作品庫確實留在前景。spec 在 v2 斷言作品庫可見、分頁存在、頂列沒有 `data-editor`。
