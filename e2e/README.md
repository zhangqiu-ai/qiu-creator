# e2e

Playwright 端到端測試。每條測試都經 `fixtures/desktop.ts` 啟動自己的一套環境：

- 一個 mac-server（埠 0，隨機分配）
- 一個臨時的 `CREATORHUB_HOME`
- 假的 AI 服務與 Gemini
- 一個隱藏的 Electron 視窗：不出現在畫面、不搶焦點、不進 Dock（QC-060、QC-064）

測試之間不共用任何狀態，所以可以平行跑（QC-126）。

## 交付閘門：一條命令

```sh
pnpm gate                          # typecheck、lint、format:check、單元測試、e2e 三條 lane（一般、動效、v2），全部
pnpm gate --skip-e2e               # 不跑 e2e
pnpm gate -- --workers 4           # -- 之後的參數交給 e2e/run.mjs
```

不需要 PATH 裡有 `pnpm`：gate、`e2e/run.mjs` 和根目錄的 `dev`、`typecheck`、`test` 都經過 `scripts/pnpm.mjs`，依序用執行中的 pnpm、PATH 上的 pnpm、node 旁邊或 PATH 上的 corepack；都沒有時會說明怎麼處理，不會直接以 127 結束。

`scripts/gate.mjs` 依序做三件事，某一步失敗也會跑完其餘步驟，最後印出每一步的結果、passed／failed／total、耗時和負載：

1. **不拿鎖，同時跑：** `pnpm typecheck`、`pnpm lint`、`pnpm format:check`（prettier）、e2e 用的 build（只在原始碼變了才 build）。
2. **拿 `qc-fullsuite.lock`**（負載 ≥ 15 時也會等），跑單元測試 `pnpm test`，一次一個套件（QC-018）。
3. **e2e：** `node e2e/run.mjs --no-build`，自己會拿 `qc-e2e.lock`，也會等負載降下來；摘要裡 e2e 的負載是三條 lane 開始時的值。

## 發版閘門：打包版

```sh
pnpm gate --app <路徑>/qiu-creator.app       # 同上，但 e2e 跑在打包好的 App 上
node e2e/run.mjs --app <路徑>/qiu-creator.app   # 只跑 e2e
```

- `--app` 接受 `.app` 或它裡面的執行檔，等同設 `CREATORHUB_E2E_APP`；不會 build。
- 打包版和開發版一樣（QC-161 M7）：預設 v2，「設定 › 關於 › 使用舊版介面」可以切回 v1；沒存過選擇時照 `QC_SHELL` 開始。`run.mjs` 讓一般、動效兩條 lane 用 `QC_SHELL=v1`、v2 lane 用 `QC_SHELL=v2`，打包版也跑這三條。
- 所以打包版也會讀 `QC_SHELL`：沒存過選擇時，設了這個環境變數就從指定的外殼開始。使用者不會設它，但這是另一個切換外殼的方法，排查時要記得。
- 直接跑 Playwright 沒有設 `QC_SHELL` 時，fixture 讓 App 從 v1 開始（`e2e/fixtures/desktop.ts`）；v1 spec 要切到 v2 用 `switchToV2()`。

## e2e：三條 lane 同時跑

```sh
pnpm test:e2e                                        # 一般、QC_E2E_MOTION=on（都是 v2）、v1 退路三條 lane
node e2e/run.mjs --mode both                         # 只跑一般與動效兩條
node e2e/run.mjs --mode motion                       # 只跑一條：normal、motion 或 v1
node e2e/run.mjs --workers 2 -- e2e/specs/sidebar.spec.ts   # -- 之後的參數原樣交給 Playwright
node e2e/run.mjs --rebuild                           # 強制重新 build
```

`e2e/run.mjs` 做這幾件事：

1. **只在需要時 build。**
   - 把 `apps/mac`、`packages/`、`pnpm-lock.yaml`、根目錄 `package.json` 裡被 git 追蹤或新加的檔案（不含 `test/`）算成一個雜湊，存在 `tmp/e2e-build.hash`。
   - 雜湊沒變、產物也還在，就跳過 `@qiu-creator/mac` 的 build。
   - e2e 的 build 設 `QC_E2E_UI_SDK_DEV=on`（`apps/mac/vite.config.ts`）：只把 `@ui-sdk` 套件自己的 `#dev`、`#name-check` 換成 development 版本，`[ui-sdk]` 警告才會印出來，e2e 才能據此判失敗。打包版不設，照舊是 stub。
   - `--no-build` 直接用現有產物；設了 `CREATORHUB_E2E_APP` 時測的是打包好的 App，完全不 build。
