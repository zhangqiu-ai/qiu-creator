# QC-133 發版前檢查（QC-122／123／124／128／129／130）

- 日期：2026-11-28
- 執行：qc-frontend（代 qc-test）
- 受測版本：origin/main `9aa0a58`，程式與 `6ddd319` 相同，只多了看板提交。
- 環境：
  - worktree `/Users/feature/code/qiu-creator-qc133`。
  - 臨時的 `CREATORHUB_HOME`。沒有碰真實的 `~/CreatorHub`、本機安裝或第三方 API。
  - 沒有打包，沒有跑 `launchctl`。
  - e2e 只透過 desktop fixture 在背景跑，不搶前景。
  - 全套 e2e 持有 `qc-fullsuite.lock`。

## 結論

**GO。**

- 閘門全過：typecheck、lint、單元測試 1501/1501。
- 兩種模式的全套 e2e 都有低負載下 0 failed 的結果。
- 七項抽查都符合任務描述。
- 沒有發現阻擋發版的缺陷。
- 有兩筆測試面的問題，都不是產品缺陷，見「發現」，建議另開任務。

安裝包的冒煙測試不在本任務範圍，由 qc-release 升級本機時處理，這裡標 `NOT_VERIFIED`。

## 閘門（負載 11.3 → 9.6）

指令在根目錄跑。這個 shell 的 PATH 上沒有 `pnpm`，用 `corepack enable --install-directory <臨時目錄>` 補上；第一次執行因此是 exit 127，不算結果。

| 項目 | 結果 |
| --- | --- |
| `pnpm typecheck`（`pnpm -r typecheck` 加 e2e tsc） | passed（exit 0） |
| `pnpm lint`（根目錄 `eslint .`，含 `e2e/`） | passed（exit 0） |
| `pnpm test`（`--workspace-concurrency=1`，一次一個套件） | 1501 passed／0 failed／1501 total |

單元測試各套件：

| 套件 | passed／total |
| --- | --- |
| contracts | 26／26 |
| design-tokens | 6／6 |
| domain | 58／58 |
| i18n | 30／30 |
| installer | 42／42 |
| api-client | 22／22 |
| markdown-editor-web | 62／62 |
| platform-preview | 27／27 |
| mac-server | 612／612 |
| mac | 559／559 |
| agent-sdk | 57／57 |

## 全套 e2e（`pnpm test:e2e`，現行 runner，未用 QC-126）

| 次 | 模式 | 時間 | 一分鐘負載（開始 → 結束，期間最高） | passed | failed | skipped | total | 算不算 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 一般 | 15:59–16:05 | 6.83 → 8.95 | 85 | 0 | 10 | 95 | 算 |
| 1 | `QC_E2E_MOTION=on` | 16:05–16:13 | 8.95 → 38.87 | 86 | 0 | 9 | 95 | 不算：結束時負載 ≥ 15 |
| 2 | `QC_E2E_MOTION=on` | 16:19–16:25 | 13.48 → 7.04（期間最高 10.54） | 85 | 1 | 9 | 95 | 算，失敗見下 |
| 3 | `QC_E2E_MOTION=on` | 16:38–16:44 | 5.12 → 5.10（期間最高 6.37） | 86 | 0 | 9 | 95 | 算 |

第 2 次動效模式的失敗：`image-post.spec.ts:217`「兩則提示同時出現時上下堆疊，不重疊」。

- 第 1 個提示的下緣比第 2 個的上緣低了 4.4 px。
- 這是測試量測時機的不穩定，不是產品回歸。單獨重跑與基底對照：

| 版本 | 單獨重跑（動效模式） | 結果 |
| --- | --- | --- |
| 受測版 | 6 次 | 6 passed |
| 受測版 | `--repeat-each=20` | 19 passed、1 failed |
| 受測版，加臨時量測 | `--repeat-each=30` | 30 passed；量到的間距 2.5–21.8 px，1.5 秒後都是 8 px |
| 基底 `cbc1737`（QC-124 合併前），加臨時量測 | `--repeat-each=20` | 20 passed；量到的間距 2.1–22.3 px，1.5 秒後都是 8 px |

- 測試在提示還在彈簧動畫中就量 boundingBox，量到時仍有 1–7 個動畫在跑。
- 基底和受測版的分布一樣，最小都只剩約 2 px，偶爾會穿過 0。
- 停下來後的間距兩邊都是 8 px，提示沒有重疊。
- 臨時量測沒有提交，已還原。

