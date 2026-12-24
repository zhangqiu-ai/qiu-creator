# M4 內嵌發布｜第一輪可行性驗證

2026-12-18 · Mac · 基線 `8a1969ba` · [互動原型](design/prototype/html/m4/index.html) · [實施方案](m4-embedded-publishing-plan.md) · [Electron 實驗與重跑方法](../e2e/m4-lab/README.md)

**Electron 能在 App 內嵌的頁面填寫文字、選取檔案並在原頁交還控制。三個真實平台的編輯器都還沒通過實站驗收。** 公眾號文章最適合先接現有草稿服務。小紅書和抖音應把一鍵上傳保留在原型中，正式環境先確認平台授權、登入與草稿能力。

後續已獲授權使用合成素材實測，另見[三站實站紀錄](m4-live.md)。下方為實測前的第一輪結果。

## 如何試用

1. [打開原型](design/prototype/html/m4/index.html)時右側新分頁已展開。也可從[原型庫](design/prototype/html/index.html)選「從創作頁開始」，點視窗頂列右方的地球圖示，左邊仍停在「創作」。
2. 在右側輸入平台名稱、網址或點三站捷徑。可拖曳分隔線、展寬、收起、返回上一頁。左側可編輯標題與正文。原稿可以先改一行，再看右側是否正確帶入。
3. 在瀏覽器點「本次上傳」核對作品，再按「填寫並上傳」。逐張核對右側圖片和文字。中途按「停止並接手」可保留當前成果。交還後可在右側修改、調整公開範圍，最後由本人按站內模擬按鈕。
4. 上方情境可模擬帳號不符、已有草稿、斷線、版本衝突與只能手動的頁面。切站或收起瀏覽器保留手改內容，重設清空示例網頁並回到新分頁。重新載入整份原型會重置兩側。

[右欄首頁](design/prototype/html/m4/shots/ready-1440.png) · [窄視窗](design/prototype/html/m4/shots/ready-800.png) · [深色](design/prototype/html/m4/shots/ready-1280.png) · [小紅書交還畫面](design/prototype/html/m4/shots/handoff-xhs.png) · [公眾號交還畫面](design/prototype/html/m4/shots/handoff-wx.png) · [抖音交還畫面](design/prototype/html/m4/shots/handoff-dy.png) · [斷線處理](design/prototype/html/m4/shots/offline.png)

原型載入現有 v2 外框快照、UI SDK 元件、合成作品和本機媒體。網頁區為簡化示意，沒有複製真實帳號或後台。登入、計時、轉碼、網頁暫存與最後按鈕都是演示。不要把三個畫面當成平台公開承諾。獨立的 Electron 實驗才實際傳送檔案，收件端只有本機。

## 三站判斷

