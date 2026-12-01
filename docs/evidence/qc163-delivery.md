# QC-163 交付：使用者看得到的文案裡有「NOT_VERIFIED」

分支 `fix/qc163-dev-markers`。

## Plan（完成）

1. 找出三種語言文案裡的開發標記。
2. 改成使用者看得懂的說法。
3. 在 i18n 測試加一道檢查；前後截圖、全套驗證、提交。

## 改了什麼

只改 `packages/i18n` 的文案，沒有改元件、版面或行為。下表列繁體中文，簡體中文與英文同步改。

| key | 位置（v1 畫面） | 原本 | 改成 |
| --- | --- | --- | --- |
| `draft.originalNote` | 傳到草稿箱確認單「原創」 | （NOT_VERIFIED） | （尚未實測） |
| `draft.rowIpBody` | 設定 › 發布帳號「IP 白名單」 | （NOT_VERIFIED） | （尚未實測） |
| `draft.s1Body` | 連接與部署第 1 步 | 免費方案即可，NOT_VERIFIED | 免費方案即可，尚未實測 |
| `draft.ipBody` | 連接與部署的 IP 白名單提示 | （NOT_VERIFIED，部署後實測） | （尚未實測） |
| `publish.summaryWechatNote` | 發布資料「摘要」說明 | 留空時公眾號會自動擷取正文開頭（作者說法，NOT_VERIFIED）。 | 留空時，公眾號通常會自動擷取正文開頭（以公眾號實際為準）。 |
| `wechatLayout.longNote` | 公眾號排版超長提示 | 上限數字待使用者親測（NOT_VERIFIED）。 | 上限數字尚未實測。 |

英文用「not yet tested」；摘要說明用「it has the final say」。摘要說明的新句子和 v2 已在用的 `workV2.summaryWechatNote` 相同。

改完後，`apps`、`packages`、`services` 裡除了程式註解、測試與文件，沒有其他「NOT_VERIFIED」。

## 測試

`packages/i18n/test/catalog.test.ts` 新增一個測試：任何目錄、任何語言的值出現 `NOT_VERIFIED`（含空白或連字號寫法）、`UNVERIFIED`、`UNTESTED`、`TODO`、`FIXME`、`TBD`、`XXX`、內部任務編號（`QC-`、`PT-` 加數字）、「作者說法」「親測」就失敗。把舊的 `wechatLayout.ts` 放回去，這個測試會失敗。

## 前後截圖

v1，淺色，既有三支 spec 的截圖；修正前是只把三個目錄檔換回原版重建後拍的。檔案在 `qc163-shots/`。

| 畫面 | 修正前 | 修正後 |
| --- | --- | --- |
| 連接與部署第 1 步 | ![](qc163-shots/setup-cloudflare-before.webp) | ![](qc163-shots/setup-cloudflare-after.webp) |
| IP 白名單提示 | ![](qc163-shots/setup-ip-before.webp) | ![](qc163-shots/setup-ip-after.webp) |
| 設定 › 發布帳號 | ![](qc163-shots/settings-before.webp) | ![](qc163-shots/settings-after.webp) |
| 傳到草稿箱確認單 | ![](qc163-shots/draft-confirm-before.webp) | ![](qc163-shots/draft-confirm-after.webp) |
| 發布資料摘要 | ![](qc163-shots/publish-summary-before.webp) | ![](qc163-shots/publish-summary-after.webp) |
| 排版超長提示 | ![](qc163-shots/layout-long-before.webp) | ![](qc163-shots/layout-long-after.webp) |

## 設計參考

qiuge-design `5e5ad21`。關鍵字：文案、microcopy、提示文字、未驗證、尚未、不確定、免責、disclaimer。**已查，無適用**（沒有卡片處理「尚未實測」這類說法）。

## 範圍外發現（沒有修）

1. `apps/mac/src/renderer/publish/PublishData.tsx` 為了避開舊標記，v2 改用 `workV2.summaryWechatNote`，那條註解與分支現在多餘。是 QC-161 正在改的範圍，留給前端清掉。
2. 設定 › 發布帳號還有兩段像開發備忘的文字（截圖「設定 › 發布帳號」看得到前一段在頁首、後一段在清單下方）：`draft` 頁首說明裡的「第二期 iPhone／iPad 可以觸發傳送」，以及 `draft.multiNote`「第一版只建一個公眾號。之後…」。要不要刪或改寫需要總監決定。

## 驗證

單元與 e2e 在本分支合到 `5e76bc8` 時跑；之後合入的 `48ed544` 只改 e2e 的略過條件與 `.tasks/`，合入後只重跑靜態檢查。

| 項目 | 結果 |
| --- | --- |
| `pnpm format:check`、`pnpm lint`、`pnpm -r typecheck`、`tsc -p e2e/tsconfig.json` | 通過 |
| `pnpm test` | 1805 passed／0 failed／1805 total |
| 定向 e2e（wechat-draft、publish-data、wechat-layout） | 11 passed／0 failed |
| 全套 e2e，一般 | 142 passed／0 failed／16 skipped（158） |
| 全套 e2e，`QC_E2E_MOTION=on` | 143 passed／0 failed／15 skipped（158） |

e2e 用臨時資料目錄與假服務，沒有出現在畫面上，沒有對微信或 Cloudflare 發真實請求。

## 風險與回退

- 只改文字。回退：還原本提交。
