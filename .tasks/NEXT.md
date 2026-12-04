# Next

## QC-198: 四平台用真實圖標標示

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

使用者 2026-12-04 截圖（適配／發布的平台分頁「小紅書／公眾號／抖音／視頻號」）：「對應平台的真實圖標要做上，這樣才能一眼看出是哪個平台」。要求：平台名稱前加各平台真實品牌圖標（小紅書、微信公眾號、抖音、微信視頻號），出現平台名稱作為辨識的地方一致使用（平台分頁、狀態列、發布檢查、篩選、設定等）；完成度狀態（✓／!）仍要看得出來。使用者追加：「平台的真實圖標要善用啊，我看你都很少用！」——先盤點全 App 所有提到平台的地方（分頁、預覽、發布檢查標題、狀態列、作品卡草稿標記、篩選、同步對話框、設定帳號、匯入任務、歷史紀錄等），凡是用來辨識平台的位置都用真實圖標，並把規則寫進 DESIGN.md。圖標來源要可合法使用並記錄在 docs/dependencies.md；個人工具、不上架，作為辨識用途。接在 QC-195 之後。

## QC-194: 側欄收成圖示列時，分隔豎線穿過頂列

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** frontend

使用者 2026-12-04 截圖：v2 側欄收成圖示列（rail）時，側欄右緣的豎線一路往上穿過頂列、緊貼紅綠燈，加上頂列底線，看起來很亂。要求收起時這條豎線在頂列範圍隱藏（頂列整條連成一片），展開時維持現狀；淺深色都要對。

## QC-195: 作品卡草稿標記仍會遮住項目標籤

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

使用者 2026-12-04 截圖（b3e0cfc5 正式版）：QC-193 後卡片不再被拉長，但第二行「秋哥…› #2」項目標籤和「→ 已發草稿」標記重疊，標記蓋住項目標籤的系列集數。要求兩者不重疊：項目標籤先截斷（保留可辨識的開頭與省略號），草稿標記完整；任何卡片寬度都不交疊。QC-193 的 e2e 沒抓到，要補重疊斷言。

## QC-196: 「已儲存」頂列與狀態列重複

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** frontend

使用者 2026-12-04：作品頁頂列右上角「✓ 已儲存」和底部狀態列「✓ 已儲存 15:27」重複。決定：拿掉頂列那個，只留狀態列（字數旁、帶時間、衝突時附「對照」）。取代 2026-12-02「v2 儲存狀態常駐顯示」中頂列的部分（見 docs/decisions.md）。接在 QC-194 之後。

## QC-197: 階段切換改成正文左下角半透明扇形；分頁只在編輯時顯示

**Priority:** P1 | **Assignee:** qc-prototype → qc-frontend | **Tags:** frontend, prototype

使用者 2026-12-04：QC-191 把「創作／適配／發布」放在頂列正中「真不是很合適，會影響很多東西」。改為放在正文區左下角，半透明扇形，滑鼠移上去以動效展開、移開收起；要優雅、讓人眼前一亮，UI／UX 都要做到極致。同時：頂列的作品分頁不要一直顯示，只有在編輯作品時才顯示。新互動，先出原型由使用者核准再實作。

## QC-135: 時序敏感 e2e 改寫

**Priority:** P3 | **Assignee:** qc-test | **Tags:** test

QC-126、QC-133 發現：`image-post.spec.ts:217` 在動畫中途量 toast 位置；`agent-live` 的「8 秒後淡出」只留 1.5 秒觀察窗；`ai-image-editor` 按 Esc 後工具列沒收起；`project-groups` 按 Esc 取消拖曳；`library-status-menu`；`library-actions.spec.ts:55` 截圖步驟仍用 QC-124 前的選單 class。用假時鐘、等動畫結束或真實事件改寫，不放寬斷言、不加重試、不加長逾時。editor-tabs 另見 QC-131。

**追加（2026-11-29）:** QC-138 前端全套時偶發：mac-server ffmpeg 抽影格逾時（card-images）、e2e Prompt 頁搜尋步驟，單獨重跑 3/3 通過，列入改寫範圍。

**追加（2026-11-29）:** QC-143 開發中 QC-142 的「rebuilds」測試偶發失敗一次，之後連跑 18 次通過，原因未查明。

**追加（2026-11-29，QC-145 發現）:** `work-media.test.ts`「refuses tampered…」以末兩字改 `AA` 當竄改，簽名本就以 `AA` 結尾時不變（約千分之一）；`publish-data.test.ts`「fills every field…」10 ms 輪詢時 `JobWatch.check()` 回傳舊查詢而偶發 `running`。

**追加（2026-11-29，QC-153 發現）:** `wechat-layout.spec.ts`「公眾號排版：四套主題…」在「鍵盤 ↓ ↩ 套用」時主題選單沒收到按鍵，基底 331f820 重複 40 次失敗 3 次。

## QC-132: UI SDK 收尾（分頁列、卡片選取、release-age 例外）

**Priority:** P3 | **Assignee:** qc-frontend | **Tags:** frontend

QC-124 刻意保留的兩處改用 UI SDK：編輯分頁列（Tabs，保留方向鍵不移焦點、Enter 進內容、含關閉鈕）、作品庫與素材庫卡片 ⌘／⇧ 選取（`createSelection`，Tab 順序與方向鍵行為要先出方案給總監確認）。2026-11-28 21:25 UTC 後移除 `pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude`（ui-sdk beta.19）。歷史面板行內確認維持原樣（AlertDialog 必為 modal）。分頁列與 QC-131 同區，QC-131 先做。

## QC-131: 分頁「閃一下」期間的狀態變更被蓋掉

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

QC-130 交付發現（QC-115 遺留）：分頁閃爍提示期間若分頁狀態改變，會被閃爍結束時的還原蓋掉；基底上 `editor-tabs` 相關 e2e 30 次失敗 4 次，QC-126 量測也在負載下撞到同一條（閃爍 class 只存在一瞬間，檢查錯過）。要做：修正狀態覆蓋，並讓測試不依賴瞬間 class 的觀測時機（不放寬斷言、不加重試、不加長逾時）。詳見 `docs/evidence/qc130-delivery.md`。

