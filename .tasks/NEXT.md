# Next

## QC-190: 側欄底欄與編輯器狀態列底部對齊

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** frontend

使用者 2026-12-03 回報：v2 側欄底部（設定圖示／「本機服務正常」）那條分隔線與高度，和編輯器底部狀態列（字數／已儲存／視覺·源碼）不在同一水平線上，要對齊。各頁有底欄時都要一致；淺深色、rail 都要對。接在 QC-189 之後做。

## QC-191: 創作／適配／發佈切換移到頂部置中、hover 顯示

**Priority:** P1 | **Assignee:** qc-prototype → qc-frontend | **Tags:** frontend, prototype

使用者 2026-12-03 回報：作品頁的「創作／適配／發佈」切換放在內容列右側，切換後右側工具不同導致它跟著移位。要求移到視窗頂部（分頁列那一行）置中，滑鼠 hover 時以順滑動效顯示、離開後隱藏，位置固定不再亂跑，且不能影響分頁列。新互動，先出原型由使用者核准再實作。使用者已選「常駐小標籤、hover 展開」。併入：工具列與右側面板分頁重複，只留面板分頁，工具列改一顆面板開關加快捷鍵（使用者已核准方向，見 docs/decisions.md）。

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