## 抽查（dev 建置：`pnpm --filter @qiu-creator/mac build` 加未打包的 Electron，desktop fixture）

### 抽查方式

- 鍵盤、工具提示和服務狀態卡用臨時 spec 跑（沒有提交，副本放在共用筆記夾 `qc133-spot.spec.ts`）。
  - 一般和動效模式各跑一次，都 passed。
  - 截圖是動效模式那次的。
  - 時間用頁面內 `performance.now()` 量：從 `pointerenter` 到元素有高度。
- 其他項目用既有 spec 的截圖模式跑：
  - `QC130_SHOTS`：`overlay-layers`
  - `QC052_SHOTS`：`library-actions`
  - `QC070_SHOTS`：`ai-image-editor`
  - `QC122_SHOTS`：`fixed-page-headers`
- 「提示可點」和「AI 復原後」這兩張截圖，是在既有 spec 裡臨時加一步得到的，跑完已還原。

### 1. 對話框打開時沒有藍線（QC-130）

- `overlay-layers` 3 passed。
- 把手的位置上，最上層是遮罩和對話框；把手看不到、碰不到、也聚焦不到。
- 截圖：
  - [qc130-02-dialog](qc133-shots/qc130-02-dialog.png)（作品庫的項目設定）
  - [qc130-04-editor-dialog](qc133-shots/qc130-04-editor-dialog.png)（編輯頁）

### 2. 提示在對話框之上且可點（QC-130／QC-124）

- 改狀態後，提示出現；接著打開項目設定對話框，提示仍在最上層。圓角內每一點最上層都是提示。
  - 截圖：[qc130-06-toast-over-dialog](qc133-shots/qc130-06-toast-over-dialog.png)
- 對話框開著時，點提示上的「復原」：
  - 對話框仍開著；
  - 卡片狀態從「待審核」回到「創作中」。
  - 截圖：[qc130-qc133-toast-clicked](qc133-shots/qc130-qc133-toast-clicked.png)

### 3. 選單、popover、拖放排序、大圖預覽的鍵盤與 Esc（QC-124）

| 對象 | 操作 | 結果 | 截圖 |
| --- | --- | --- | --- |
| 卡片右鍵選單 | 打開 | 焦點在「開啟」 | |
| | ↓↓ | 焦點到「重新命名」 | [qc124-1](qc133-shots/qc124-1-menu-keyboard.png) |
| | Esc | 選單關閉，焦點回到卡片 | |
| 篩選 popover | 聚焦按鈕後 Enter | 打開，焦點在第一個選項 | [qc124-2](qc133-shots/qc124-2-popover-keyboard.png) |
| | Esc | 關閉，焦點回到「篩選」 | |
| 側欄項目鍵盤拖放 | Space、↓、Esc | 順序不變 | [qc124-3](qc133-shots/qc124-3-dnd-keyboard-lifted.png) |
| | Space、↓、Space | 「秋季,旅行」變成「旅行,秋季」 | [qc124-4](qc133-shots/qc124-4-dnd-keyboard-dropped.png) |
| 大圖預覽 | Space | 打開 walk-3 | |
| | → | 換到 walk-2 | [qc124-5](qc133-shots/qc124-5-lightbox-next.png) |
| | Esc | 關閉，焦點回到 walk-2 的方塊 | |

### 4. 工具提示的延遲與鍵盤聚焦、服務狀態卡片（QC-128）

收起的側欄：

| 項目 | 規格 | 實測 | 截圖 |
| --- | --- | --- | --- |
| 首個提示延遲 | 500 ms | 250 ms 時還沒出現；`pointerenter` 後 506 ms 出現 | [qc128-1](qc133-shots/qc128-1-tip-hover.png) |
| 同組下一個提示 | 立即 | 移到「素材庫」約 5 ms 換字 | [qc128-2](qc133-shots/qc128-2-tip-instant.png) |
| 鍵盤聚焦 | 出現 | Tab／Shift+Tab 回到「全部作品」即出現；按鈕名稱仍是自己的 `aria-label`「全部作品」 | [qc128-3](qc133-shots/qc128-3-tip-focus.png) |

- 在提示一直開著、只換字的情況下，`data-instant` 是 null。是否立即出現以實測時間為準。

