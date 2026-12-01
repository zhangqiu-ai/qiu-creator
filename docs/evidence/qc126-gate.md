# QC-126 交付閘門提速：`pnpm gate`

測試專員，2026-12-01。分支 `test/qc126-e2e-gate`。

## Plan

1. 把交付要跑的所有東西收成一個命令 `pnpm gate`：型別、lint、單元、e2e 兩種模式。
2. e2e 的一般模式和動效模式同時跑，各自是一個 Playwright 程序（很多 spec 在載入時讀 `QC_E2E_MOTION`，同一個程序不能混兩種模式）。
3. 每個 worker 都已經有自己的臨時 HOME、埠 0、自己的 profile（desktop fixture），所以直接開 `fullyParallel`。
4. 版面矩陣拆成小測試，讓多個 worker 分著跑。
5. v1 與 v2 矩陣都放進同一次全套：v2 矩陣用偏好檔冷啟動 v2，不再需要另跑 `QC_SHELL=v2`。
6. 建置沒變就不重建（雜湊戳記）。
7. 鎖拆細：單元測試持 `qc-fullsuite`，e2e 持 `qc-e2e`；兩者都等負載低於 15 才開始。
8. 不再另跑開發模式建置：`desktop.ts` 的 React commit 計數器在正式建置裡就會抓到渲染迴圈。
9. 單元測試逐套件跑完，不在第一個失敗處停下，最後合計 passed／failed／total。
10. 打包版：v2 測試以明確條件略過，發版用 `pnpm gate --app <路徑>`。

## 新的一鍵閘門

```sh
pnpm gate                       # 交付閘門
pnpm gate --app <path>/qiu-creator.app   # 發版閘門：e2e 跑打包版
pnpm gate --skip-e2e            # 只跑型別、lint、單元
pnpm gate -- --workers 4        # 參數交給 e2e/run.mjs
```

順序：

1. 同時跑 `pnpm typecheck`、`pnpm lint`（根目錄 `eslint .`，含 `e2e/`），以及 e2e 建置（`node e2e/run.mjs --build-only`）。建置的輸入沒變就跳過。這一步不持鎖。
2. 取 `qc-fullsuite.lock`，等負載低於 15。單元測試一次一個套件（QC-018），每個套件都跑完，最後合計。
3. `node e2e/run.mjs --no-build`：取 `qc-e2e.lock`，兩種模式同時跑。worker 依上一次各模式花的 worker 秒數分配，預設共 6 個（核心數的 60%），目前是一般 2、動效 4。
4. 放鎖，列出每一步的秒數、負載和數字。任何一步失敗，結束碼就是 1，但其他步照樣跑完，一次報齊。

只想跑 e2e：`pnpm test:e2e`（同 `node e2e/run.mjs`，`--mode normal|motion`、`-- <playwright 參數>`）。說明在 [e2e/README.md](../../e2e/README.md)。

## 前後對照

### 舊流程（取自交付記錄，不另佔鎖重跑）

| 步驟 | 記錄的時間 | 負載 | 出處 |
| --- | --- | --- | --- |
| v1 全套 e2e，一般 | 10.1–12.0 分 | 3.6–9 | m2-2 11.4（e2e 期間 8–9）、m2-3 10.1（4.2–5.0）、QC-165 10.6（開始 3.9–7.6）、qc161-v2-layout 11.3（13.8 → 4.4）、後端第二批 12.0（約 6.5–8，總監轉述） |
| v1 全套 e2e，動效 | 18.2–20.7 分 | 同上 | m2-2 18.2、m2-3 18.2、QC-165 18.8、qc161-v2-layout 19.2、後端第二批 20.7 |
| `QC_SHELL=v2` 版面矩陣，一般 | 2.4 分 | 3.6 → 4.0 | qc161-v2-layout（修正後，8 個測試） |
| `QC_SHELL=v2` 版面矩陣，動效 | 8.5 分 | 4.0 → 3.7 | 同上 |
| 開發模式建置，v2 矩陣與 v1 幾支 | 沒有記錄時間 | — | render-loop、M2-4 |
| 單元測試 | 約 0.7–1 分 | — | 今天的閘門實測（43 s） |
| typecheck、lint | 約 1 分 | — | 同上（各 15–24 s、32–50 s） |

舊流程一個接一個跑，合計約 **41–46 分**，還不含開發模式建置那一輪。M2-4 和 render-loop 的記錄只有數字、沒有時間；qc161-v2-layout 的 v2 矩陣是在 M2-4 加上三種編輯器之前量的，現在只會更久，所以這是偏保守的基準。

### 新閘門 `pnpm gate`