| 目標 | 已核對的依據 | 尚缺的實站證據與實作建議 |
| --- | --- | --- |
| 公眾號文章 | [現有轉送服務](../services/wechat-relay/src/worker.ts#L254)建立或更新文章草稿，已有文內圖、封面與標題等資料。官方有[新增草稿](https://developers.weixin.qq.com/doc/subscription/api/draftbox/draftmanage/api_draft_add.html)及[取得草稿](https://developers.weixin.qq.com/doc/subscription/api/draftbox/draftmanage/api_getdraft.html) | 可優先串接草稿列表，由本人挑選。未證實臨時連結是可編輯的後台連結，不用標題或 ID 猜測網址。網頁直接填富文字另驗 |
| 公眾號貼圖 | 官方草稿規格另有圖片消息類型。現有轉送程式固定為文章 news | 需補圖片消息素材與順序、首圖封面、回讀和帳號權限。現有 35 項測試不代表這條已實作 |
| 小紅書圖文、影片 | [分享 JS SDK](https://agora.xiaohongshu.com/doc/js)限制自動填入標題、文案、話題，媒體需伺服器位址，不能直接接本機檔案 | SDK 和創作網站範圍不同。需另查網站可否授權代填、上傳，實測話題是否轉成有效標籤。Mac 目前[影片清單](../apps/mac/src/renderer/video-work.ts#L15)尚無小紅書。不能為了接 SDK 公開 Mac 媒體 |
| 抖音圖文、影片 | [圖片](https://open.douyin.com/platform/resource/docs/openapi/video-management/douyin/publish-img/upload/)與[影片](https://open.douyin.com/platform/resource/docs/openapi/video-management/douyin/create/upload/)上傳需申請權限及本人授權，回傳素材 ID。[建立圖文](https://open.douyin.com/platform/resource/docs/openapi/video-management/douyin/publish-img/publish/)會送審。[H5 分享](https://open.douyin.com/platform/resource/docs/develop/share/H5/)提供掃碼流程 | 尚未找到官方把素材 ID 載入 Mac 待發編輯頁的證據。不能以送審替代待確認草稿。[協議第 5.1 條](https://www.douyin.com/draft/douyin_agreement/douyin_agreement_user.html?id=6773906068725565448&ug_source=yd_tbbg)限制自動化接入，未釐清適用許可前只開人工操作 |

三站內嵌登入、風控、原生話題、站方轉碼、草稿持久性、發表權限與真實上傳均為 `NOT_VERIFIED`。未接入 browser-use，未讀取個人作品或登入資料，未呼叫實站上傳服務。自動化 Agent 無法代替平台授權。

## 工程驗證

- 離線原型的 Node Playwright 測試 13/13 通過，30.2 秒，起始負載 9.73。涵蓋右上角開啟、左右編輯、拖寬、展寬、網址列、切站與歷史、保留手改、六種格式、異常接手、深淺色和窄視窗。E2E TypeScript、測試及建置腳本 ESLint、相關程式檔 Prettier 通過。兩組 Playwright 測試均為針對性驗證，未跑正式 App 全套。

- Electron 45.3.2 搭配 Playwright 1.65.1。在隱藏視窗右邊以 WebContentsView 和獨立 Session 載入本機編輯器，驗證其邊界貼齊右側與底部，沒有蓋住左邊文字框，左邊的手改原稿維持原樣。主程序以隔離環境寫入表單，用單頁除錯協議選檔。假站核對原始位元組、順序、文字、換行和摘要，交還後再改標題。三種表單模型涵蓋六個格式案例，沒有使用三個真站的 DOM。
- 六個格式及中途停止、切換帳號、已存在草稿、全新連線斷線，右側視圖重跑 10/10 通過，12.6 秒，起始負載 9.52。所有假站發表請求均為 0。現有公眾號服務測試 22/22、轉送服務 13/13，起始負載 4.99。
- **保留的失敗案例**。重用 HTTP/1.1 連線，假站收完第一張圖後、回應前中斷，斷線對照 0/1，起始負載 2.87。再次觀察到一次選檔、一次 Electron 請求事件，兩個 TCP 連線送到假站的選檔 UUID 和 SHA-256 均相同。這只證明本機測試站收到兩份請求，不證明真站一定建立兩份草稿。[對照追蹤](../tmp/m4-review-side-pool/embedded-上傳後斷線/electron.zip)留在本機。全新連線只為對照，不能當成真站修復。
- **對方案的影響**。遇到未知結果，確認站方已收、缺少或重複後才處理下一張。無法回讀就保持人工接手。可控制的轉送端應研究冪等鍵與查詢結果，不能只靠禁止 App 重試。若官方後台無法確認是否收件，不允許自動續傳。

## 接下來的實站驗收

只在允許的站點和另行授權的測試帳號逐站進行。先驗登入、帳號及作品類型，接著用一份合成稿驗空白表單、上傳、回讀和交還。重點核對微信富文字圖片、圖文順序、話題、封面與轉碼。每站獨立記錄可用或受阻的操作，停在本人接手，不送審、不群發、不對外發表。

## 原型重跑

用本機 Chrome 和 Node Playwright 執行。原型可直接從磁碟開啟，更動 JSX 後才需要重建離線資源。

```sh
node docs/design/prototype/html/m4/build.mjs
pnpm exec playwright test -c docs/design/prototype/html/m4/playwright.config.mjs
```

設計由 Codex Opus 5.5 提供，使用者本次同意例外。參考庫 `df827a3` 查過「Agent 動作、等待、內嵌瀏覽器、接管、右側瀏覽器」。[同屏檢視](/Users/feature/code/qiuge-design/cases/codex-inline-browser-task-preview/case.md)用於視窗層級的右側瀏覽器，原稿與可放大的後台並排，[等待狀態](/Users/feature/code/qiuge-design/cases/kubai-999-017-waiting-states/case.md)用於逐圖核對和不顯示虛構轉碼百分比。兩者均為概念卡。