服務狀態卡：

| 項目 | 規格 | 實測 | 截圖 |
| --- | --- | --- | --- |
| 懸停打開 | 300 ms | `pointerenter` 後 310 ms | [qc128-4](qc133-shots/qc128-4-service-card-hover.png) |
| 鍵盤聚焦 | 打開 | 打開 | [qc128-5](qc133-shots/qc128-5-service-card-keyboard.png) |
| 服務停止後 | 卡片有按鈕 | 名稱變成「本機服務未回應」；鍵盤聚焦打開後，Tab 進到「重新檢查」 | [qc128-6](qc133-shots/qc128-6-service-down-tab.png) |

- 服務正常時卡片沒有按鈕，所以 Tab 直接往下走到「全部作品」，符合設計。
- `sidebar`、`sidebar-logo-toggle`、`projects-motion` 這三個 spec 在兩次全套 e2e 中都通過。

### 5. 單件刪除直接進回收站並能復原，多件刪除仍先確認（QC-129）

- `library-actions` 第二個測試通過。
- 右鍵刪除單件：
  - 不跳對話框，卡片直接離開；
  - 回收站計數變成 1；
  - 提示寫「已刪除「春季選題」，可在回收站還原」，帶「復原」。
  - 截圖：[qc052-zh-Hant-10-deleted-undo](qc133-shots/qc052-zh-Hant-10-deleted-undo.png)
- 多選後刪除仍先跳確認，且「取消」有焦點（↩ 不會刪）。
  - 截圖：[qc052-zh-Hant-9-delete-confirm](qc133-shots/qc052-zh-Hant-9-delete-confirm.png)
- 「復原」把作品帶回來，由同一測試的斷言驗證。

### 6. AI 改寫直接寫入後能復原（QC-123）

- `ai-image-editor` passed，用假 AI 服務，沒有真實呼叫。
- 潤色直接寫入正文，產生 `ai_accepted` 版本，並在原位標出增刪；狀態列寫「已寫入正文 · 潤色 · 改了…」，帶「復原」。
  - 截圖：[qc070-3-text-written](qc133-shots/qc070-3-text-written.png)
- 擴寫後按「復原」：
  - 正文回到「第二段寫竹林小徑與人潮。」；
  - 最新版本的來源是 `restore`。
  - 截圖：[qc070-qc133-undone](qc133-shots/qc070-qc133-undone.png)

### 7. 頁首固定（QC-122）

- `fixed-page-headers` passed。
- 頁首固定的斷言都通過，涵蓋作品庫、項目頁、素材庫和設定頁。
- 截圖選了作品庫捲到底、項目頁捲動中和窄視窗三張。
- 截圖：
  - [qc122-library-bottom](qc133-shots/qc122-library-bottom.png)
  - [qc122-project-sticky](qc133-shots/qc122-project-sticky.png)
  - [qc122-narrow](qc133-shots/qc122-narrow.png)

## 發現（不阻擋發版，建議另開任務）

1. **`image-post.spec.ts:217` 在動效模式偶發失敗。**
   - 原因：在提示的進場動畫中就量位置。基底也一樣，見上方對照。
   - 建議：讓這一步等動畫結束再量，和 `ui-sdk.spec.ts` 的 `shot()` 一樣用 `document.getAnimations()` 判斷。
   - 本次依規定沒有改測試。
   - 它不在已知不穩定清單（QC-131／agent-live）裡。
2. **`library-actions.spec.ts:55` 的截圖步驟失效。**
   - 這一步只在 `QC052_SHOTS` 有值時才跑。
   - 它還在用 `.ctx-menu .ctx-menu__item[data-sub]`，而 QC-124 已經把選單換成 UI SDK，所以 hover 逾時。
   - 一般全套 e2e 不跑這一步，不影響發版。
   - 建議：改用 `getByRole('menuitem', { name: '改狀態' })`。這是 QC-124 留下的測試欠債。

## 收尾

- 沒有留下伺服器、Electron 或預覽，也沒有占用埠。
- 對照用的 worktree `/Users/feature/code/qiu-creator-qc133base`（detached `cbc1737`）已刪除。
- 臨時 spec 與既有 spec 的臨時修改都已還原，不在提交裡。
- 檢查用的 worktree `/Users/feature/code/qiu-creator-qc133` 留到總監驗收。
