# 外出連線原型

日期：2026-12-15 · 分支：`mobile-relay-prototype` · 帳本：PT-20261215-001（pending，編號由總監確認）

入口：`docs/design/prototype/html/relay/index.html`（file:// 直接開，可切亮色、暗色）。每個畫面的截圖在 `docs/design/prototype/html/relay/shots/`，共 46 個畫面 × 2 色 = 92 張；檔名 `mac-<項目>-…`、`phone-<項目>-…`，數字對應需求 1–8。

## Plan 與做法

1. 擷取現行正式介面「設定 › 本機服務」當外框，Mac 畫面放進同一套外框與元件。
2. iPhone 畫面依 `apps/mobile` 現行原始碼的色票、44pt 浮動玻璃按鈕、分組卡片重畫。玻璃只用在浮動控制，卡片不透明。
3. 介面只說「外出連線」，不出現中轉、憑證、frp。

## 請使用者選擇

| 項目 | 推薦（原型畫的） | 另一個做法 |
| --- | --- | --- |
| Mac 的位置 | 設定裡獨立一類「外出連線」 | 放進「本機服務」 |
| 開關確認 | 開啟前說明一次，關閉不問、立刻生效 | 兩邊都不問 |
| 手動代碼 | 26 個字元，用複製貼上 | 短代碼，好輸入但較容易被猜中 |
| 撤銷 | 只停外面的連線，家裡照用 | 連裝置配對一起移除 |
| 傳輸清單入口 | Mac 連線頁一列，傳輸中工具頁頂端多一顆進度 | 新增分頁 |
| 大檔預設 | 超過 50 MB 預設等回家，10–50 MB 預設現在傳 | 一律等回家 |

## 待定，原型沒有畫

- 外出連線的位址與密鑰在哪裡填：建議安裝時設定好，不放進介面。
- 「本機服務」的「防止睡眠」目前寫「任務進行時自動」，施工時要跟著外出連線的狀態改字。
- 登記之前仍要先做 6 位碼配對。沒配對就掃碼時，會提示先配對。

## 設計參考庫

commit `f8f3a58`（2026-12-13）。關鍵字：QR、二維碼、掃碼、配對、pairing、傳輸、佇列、queue、診斷、連線狀態、offline、離線、liquid、液態玻璃、原圖、續傳、裝置、下載佇列、上傳進度、斷點續傳、倒數；標籤 `feedback`。

| 卡片（`/Users/feature/code/qiuge-design/cases/`） | kind | 借鑑與調整 |
| --- | --- | --- |
| `captae-download-queue-stage-inspector` | product | 每列各自的狀態、已傳／總量／剩餘、「馬上開始」→ 傳輸清單，改成單手可按的列 |
| `airband-menubar-audio-state` | product | 總開關、裝置、策略分層 → Mac 開關、睡眠、已登記裝置 |
| `kubai-999-010-liquid-glass` | concept | 玻璃只放在內容之上的浮動控制，降低透明度時改實色 |
| `codexsplit-provider-setup-method-groups` | concept | 「已啟用」不等於「已連上」、可重新檢查 → 路線與診斷 |
| `kubai-999-016-toast-vs-notification` | concept | 可逆動作給復原，未解決的問題留在原地，不可逆才確認 |

沒有找到掃碼登記或路線切換的卡片，這兩處是自訂。

## 驗證

- 點擊流程 18 條（Mac 8、iPhone 10）全過；iPhone 320 種狀態、路線、色彩組合沒有橫向溢出、過小按鈕或禁用詞。
- 目錄頁與本原型入口的連結逐一以 file:// 打開。以上合計 0 個頁面錯誤、0 個網路請求。
- 外框對照：同一份「本機服務」在原型與 App 截圖（`app/settings-service-{light,dark}.png`）並看，樣式一致。差別是 App 有常駐捲軸，內容左移約 7 px，以及埠號。
- App 擷取：開始負載 2.93，1 passed。
- 工具檔與原型檔的 prettier、eslint、tsc 通過。

## 與現行 App 的差別

- iPhone 的圖示是示意，App 用 SF Symbols。
- 工具頁與作品頁只畫到能進入流程的程度，分頁列不能點。
- 倒數與傳輸在原型裡走得比真實快。

## NOT_VERIFIED

- 實機的玻璃效果、VoiceOver、動態字級，以及 Safari 開啟。
- iPad 版面。
- Shadowrocket 的選單名稱沒有對照實際版本。
- 時間以每秒 300 KB 估算，延遲數字是合成資料。
