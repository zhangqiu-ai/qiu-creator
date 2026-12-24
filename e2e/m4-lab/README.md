# M4 內嵌瀏覽器可行性實驗

獨立 Playwright runner 以專案現有的 Electron 啟動隱藏視窗和沙箱化的 `WebContentsView`。每次測試使用臨時 `CREATORHUB_HOME`、獨立設定檔與記憶體分區，頁面只允許連到本輪隨機埠的 127.0.0.1 假站。沒有連接產品服務、帳號或第三方平台。

## 重跑

在已安裝工作區依賴的倉庫根目錄執行。這組獨立測試沒有納入現有產品的三條 lane。

```sh
node_modules/.bin/playwright test --config=e2e/m4-lab/playwright.config.ts
```

- 隱藏視窗為 1280 × 800。每例驗證內嵌頁貼齊右邊及底部，與左邊原稿編輯欄互不重疊，操作後原稿仍保留測試輸入。
- 公眾號文章驗標題、摘要、粗體、行內圖片與封面。貼圖驗標題、摘要和有序圖片。
- 小紅書用可編輯區測圖文與影片。抖音用 textarea 測圖文與影片。話題在這裡是文字。
- 主程序以 `executeJavaScriptInIsolatedWorld` 寫表單，掛接單一子頁的除錯器並以 `DOM.setFileInputFiles` 選檔。假站接收文字和完整檔案，核對換行、emoji、圖片順序、影片與封面 SHA-256。影片為倉庫既有的 8 秒 WebM 樣本。
- 交接前解除除錯器，Playwright 在原頁改寫標題並確認不被重跑覆蓋。另測中途停止、切帳號、上傳斷線、已存在草稿。每例確認假站發布請求為 0。
- 三站皆為合成表單。這些結果無法證明真站允許嵌入、接受自動操作、支援該格式或有對應欄位。實際登入、平台編輯器、原生話題、影片轉碼、風控及網頁發布均未驗證。

## 斷線與重送

假站收完第一張圖片後、送出 HTTP 回應標頭前直接斷線。一般測試只有這個案例在選檔前使用全新連線。其他案例使用正常的連線池。以下對照命令保留連線池，維持「只收一次」的相同斷言，若 Chromium 自行重送就會失敗。

```sh
M4_REUSE_SOCKET=1 node_modules/.bin/playwright test --config=e2e/m4-lab/playwright.config.ts -g 上傳後斷線 --output=tmp/playwright-m4-lab-pool
```

2026-12-18 在 macOS、Electron 45.3.2、Playwright 1.65.1 實測，起始負載 3.89。

| 實驗 | 主程序選檔次數 | Electron 上傳請求事件 | HTTP 收件 | 結果 |
| --- | ---: | ---: | ---: | --- |
| 斷線，全新連線 | 1 | 1 | 1 | 通過，含此例的十項測試共 14.5 秒 |
| 斷線，重用 HTTP/1.1 連線 | 1 | 1 | 2 | 失敗，兩份請求的 UUID 與 SHA-256 相同，TCP 來源埠不同 |

主程序已停止後續選檔、文字寫入和發布。單靠主程序不重試或觀察 Electron 的請求事件，無法保證收件端只收到一次。試驗的 `session.closeAllConnections()` 僅用於沒有其他請求的假站對照，真站可能因此失去進行中的上傳、登入或長連線。實際交付應先核實平台去重與草稿回讀能力，結果不明就停下請本人核對。

Playwright 失敗紀錄位於指定輸出資料夾內的 `trace.zip` 和 `electron.zip`。後者包含 Electron 頁面和網路紀錄，兩者只有本地假資料。
