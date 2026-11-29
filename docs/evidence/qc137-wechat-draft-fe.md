# QC-137（前端）公眾號草稿箱直傳：驗收記錄

- 日期：2026-11-29
- 分支：`qc137-wechat-draft`，worktree `/Users/feature/code/qiu-creator-qc137-fe`，從 origin/main 開出，只提交、未推送。本分支已在本機合併後端 `b4d6438`（QC-137 後端），所以合併時要先合後端，或直接合本分支。
- 原型：PT-20261129-002，使用者已核准（main `4de189d`），原型截圖在 `docs/evidence/qc137-prototype/`。
- 資料：
  - 測試和 e2e 一律用臨時 `CREATORHUB_HOME`，沒有碰 `~/CreatorHub`、7420 或已安裝的服務。
  - Cloudflare 和微信一律用 `services/mac-server/test/fake-publishing.ts` 的假服務，沒有任何真實的第三方請求。
  - 沒有打包，也沒有執行 `launchctl`。

## Plan

1. 先用假資料把原型的畫面做出來（`ae87437`），再補上服務錯誤碼的三語文案（`a8d9b4c`）。
2. 合併後端 `b4d6438`，刪掉假資料閘道。改成 `DraftStore` 直接用 `client.publishing.*`，並監聽 `publication.changed`／`publishing.changed` 事件。
3. 設定、五步連接部署、傳送、進度、錯誤、紀錄，全部接上真的 API：
   - 部署前先檢查名稱；
   - 部署失敗時依 `details.step` 停在那一步；
   - 圖片部分失敗時可以重試、略過或取消。
4. 公式和圖表在前端畫成 PNG，隨傳送一起送出；排版仍由服務端處理。
5. 傳送結束時由主程序發系統通知。視窗在前景時不發。
6. 補單元測試和 e2e（假 Cloudflare、假微信），截圖，寫這份記錄。

## 範圍與做法

| 項目 | 做法 | 檔案 |
| --- | --- | --- |
| 入口 | 未設定：「複製」是主按鈕，「傳到草稿箱」打開引導小卡（UI SDK Popover，用 `ownName` 命名）。設定後：「傳到草稿箱」是主按鈕，下方一行顯示草稿箱狀態（上次結果、已修改未重傳）。傳送中按鈕變成進度，可以取消（取消前先確認）。 | `draft/DraftEntry.tsx` |
| 狀態 | `DraftStore` 讀取帳號、單篇作品的傳送任務、作品列表摘要（一次最多 200 筆）和最近的傳送。`publication.changed` 事件更新任務；比較舊的那次傳送不會蓋掉新的。以 React context 提供給整個 App。 | `draft/draft-store.ts`、`draft/context.tsx`、`draft/draft-model.ts` |
| 設定 › 發布帳號 | 帳號卡；轉送服務版本過舊、協定過舊時各有提示。可以更換 Cloudflare Token、AppSecret 和轉送權杖，也可以測試連線、看 IP 白名單、重新部署（先確認）。解除連接時，「同時刪除 Cloudflare 上的轉送服務」預設不勾。 | `draft/PublishSettings.tsx` |
| 五步連接部署 | 1. 只要 API Token，帳號有多個時先選一個。<br>2. 輸入 AppID 和 AppSecret。<br>3. 部署前確認並檢查名稱：名稱被別人的 Worker 占用時，提供「改用新名稱部署」，或確認後覆蓋。<br>4. 顯示部署的 5 個步驟。<br>5. 分兩段測試；遇到 40164 時顯示出口 IP，提供「複製 IP」「打開後台」「已加好，再試一次」。<br>部署失敗有三種畫面：權限不足、沒有 workers.dev 子網域、Cloudflare 或網路錯誤。失敗後帳號沒有留下任何改動，AppSecret 要再輸入一次。 | `draft/PublishSetup.tsx` |
| AppSecret | 輸入框一律遮罩。送出或關閉時立刻清空，不存在 renderer 的任何長期狀態或 localStorage 裡。只有「首次說明看過了」這個布林值會寫進 localStorage。 | `PublishSetup.tsx`、`PublishSettings.tsx` |
| 送出前 | 第一次傳送時顯示說明（勾「之後不再說明」後不再出現）。確認單的欄位取自公眾號版本：標題、作者、摘要、原文連結、留言設定，以及封面與它的比例警告。缺封面時不能送出，就地提供改法。再傳時預設「更新原草稿」，並註明這會蓋掉在後台做的修改。按 ⌘⇧D 打開確認單。 | `draft/DraftConfirm.tsx`、`draft/useDraftSend.tsx` |
| 傳送 | 先儲存，取得最新 revision。再把公式和圖表畫成 PNG（以 kind 加 source 去重，附 CSS 像素尺寸），連同 `base_revision` 一起送出。 | `useDraftSend.tsx`、`preview/wechat-article.ts`（`figures()`） |
| 進度 | 四個步驟：排版 → 上傳圖片 → 封面 → 建草稿。每張圖顯示自己的狀態（含略過），壓縮過的顯示前後大小。有圖片失敗時停在建草稿之前，可以重試、略過（留佔位建草稿）或取消。 | `DraftEntry.tsx` |
| 結果 | 「到公眾號後台查看」用系統瀏覽器打開。原草稿已不在時，說明原因並提供「另建一份」。 | 同上 |
| 錯誤 | 服務的 26 個錯誤碼都有一張卡：<br>- 出錯在哪一段：本機、Mac → Cloudflare、Mac → 轉送服務、轉送服務 → 微信；<br>- 誰能處理、原因、下一步（第一個按鈕是主要動作）；<br>- 技術細節只有錯誤碼和時間。 | `draft/DraftErrorCard.tsx`、`draft-model.ts`（`ERROR_SPECS`） |
| 通知 | 傳送成功、失敗或需要處理時，主程序依 SSE 事件發系統通知。視窗在前景時不發。匯入任務列出最近 10 筆傳送。 | `main/publication-notify.ts`、`main/main.ts`、`draft/SendTaskRows.tsx` |
| 紀錄 | 作品列表的角標顯示傳到草稿箱的次數、最後結果和「已修改未重傳」。歷史裡修訂與傳送在同一條時間軸，可以只看傳送；點一筆打開傳送紀錄的詳情。 | `draft/DraftChip.tsx`、`draft/SendRecords.tsx`、`HistoryPanel.tsx` |
| 三語 | 繁中、簡中、英文。測試會檢查每個錯誤碼在三種語言都有文案。 | `packages/i18n/src/catalog/draft.ts` |

