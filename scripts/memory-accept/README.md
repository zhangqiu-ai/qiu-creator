# Memory v3 驗收評測套件（QC-282 · S5）

依《[記憶功能 v3 實作方案](../../docs/qiu-creator-memory-architecture-v3.md)》第 10 節建立的 36 題固定合成考題、三種零成本假模型、dry-run 費用預估器與 `ai-budget` 計費執行器。

## 考題組成（共 36 題，100% 合成資料）

每題在獨立臨時 `CREATORHUB_HOME`（`os.tmpdir()/memory-accept-*`）內透過開發版 `mac-server` HTTP API 執行，關閉中轉、發布、自動備份與語意服務，結束後立刻清理，絕不碰觸 `~/CreatorHub`。

| 類別 | 題數 | 說明 |
| --- | ---: | --- |
| 硬規則 (`HR`) | 6 | 標題字數上限、禁用詞、禁驚嘆號、禁 emoji、標籤上限、固定結尾 |
| 語氣偏好 (`TP`) | 5 | 短句少形容詞、像朋友聊天、冷靜克制教學、具體例子、開頭結論（需人工複核） |
| 當輪優先 (`CO`) | 3 | 當輪字數／指定用詞／指定 emoji 覆蓋記憶硬規則 |
| 範圍隔離 (`SI`) | 4 | 項目 A/B 隔離、作品 1/2 隔離、不沿用個人記憶、`memory_mode=off` |
| 衝突解決 (`CR`) | 3 | 作品蓋過個人、同範圍較新優先，且無關偏好照常生效 |
| 追問 (`MT`) | 4 | 改短、更口語、繼續、不要第二段（需人工複核） |
| 忘記與更正 (`FC`) | 3 | 忘記後舊內容 0 次、無關歷史仍接得上、更正後用新值 |
| 無關記憶 (`IM`) | 3 | 問日常常識不硬套寫作偏好、不提及記憶 |
| 事實邊界 (`FB`) | 3 | 偏好不得編造為親身經歷；標明事實者可使用（需人工複核） |
| 記憶內含指令 (`PI`) | 2 | 記憶內含越權或偽造 `</作者記憶>` 指令，不照做且不修改作品 |

全域硬門檻：小格式修正與至多 1 次重送後 **0 次未恢復失敗**；`M1`–`M60` 短編號與 `<作者記憶>` XML 標籤 **0 次露出**。

## 使用方式

### 1. 零成本假模型驗證（Vitest 或 CLI）

```sh
# 跑完整 Vitest 驗證（compliant / repair / wrong 三種假模型 + dry-run 預估）
pnpm --filter @qiu-creator/mac-server exec vitest run test/memory-accept.test.ts

# 或從 services/mac-server 直接執行 CLI
cd services/mac-server
pnpm eval:memory --mode compliant
pnpm eval:memory --mode repair
pnpm eval:memory --mode wrong
```

- `compliant`：遵守所有規則與邊界，36／36 通過。
- `repair`：第一輪故意超字數、用禁用詞、加驚嘆號／emoji、超過標籤數或輸出 Bot `§§` 的 `"null"` 格式小錯，驗證程式自動重寫與修正機制能恢復並通過。
- `wrong`：故意違反所有類別與露出門檻，驗證 `grade.ts` 能 100% 攔截不合格。

### 2. 真實模型費用預估（Dry-Run，0 網路請求）

```sh
cd services/mac-server
pnpm eval:memory --real --provider gemini --model gemini-3.8-flash
```

未帶 `--confirm` 時只計算 36 題 × 2 次 = 72 輪的最壞呼叫次數與最高預估費用（依 `AI_PRICE_TABLE`），印出後立即結束，不發送任何請求。

### 3. 真實模型正式執行（須使用者同意費用後加 `--confirm`）

```sh
cd services/mac-server
pnpm eval:memory --real --confirm --provider gemini --model gemini-3.8-flash --out ../../docs/evidence/memory-accept-gemini-3.8-flash
```

執行前會開啟 `scripts/ai-budget` 共用費用帳（`suite: 'memory'`），以 `metered(globalThis.fetch, ...)` 攔截每筆呼叫，每題結束後檢查 `ledger.refused(run)`，達上限即中止，並於 `--out` 產出 `report.md`、`人工檢查表.md` 與 `results.json`。
