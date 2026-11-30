# QC-150 語意模型的下載來源與連線方式（前端）

- 會話：qc-frontend；分支 `qc150-fe`（從 origin/main ea2d02f 開）；worktree `/Users/feature/code/qiu-creator-qc150fe`
- 依據：[決策記錄](../decisions.md) 2026-11-29；後端已合併的 API（`packages/contracts/src/asset-search.ts` 的 `model.sources`、`network`，見 [architecture](../architecture.md)）

## Plan

1. 讀後端合併進來的契約：`model.sources`、`network.proxy`、`network.source`、`network.attempts`。
2. 同意框和「設定 › 素材搜尋」：來源順序與網址、連線方式，資料一律取自服務。
3. 下載中顯示正在用的來源；`download_failed` 時逐一說明各來源失敗的原因，保留「重新下載」。
4. 三種語言文案、DESIGN.md、單元測試；假模型伺服器加上鏡像與官方兩個來源，e2e 夾具可以控制代理狀態。
5. 截圖、兩種模式的全套 e2e。

## 做了什麼

- **來源（`SemanticModel.tsx`、`SearchSettings.tsx`）**
  - 同意框「來源」一列：「先從 {鏡像} 下載，失敗時改用 {官方}。」，下面列出每個來源的網址。
  - 「設定 › 素材搜尋」新增「下載來源」一列：同一句話加連線方式。
  - 名稱、順序、網址都取自 `model.sources`，沒有寫死；只有一個來源時改說「從 {來源} 下載。」。
- **連線方式**：依 `network.proxy.mode` 顯示：
  - 「透過系統代理（macOS 網路設定）」
  - 「透過代理（HTTPS_PROXY 環境變數）」
  - 「直接連線」
  - `unsupported` 是 `pac` 或 `socks` 時改說「系統設定了自動代理（PAC）／只設定了 SOCKS 代理，目前不支援，會改為直接連線」。
  - 同意框多一列「連線方式」。
- **下載中**：進度卡片加一行「來源：{正在用的來源} · {連線方式}」（`network.source`），鏡像失敗、改用官方時，這一行跟著換。
- **兩個來源都失敗**（`download_failed`）
  - 失敗卡片列出「各來源的回應」，每個來源一行：名稱加原因。
  - 原因依 `attempts[].code` 換成人話，共 8 種，例如「伺服器回了錯誤」「回的是網頁而不是檔案，可能被攔截」「連不上」「太久沒有回應」。
  - 同一個來源多次嘗試時取最後一次，依來源順序排列。
  - 卡片也顯示連線方式，方便判斷是不是代理的問題。
  - 服務的原始訊息放在可展開的「技術細節」。
  - 「重新下載」與「文字搜尋不受影響」照舊。
- 文案三種語言（`packages/i18n/src/catalog/assets.ts`）。

## 設計參考（qiuge-design）

- 參考庫 commit：`5fcdcda`。
- 查詢：
  - `patterns/` 中的 error、recover、feedback；
  - 標籤 `feedback`、`empty-states`；
  - 關鍵字 `代理`、`proxy`、`鏡像`、`mirror`、`下載`、`失敗原因`、`連線`。
- 採用：
  - `/Users/feature/code/qiuge-design/cases/nowdex-error-recovery-next-action/case.md`
    - 借鑑：錯誤和下一步放在同一條路徑上，技術細節去識別、收起來。
    - 調整：每個來源一行原因，放在卡片內；「重新下載」就在下面；原始訊息收進「技術細節」。
  - `/Users/feature/code/qiuge-design/patterns/waiting-feedback.md` 第 8 條
    - 借鑑：失敗就地顯示在原來的卡片，附重試。
    - 調整：沿用既有的失敗卡片，只補來源與連線兩行，沒有另開對話框。
- 沒有找到專門講「下載來源／代理狀態」的卡片；連線方式的寫法照 DESIGN.md 的說明文字規則自訂。

## 測試用的假服務

- `services/mac-server/test/fake-semantic.ts`
  - 假模型伺服器分成鏡像（`/m/`，名稱 Fake mirror）與官方（`/o/`，Fake official）兩個來源。
  - `failing` 可以讓任一來源回 503（`http_status`）或回網頁（`html`）。
  - 每個請求都記下來自哪個來源。
- `e2e/fixtures/desktop.ts`
  - `semantic.proxy` 由測試控制，預設直連。
  - 服務的 `ProxyResolver` 換成夾具的值，`url` 一律是 null，所以不會讀 Mac 真實的代理設定（scutil），也不連真網路。

## 驗收

| 項目 | 結果 |
| --- | --- |
| `pnpm typecheck` | passed |
| `pnpm lint`（根目錄 `eslint .`，含 e2e） | passed，0 problems |
| `pnpm test` | 12 個套件，1717 passed / 0 failed / 1717 total |
| 全套 e2e（`QC_E2E_MOTION=on`） | 119 passed / 0 failed / 9 skipped（128 total） |
| 全套 e2e（一般） | 重跑：118 passed / 0 failed / 10 skipped（128 total）；第一次見下方 |

全套 e2e（一般）：

- 第一次：117 passed / 1 failed / 10 skipped。
  - 失敗的是 `wechat-layout.spec.ts:153` 主題選單那一步：按 ↓ ↩ 後主題仍是「素箋」。
  - 這張卡沒有改到公眾號排版。
  - 單獨把這個 spec 重跑 4 次（`--repeat-each 4`），12/12 passed。
  - 判斷是既有的偶發問題，記為範圍外發現。
- 重跑一次全套：118 passed / 0 failed / 10 skipped。

### 新增或調整的測試

- `apps/mac/test/semantic.test.ts`：「sources and connection」共 4 條，涵蓋：
  - 來源順序的句子；
  - 連線方式與 PAC／SOCKS 的說法；
  - 每個來源取最後一次嘗試；
  - 原因代碼對應。
- `e2e/specs/semantic-sources.spec.ts`（3 條）：
  - 設定頁與同意框的來源、網址、系統代理、PAC、SOCKS；同意前、取消後都沒有發出請求。
  - 鏡像回網頁時改用官方：下載中顯示「來源：Fake official · 透過系統代理」，請求先到鏡像再到官方；暫停、繼續後完成。
  - 兩個來源都失敗：各來源一行原因、直接連線、文字搜尋不受影響；來源恢復後按一次「重新下載」就完成。
- 後端改過一行的 `semantic-search.spec.ts` 在兩次全套裡都通過。

### 截圖（`docs/evidence/qc150-shots/`）

- `qc150-01-consent-system-proxy.png`：同意框，兩個來源、網址、透過系統代理。
- `qc150-02-consent-pac.png`：系統設定了 PAC，說明不支援、改為直連。
- `qc150-03-downloading-official.png`：鏡像失敗，正在從官方下載。
- `qc150-04-both-failed.png`：兩個來源都失敗，各自的原因與「重新下載」。

## 範圍外發現

- `e2e/specs/wechat-layout.spec.ts:198-200`：選單打開後馬上按 ↓ ↩，偶爾沒有套用（主題留在「素箋」、選單還開著）。單獨跑沒有重現，沒有修。總監已拆成 QC-154 交給 qc-bugfix；QC-154 合併後，這個分支再補跑一次動效模式全套。

## NOT_VERIFIED

- 真實的 hf-mirror.com 與 Hugging Face 下載，以及真實的系統代理、PAC、SOCKS 環境：測試只用假伺服器和夾具給的代理狀態。
- 英文與簡體中文介面的截圖（文案已加，未截圖）。
