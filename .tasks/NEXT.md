# Next

## QC-214: 適配／發布在側邊欄打開時不蓋住欄位；發布狀態列不放平台標記

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

QC-212 對照發現：適配與發布階段打開右側邊欄時，蓋住欄位卡與發布檢查的右半（小紅書標題尾端看不見）。改為側邊欄打開時工作區欄寬縮窄、不重疊（窄視窗抽屜規則不變）。另依使用者 2026-12-05「底部的標籤是多餘的」，發布狀態列也拿掉「小紅書 · N 項建議 · N 項阻塞」，三個階段的狀態列都不放平台標記（取代 QC-203 中發布那一條不變的部分）。QC-213 之後做。

## QC-209: 頁間右欄（v2 AI 檢查器改為作品對話）

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend

依 PT-20261205-001。對話串、目標標籤、兩個快捷動作與 `/` 指令、結果卡（定位／復原／差異，舊卡收合）、回到最新、中文選字 Enter；現有 v2 AI 檢查器能力全部搬入（YjIndex 對照表）；適配與發布目標。等 QC-208 contracts 合併後開工。整套 gate。

## QC-211: 頁間 e2e

**Priority:** P1 | **Assignee:** qc-test | **Tags:** test

快回覆、慢回覆、取消、409、切平台、一次寫入、一次復原；逐幀確認原文不空、段落不跳；一般／動效／v1。QC-209、QC-210 合併後。

## QC-135: 時序敏感 e2e 改寫

**Priority:** P3 | **Assignee:** qc-test | **Tags:** test

QC-126、QC-133 發現：`image-post.spec.ts:217` 在動畫中途量 toast 位置；`agent-live` 的「8 秒後淡出」只留 1.5 秒觀察窗；`ai-image-editor` 按 Esc 後工具列沒收起；`project-groups` 按 Esc 取消拖曳；`library-status-menu`；`library-actions.spec.ts:55` 截圖步驟仍用 QC-124 前的選單 class。用假時鐘、等動畫結束或真實事件改寫，不放寬斷言、不加重試、不加長逾時。editor-tabs 另見 QC-131。

**追加（2026-11-29）:** QC-138 前端全套時偶發：mac-server ffmpeg 抽影格逾時（card-images）、e2e Prompt 頁搜尋步驟，單獨重跑 3/3 通過，列入改寫範圍。

**追加（2026-11-29）:** QC-143 開發中 QC-142 的「rebuilds」測試偶發失敗一次，之後連跑 18 次通過，原因未查明。

**追加（2026-11-29，QC-145 發現）:** `work-media.test.ts`「refuses tampered…」以末兩字改 `AA` 當竄改，簽名本就以 `AA` 結尾時不變（約千分之一）；`publish-data.test.ts`「fills every field…」10 ms 輪詢時 `JobWatch.check()` 回傳舊查詢而偶發 `running`。

**追加（2026-11-29，QC-153 發現）:** `wechat-layout.spec.ts`「公眾號排版：四套主題…」在「鍵盤 ↓ ↩ 套用」時主題選單沒收到按鍵，基底 331f820 重複 40 次失敗 3 次。

**追加（2026-12-04）:** QC-196 首跑（負載 24–28）：layout-matrix-v2 兩支在 ⌥⌘ 換階段後碰上 QC-191 小標籤 900ms 計時器收合的過渡——settle() 只等進行中的動畫、不知道計時器還排著；QC-197 拿掉小標籤時 setMode 的等待條件要跟著換。QC-198 第二次 gate（負載 2.9）`prompts-page` 失敗一次，單跑 40/40 通過，原因未查。

## QC-132: UI SDK 收尾（分頁列、卡片選取、release-age 例外）

**Priority:** P3 | **Assignee:** qc-frontend | **Tags:** frontend

QC-124 刻意保留的兩處改用 UI SDK：編輯分頁列（Tabs，保留方向鍵不移焦點、Enter 進內容、含關閉鈕）、作品庫與素材庫卡片 ⌘／⇧ 選取（`createSelection`，Tab 順序與方向鍵行為要先出方案給總監確認）。2026-11-28 21:25 UTC 後移除 `pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude`（ui-sdk beta.19）。歷史面板行內確認維持原樣（AlertDialog 必為 modal）。分頁列與 QC-131 同區，QC-131 先做。

## QC-131: 分頁「閃一下」期間的狀態變更被蓋掉

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

QC-130 交付發現（QC-115 遺留）：分頁閃爍提示期間若分頁狀態改變，會被閃爍結束時的還原蓋掉；基底上 `editor-tabs` 相關 e2e 30 次失敗 4 次，QC-126 量測也在負載下撞到同一條（閃爍 class 只存在一瞬間，檢查錯過）。要做：修正狀態覆蓋，並讓測試不依賴瞬間 class 的觀測時機（不放寬斷言、不加重試、不加長逾時）。詳見 `docs/evidence/qc130-delivery.md`。