| 輪次 | 開始 | typecheck | lint | 單元 | e2e（兩模式同時） | 閘門本身 | 負載（e2e 開始 → 結束） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 09:36 | 24 s | 50 s | 45 s（1 個不穩定失敗，見下） | 861 s | 955 s（15.9 分） | 10.0 → 7.8 |
| 2 | 10:26 | 17 s | 40 s | 43 s | 801 s | 約 15 分（另外等鎖約 34 分） | 13.2 → 8.8 |
| 3 | 12:37 | 15 s | 32 s | 37 s | 783 s | 852 s（14.2 分） | 8.6 → 7.6 |
| 4 | 13:02 | 15 s | 31 s | 35 s | 816 s | 882 s（14.7 分） | 9.0 → 8.5 |
| 5（合併 main 542f810 後） | 13:19 | 17 s | 34 s | 38 s | 846 s | 918 s（15.3 分） | 7.7 → 8.0 |

e2e 兩個模式各自的時間：

| 輪次 | 一般（2 worker） | 動效（4 worker） |
| --- | --- | --- |
| 1 | 831 s | 755 s |
| 2 | 801 s | 736 s |
| 3 | 783 s | 719 s |
| 4 | 816 s | 749 s |
| 5 | 845 s | 763 s |

結論：**交付閘門從約 41–46 分（加開發模式建置）降到約 14–16 分**，而且這 14–16 分已經含 v1、v2 兩套 shell 的版面矩陣。

## 穩定性：連跑輪次

| 輪次 | 單元 | e2e 一般 | e2e 動效 |
| --- | --- | --- | --- |
| 1 | 1724 passed／1 failed／1725 total | 170 passed／0 failed／10 skipped／180 total | 171 passed／0 failed／9 skipped／180 total |
| 2 | 1786 passed／0 failed／1786 total，12 個套件 | 170／0／10／180 | 170 passed／**1 failed**／9 skipped／180 total |
| 3 | 1786／0／1786，12 個套件 | 170／0／10／180 | 171／0／9／180 |
| 4 | 1786／0／1786，12 個套件 | 170／0／10／180 | 171／0／9／180 |
| 5 | 1818／0／1818，12 個套件 | 176／0／10／186 | 177／0／9／186 |

- 第 5 輪是合併 M3（main 542f810）之後跑的，M3 加了測試，所以 total 變成 186、單元 1818。
- 第 1 輪是在 main 往前走之前的分支上跑；單元總數因此較少（1725）。失敗的是 publish-data.test.ts，已由 QC-166 修好，總監另開條目。
- 每輪之間放鎖 5 分鐘，讓別的會話插隊。第 2 輪等了 QC-166 的全套約 34 分，鎖一空、負載一降就開始。
- 第 2 輪動效模式的失敗：`selection-toolbar.spec.ts:167`「打開 Prompt 或語氣，工具列不移動…（QC-140）」。在 `selectAt` 一開頭按 Escape 後，`.ftb` 5 秒內沒有消失。這支 spec 這次沒動。那輪 e2e 開始時負載 13.2（QC-166 的全套剛結束）。第 3、4 輪都通過。合併 main 之後，這支單獨在兩種模式各跑 3 次（`--repeat-each 3`，不是重試），全部通過（load 5.5 → 8.7）。判斷是高負載下的時序問題，如實列出，沒有改它。
- 沒有放寬斷言、加長逾時、加重試或刪測試。

## 測試數對照

| | 舊 | 新 |
| --- | --- | --- |
| v1 全套（預設 v1） | 154 個測試（8b95bfe） | — |
| `QC_SHELL=v2` 執行 | 12 個測試 | 不再需要 |
| 新的單一全套 | — | 178 個（8b95bfe 上），隨 main 前進到 180 |
| v1 版面矩陣 | 6 個大測試 | 18 個：頁面分 3 組 × 3 種語言，3 種編輯器 × 3 種語言 |
| v2 版面矩陣 | 6 個大測試，只在 `QC_SHELL=v2` 跑 | 18 個，同樣的拆法，偏好檔冷啟動 v2 |

- 矩陣檢查的頁面、語言、寬度、斷言都沒有變，只是從「一個語言一個測試」拆成「一組頁面一個測試」，所以數字變多。
- 兩個模式的 total 都是 180；skipped 不同（一般 10、動效 9），是只在其中一種模式跑的測試，和改動前一樣。
- 涵蓋相同：舊流程跑的每一個 spec、每一組檢查，新閘門都跑；v2 矩陣從另一次執行搬進全套。

## 開發模式建置那一步為什麼可以拿掉

render-loop 那批在 `e2e/fixtures/desktop.ts` 加了 React commit 計數器：每個 App 實例自己計數，一秒內 commit 太多就讓測試失敗。這在正式建置上就會觸發，所以抓渲染迴圈不必再靠開發模式建置的警告。計數器是每個 App 實例一份，並行跑也不會互相干擾。

## 打包版（發版用）

