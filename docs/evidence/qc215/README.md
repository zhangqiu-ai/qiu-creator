# QC-215 適配與發布兩欄：交付證據

左原型（PT-20261205-002，`docs/evidence/qc212/redesign/`）、右 App，並排圖在 `side/`：adapt／publish × 1280／1440 × 淺色／深色，另有 publish-wx-blocked-1440-light；單獨的 App 截圖在 `app/`（含側欄打開 `adapt-*-side`、查看原稿 `adapt-ref-1440-light`、檢查彈出層 `publish-wx-check-1440-light`）。

## 差異清單
- App 圖是 e2e 測試資料：封面是測試用的深色色塊、AI 側欄顯示「尚未設定 AI 金鑰」、適配畫面上方多一條 AI 未設定提示；原型是合成資料。非版面差異。
- 欄位工具條：原型 40px 條上只有欄位、來源、字數、同步；App 另放「AI 智能完善」（QC-216 前保留），AI 未設定時停用。
- 封面裁切器：App 沿用既有大尺寸裁切器，原型是縮圖加「更換封面」。
- 欄位下標記（AI 填入 · 撤銷、已手改）、欄位 AI 按鈕（優化標題、建議與常用）依任務要求保留，位置與原型略有差距（在欄位下一行，靠右）。
- 表單左內距 56px：為了讓任何捲動位置的文字和控制項與收合的階段扇形（48px）至少相隔 8px（總監要求，見 stage-fan-v2）。
- 發布：交付進度、結果、待上傳圖片清單放在預覽上方的 `.v2-deliver__status` 帶（無內容時隱藏）。
- 狀態列：三個階段都沒有平台標記，含發布的「N 項建議」。
- 截圖時階段扇形是展開的動畫中途，不是版面差異。

## 設計參考庫
關鍵字：表單、inspector、檢查、欄位工具、查看原稿；參考庫 commit 1daa68c。採用 QC-212 已記錄的卡片：llm-wiki-file-skill-chat-context、kubai-999-009-overlay-selection、visual-style-inspector-prompt-handoff；本輪重查無新增適用卡片（已查，無適用）。