互動行為都用 UI SDK：Popover、Dialog（經 `Dialog.tsx`）、RadioGroup、Tabs。沒有做 agent-ready（不用 createAgent，也不用 WebMCP）。

改了後端測試用的假服務一行（`fake-publishing.ts` 的網址判斷）。原因：Mac 測試和 e2e 用 DOM 型別，原寫法在那裡過不了型別和 lint。行為不變，已告知後端。

原型帳號卡上的「已傳 N 次」沒有做：服務端沒有提供這個數字，已和後端確認。

## 設計參考庫

- 參考庫 commit：`c8e0f02`（動工時和交付前各查一次，都沒有變）。
- 關鍵詞：`草稿`、`發布`、`发布`、`publish`、`部署`、`deploy`、`Token`、`錯誤`、`通知`、`進度`；標籤 `feedback`、`data-display`。
- 採用的卡片（沿用原型帳本）：
  - `/Users/feature/code/qiuge-design/cases/one-click-post-source-destination-transfer/case.md`：從哪裡傳到哪裡要寫清楚，並顯示最後結果。
  - `/Users/feature/code/qiuge-design/cases/codexsplit-provider-setup-method-groups/case.md`：連接設定分步，每一步只要一樣東西。
  - `/Users/feature/code/qiuge-design/cases/nowdex-error-recovery-next-action/case.md`：錯誤卡寫出原因、誰能處理和下一步。
  - `/Users/feature/code/qiuge-design/cases/kubai-999-017-waiting-states/case.md`：進度分步，可以取消。
  - `/Users/feature/code/qiuge-design/cases/kubai-999-016-toast-vs-notification/case.md`：視窗關掉後才發系統通知，任務留在匯入任務。
  - `/Users/feature/code/qiuge-design/cases/beautifului-agent-approval-task-components/case.md`：部署和覆蓋之前先確認。
  - `/Users/feature/code/qiuge-design/cases/andromeld-action-timeline/case.md`：修訂與傳送放在同一條時間軸。
  - `/Users/feature/code/qiuge-design/cases/live-activity-stable-micro-status/case.md`：按鈕原位顯示進度，下方一行狀態。

## 驗證

在 worktree 根目錄執行；全套 e2e 照 role-sessions 規則：開跑時負載低於 15，並持有 `qc-fullsuite.lock`。

| 項目 | 結果 | 負載 |
| --- | --- | --- |
| `pnpm typecheck` | passed（全部套件加 `e2e/tsconfig.json`） | 約 120 |
| `pnpm lint`（根目錄 `eslint .`，含 `e2e/`） | passed，0 個問題 | 約 120 |
| `pnpm test`（12 個套件，一次一個） | 1592 passed／0 failed／1592 total | 約 150（單元測試，不受負載規則限制） |
| 全套 e2e 一般模式（`pnpm test:e2e`） | 93 passed／0 failed／10 skipped／103 total，6.8 分鐘 | 開跑 13.3，結束 20.9 |
| 全套 e2e `QC_E2E_MOTION=on` | 94 passed／0 failed／9 skipped／103 total，8.5 分鐘 | 開跑 20.9（緊接一般模式，負載來自 e2e 本身），結束 11.9 |
| `wechat-draft.spec.ts`（`QC137_SHOTS`，產生截圖） | 4 passed | 約 12 |

