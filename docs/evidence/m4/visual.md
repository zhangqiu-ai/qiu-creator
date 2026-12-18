# M4 瀏覽器首頁 · Mac 視覺驗收

2026-12-18，Electron 開發建置、v2、獨立臨時資料。**一般與動效各 7 項通過**，沒有失敗、跳過或不穩定項目。這次只看內嵌瀏覽器首頁、展寬與收合。沒有連到平台，也未登入、填寫或傳送作品。

## 1440 × 900 原型與 App

[左側原型、右側 App 的全尺寸對照](ready-1440-comparison.png) · [展寬後的 App](wide-1440.png) · [原始畫板](../../design/prototype/html/m4/shots/ready-1440.png)

兩邊都是繁體中文、淺色，使用「陽台上的第一碗小番茄」及相同四幅示例圖、兩行說明與三個標籤。右圖直接擷取 Electron 內容，保留實際貼圖編輯器和狀態列。原型上方的 35 px 演示控制列也完整保留。

| 比對處 | 觀察與判定 |
| --- | --- |
| 分欄、垂直位置 | 兩邊分隔線同在 x ≈ 806。App 沒有演示控制列，搜尋框頂緣由 y ≈ 249 移至 214，差值吻合。瀏覽器標題與網址工具列各高 44 px。 |
| 字級、間距、對齊 | 標題 13 px，搜尋框 14 px，捷徑文字 12 px，網域 11 px。搜尋框約 442 × 46 px，置中。捷徑底板 58 × 58 px、間距 26 px，後台每列高 43 px。搜尋圖示和提示文字間距由原型的 10 px 變為 6 px，沿用 App 工具列間距，未遮字。 |
| 顏色、圖示、文案 | 淺色維持白底、淺灰底板與綠／紅平台圖示。深色切換後輸入框、底板和文字有明暗區分。首頁未選站，返回、前進與重新載入為停用狀態。App 按目前範圍只列公眾號與小紅書，兩排順序一致，後台改用完整名稱。原型另有抖音。 |
| 輸入框 | 已調整。網址列由 29 px 增至 32 px，符合專案單行輸入框最低高度。 |
| 左側工作區 | 刻意保留現有貼圖編輯器。圖片、標題與描述可分別編輯，標籤在既有欄位。原型的拼圖與文稿排版只作示例，這次沒有重做編輯器。1440 寬時工作區剩約 806 px，App 自動收起左側導覽，原型保留左欄。 |

## 壓力矩陣

每張圖由上往下為 760、1024、1280、1440、1728 px，固定高 900 px。由左往右為淺色關閉瀏覽器、淺色開啟、深色關閉、深色開啟。每格保留原始截圖尺寸。六張共 120 格，使用超長標題、12 個標籤與長項目名稱。標籤保存在合成作品，首頁不顯示標籤清單。

| 語言 | 左側導覽預設展開 | 左側導覽預設收起 |
| --- | --- | --- |
| 繁體中文 | [20 格](matrix-zh-Hant-expanded.webp) | [20 格](matrix-zh-Hant-rail.webp) |
| 簡體中文 | [20 格](matrix-zh-Hans-expanded.webp) | [20 格](matrix-zh-Hans-rail.webp) |
| English | [20 格](matrix-en-expanded.webp) | [20 格](matrix-en-rail.webp) |

- 760 px 下左欄自動成為圖示列，右側抽屜有意覆蓋部分原稿，關閉後可回到原稿。1024、1280、1440 px 開啟瀏覽器時自動隱藏左欄，1728 px 可同時看到左側導覽、原稿和瀏覽器。兩種左欄偏好在窄視窗下可能得到相同畫面。
- 每格執行共用 QC-159 版面檢查，未報控制項重疊、裁切、水平溢出、文字溢出、單獨掉行或輸入高度問題。另驗證兩個捷徑及關閉按鈕均在視窗內。已看過六張矩陣總覽及原型並排圖，抽查 760 px 深色與 1024 px 淺色英文原圖。
- 局限在靜態首頁。平台實站、原生網頁遮擋、登入、VoiceOver 與真實存稿結果均未在本測試驗證。

## 重跑

[Playwright 測試](../../../e2e/specs/draft-browser-layout.spec.ts) 以一般模式擷取 122 張原圖，動效模式重跑同一組檢查。一般模式 6 workers、19 秒，開始負載 3.58。動效模式 6 workers、21 秒，開始負載 6.21。

```sh
QC_M4_LAYOUT_SHOTS="$PWD/tmp/m4-layout" pnpm test:e2e --mode normal -- draft-browser-layout.spec.ts
pnpm test:e2e --mode motion -- draft-browser-layout.spec.ts
```

本次另查設計庫 `df827a3`，關鍵字為「瀏覽器、側欄、navigation、sidebar、content overflow」。參照 [側欄開關與分頁](/Users/feature/code/qiuge-design/cases/app-shell-stable-sidebar-toggle/case.md) 檢查展收後是否仍找得到瀏覽器入口，並依[空間不足時保留辨識資訊](/Users/feature/code/qiuge-design/patterns/content-overflow-preserve-information.md) 檢查長標題、平台名稱與網域。前者屬概念示範，這次以本機 Electron 實際截圖判讀。
