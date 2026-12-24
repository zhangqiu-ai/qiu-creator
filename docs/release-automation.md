# GitHub Actions 發佈與本機更新工作流指南

本文件說明如何透過 GitHub Actions 手動觸發（`workflow_dispatch`），驅動你常開的本機 macOS **Self-Hosted Runner** 完成：

1. **iOS / iPadOS TestFlight 內部發佈**（`.github/workflows/release-testflight.yml`）
2. **本機 Mac 服務與 Electron App 更新／回滾**（`.github/workflows/update-local-mac.yml`）

雲端任務完成、提交並合併後，維護者或獲授權的雲端代理即可透過 `gh workflow run` 一鍵驅動本機 Mac 拉碼、驗證並發版，同時即時追蹤執行日誌。

> **安全與授權邊界**：所有發版與本機更新動作皆採手動觸發，不隨 `push` 自動執行（符合 [`AGENTS.md`](../AGENTS.md) 發版邊界）；Apple 簽名憑證、`asc` 認證與本機服務權杖只存在本機 macOS 鑰匙圈或 `~/CreatorHub/data/api-token`，不寫入 Git、工作流檔案或日誌。

---

## 一次性本機 Mac 設定

### 1. 建立 GitHub Environments

前往倉庫 `Settings → Environments`，建立以下兩個環境（建議開啟 *Required reviewers* 人工審批保護）：

- `testflight-internal`（供 TestFlight 發版使用）
- `local-mac-release`（供本機 Mac 服務／App 更新使用）

### 2. 在常開的 Mac 上註冊 Self-Hosted Runner

前往倉庫 `Settings → Actions → Runners → New self-hosted runner`，選擇 **macOS (ARM64)**：

1. 建立獨立資料夾（若同一台 Mac 上已替其他專案如 `siyue` 跑了 Runner，請用不同目錄，例如 `~/actions-runner-qiu-creator`）。
2. 在設定標籤（labels）時加上 **`qiu-creator-release`**，使 Runner 具備標籤：`self-hosted,macOS,qiu-creator-release`。
3. 確認執行 Runner 的 macOS 帳號工具鏈齊備：
   - `Node >= 24`（符合 `.nvmrc`）與 `corepack`
   - `Xcode`（`/Applications/Xcode.app`）與 `xcrun swiftc`（建置 `qc-ocr` 用）
   - `CocoaPods`（`pod`）
   - `asc` CLI（已完成 App Store Connect 認證）
4. 以登入使用者的 `launchd` Agent（`./svc.sh install && ./svc.sh start`）常駐運行 Runner，確保背景可存取 macOS 登入鑰匙圈與 `launchctl` 使用者網域（`gui/$(id -u)`）。

---

## 1. iOS / iPadOS TestFlight 內部發佈（`.github/workflows/release-testflight.yml`）

直接複用倉庫現有的 [`deploy/mobile-testflight.sh`](../deploy/mobile-testflight.sh)（App ID `6844042066`、Team ID `9465MM7HUA`）。

### 步驟 A：先跑 Dry Run 驗證工具鏈、ASC 認證與行動端檢查

```bash
gh workflow run release-testflight.yml -R zhangqiu-ai/qiu-creator \
  --ref main \
  -f test_notes="內部驗證建置" \
  -f dry_run=true \
  -f sync_build_number=false
```

Dry Run 會檢查 Runner 工具鏈、向 App Store Connect 查詢下一個可用 build number，並跑 `@qiu-creator/mobile` 的 `typecheck` 與單元測試，不會歸檔或上傳。

### 步驟 B：正式打包並上傳 TestFlight

```bash
gh workflow run release-testflight.yml -R zhangqiu-ai/qiu-creator \
  --ref main \
  -f test_notes="本次更新摘要（顯示於 TestFlight What to Test）" \
  -f dry_run=false \
  -f sync_build_number=true
```

可選參數：

- `-f group="<group_id 或群組名稱>"`：自動分發至指定 TestFlight 測試群組（留空則只上傳，測試說明會略過）。
- `-f locale="zh-Hans"`：測試說明語系（預設 `zh-Hans`）。
- `-f build_number="42"`：手動指定 `CFBundleVersion`（留空則自動使用 `asc builds next-build-number` 的結果）。
- `-f sync_build_number=true`：上傳完成後自動將新的 `buildNumber` 寫回 `apps/mobile/app.json` 並推送到該分支。

### 本機 asc 工作流（`apps/mobile/.asc/workflow.json` 的 `testflight_internal`）

這是手動發版的另一條路；上面的 GitHub workflow 走的是 `deploy/mobile-testflight.sh`。

- build 號：`resolve_next_build` 向 App Store Connect 取下一號，`prebuild` 以環境變數 `QC_IOS_BUILD_NUMBER` 傳給 [`apps/mobile/app.config.ts`](../apps/mobile/app.config.ts)，覆寫 `app.json` 的 `ios.buildNumber`。原因：Expo prebuild 會把 `buildNumber` 當字面值寫進 `Info.plist` 的 `CFBundleVersion`，封存時的 `CURRENT_PROJECT_VERSION` 覆寫不會生效（2026-12-14 實際被 Apple 以「bundle version must be higher」拒收）。
- `verify_archive`：封存完、匯出前核對封存內 `CFBundleVersion` 等於預期，不一致即失敗，不會往下上傳。
- `prebuild` 帶 `LANG`／`LC_ALL=en_US.UTF-8`，否則 `pod install` 的 Ruby 會因編碼出錯。

---

## 2. 本機 Mac 服務與 App 自動更新（`.github/workflows/update-local-mac.yml`）

直接複用 [`deploy/qc.sh`](../deploy/qc.sh)（詳見 [`deploy/launchd/README.md`](../deploy/launchd/README.md)）：升級前會自動呼叫 `POST /api/v1/backups` 備份 SQLite、原子切換服務與 `/Applications/qiu-creator.app`、重載 `launchd`，並在 `/health` 失敗時自動回滾。

### 步驟 A：先跑 Dry Run（建置 + 煙霧測試 + 檢視升級計畫，不動本機服務）

```bash
gh workflow run update-local-mac.yml -R zhangqiu-ai/qiu-creator \
  --ref main \
  -f action=upgrade \
  -f run_gate=true \
  -f dry_run=true
```

### 步驟 B：正式升級本機 Mac 服務與 App

```bash
gh workflow run update-local-mac.yml -R zhangqiu-ai/qiu-creator \
  --ref main \
  -f action=upgrade \
  -f run_gate=true \
  -f dry_run=false
```

### 緊急回滾至上一版

```bash
gh workflow run update-local-mac.yml -R zhangqiu-ai/qiu-creator \
  --ref main \
  -f action=rollback \
  -f run_gate=false \
  -f dry_run=false
```

---

## 3. 在雲端追蹤執行狀態與日誌

```bash
gh run list -R zhangqiu-ai/qiu-creator --workflow release-testflight.yml --limit 5
gh run list -R zhangqiu-ai/qiu-creator --workflow update-local-mac.yml --limit 5
gh run view <run-id> -R zhangqiu-ai/qiu-creator --log-failed
```
