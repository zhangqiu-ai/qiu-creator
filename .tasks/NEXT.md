# Next

## QC-285: Bot 改成會連續用工具的 Agent：核心與查詢

**Priority:** P0 | **Assignee:** qc-backend | **Tags:** backend

多輪工具執行、逐字輸出、作品查詢與讀取工具（含發布日期範圍）、原地重試與自動重試，並接上記憶。修正「今天發了幾個」答成全部數量。依 [Bot 升級方案](../docs/creator-bot-agent-plan.md)。依賴 QC-278。

## QC-287: Bot 的寫作、整理、素材、提醒與記憶工具

**Priority:** P0 | **Assignee:** qc-backend | **Tags:** backend

含分級確認、撤銷，以及和 MCP 工具比對的覆蓋測試。依賴 QC-285。

## QC-288: Bot 網路搜尋、每日簡報與定期工作

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** backend

依賴 QC-287。

## QC-279: 記憶 v3 · S2 Bot 與作品對話

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** backend

適用的記憶整批附上，模型回報用了哪些；格式小錯先修正，最多重送一次。依方案第 7 節與 S2。依賴 QC-278。

## QC-280: 記憶 v3 · S3 起草、改寫、建議與補齊

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** backend

偏好在寫稿的地方生效，字數與禁用詞由程式檢查。整套級驗證。依方案第 7、8 節與 S3。依賴 QC-279。

## QC-281: 記憶 v3 · S4 Mac 與手機介面

**Priority:** P1 | **Assignee:** qc-frontend、qc-bugfix | **Tags:** frontend, mobile

依核准的原型實作開關、引用區、規則說明與未守住的說明。依方案第 9 節。依賴 QC-277 核准、QC-280。

## QC-282: 記憶 v3 · S5 真實模型驗收

**Priority:** P1 | **Assignee:** qc-test | **Tags:** backend

36 題固定考題、假模型版本與估價。真實呼叫前先列模型與最高費用，等使用者同意。依方案第 10 節。依賴 QC-281。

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