2. **拿 `qc-e2e.lock`**（規則見下方〈鎖〉）。
3. **每條 lane 各開一個 Playwright 行程，同時跑。**
   - 很多 spec 在載入時就讀 `QC_E2E_MOTION`，所以一個行程只能是一種模式。
   - worker 依上次各模式花的時間分配（`tmp/e2e-times.json`），讓兩邊差不多同時結束。只有每條 lane 都跑、都通過的完整執行才記時間；沒有記錄時用 1 比 2 比 1（一般、動效、v1）。v1 lane 在一般 lane 跑完後接著用同一批 worker，不另外搶 worker。
   - 每條 lane 用 `QC_SHELL` 指定外殼：一般與動效是 v2，v1 退路 lane 是 v1。
   - 輸出分開放：一般 `tmp/playwright/`，動效 `tmp/playwright-motion/`，v1 `tmp/playwright-v1/`；JSON 報告在 `tmp/e2e-run/`。
   - 結尾印出每種模式的 passed／failed／flaky／skipped／total、耗時、worker 數，以及失敗的測試。

每條 lane 都通過才算通過。

## 外殼與 v1 退路 lane（QC-161 M7）

- v2 是預設介面，所以一般與動效兩條 lane 都用 `QC_SHELL=v2` 跑全套。
- 第三條是 v1 退路 lane：一般模式加 `QC_SHELL=v1`，驗「設定 › 關於 › 使用舊版介面」打開後的 v1。打包版也跑這三條。
- `e2e/v1-lane.json` 列出例外，每項寫明原因（`e2e/v1-lane.ts`）：
  - `v2Only`：驗 v2 本身的測試（自己切到 v2，或 v1／v2 成對的 v2 那支），v1 lane 不跑。
  - `v1Only`：v1／v2 成對的 v1 那支，或必須從 v1 起步的測試，一般與動效兩條不跑，只在 v1 lane 跑。
  - `known`：v1 退路已知不支援的測試，v1 lane 不跑。原則上是 0，加項目要總監同意。
- 名單外的測試在任何一條 lane 失敗，閘門就是紅的。項目用 spec 檔名加 Playwright 報告裡的測試標題；`"*"` 表示整個檔案。
- 同一支 spec 兩種外殼都要能跑：切頁面用 `e2e/fixtures/nav.ts` 的 `goTo()`，開右側面板用 `e2e/fixtures/side.ts` 的 `showSideTab()`，兩者都看當下的外殼；其他分開的地方讀 `QC_SHELL`。
- `shell-switch.spec.ts` 從各 lane 的外殼起步，用「使用舊版介面」切到另一個再切回來。

直接執行 `npx playwright test --config=e2e/playwright.config.ts` 仍然可以用，預設 1 個 worker，也可以用 `QC_E2E_WORKERS` 指定。這樣不會拿鎖，也不帶 lane 的例外清單，而且沒設 `QC_SHELL=v2` 時從 v1 起步，所以交付閘門一律用 `pnpm gate` 或 `pnpm test:e2e`。

## 版面矩陣

`layout-matrix.spec.ts`（v1）和 `layout-matrix-v2.spec.ts`（v2）都拆成每種語言 6 條測試：作品庫、工具、設定三組頁面，加上三種編輯頁各一條。這樣矩陣可以分散到各個 worker。每組照原本的順序走它的頁面，檢查的頁面、尺寸、變體和語言都和拆開前一樣。

- `QC_SHELL=v2` 會跳過 v1 矩陣；`QC_SHELL=v1` 會跳過 v2 矩陣。
- 預設執行時兩個矩陣都會跑。

## 平行數怎麼選

- **預設 worker 數：** 兩種模式合計是核心數的 60%，介於 2 到 6。10 核的 Mac 是 6 個（一般模式 2 個、motion 模式 4 個）。
- **調整方式：** 用 `--workers N` 或 `QC_E2E_WORKERS=N`。
- **成本：** 每個 worker 是一個 Electron（main、renderer、GPU）加上服務，忙的時候大約吃掉一個核心。

完整數據見 `docs/evidence/qc126-e2e-speed.md`。

## 鎖

照 role-sessions.md〈共用資源鎖〉的規則：

- `mkdir` 成功才算拿到鎖，並寫入 `owner`，內容是 `QC_SESSION` 或 `gate`、任務、時間和 pid。
- 拿不到就等，同時印出持有者；1 分鐘負載 ≥ 15 時也會等（可用 `QC_E2E_MAX_LOAD` 調整）。
- 只刪自己的鎖：跑完、出錯或被中斷時，核對 `owner` 還是自己才刪。別人的鎖就算看起來失效也不動。
- 程式在 `scripts/lock.mjs`。

## 模式與截圖

- `QC_E2E_MOTION=on`：開動效跑（App 的預設就是開動效，QC-073）。只在這個模式才有意義的測試，一般模式下會標成 skipped，反過來也一樣。
- `QC_E2E_VIDEO=<目錄>`：以正常速度錄下動效（QC-065）。
- 各 spec 的 `QC0xx_SHOTS=<目錄>`：另外存一份驗收用截圖。

## 規則

- 新的 spec 一律用 `desktop` fixture，不要自己 launch Electron，也不要讓視窗出現在畫面上。
- 不准刪測試、跳過測試、放寬斷言、加長逾時或加重試來讓測試變綠。
- 等待用真實條件，例如 `expect(...)`、`expect.poll`。`waitForTimeout` 只能用在兩種地方：要證明某件事在一段時間內**不會**發生，或是幫錄影控制節奏。
