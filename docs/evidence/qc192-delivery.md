# QC-192 交付：發布右欄「傳到草稿箱」結果區不再是小窗

## Plan
重現 → 找右欄容器的固定高度與捲動根因 → 修 → 每個狀態（進度、取消確認、失敗、完成、原草稿不在）截修改前後圖 → 持久 e2e（假服務）→ gate。

## 根因
v1 的 `.wx-layout`（`preview/wechat-layout.css`）是預覽面板裡的一條帶子，寫了 `max-height: 45%; overflow-y: auto`，還有 padding、底線與底色。v2 把同一個元素（`.wx-layout--v2`）用 portal 放進右欄的 `.v2-deliver__status`；該容器是自動高度，45% 解析成約 70px，於是結果區被裁成一個有捲軸的小框（標題被切、下面留一大塊空白）。進度（9 張圖的清單）、失敗卡、原草稿不在、備註文字都被同一條規則裁。

## 修正
- `publish/adapt-v2.css`：`.wx-layout--v2` 取消 `max-height`／`overflow`、padding、邊框與底色；高度由內容決定，太長時跟整欄（`.v2-glance--checklist`，本來就會捲）一起捲。v1 規則沒動。
- 按 × 後下面的「發布檢查」順順補位：`v2-motion.ts` 新增 `followGap`／`gapClosed`，結果區變矮時，下一個兄弟元素從舊位置用 transform（`moderate`／`inOut`）滑上來；減少動態效果、省電模式與測試模式直接到位。`PreviewPanel.tsx` 在 `deliverStatus` 掛上。
- `DESIGN.md` 發布交付一段補上這一區的規則。

## 測試
`e2e/specs/draft-result-area.spec.ts`（淺色寬 1600、深色寬 1600、淺色窄 1180，假 Cloudflare／公眾號服務，9 張圖）：進度（含取消確認）、單張圖被拒的失敗卡、完成、× 後、原草稿不在，每個狀態斷言：區內沒有自己捲動的部件、沒有被固定高度裁掉、沒有 max-height、區塊高度等於內容高度（下面沒有空白帶）、發布檢查緊接其後；完成時標題完整在區塊內；按 × 後結果消失、發布檢查上移。修改前所有狀態皆失敗，修改後全過；normal／motion 各連跑 5 次（15 筆）0 失敗。v1 退路：spec 用 `switchToV2()`，v1 lane 也跑；v1 的草稿流程由既有 `wechat-draft.spec.ts` 在 v1 lane 守住。

## 修改前後截圖
`docs/evidence/qc192-shots/`：每個狀態一張並排圖（左 BEFORE、右 AFTER），淺色寬、深色寬、淺色窄各 6 張（進度、取消確認、失敗、完成、× 後、原草稿不在）。

## Gate（`pnpm gate`，第四次，負載 3.6 開跑）
typecheck、lint、format ok；單元 1846 passed / 0 failed / 1846 total（12 套件）；e2e normal 226 passed / 0 failed / 11 skipped / 237；v1 165 / 0 / 10 / 175；motion 226 / 0 / 11 / 237。

前三次 gate：第一次是我的新 spec 用了 e2e 沒有的 DOM 型別（typecheck／lint）加上量測時機（motion 窄版：動畫未啟動就量到）——已修；第二、三次各有 1～3 筆別的 spec 在負載升到 17～22 時失敗（image-copy v1、asset-viewer、ai-image-editor、data-protection），單獨在兩種模式重跑全過，與本卡無關。

## NOT_VERIFIED
實機真人操作手感（滑動補位的觀感只有自動斷言「最後位置正確」與截圖）。

## 設計參考庫（qiuge-design，e60c1a6）
關鍵字：feedback、status、success、inline result、toast。採用 `cases/nowdex-error-recovery-next-action`（原因與下一步動作同一列，這裡的結果卡本來就是這樣，保留）與 `cases/live-activity-stable-micro-status`（固定區域、狀態切換不改版面——所以結果區不再被捲動框切、× 後下方平順補位）。兩張都是 concept，只借做法；其餘命中卡片與本案（桌面右欄、四個狀態的內嵌卡）無關。