- `pnpm gate --app <path>/qiu-creator.app`：同樣的步驟，e2e 跑那個打包版，不做 e2e 建置。
- 打包版永遠是 shell v1、不能切換（`apps/mac/src/main/shell.ts`）。所以：
  - v2 專屬的 spec 在檔案開頭 `test.skip(PACKAGED, V2_NOT_PACKAGED)`；
  - 切 v2 一律用 `switchToV2(page)`，它在打包版上略過那個測試；
  - shell-switch、shell-v2-from-v1 在打包版上改驗「要求切到 v2 會被拒絕，留在 v1」，v1 的步驟照跑。
- 這次另外把 editor-blank 的 v2 測試改用 `switchToV2`（前端回報它還直接呼叫 `setShell`，打包版上會失敗）。
- 打包版的實跑：`NOT_VERIFIED`。依規則，打包產物由發版會話執行驗證，我不執行。

## 驗證

- 本分支的 7 支 v2 相關 spec 在開發版兩種模式各 7／7（a5b03ed，已合併）。
- editor-blank、tab-restore 改用 `switchToV2` 後：兩種模式各跑 3 次，加上 selection-toolbar:167，共 15／15（兩種模式）。
- `pnpm typecheck`、`pnpm lint`：每輪閘門都 passed（見上表）。
- e2e 建置雜湊涵蓋 `apps/mac`、`packages`、`pnpm-lock.yaml`、`package.json`；e2e 的服務直接從 `services/mac-server` 原始碼啟動，不經建置，所以不在雜湊裡。
- 打包版：`NOT_VERIFIED`（發版會話執行）。

## 範圍外發現

- QC-166：publish-data.test.ts 高負載下不穩定（已修並合併）。
- `selection-toolbar.spec.ts:167` 動效模式在高負載下失敗一次，見上。

## 收尾

- 每輪結束都放鎖；目前沒有留下任何鎖。
- 舊的 worktree `qiu-creator-qc126` 和基準用 worktree 已刪。舊分支 `test/qc126-e2e-speed`（fae0b58，被這個分支取代，沒合併）留著，由總監決定刪不刪；臨時執行目錄 `/private/tmp/claude-501/qc126-runs` 在總監驗收後刪。
- 沒有啟動任何伺服器、Electron 或預覽留在背景。

## 給 AGENTS.md「驗證與交付」的修改草稿（總監改）

把第一點換成下面三點，其餘不變：

```markdown
- 交付前在 worktree 根目錄跑 `pnpm gate`（QC-126），附上它最後的摘要：typecheck、lint、單元測試（每個套件都跑完，合計 passed／failed／total）、e2e 一般與 `QC_E2E_MOTION=on` 兩種模式（兩種模式同時跑，各報 passed／failed／skipped／total），以及每一步的秒數和負載。
  - 一般和動效兩個模式的 total 必須相同；兩種模式都要 0 failed。v1、v2 的版面矩陣都在這次全套裡，不再另跑 `QC_SHELL=v2`，也不再另跑開發模式建置（React commit 計數器在正式建置上就會抓渲染迴圈）。
  - 閘門自己取 `qc-fullsuite.lock`（單元）和 `qc-e2e.lock`（e2e），負載 ≥ 15 時會等；不要另外手動持鎖重跑同樣的東西。只想重跑 e2e 用 `pnpm test:e2e`（可加 `--mode normal|motion`、`-- <spec>`）。
  - 只跑受影響套件或部分 spec 時，要寫清範圍，不能當作閘門結果。
- `pnpm lint` 是根目錄 `eslint .`，涵蓋 `e2e/`。`pnpm -r lint` 不含 `e2e/`，不能代替（QC-066）。不准放寬斷言、加長逾時或加重試來讓測試變綠。機器負載很高時（開始時 ≥ 15）的結果不算數，記下負載並在負載降低後重跑。
- 發版：「項目發版」會話對打包好的 App 跑 `pnpm gate --app <路徑>/qiu-creator.app`。e2e 改跑那個打包版（打包版永遠是 shell v1，v2 測試以 `PACKAGED` 條件略過）。新的 v2 spec 一律用 `switchToV2()` 切換，或在檔案開頭 `test.skip(PACKAGED, V2_NOT_PACKAGED)`。
```

### `pnpm gate --app` 說明（給發版會話）

1. 先照發版流程打包出 `qiu-creator.app`。
2. 在 worktree 根目錄執行 `pnpm gate --app <絕對路徑>/qiu-creator.app`。
   - typecheck、lint、單元測試和交付閘門相同；e2e 不建置開發版，直接用 `CREATORHUB_E2E_APP` 指向的打包版，兩種模式同時跑。
   - 每個測試仍然用自己的臨時 `CREATORHUB_HOME`、埠 0、隱藏視窗，不會碰 `~/CreatorHub`。
3. 預期的 skipped 比開發版多：所有 v2 測試在打包版都略過，原因寫著「the packaged app is always shell v1 (QC-161)」。shell-switch、shell-v2-from-v1 改驗「切到 v2 會被拒絕」。
4. 交付附上摘要那幾行；任何 failed 都要回報，不能因為是打包版就略過。