- skipped 是既有的、依模式跳過的測試，不是這次新增的。
- 第一次全套兩種模式各有 1 個失敗，原因相同：`settings-theme.spec.ts` 期望 7 個設定分類，沒有原型新增的「發布帳號」。已把它加進預期清單（`3640184`），單元測試 `settings-v2.test.ts` 也一樣更新（`670041a`）。修正後重跑，兩種模式都 0 failed。
- 新增的測試：
  - `apps/mac/test/draft.test.ts`：10 個。內容是狀態對應、26 個錯誤碼在三語都有文案、通知文案，以及接上 `startTestServer` 加假服務的整合測試（成功、40005 略過）。
  - `e2e/specs/wechat-draft.spec.ts`：4 個，涵蓋入口與五步設定、三種部署失敗與同名 Worker、傳送（缺封面、首次說明、取消、部分失敗略過、完成、再傳、原草稿不在、40164），以及紀錄（歷史、紀錄詳情、作品列表、匯入任務）。
- 系統通知與「到公眾號後台查看」在 e2e 中只記錄在 `qcE2e.notifications`／`qcE2e.opened`，沒有真的開瀏覽器或跳出通知。

## 截圖（`docs/evidence/qc137-shots/`）

由 `QC137_SHOTS=<目錄>` 執行 `e2e/specs/wechat-draft.spec.ts` 產生，全部是假 Cloudflare 和假微信。

| 檔案 | 內容 |
| --- | --- |
| `qc137-01-entry-guide.png` | 未設定：複製為主，傳到草稿箱的引導小卡 |
| `qc137-02-settings-none.png` | 設定 › 發布帳號：未連接 |
| `qc137-03-setup-token-invalid.png` | 第 1 步：Token 不對，原地說明 |
| `qc137-04-setup-appid.png` | 第 2 步：AppID 和 AppSecret（遮罩） |
| `qc137-05-setup-confirm.png` | 第 3 步：部署前確認 |
| `qc137-06-setup-deployed.png` | 部署完成 |
| `qc137-07-setup-ip-whitelist.png` | 第 5 步：40164，出口 IP 和下一步 |
| `qc137-08-setup-test-ok.png` | 兩段測試都通過 |
| `qc137-09-settings-connected.png` | 帳號卡 |
| `qc137-10-settings-disconnect.png` | 解除連接，預設不刪轉送服務 |
| `qc137-11-entry-connected.png` | 設定後：傳到草稿箱為主，下方一行狀態 |
| `qc137-12-deploy-permission.png` | 部署失敗：Token 權限不足 |
| `qc137-13-deploy-no-subdomain.png` | 部署失敗：沒有 workers.dev 子網域 |
| `qc137-14-deploy-name-taken.png` | 部署前：名稱被別人的 Worker 占用 |
| `qc137-15-first-use.png` | 第一次傳送的說明 |
| `qc137-15b-confirm-no-cover.png` | 缺封面，擋下並就地引導 |
| `qc137-16-confirm.png` | 確認單 |
| `qc137-17-progress.png` | 傳送中：四步進度 |
| `qc137-18-cancel-ask.png` | 取消前確認 |
| `qc137-19-partial-failed.png` | 一張圖被拒收：重試、略過或取消 |
| `qc137-20-done.png` | 完成：到公眾號後台查看 |
| `qc137-21-confirm-resend.png` | 再傳：預設更新原草稿 |
| `qc137-22-draft-missing.png` | 原草稿不在，另建一份 |
| `qc137-23-error-ip.png` | 錯誤卡：轉送服務 → 微信，40164 |
| `qc137-24-history.png` | 歷史：只看傳送 |
| `qc137-25-record.png` | 傳送紀錄詳情 |
| `qc137-26-library.png` | 作品列表：次數、最後結果、已修改未重傳 |
| `qc137-27-imports.png` | 匯入任務：傳到草稿箱 |

## NOT_VERIFIED

- 真的部署到 Cloudflare：只用假 Cloudflare 驗過。
- 真的在微信建草稿與更新草稿：只用假微信驗過。
- Cloudflare 的實際出口 IP，和把它加進白名單後是否就能通過。
- 錯誤碼對應的說明，有沒有涵蓋真實帳號會遇到的每一種情況（例如未認證的訂閱號沒有草稿權限）。
- 封面比例只在本機確認單上提示，服務端不檢查；實際被微信拒收的比例範圍沒有用真實帳號驗過。
- 系統通知在真實的 macOS 通知中心裡長什麼樣：e2e 只記錄有沒有發出，畫面沒有出現。
