# QC-033 真實安裝 證據

日期 2026-11-19。使用者同意本機真實安裝（總監轉述原話「Approve install」）。範圍只有安裝；重開機、`kill -9`、備份還原演練由 qc-test 接手。

## 建置

- 乾淨 worktree，origin/main `733350c`，`git status` 為空；`pnpm install --frozen-lockfile`。
- 服務建置 `services/mac-server/dist`：220 MB，`build-info.json` 的 commit 為 `733350cc28d680d1549e648629c8ae109aa9db19`（**不帶 `-dirty`**），built_at `2026-11-19T13:08:04.938Z`。
- `qiu-creator.app`：261 MB，ad-hoc 簽名，`codesign --verify --deep --strict` 通過。
- 注意：第一次在這個 worktree 跑 `pnpm package` 時，electron-builder 卡了 6 分鐘以上沒有輸出（無子行程），砍掉後單獨重跑 `electron-builder` 約 20 秒完成。原因未查；詳細日誌顯示它在簽名前會用 `security` 列出鑰匙圈裡的簽章身分（本次設定是 ad-hoc，不使用它們）。列為觀察，沒有修。

## 乾跑與安裝

`deploy/qc.sh install`（乾跑）輸出四個步驟：複製服務到 `~/Library/Application Support/qiu-creator/server`、複製 .app 到 `/Applications/qiu-creator.app`、寫入 `~/Library/LaunchAgents/com.qiu-creator.mac-server.plist`、`launchctl bootstrap`；最後 `dry run finished; nothing was changed`。

`deploy/qc.sh install --yes` 輸出：

```
copy service 0.1.0 (733350cc28d680d1549e648629c8ae109aa9db19) -> …/server
copy app -> /Applications/qiu-creator.app
write …/LaunchAgents/com.qiu-creator.mac-server.plist
launchctl bootstrap
installed 0.1.0; /health ok
```

exit 0。安裝前檢查（埠 7420 空、無 plist、無 /Applications/qiu-creator.app、`~/CreatorHub` 不存在）都通過。

## 驗證

| 項目 | 結果 |
| --- | --- |
| `launchctl print gui/501/com.qiu-creator.mac-server` | `state = running`，`runs = 1`，`last exit code = (never exited)`，`properties = keepalive \| runatload`，program 是安裝資料夾裡的 `bin/node` |
| `/health` | `{"status":"ok","version":"0.1.0","commit":"733350cc28d680d1549e648629c8ae109aa9db19","built_at":"2026-11-19T13:08:04.938Z"}`，與建置一致 |
| plist | `plutil -lint` OK |
| 日誌 | `~/Library/Logs/qiu-creator/mac-server.log`（0600，JSON 行）有內容，`mac-server.err.log` 為 0 位元組 |
| `~/CreatorHub` | 服務第一次啟動自建 `cache/`、`data/`、`library/`；`data/api-token` 權限 0600（內容沒有讀出） |
| `/Applications/qiu-creator.app` | `codesign` 驗證通過；以 `open` 開啟後行程在執行 |
| App 連上服務 | 開啟後服務日誌出現 App 的請求：`/api/v1/events`、`/mounts`、`/works`、`/jobs` 等，全部 200（`/api/v1/*` 需要權杖，所以是帶權杖的真實連線） |

## 後續活動（不是本會話做的）

安裝與開啟 App 之後，服務日誌還出現我沒有發出的請求：建立作品（201）、上傳素材（201）、草稿（201）、`/ai/*`、`/backups`、`/tokens` 的讀取。推測是使用者或 qc-test 在使用 App。本會話沒有碰 `~/CreatorHub` 內容，也沒有發 AI 請求；這些資料不要當成乾淨安裝狀態。

## NOT_VERIFIED

- **截圖**：`screencapture` 回 `could not create image from display`（沒有螢幕錄製權限），computer-use 授權沒有取得；改以服務日誌證明 App 連線。沒有 App 視窗截圖。
- 以 App 介面確認「服務未運行」提示在服務停止時的行為、開機自啟、崩潰重啟、合蓋：留給 qc-test／QC-033。
- Gatekeeper 對網路下載複本的行為。

## 收尾

- 臨時 worktree 與建置產物已刪；服務保持由 launchd 執行，沒有卸載。
- App 視窗：**沒有關閉**。開啟後有人在使用它（見上），關閉可能丟失未存的編輯；請總監或使用者決定。

## 升級到 e8aefb1（2026-11-19）：失敗，已自動回滾

使用者要求升級（總監轉述原話「Upgrade now」）。新版含 QC-035 與資料庫遷移 0012。

- 建置：乾淨 worktree，e8aefb1，`git status` 為空；服務 commit `e8aefb182bbcd1cb814a48070ebe4b5fc1d2e202`（不帶 `-dirty`），built_at `2026-11-19T14:04:28.724Z`；.app ad-hoc 簽名驗證通過。
- 乾跑 `deploy/qc.sh upgrade`：備份 → 暫存 → 停服務換位 → `bootstrap`，`nothing was changed`。
- `deploy/qc.sh upgrade --yes` 輸出：

```
backup 20261119T140521518Z-manual ok
stage new service and app
stop service and swap in the new build
launchctl bootstrap
upgrade failed: launchctl bootstrap failed: Bootstrap failed: 5: Input/output error
…; rolling back
升級失敗，已回到 0.1.0。升級前備份：20261119T140521518Z-manual。
```

exit 1。依總監指示，失敗並自動回滾後**沒有再試一次**。

### 回滾後狀態（唯讀檢查）

| 項目 | 結果 |
| --- | --- |
| `/health` | 舊版：commit `733350cc28d680d1549e648629c8ae109aa9db19`，built_at `2026-11-19T13:08:04.938Z`，服務可用 |
| launchd | `state = running`（pid 3419），keepalive |
| 安裝資料夾 | `server/` 與（空的）`app.prev/`；`server.prev` 已按設計清掉 |
| 升級前備份 | `20261119T140521518Z-manual`（`~/CreatorHub/backups/` 有 `.json` 與 `.sqlite`），`integrity: ok`（升級才會繼續） |
| 遷移 0012 | **沒有套用**：新版從未啟動；日誌沒有遷移記錄；資料庫仍由舊版使用 |
| 權杖、`~/CreatorHub` 內容 | 沒有讀出、沒有改動 |

### 觀察（未驗證的推測）

`launchctl bootstrap` 回 `5: Input/output error`，發生在 `bootout` 之後立刻 `bootstrap`。macOS 上這常見於服務還在被卸載時搶著重新載入。安裝器 `ops.ts` 的 `bootout` 之後沒有等服務確實消失就 `bootstrap`，也沒有重試；QC-032 的測試用假 launchctl，不會出現這個競態。**這是推測，沒有重現、沒有抓到更多錯誤訊息**（launchctl 提示「用 root 才有更多錯誤資訊」）。若要修，屬於 `packages/installer` 的缺陷，交回總監。

### 提醒

- 使用者的 App 沒有被我關閉或重開；升級已回滾，/Applications 裡是舊版 .app。
- 升級前備份 `20261119T140521518Z-manual` 已存在，不影響任何資料。

### 第二次嘗試（同日，總監確認 7431 的測試實例已結束後）：同樣失敗

- 升級前確認：7431 沒有人在監聽；安裝資料夾下只有 launchd 的 7420 服務（pid 3419）。
- `upgrade --yes`：備份 `20261119T140716697Z-manual` 成功 → `launchctl bootstrap` 再次 `5: Input/output error` → 自動回滾到 0.1.0，exit 1。結果與第一次完全相同，所以**第一次失敗與 7431 的測試實例無關**。依「失敗並回滾就停下」沒有第三次。
- 回滾後：`/health` 回舊版 733350c，launchd running（pid 18346），`server.prev` 不在、`app.prev/` 為空；遷移 0012 沒套用。

### 原因：已由 launchd 日誌證實（第一次嘗試，06:05:21）

`log show` 的 launchd 記錄：

```
06:05:21.784 [gui/501/com.qiu-creator.mac-server [54518]] bootout initiated by: launchctl…
06:05:21.784 signaled service: Terminated: 15 / scheduling cleanup in 5 sec
06:05:21.795 bootout initiated by: launchctl…   ← 失敗後回滾流程的 bootout
06:05:21.795 service already stopped
06:05:21.807 exited due to exit(0), ran for 2051155ms → job state = removed
```

`launchctl bootout` 在送出 SIGTERM 後就回傳；服務要等行程結束（約 20 ms 後，這次 `exit(0)`）才真正從 launchd 移除。`ops.ts` 在 `bootout` 後立刻 `bootstrap`，落在這段空窗，所以回 EIO。第二次嘗試是同一個競態。回滾路徑成功，是因為它在 `bootstrap` 失敗之後才執行，此時服務已移除。

建議修法（交總監決定，屬 `packages/installer`）：`bootout` 後輪詢 `launchctl print gui/<uid>/<label>` 直到回非 0（有上限），再 `bootstrap`；`bootstrap` 遇到 5 時短暫重試。QC-032 的測試用假 launchctl 沒有這段延遲，要補一個「bootout 後 N 次 print 仍存在」的假 launchctl 測試。

## 升級到 bf3aaf8（2026-11-19）：成功

總監轉述使用者「Upgrade now」；QC-036 修好 `bootout` 後的競態（等 launchd 真的移除服務才 `bootstrap`）後重跑同一個升級。

- 建置：乾淨 worktree，bf3aaf8，`git status` 為空；服務 commit `bf3aaf8503a349acb518a5b60bdd769b4c8af942`（不帶 `-dirty`），built_at `2026-11-19T14:15:51.053Z`；.app ad-hoc 簽名驗證通過。安裝器用的是這個 worktree 裡含修正的版本。
- 升級前檢查（2026-11-19 06:16:34）：`lsof -nP -iTCP:7431 -sTCP:LISTEN` 0 筆；安裝資料夾下只有 launchd 的服務（pid 18346）。
- 乾跑：備份 → 暫存 → 停服務換位 → `bootstrap`，`nothing was changed`。
- `upgrade --yes`（06:16:39 → 06:16:43，約 4 秒）輸出：

```
backup 20261119T141639416Z-manual ok
stage new service and app
stop service and swap in the new build
launchctl bootstrap
upgraded 0.1.0 -> 0.1.0; previous build kept as server.prev; backup 20261119T141639416Z-manual
```

exit 0。升級前備份 id：**`20261119T141639416Z-manual`**（`~/CreatorHub/backups/` 有 `.json` 與 `.sqlite`）。

### 驗證

| 項目 | 結果 |
| --- | --- |
| `/health` | commit `bf3aaf8503a349acb518a5b60bdd769b4c8af942`，built_at `2026-11-19T14:15:51.053Z` |
| launchd | `state = running`，pid 58322 |
| 遷移 0012 | 已套用：`schema_migrations` 最新一列 `0012｜new_api_provider｜…｜2026-11-19T14:16:43.452Z`（以唯讀 `sqlite3 -readonly` 只查這張遷移表；沒讀權杖、沒讀使用者內容） |
| `server.prev` | 在，build-info commit `733350c`（舊版） |
| `app.prev/qiu-creator.app` | 在 |
| 日誌 | 沒有錯誤；服務正常處理請求 |
| /Applications 的 .app | `codesign` Identifier `com.qiu-creator.app`；使用者的 App 行程（1 個）沒有被我關閉或重開 |

### bootout 後有等待服務移除再 bootstrap（launchd 日誌）

```
06:16:39.669 bootout initiated by: launchctl…
06:16:39.684 exited due to exit(0) → job state = removed   (服務在 15 ms 後才真的移除)
06:16:39.783 launching: speculative                          (bootstrap 在移除之後約 100 ms，即輪詢間隔)
```

與第一次失敗（`bootstrap` 落在移除之前，EIO）對照：這次 `bootstrap` 發生在 `removed` 之後。

### 提醒

使用者的 App 是舊版的行程（升級換掉了 /Applications 裡的 .app，服務重啟過，連線會暫時中斷）。請使用者**自行關閉並重新開啟** qiu-creator 以載入新版；重新開啟後介面應顯示與 New API 中轉站相關的新設定。（後半句是依發版內容的預期，沒有開 App 驗證。）

## 升級到 47bfc32（2026-11-19，UI 批次 QC-037～QC-041）：成功

總監轉述使用者「你做好就發版並安裝」。本版含遷移 0013（QC-037，`asset_metadata_trash`）。

- 建置：乾淨 worktree，47bfc32，`git status` 為空；服務 commit `47bfc329772eab20c5981c4ba73ca8439aa5e00a`（不帶 `-dirty`），built_at `2026-11-20T00:40:39.601Z`，220 MB；.app 261 MB，ad-hoc 簽名驗證通過。
- 升級前檢查（16:40:31，另於 16:41:28 再查 7431）：7420 只有 launchd 的服務（pid 62355）；7431 沒有監聽；`/health` 為 bf3aaf8；唯讀查 `schema_migrations` 最新為 `0012｜new_api_provider`；`~/CreatorHub/backups/` 有最新備份 `20261119T142939218Z-manual`。
- 乾跑（16:41:28）：備份 → 暫存 → 停服務換位 → `bootstrap`，`nothing was changed`。
- `upgrade --yes`（16:41:30 → 16:41:32，約 2 秒）輸出：

```
backup 20261120T004130225Z-manual ok
stage new service and app
stop service and swap in the new build
launchctl bootstrap
upgraded 0.1.0 -> 0.1.0; previous build kept as server.prev; backup 20261120T004130225Z-manual
```

exit 0。升級前備份 id：**`20261120T004130225Z-manual`**（`.json`＋`.sqlite` 都在）。

### 驗證

| 項目 | 結果 |
| --- | --- |
| `/health` | `{"status":"ok","version":"0.1.0","commit":"47bfc329772eab20c5981c4ba73ca8439aa5e00a","built_at":"2026-11-20T00:40:39.601Z"}` |
| launchd | `state = running`，pid 87044 |
| 資料庫 schema | 最新一列 `0013｜asset_metadata_trash`（唯讀只查遷移表；沒讀權杖與使用者內容） |
| `server.prev` | 在，commit `bf3aaf8`（上一版） |
| `app.prev/qiu-creator.app` | 在 |
| 日誌 | 最近 4000 行沒有 error 等級（level 50）記錄 |
| 使用者的 App | 沒有被關閉或重開（行程還在） |

### 提醒

使用者的 App 仍是舊版行程，服務重啟時連線暫時中斷，/Applications 已是新版 .app：請**自行關閉並重新開啟** qiu-creator。沒有開 App 驗證 QC-037～QC-041 的介面。若新版有問題：`deploy/qc.sh rollback --yes`；回滾後舊版（0012）能否讀 0013 的資料庫未驗證，必要時從上面的升級前備份還原。

## 升級到 8355149（2026-11-21，介面語言 QC-042）：成功

總監轉述使用者「做好就直接發版安裝」（`docs/decisions.md` 2026-11-21）。

- 建置：乾淨 worktree，8355149，`git status` 為空；服務 commit `8355149c4d8e202303ee08ba79033da7f8358081`（不帶 `-dirty`）；.app ad-hoc 簽名 `codesign --verify --deep --strict` 通過。
  - 第一次建置時 PATH 沒有 pnpm（暫存的 shim 已被清掉），install 與 build 都沒跑；重建 shim 後重跑。打包完成前我用 `codesign --verify` 查過一次，得到 "code has no resources but signature indicates they must be present"：那是 electron-builder 還在簽名中途，等它結束後再驗就通過。
- 升級前檢查（2026-11-21 06:37:24；06:40:42 再查）：7420 只有 launchd 的服務（pid 884）；7431 沒有監聽；`/health` 為 47bfc32；最新備份 `20261121T141716735Z-daily`；schema 最新 `0013`；`preferences.json` **不存在**。
- 乾跑（06:40:42）：備份 → 暫存 → 停服務換位 → `bootstrap`，`nothing was changed`。
- `upgrade --yes`（06:40:50 → 06:41:26，約 36 秒；前幾次約 2～4 秒，這次較久，原因未查）輸出：

```
backup 20261121T144052039Z-manual ok
stage new service and app
stop service and swap in the new build
launchctl bootstrap
upgraded 0.1.0 -> 0.1.0; previous build kept as server.prev; backup 20261121T144052039Z-manual
```

exit 0。升級前備份 id：**`20261121T144052039Z-manual`**。

### 驗證

| 項目 | 結果 |
| --- | --- |
| `/health` | commit `8355149c4d8e202303ee08ba79033da7f8358081`，built_at `2026-11-21T14:38:54.323Z` |
| launchd | `state = running`，pid 38265 |
| schema | 最新仍為 `0013｜asset_metadata_trash`（本版沒有新遷移；唯讀只查遷移表） |
| `server.prev` | 在，commit `47bfc32`（上一版） |
| `app.prev/qiu-creator.app` | 在 |
| 日誌 | `level":50`（error）0 筆 |

### QC-042 的兩項檢查

- **打包內容**：`app.asar` 解開後只有 `dist/`、`dist-electron/`、`package.json`。`packages/i18n` 是 vite 內聯進渲染層的工作區套件，**不會**有獨立資料夾；實際確認方式是 `dist/assets/index-*.js` 內含 `zh-Hant` 與 `zh-Hans` 的字串（`packages/i18n/src` 的三種語言為 `en`、`zh-Hans`、`zh-Hant`）。我沒有逐條核對英文詞條，也沒有開 App 看介面。
- **偏好設定遷移**：`~/Library/Application Support/qiu-creator/preferences.json` 升級前不存在，升級後**仍不存在**，因為新版 App 還沒跑過：**awaiting user reopen**。目前沒有任何 qiu-creator App 行程在執行（使用者的 App 已關閉）。使用者重新開啟後，該檔的 `language` 預期為 `zh-Hant`；本會話只會檢查 `language` 這一個鍵，不開、不關使用者的 App。

### 提醒

/Applications 已是新版 .app，請使用者重新開啟 qiu-creator。若有問題：`deploy/qc.sh rollback --yes`（舊版仍是 schema 0013，沒有新遷移，風險較低）。

> **總監更正（2026-11-21 06:45）**：上面查的 `~/Library/Application Support/qiu-creator/` 是服務安裝目錄，不是 App 的 userData。App 的偏好檔實際在 `~/Library/Application Support/@qiu-creator/mac/preferences.json`。06:45 只讀了鍵名與 `language`：鍵為 `language`、`theme`，`language` 為 `zh-Hans`，檔案修改時間 06:43:21；此時使用者已從 /Applications 重開新版（pid 46004）。檔案原本就有 `theme`，表示是舊安裝。`zh-Hans` 應是使用者重開後自己在設定選的；若不是，代表遷移有誤，待使用者確認。

> **使用者確認（2026-11-21）**：`zh-Hans` 是使用者重開後自己在設定選的。升級遷移沒有問題。

## 升級到 31a1b23（2026-11-21，QC-043 伺服器文字跟隨介面語言＋遷移 0014）：成功

總監轉述使用者「Yes, install it」（記在 QC-043 卡片上）。

- 建置：乾淨 worktree，31a1b23，`git status` 為空；服務 commit `31a1b231f26788eb6bdd53578da09f7c4631f809`（不帶 `-dirty`）；.app ad-hoc 簽名 `codesign --verify --deep --strict` 通過。
- 升級前檢查（2026-11-21 07:43:54；07:44:45 再查）：7420 只有 launchd 的服務（pid 38265）；7431 沒有監聽；`/health` 為 8355149；最新備份 `20261121T144052039Z-manual`；schema 最新 `0013`。
- 乾跑（07:44:45）：備份 → 暫存 → 停服務換位 → `bootstrap`，`nothing was changed`。
- `upgrade --yes`（07:44:49 → 07:44:56，約 7 秒）輸出：

```
backup 20261121T154449342Z-manual ok
stage new service and app
stop service and swap in the new build
launchctl bootstrap
upgraded 0.1.0 -> 0.1.0; previous build kept as server.prev; backup 20261121T154449342Z-manual
```

exit 0。升級前備份 id：**`20261121T154449342Z-manual`**。

### 驗證

| 項目 | 結果 |
| --- | --- |
| `/health` | commit `31a1b231f26788eb6bdd53578da09f7c4631f809`，built_at `2026-11-21T15:44:09.725Z` |
| launchd | `state = running`，pid 20625 |
| schema | 最新 `0014｜ai_job_error_detail`，其次 `0013｜asset_metadata_trash`（唯讀只查遷移表） |
| `server.prev` | 在，commit `8355149`（上一版） |
| `app.prev/qiu-creator.app` | 在 |
| 日誌 | `mac-server.log` 的 error 等級（`level":50`）0 筆；`mac-server.err.log` 0 位元組 |
| App 偏好檔 | `~/Library/Application Support/@qiu-creator/mac/preferences.json` 只讀 `language` 鍵：`zh-Hans`（總監上次預期遷移後是 `zh-Hant`；這個值是使用者的 App 寫的，本會話不判斷對錯，列出事實供總監核對） |
| 使用者的 App | 有 1 個 qiu-creator 行程在執行；本會話沒有開啟、關閉或重開它 |

### 提醒

/Applications 已是新版 .app，執行中的 App 是舊行程：請使用者重新開啟 qiu-creator，才會載入新版介面。若有問題：`deploy/qc.sh rollback --yes`（舊版 schema 0013；舊版能否讀 0014 的資料庫未驗證，必要時從上面的備份還原）。

## 升級到 4f64fdd（2026-11-21，QC-045–047、QC-048、QC-049，遷移 0015）：成功

- 建置：乾淨 worktree，commit `4f64fddf8ae97464b65fd4147965f73e4277b96d`（無 `-dirty`），`codesign --verify --deep --strict` 通過；externals 含 `yaml`，`server/node_modules/yaml` 已打包。
- 升級前（09:39:43）：7420 只有 launchd 服務（pid 20625），7431 無監聽；`/health` 為 31a1b23；schema 最新 0014。
- 乾跑後 `upgrade --yes`（09:40:23）exit 0；升級前備份 `20261121T174023518Z-manual`（ok）。
- 升級後：`/health` commit 4f64fdd、built_at `2026-11-21T17:39:56.524Z`；launchd running（pid 82141）；schema 最新 `0015|typed_works_media`；`server.prev`（31a1b23）與 `app.prev` 在；日誌 level-50 為 0 筆、err.log 0 位元組；服務正常啟動（yaml 可載入）。
- 使用者 App 行程（pid 46004）未動，仍是舊行程。
- NOT_VERIFIED：front matter 實際讀寫（只確認服務啟動、`yaml` 已打包）、新版介面、視窗截圖。

## 升級到 3e3b250（2026-11-21，QC-051–056，遷移 0016）：成功

- 建置：乾淨 worktree，commit `3e3b250e1576f173a91ab866fc01b195f4bbd75d`（無 `-dirty`），`codesign --verify --deep --strict` 通過。
- 升級前（20:46:31）：7420 只有 launchd 服務（pid 82141），7431 無監聽；`/health` 為 4f64fdd；schema 最新 0015。
- 乾跑後 `upgrade --yes`（20:47:11）exit 0；升級前備份 `20261122T044711579Z-manual`（ok）。
- 升級後：`/health` commit 3e3b250、built_at `2026-11-22T04:46:46.398Z`；launchd running（pid 19500）；schema 最新 `0016|work_trash`，其次 0015；`server.prev`（4f64fdd）與 `app.prev` 在；日誌 level-50 為 0 筆、err.log 0 位元組。
- 偏好檔 `preferences.json`：升級前後 sha256 前 16 碼皆 `2abaf5ad151afcee`（檔案位元組不變）；theme `light`、language `zh-Hans`、tabs 三個（image、video、article）。
- 使用者 App 行程（pid 80306）未動，仍是舊行程；未碰金鑰與 Keychain，未發 AI 請求。
- NOT_VERIFIED：新版介面、視窗截圖。

## 升級到 272c754（2026-11-21，QC-057、QC-059、QC-060，無新遷移）：成功

- 建置：乾淨 worktree，commit `272c754a843ddb3d4356581a4cf7ad56815aafd9`（無 `-dirty`），`codesign --verify --deep --strict` 通過。
- 升級前（21:46:53）：7420 只有 launchd 服務（pid 19500），7431 無監聽；`/health` 為 3e3b250；schema 最新 0016。
- 乾跑後 `upgrade --yes`（21:47:47）exit 0；升級前備份 `20261122T054747219Z-manual`（ok）。
- 升級後：`/health` commit 272c754、built_at `2026-11-22T05:47:12.597Z`；launchd running（pid 39866）；schema 最新仍是 `0016|work_trash`；`server.prev`（3e3b250）與 `app.prev` 在；日誌 level-50 為 0 筆、err.log 0 位元組。
- 偏好檔 `preferences.json`：升級前後 sha256 完全相同（`2abaf5ad…f48003`）。
- 背景模式：`main.ts` 只在環境變數 `CREATORHUB_E2E_BACKGROUND=1` 時啟用；打包的 `Info.plist` 沒有 `LSUIElement`／`LSBackgroundOnly`；launchd 服務與登入環境都沒設該變數。依此判斷打包 App 不會進背景模式（Dock 圖示、可取得焦點）。
- 使用者 App 行程（pid 80306）未動，仍是舊行程；未碰金鑰與 Keychain，未發 AI 請求或連線測試。
- NOT_VERIFIED：沒有實際開啟新版 App 確認 Dock 圖示與焦點（不能開關使用者的 App）、新版介面、視窗截圖。

## 升級到 53e86f9（2026-11-22，QC-061、062、063、065，遷移 0017）：成功

- 建置：乾淨 worktree，commit `53e86f9c5c0723443ee9f644a64e9a888cb3798f`（無 `-dirty`），`codesign --verify --deep --strict` 通過。
- 升級前（01:30:55）：7420 只有 launchd 服務（pid 39866），7431 無監聽；`/health` 為 272c754；schema 最新 0016。
- 乾跑後 `upgrade --yes`（01:31:28）exit 0；升級前備份 `20261122T093128519Z-manual`（ok）。
- 升級後：`/health` commit 53e86f9、built_at `2026-11-22T09:31:11.482Z`；launchd running（pid 57426）；schema 最新 `0017|projects`，其次 0016；`server.prev`（272c754）與 `app.prev` 在；日誌 level-50 為 0 筆、err.log 0 位元組。
- 偏好檔 `preferences.json`：以升級前一刻（01:30:55）為基準，升級前後 sha256 完全相同（`1bd3d58c…a90321`）。注意：此值與上一次升級時的 `2abaf5ad…` 不同，是使用者 App 在兩次升級之間自己寫入的（本會話未碰）。
- 升級後偵測不到 qiu-creator App 行程（使用者已關閉 App）；未碰金鑰與 Keychain，未發 AI 請求。
- NOT_VERIFIED：新版介面、視窗截圖。

## 升級到 2f17a89（2026-11-22，QC-067–073，遷移 0018）：成功

- 建置：乾淨 worktree，commit `2f17a8972d16659327591ac96128dd16e5e8fb95`（無 `-dirty`），`codesign --verify --deep --strict` 通過。
- 升級前（04:40:36）：7420 只有 launchd 服務（pid 57426），7431 無監聽；`/health` 為 53e86f9；schema 最新 0017。
- 乾跑後 `upgrade --yes`（04:41:15）exit 0；升級前備份 `20261122T124115301Z-manual`（ok）。
- 升級後：`/health` commit 2f17a89、built_at `2026-11-22T12:40:54.290Z`；launchd running（pid 54001）；schema 最新 `0018|search_fold`，其次 0017；`server.prev`（53e86f9）與 `app.prev` 在；日誌 level-50 為 0 筆、err.log 0 位元組。
- 偏好檔 `preferences.json`：以升級前一刻（04:40:36）為基準，升級前後 sha256 完全相同（`b962b9e0…ab588`）。此值與上次升級時的 `1bd3d58c…` 不同，是使用者 App 在兩次升級之間自己寫入的（本會話未碰）。
- 升級後有一個 qiu-creator App 行程（pid 80415），本會話未開關，仍是舊行程；未碰金鑰與 Keychain，未發 AI 請求。
- NOT_VERIFIED：新版介面、視窗截圖、0018 重建 FTS 後的搜尋實際結果。

## 升級到 f450731（2026-11-22，QC-074–082，遷移 0019）：成功

- 建置：乾淨 worktree，commit `f450731ef891dfffec7d2c370329f95a0831b417`（無 `-dirty`），`codesign --verify --deep --strict` 通過。
- 升級前（16:13:25）：7420 只有 launchd 服務（pid 54001），7431 無監聽；`/health` 為 2f17a89；schema 最新 0018。
- 乾跑後 `upgrade --yes`（16:13:58）exit 0；升級前備份 `20261123T001358793Z-manual`（ok）。
- 升級後：`/health` commit f450731、built_at `2026-11-23T00:13:39.995Z`；launchd running（pid 11212）；schema 最新 `0019|prompts`，其次 0018；`server.prev`（2f17a89）與 `app.prev` 在；日誌 level-50 為 0 筆、err.log 0 位元組。
- 偏好檔 `preferences.json`：升級前後 sha256 完全相同（`b962b9e0…ab588`，與上次升級後相同）。
- 升級後有一個 qiu-creator App 行程（pid 69426），本會話未開關，仍是舊行程；未碰 `~/CreatorHub` 內容（備份與遷移除外）、金鑰與 Keychain，未發 AI 請求。
- NOT_VERIFIED：新版介面、視窗截圖。

## 升級到 3088f62（2026-11-23，QC-084，遷移 0020）：成功

- 建置：乾淨 worktree，commit `3088f627d1bb85f00e0a08b6f6ca0107db19c7e0`（無 `-dirty`），`codesign --verify --deep --strict` 通過。
- 升級前（08:22:17）：7420 只有 launchd 服務（pid 11212），7431 無監聽；`/health` 為 f450731；schema 最新 0019。
- 乾跑後 `upgrade --yes`（08:23:01）exit 0；升級前備份 `20261123T162301573Z-manual`（ok）。
- 升級後：`/health` commit 3088f62、built_at `2026-11-23T16:22:35.884Z`；launchd running（pid 60042）；schema 最新 `0020|variant_overrides`，其次 0019；`server.prev`（f450731）與 `app.prev` 在；日誌 level-50 為 0 筆、err.log 0 位元組。
- 偏好檔 `preferences.json`：以升級前一刻（08:22:17）為基準，升級前後 sha256 完全相同（`88912be1…30813b`）。此值與上次升級後的 `b962b9e0…` 不同，是使用者 App 在兩次升級之間自己寫入的（本會話未碰）。
- 升級後有一個 qiu-creator App 行程（pid 37814），本會話未開關，仍是舊行程；除備份與遷移外未動 `~/CreatorHub` 內容，未碰金鑰與 Keychain，未發 AI 請求。
- NOT_VERIFIED：新版介面、視窗截圖。

## 升級到 941a935（2026-11-23，QC-085，無新遷移）：成功

- 建置：乾淨 worktree，commit `941a93532156e3a1922ab4718678c7992f0bc624`（無 `-dirty`），`codesign --verify --deep --strict` 通過。
- 升級前（20:51:57）：7420 只有 launchd 服務（pid 60042），7431 無監聽；`/health` 為 3088f62；schema 最新 0020。
- 乾跑後 `upgrade --yes`（20:52:26）exit 0；升級前備份 `20261124T045226448Z-manual`（ok）。
- 升級後：`/health` commit 941a935、built_at `2026-11-24T04:52:10.869Z`；launchd running（pid 19123）；schema 最新仍是 `0020|variant_overrides`；`server.prev`（3088f62）與 `app.prev` 在；日誌 level-50 為 0 筆、err.log 0 位元組。
- 偏好檔 `preferences.json`：升級前後 sha256 完全相同（`88912be1…30813b`，與上次升級後相同）。
- 升級後有一個 qiu-creator App 行程（pid 28575），本會話未開關，仍是舊行程；除備份外未動 `~/CreatorHub` 內容，未碰金鑰與 Keychain，未發 AI 請求。
- NOT_VERIFIED：新版介面、視窗截圖。

## 升級到 4b52c37（2026-11-24，QC-087～094 MCP 功能，遷移 0021、0022）：成功

- 建置：乾淨 worktree，commit `4b52c37b4fad42b2ad24165f64fa929dc9d4f198`（無 `-dirty`），`codesign --verify --deep --strict` 通過。
- 升級前（15:22:23）：7420 只有 launchd 服務（pid 19123），7431 無監聽；`/health` 為 941a935；schema 最新 0020。
- 乾跑後 `upgrade --yes`（15:22:54）exit 0；升級前備份 `20261124T232254458Z-manual`（ok）。
- 升級後：`/health` commit 4b52c37、built_at `2026-11-24T23:22:37.906Z`；launchd running（pid 34091）；schema 最新 `0022|project_rules_membership`，其次 `0021|agent_proposals_activity`、0020；`server.prev`（941a935）與 `app.prev` 在；日誌 level-50 為 0 筆、err.log 0 位元組。
- 真實安裝的 CLI：`~/Library/Application Support/qiu-creator/server/bin/creatorhub --help` 能跑，印出用法與 `works`、`projects` 等指令（先前為 NOT_VERIFIED，現已驗證；未帶權杖、未連線）。安裝輸出同時印出 MCP 設定，權杖為 `<token>` 佔位符。
- 偏好檔 `preferences.json`：以升級前一刻為基準，升級前後 sha256 完全相同（`50082307…ad29d`）。此值與上次升級後的 `88912be1…` 不同，是使用者 App 在兩次升級之間自己寫入的（本會話未碰）。
- 升級後有一個 qiu-creator App 行程（pid 54137），本會話未開關，仍是舊行程；除備份與遷移外未動 `~/CreatorHub` 內容，未碰金鑰與 Keychain，未發 AI 請求，未建立 MCP 權杖。
- NOT_VERIFIED：新版介面、視窗截圖、真實安裝上 `creatorhub mcp` 實際連線（只驗到 `--help`）。

## 升級到 8d73900（2026-11-25，QC-095～098 Agent 即時狀態、QC-101 MCP 修正，無新遷移）：成功

- 建置：乾淨 worktree，commit `8d73900431c312c3e49e3552844230112c817799`（無 `-dirty`），`codesign --verify --deep --strict` 通過。
- 升級前（08:22:46）：7420 只有 launchd 服務（pid 34091），7431 無監聽；`/health` 為 4b52c37；schema 最新 0022。
- 乾跑後 `upgrade --yes`（08:23:21）exit 0；升級前備份 `20261125T162321945Z-manual`（ok）。
- 升級後：`/health` commit 8d73900、built_at `2026-11-25T16:23:01.815Z`；launchd running（pid 157）；schema 最新仍是 `0022|project_rules_membership`；`server.prev`（4b52c37）與 `app.prev` 在；日誌 level-50 為 0 筆、err.log 0 位元組。
- 真實安裝的 CLI：`creatorhub --help` exit 0。`printf '' | creatorhub mcp`（假權杖，未建立真權杖）關閉 stdin 後 exit 0，stdout、stderr 皆 0 位元組，沒有 unsettled 警告。
- 偏好檔 `preferences.json`：以升級前一刻為基準，升級前後 sha256 完全相同（`56216512…a6bd`）。此值與上次升級後的 `50082307…` 不同，是使用者 App 在兩次升級之間自己寫入的（本會話未碰）。
- 升級後有一個 qiu-creator App 行程（pid 89378），本會話未開關，仍是舊行程；除備份外未動 `~/CreatorHub` 內容，未刪任何使用者資料，未碰金鑰與 Keychain，未發 AI 請求。
- NOT_VERIFIED：新版介面、視窗截圖、真實安裝上帶權杖的 MCP 連線與狀態回報。

## 升級到 4501a9f（2026-11-26，QC-102～104、QC-108、QC-109、QC-111，遷移 0023）：成功

- 建置：乾淨 worktree，commit `4501a9f5679229a5f6991c84c63b71662927cc31`（無 `-dirty`），`codesign --verify --deep --strict` 通過（建置產物與安裝後的 `/Applications/qiu-creator.app`）。
- 升級前（08:25:49）：7420 只有 launchd 服務（pid 157），7431 無監聽；`/health` 為 8d73900；schema 最新 0022。
- 乾跑後 `upgrade --yes`（08:26:22）exit 0；installer 先做備份並確認完整性，通過後才停服務：`20261126T162622745Z-manual`（ok）。
- 升級後：`/health` commit 4501a9f、built_at `2026-11-26T16:25:56.800Z`；launchd running（pid 52936）；schema 最新 `0023|project_text_script`，其次 0022；`server.prev`（8d73900）與 `app.prev` 在；日誌 level-50 為 0 筆、err.log 0 位元組。
- 真實安裝的 CLI：`creatorhub --help` exit 0；`printf '' | creatorhub mcp`（假權杖）exit 0，stdout、stderr 皆 0 位元組。
- App 啟動：以 e2e desktop fixture（`CREATORHUB_E2E_APP` 指向已安裝的 `/Applications/qiu-creator.app`，背景模式，臨時 home、profile、服務與埠，持 `qc-e2e.lock`）跑 `background-run`、`save-chip`，3 passed／0 failed／3 total。fixture 的服務是 worktree 原始碼（同一 commit），不是安裝的服務。
- 偏好檔 `preferences.json`：升級前、升級後、啟動檢查後 sha256 相同（`9061bbfe…3e3f`）。
- 使用者 App 行程（pid 45101）未開關，仍是舊行程；除備份與遷移外未動 `~/CreatorHub` 內容，未碰金鑰與 Keychain，未發 AI 請求。
- NOT_VERIFIED：使用者自己的 App 以新版開啟並連到正式服務、視窗截圖、真實安裝上帶權杖的 MCP 連線。

## 升級到 23ff9fa（2026-11-27，QC-113～115 項目分組與系列、降低提示頻率，遷移 0024）：成功

- 建置：乾淨 worktree，commit `23ff9fa3e337f199b9925a3136b902a6f3d73455`（無 `-dirty`），ad-hoc 簽名（沒有 Developer ID、未公證），`codesign --verify --deep --strict` 通過（建置產物與安裝後的 `/Applications/qiu-creator.app`）。
- 打包版煙霧測試（QC-116 留下的項目，升級前，09:15）：以 e2e desktop fixture（`CREATORHUB_E2E_APP` 指向本次建置的 App，背景模式，臨時 `CREATORHUB_HOME`、profile、服務與埠，持 `qc-e2e.lock`）跑 `background-run`、`project-groups`，2 passed／0 failed／2 total。涵蓋 App 能開、項目頁分段（未分組、系列第 N 集）、由選單「新分組…」建立分組並放入作品；另看過分段截圖 `01-sections`。fixture 的服務是 worktree 原始碼（同一 commit），不是打包的服務產物。
- 升級前（09:14）：7420 只有 launchd 服務（pid 52936），7431 無監聽；`/health` 為 4501a9f；schema 最新 0023；作品 14（未刪除 10）、項目 3、作品與項目關聯 9、素材 31。
- 乾跑後 `upgrade --yes`（09:15:44–09:15:53）exit 0；installer 先做備份並確認完整性，通過後才停服務：`20261127T171544930Z-manual`（ok）。
- 升級後：`/health` commit 23ff9fa、built_at `2026-11-27T17:14:44.682Z`；launchd running（pid 31457）；schema 最新 `0024|project_groups`，其次 0023；`pragma integrity_check` ok；`server.prev`（4501a9f）與 `app.prev` 在；日誌 level-50、level-60 為 0 筆、err.log 0 位元組。
- 既有資料：上述五項筆數不變；作品 id、項目 id、作品與項目關聯的雜湊升級前後相同。`project_groups` 0 筆，沒有任何關聯帶 `group_id` 或 `position`，即既有作品都在未分組。
- 真實安裝的 CLI：`creatorhub --help` exit 0；`printf '' | creatorhub mcp`（假權杖）exit 0，stdout、stderr 皆 0 位元組。
- 安裝後 App 啟動：同一 fixture 指向 `/Applications/qiu-creator.app`（臨時資料），`background-run`、`project-groups`，2 passed／0 failed／2 total；之後 `/health` 與 err.log 不變。
- 偏好檔 `preferences.json`：升級前、升級後、啟動檢查後 sha256 相同（`8ae3eac6…a01f`）。
- 使用者 App 行程（pid 37193，11-26 15:16 啟動）未開關，仍是舊行程；除備份與遷移外未動 `~/CreatorHub` 內容，未刪任何使用者資料，未碰金鑰與 Keychain，未發 AI 請求，未建立真權杖。
- NOT_VERIFIED：使用者自己的 App 以新版開啟並連到正式服務（真實資料上的項目頁畫面）、真實安裝上帶權杖的 MCP 連線與分組工具。

## 升級到 c3cceee（2026-11-28，QC-117 雙擊看大圖、QC-118 分組原地改名、QC-119 只寫入不標「沒有回報」，無新遷移）：成功

- 建置：乾淨 worktree，commit `c3cceee4abb8f92928a4bf02c1f64ac50939ea93`（無 `-dirty`），ad-hoc 簽名（沒有 Developer ID、未公證），`codesign --verify --deep --strict` 通過（建置產物與安裝後的 `/Applications/qiu-creator.app`）。
- 打包版冒煙測試（升級前，05:21）：e2e desktop fixture（`CREATORHUB_E2E_APP` 指向本次建置的 App，背景模式，臨時 `CREATORHUB_HOME`、profile、服務與埠，持 `qc-e2e.lock`）跑 `background-run`、`image-lightbox`、`project-groups`、`agent-live`，7 passed／0 failed／7 total。fixture 的服務是 worktree 原始碼（同一 commit），不是打包的服務產物。
- 升級前（05:20）：7420 只有 launchd 服務（pid 31457），7431 無監聽；`/health` 為 23ff9fa；schema 最新 0024。
- 乾跑後 `upgrade --yes`（05:22:01–05:22:06）exit 0；installer 先做備份並確認完整性，通過後才停服務：`20261128T132201374Z-manual`（ok；備份檔 schema 0024，另跑 `integrity_check` ok）。
- 升級後：`/health` commit c3cceee、built_at `2026-11-28T13:20:43.020Z`；launchd running（pid 83646）；schema 最新仍是 `0024|project_groups`；`integrity_check` ok；`server.prev`（23ff9fa）與 `app.prev` 在；日誌 level-50、level-60 為 0 筆、err.log 0 位元組。
- 既有資料：升級前一刻、升級後、安裝後冒煙測試後三次的筆數與內容雜湊完全相同。作品 14（未刪除 10）、項目 3、分組 1、作品與項目關聯 9、修訂 151、素材 31、作品與素材關聯 34、平台版本 10、`library/` 檔案 227。只計筆數與雜湊，沒有印出內容。
- 真實安裝的 CLI：`creatorhub --help` exit 0；`printf '' | creatorhub mcp`（假權杖）exit 0，stdout、stderr 皆 0 位元組。
- 安裝後 App 啟動：同一 fixture 指向 `/Applications/qiu-creator.app`（臨時資料），同四個 spec，7 passed／0 failed／7 total；之後 `/health` 與 err.log 不變。
- 偏好檔 `preferences.json`：升級前、冒煙測試後 sha256 相同（`fa0f2835…d055`）。
- 使用者 App 行程（pid 28937，11-27 15:41 啟動）一直開著，未開關、未結束，仍是舊版介面；除備份外未動 `~/CreatorHub` 內容，未刪任何使用者資料，未碰金鑰與 Keychain，未發 AI 請求，未建立真權杖。
- NOT_VERIFIED：使用者自己的 App 重開成新版後連到正式服務（真實資料上的看大圖、原地改名）、真實 Agent 連線下「只寫入」的狀態標示。

## 升級到 e45eea9（2026-11-28，QC-121～124、QC-127～130，AI 直接寫入正文、新依賴 UI SDK，無新遷移）：成功

- 建置：乾淨 worktree，commit `e45eea96a529b7ed51ba4d8f7885caf1115aaeaa`（無 `-dirty`），`@ui-sdk/*` 依 lockfile 安裝，ad-hoc 簽名（沒有 Developer ID、未公證），`codesign --verify --deep --strict` 通過（建置產物與安裝後的 `/Applications/qiu-creator.app`）。
- 遷移：`c3cceee..e45eea9` 的 `db/migrations.ts` 沒有差異，schema 仍是 0024。
- 打包版冒煙測試（升級前，16:53–16:55）：e2e desktop fixture（`CREATORHUB_E2E_APP` 指向本次建置的 App，背景模式，臨時 `CREATORHUB_HOME`、profile、服務與埠，持 `qc-e2e.lock`）跑 `background-run`、`overlay-layers`、`library-actions`、`ui-sdk`、`ai-image-editor`、`project-groups`，12 passed／0 failed／1 skipped／13 total（跳過的是只在動效模式跑的錄影）。結束時一分鐘負載 20.45，沒有失敗或重試。fixture 的服務是 worktree 原始碼（同一 commit），不是打包的服務產物。
- 對話框藍線：看過 `overlay-layers` 的兩張截圖（作品庫與編輯頁的項目設定對話框），側欄與編輯側欄的拖曳把手沒有藍線；對話框內描述欄的藍框是輸入焦點。
- 升級前（16:52）：7420 只有 launchd 服務（pid 83646），7431 無監聽；`/health` 為 c3cceee；schema 最新 0024。
- 乾跑後 `upgrade --yes`（16:56:00–16:56:19）exit 0；installer 先做備份並確認完整性，通過後才停服務：`20261129T005600681Z-manual`（ok；備份檔 schema 0024，另跑 `integrity_check` ok）。
- 升級後：`/health` commit e45eea9、built_at `2026-11-29T00:52:57.643Z`；launchd running（pid 32336）；schema 最新仍是 `0024|project_groups`；`integrity_check` ok；`server.prev`（c3cceee）與 `app.prev` 在；日誌 level-50、level-60 為 0 筆、err.log 0 位元組。
- 既有資料：升級前一刻、升級後、安裝後冒煙測試後三次的筆數與內容雜湊完全相同。作品 15（未刪除 9）、項目 6、分組 1、作品與項目關聯 10、修訂 154、素材 33、作品與素材關聯 36、平台版本 10、提案 0、`library/` 檔案 235。只計筆數與雜湊，沒有印出內容。
- 權杖（只計數，未讀權杖或雜湊）：未撤銷的 Agent 權杖 2 個，都有 `write`，而且舊的「直接修改正文」開關本來就開著，所以 QC-123 沒有改變它們能做的事。
- 真實安裝的 CLI：`creatorhub --help` exit 0；`printf '' | creatorhub mcp`（假權杖）exit 0，stdout、stderr 皆 0 位元組。
- 安裝後 App 啟動：同一 fixture 指向 `/Applications/qiu-creator.app`（臨時資料），同六個 spec，12 passed／0 failed／1 skipped／13 total；之後 `/health` 與 err.log 不變。
- 偏好檔 `preferences.json`：升級前、冒煙測試後 sha256 相同（`68570543…6a0e`）。
- 使用者 App 行程（pid 62115，11-28 05:46 啟動）一直開著，未開關、未結束，仍是舊版介面；除備份外未動 `~/CreatorHub` 內容，未刪任何使用者資料，未碰金鑰與 Keychain，未發 AI 請求，未建立真權杖。
- NOT_VERIFIED：使用者自己的 App 重開成新版後連到正式服務（真實作品庫載入、真實資料上的對話框）、舊版 App 搭配新服務的行為、真實 AI 服務的直接寫入、真實安裝上帶權杖的 MCP 寫入。

## 升級到 9dad637（2026-11-29，QC-134 浮層只淡出一次、QC-136 公眾號排版與複製，遷移 0025）：成功

### Plan

1. 從 `9dad637` 開乾淨 worktree 建置，確認新依賴有打包，記錄體積。
2. 打包版冒煙測試（臨時資料）。
3. 完整備份 `~/CreatorHub`，記錄資料雜湊，升級。
4. 服務、資料、CLI 唯讀檢查。
5. 開正式版 App 看公眾號排版，只看不改、不複製。

### 建置與升級

- 建置：commit `9dad637c4218df5d56d0dac950eed5c867c2813b`（無 `-dirty`），ad-hoc 簽名（沒有 Developer ID、未公證），`codesign --verify --deep --strict` 通過（建置產物與安裝後的 App）。
- 依賴與體積：`app.asar` 內有 `mathjax`、`mermaid.core`、`katex` 等分塊，程式碼高亮併在主分塊。App 269,704 → 275,028 KB（+5,324 KB，約 5.2 MB）；`app.asar` 6,600 → 11,924 KB。
- 打包版冒煙測試（升級前，01:06–01:08）：e2e desktop fixture（`CREATORHUB_E2E_APP` 指向本次建置，背景模式，臨時 `CREATORHUB_HOME`、profile、服務與埠，持 `qc-e2e.lock`）跑 `background-run`、`overlay-layers`、`overlay-close-flicker`、`wechat-layout`（含公式與 Mermaid）、`ui-sdk`、`library-actions`、`project-groups`，14 passed／0 failed／14 total。fixture 的服務是 worktree 原始碼（同一 commit），不是打包的服務產物。
- 升級前（01:05）：7420 只有 launchd 服務（pid 32336）在監聽；`/health` 為 e45eea9；schema 最新 0024；使用者的 App 沒有在執行。另有一個開發用 mac-server 在 7421，資料目錄是臨時目錄，未碰。
- 完整備份（01:08）：整個 `~/CreatorHub` 以 APFS clone 複製到 `~/CreatorHub-backups/20261129T090816Z-pre-9dad637`（236 MB，目錄權限 700）。`diff -rq` 無差異，`library/` 雜湊相同，副本資料庫 `integrity_check` ok、schema 0024。
- 乾跑後 `upgrade --yes`（01:08:27–01:08:32）exit 0；installer 先做資料庫備份並確認完整性才停服務：`20261129T090827542Z-manual`（ok）。

### 升級後檢查

- `/health` commit 9dad637、built_at `2026-11-29T09:05:38.627Z`；launchd running（pid 25726）；schema 最新 `0025|wechat_layout_theme`，其次 0024（`/health` 本身不回 `schema_version`，schema 以唯讀查資料庫確認）；`integrity_check` ok；`server.prev`（e45eea9）與 `app.prev` 在；日誌 level-50、level-60 為 0 筆、err.log 0 位元組。
- 既有資料：升級前、升級後、App 抽查後的筆數與內容雜湊相同（雜湊只含升級前就有的欄位）。作品 18（未刪除 10）、項目 6、分組 2、作品與項目關聯 13、修訂 162、素材 45、作品與素材關聯 48、平台版本 10、平台版本歷史 35、提案 0、app_settings 4、`library/` 檔案 270。沒有任何作品設了 `layout_theme`，也沒有全域主題設定。
- CLI：安裝的 `creatorhub.mjs` 與本次建置逐位元相同，內含 `layout_theme`；`--help` exit 0；`printf '' | creatorhub mcp`（假權杖）exit 0，stdout、stderr 皆 0 位元組。
- 唯讀抽查（本會話既有的 `creatorhub` MCP 連線，Agent 權杖，沒有讀取權杖內容）：`server_status` 回 9dad637；`works_search` 回 10 個作品；`variant_get`（公眾號）正常回應。這條 MCP 連線的行程是升級前啟動的舊版程式，回應裡沒有 `layout_theme_effective`。
- `GET /api/v1/settings/wechat-layout-theme`：路由存在（不帶權杖回 401）。

### 正式版 App 抽查（01:09–01:12）

- 經使用者在本機核准電腦操作與全螢幕控制後進行。背景視窗截圖停在啟動瞬間（無障礙樹顯示已載入），所以改用全螢幕截圖。
- 作品庫載入 10 個作品，服務狀態正常。開一篇既有文章，公眾號「正文」顯示排版列（主題「素箋」、「複製到公眾號」）、「預覽＝貼進後台的樣子」與該文章的預覽；主題選單分日常／教程／隨筆四套，素箋標「默认」（介面是簡體）並打勾。按 Esc 關閉，沒有選主題、沒有按複製、沒有寫剪貼簿。
- 結束時把預覽面板收回、關掉本次開的分頁、回到全部作品並結束 App（抽查前它沒有在執行）。抽查期間服務只收到 GET 請求；資料雜湊不變。偏好檔 `preferences.json` 在升級前與抽查後 sha256 相同（`99322a17…b9e1`）。
- 截圖（倉庫是公開的，只放不含作品內容的裁切；含真實作品的完整截圖放在本機筆記資料夾 `qc136-release-shots/`，不提交）：

![排版列](qc136-release-shots/01-layout-row.png)

![主題選單](qc136-release-shots/02-theme-menu.png)

### 回滾方案（尚未執行；任何一步都要使用者同意）

- 上一版：`~/Library/Application Support/qiu-creator/server.prev`（e45eea9）與 `app.prev/qiu-creator.app`。
- e45eea9 遇到不認得的 0025 會拒絕啟動，所以不能只跑 `deploy/qc.sh rollback`。順序：
  1. 先做一份備份，結束 App，停服務（`launchctl bootout gui/$(id -u)/com.qiu-creator.mac-server`）。
  2. 對 `~/CreatorHub/data/creatorhub.sqlite` 執行 `WECHAT_LAYOUT_THEME_ROLLBACK_SQL`（`services/mac-server/src/db/migrations.ts`）：移除兩個 `layout_theme` 欄位與 0025 記錄。各作品自選的主題會消失，內容不受影響。
  3. `deploy/qc.sh rollback --yes`，確認 `/health` 為 e45eea9。這個停服務後的順序沒有演練過。
- 只有資料損壞時才還原升級前備份（`20261129T090827542Z-manual`，或完整副本）；還原會丟掉之後的修改。

### 其他

- 未碰金鑰與 Keychain，未發 AI 請求，未建立權杖，未 PATCH 任何使用者資料，未對外發布。
- 升級前就開著的其他 `creatorhub mcp` 行程仍是舊版程式，要重開各自的 Agent 會話才換新。
- NOT_VERIFIED：帶有效權杖呼叫主題設定端點的回應值；API 原始回應中的 `layout_theme_effective` 欄位（只看到介面顯示素箋）；真實作品上的複製到公眾號、換主題、公式與圖表；回滾步驟。

## 升級到 0fdf197（2026-11-29，QC-137～145，遷移 0026～0030）：服務升級成功；頂欄按鈕滑鼠點不動（待修）

### Plan

1. 從 `0fdf197` 開乾淨 worktree，跑 typecheck、lint、test。
2. 建置，檢查 `qc-ocr` 與 onnxruntime；把 `bin/qc-ocr` 加進安裝程式必要檔案。
3. 打包版測試（臨時資料）。
4. 完整備份 `~/CreatorHub` 後升級。
5. 實機服務、索引與 App 抽查。

### 事故：升級前真實資料庫已被別的行程遷移

- 時間：2026-11-29 15:21:58（`schema_migrations.applied_at` 為 `2026-11-29T23:21:58Z`）。本任務 15:10 查到的是 0025。
- 原因：qc-backend 驗證 QC-150 打包時，沒有設 `CREATORHUB_HOME` 就 `import('./server.mjs')`。匯入即啟動服務，用了預設的 `~/CreatorHub`（行程命令與工作目錄是唯讀查得；沒讀環境變數。行程結束與原因由總監確認）。
- 影響：
  - 真實資料庫套用 0026～0030，並建了素材索引（圖中文字辨識 49 張有文字、6 張無，在本機完成）；語意向量 0。
  - 已安裝的 9dad637 不認得這些遷移，15:21:58 到升級完成（15:24:55）之間若重啟會起不來。期間服務沒有重啟，日誌沒有 level-50。
  - 本任務 15:22 的完整備份因此是遷移後的資料，不是遷移前備份。
- 處理：發現後暫停，沒有動那個行程，回報總監；總監確認該行程已自行結束、要求停止碰 `~/CreatorHub`，指示繼續升級。升級前確認只有正式服務開著資料庫。
- 資料核對（唯讀，沒有還原）：以今天 10:11 的每日備份（0025）逐表比對 works、projects、project_groups、work_projects、revisions、assets、work_assets、platform_variants、platform_variant_revisions、app_settings、ai_jobs、proposals，用備份的欄位比，兩邊互相沒有多出或缺少任何一列。筆數：作品 20、素材 55、修訂 172、平台版本 12。最近修改的作品時間與備份相同。沒有發現資料遺失。這只比資料庫，不含 `library/` 檔案。
- 建議（未做）：打包出的 `server.mjs` 在沒有明確指定資料目錄時，不應能被匯入就啟動在真實資料上。

### 檢查、建置與打包版測試

- `pnpm typecheck`、`pnpm lint` 通過；`pnpm test`（一次一個套件）1695 passed／0 failed／1695 total（`0fdf197`）。
- 本分支改動 `bin/qc-ocr` 必要檔案（commit `fc04fe3`）後：installer 43 passed／0 failed／43 total，typecheck、lint 通過。
- `pnpm format:check` 失敗：`packages/i18n/src/catalog/assets.ts`（`0fdf197` 原有，未改）。
- 建置：commit `0fdf197345a53dfcfbb32c780f56b5f214f191dc`（無 `-dirty`；安裝程式改動在建置之後提交），ad-hoc 簽名、未公證，App `codesign --verify --deep --strict` 通過。Swift 6.4.2。
- `qc-ocr`：arm64、最低 macOS 14.0、ad-hoc（linker-signed）簽名驗證通過；安裝版與建置相同。
- onnxruntime-node 1.31.1：只有 `darwin/arm64` 的 `libonnxruntime.1.dylib` 與 `onnxruntime_binding.node`，約 44 MB，兩者簽名驗證通過；用安裝版的 `bin/node` 載入成功。
- 體積：App 275,028 → 275,544 KB；服務 216,952 → 267,112 KB。
- 打包版服務（臨時資料與埠）：`/health` 正確、schema 30、自製圖片上傳後圖中中英文都搜得到（命中欄位 `ocr`）、語意模型 `not_downloaded`、日誌無錯誤。
- 打包版整套 e2e（一般模式，背景，臨時資料）：115 passed／0 failed／10 skipped／125 total。動效模式沒有跑。

### 備份與升級

- 保留的備份（沒有覆蓋或刪除）：
  - 遷移前（0025，僅資料庫）：`~/CreatorHub/backups/20261129T181110756Z-daily.sqlite`；另存一份到 `~/CreatorHub-backups/20261129T181110756Z-daily-schema0025/`（雜湊相同，避免被每日備份輪替清掉）。
  - 遷移後（0030，完整副本）：`~/CreatorHub-backups/20261129T232243Z-pre-0fdf197`（248 MB，`diff -rq` 無差異，`integrity_check` ok）。
  - installer 備份（0030）：`20261129T232450606Z-manual`（ok）。
- `upgrade --yes`（15:24:50–15:24:55）exit 0。
- 升級後：`/health` commit 0fdf197、built_at `2026-11-29T23:12:04.367Z`；launchd running（pid 43484，runs 1）；schema 30（最新 0030），0026～0030 的 `applied_at` 沒有改變，即沒有重跑；`integrity_check` ok；`server.prev`（9dad637）與 `app.prev` 在；err.log 0 位元組，level-50、level-60 為 0。
- 資料筆數與雜湊（升級前一刻、升級後、App 抽查後）相同，含 `library/` 303 個檔案。
- CLI：安裝的 `creatorhub.mjs` 與建置相同；`--help`、`mcp`（假權杖）exit 0。

### 實機抽查

- 搜尋索引：`asset_search` 55 列全部已索引、`assets_fts` 55 列；OCR ready 49、none 6、失敗 0；語意 55 待處理、向量 0（沒有模型）。沒有下載模型，`~/CreatorHub` 沒有 `.onnx`。
- 鑑權 API：既有 `creatorhub` MCP 連線（Agent 權杖，沒讀權杖）`server_status` 回 0fdf197，`assets_search`「任务」16 筆。
- 正式版 App（使用者核准電腦操作與全螢幕控制；只瀏覽、搜尋、拷貝一次圖片，沒有改內容）：
  - 素材庫搜尋「任务」16 筆，命中原因顯示「图中文字」與「作品」，狀態「索引完成」。語意模型提示有出現，沒有點。
  - 圖片右鍵「复制图片」出現「已复制」；剪貼簿類型含 PNG（只看類型）。剪貼簿因此被覆寫一次。沒有貼到其他 App。
  - **缺陷：頂欄的側欄開關、後退、前進按鈕用滑鼠點沒有反應。** 後退啟用時點擊無效；從後退按鈕拖曳會移動整個視窗（拖回原位）。推論：`.chrome`（`no-drag`）在 DOM 中排在 `.sb__top`、分頁列等 `drag` 區域之前，Electron 依順序計算拖曳區，後面的 `drag` 蓋掉按鈕；e2e 從網頁內送事件，碰不到原生拖曳區。
  - 選單「前往 › 后退」可以從素材庫回到編輯頁（第一次嘗試，之後「前进」可用）。**後續幾次前進／後退的結果不一致，沒有查明**：例如重開 App 後「全部作品 → 素材库 → 后退」停在編輯頁而不是全部作品，且「前进」反灰。需要前端重現確認。
  - 抽查結束後已結束 App（抽查開始前它沒有在執行）。偏好檔會記錄分頁等介面狀態。
- 倉庫公開，抽查截圖含真實內容，沒有提交。

### 回滾方式（尚未執行、沒有演練；任何一步都要使用者同意）

- 上一版：`~/Library/Application Support/qiu-creator/server.prev`（9dad637）與 `app.prev/qiu-creator.app`。資料庫已在 0030，9dad637 會拒絕啟動，不能只跑 `deploy/qc.sh rollback`。
- 方式 A（用 10:11 備份）：結束 App、停服務；先另存目前資料庫；用 `20261129T181110756Z-daily.sqlite` 取代 `data/creatorhub.sqlite` 並移走 `-wal`、`-shm`；再 `deploy/qc.sh rollback --yes`。**10:11 之後的資料庫修改會遺失**（到 15:33 為止上列各表與備份一致；之後新增的才會遺失，磁碟上的檔案仍在）。
- 方式 B（保留目前資料）：停服務後依序執行 `ASSET_SEMANTIC_VECTORS`、`ASSET_SEARCH_INDEX`、`VARIANT_SUMMARY_MARKS`、`AI_IMAGE_SOURCES`、`PUBLISHING` 的 `*_ROLLBACK_SQL`（`services/mac-server/src/db/migrations.ts`），再回滾。新功能的資料（索引、摘要、AI 來源、發送紀錄）會消失。

### NOT_VERIFIED

- 前進／後退的完整行為、⌘[ ⌘]（合成按鍵結果不明）、紅綠燈雙擊。
- 語意搜尋與找相似（沒有模型）、公眾號草稿箱直傳、發布資料面板、AI 圖入庫、選取工具條、Prompt 頁在真實資料上的行為。
- 圖片拷貝後貼到其他 App；動效模式 e2e；兩種回滾方式。

### 事故補查：舊服務寫入與自訂 SQL 函式（15:35）

qc-backend 提出：0029 的 trigger 呼叫 `search_fold`／`search_pinyin`，9dad637 沒有註冊，升級前寫入素材或作品可能報 `no such function`。查證結果：

- 真實資料庫的 `sqlite_master` 沒有任何物件（trigger、view、index、table）呼叫這兩個函式。0029、0030 的 13 個 trigger 只更新 `dirty`、插入佇列列或清 `assets_fts`。
- 9dad637 與 0fdf197 都在 `db/database.ts` 註冊這兩個函式（供查詢使用）。所以這個失敗情境不成立。
- 服務日誌（`mac-server.log`、`.log.1`、`.err.log`）沒有任何 `no such function`；15:21 之後沒有 warn 以上紀錄。
- 15:21:00 到升級完成（15:24:55），9dad637 只收到 2 次 `/health` 和 installer 的 `POST /api/v1/backups`（201）。沒有經它寫入素材或作品的請求。
- 同一時段 `change_log` 只有 49 筆 `asset.updated`（15:21:59～15:22:18，遷移那個行程的索引）和 1 筆備份。升級後到查詢時沒有新的寫入。`background_jobs` 沒有失敗。**沒有發現寫入失敗，清單是空的。**
- 升級後正式服務（唯讀）：`server_status` 回 0fdf197；`assets_search`「任务」16 筆；`works_search` 拼音 `renwu` 5 筆（拼音比對在 0fdf197 上正常）；索引 `dirty` 0、語意 failed 0。
- NOT_VERIFIED：升級後在真實資料上的寫入（沒有寫入發生，也沒有為此製造寫入）。臨時資料的打包版服務上傳素材與整套 e2e 的寫入路徑正常。

## 升級到 f3efcd2（2026-11-29～30，QC-150～154）：升級成功；實體滑鼠點擊未驗證

### Plan

1. 從 `f3efcd2` 開乾淨 worktree，建置、打包，檢查 undici 與啟動防護。
2. typecheck、lint、test、打包版 e2e（臨時資料）。
3. 完整備份後升級，核對 plist 標記、服務、資料與回滾對應。
4. 正式版 App 唯讀抽查；不下載語意模型。

### 建置與打包版冒煙（臨時資料夾、臨時埠）

- commit `f3efcd2d2ab2da90358b45a2d46026e114bbd78c`（無 `-dirty`），built_at `2026-11-30T05:19:11.551Z`；ad-hoc 簽名、未公證，`codesign --verify --deep --strict` 通過。
- undici 8.12.4 由 esbuild 打進 `server.mjs`（不在 `node_modules`）。onnxruntime-node 約 45 MB；`bin/qc-ocr` 在。
- 啟動防護（`HOME` 也指向臨時資料夾）：沒有 `CREATORHUB_HOME`、`$HOME/CreatorHub` 而沒有標記，兩者都 exit 2，沒有建立任何檔案。
- 帶標記啟動正常。`HTTPS_PROXY` 指向本機假代理（一律回 403，不對外連線）後觸發模型下載：undici 正常載入，代理依序收到 `hf-mirror.com`、`huggingface.co` 的 CONNECT；狀態顯示 `environment` 代理與各來源失敗原因；代理位址沒有出現在狀態與日誌；沒有 level-50 以上。

### 檢查結果

- `pnpm typecheck`、`pnpm lint`、`pnpm format:check` 通過。
- 測試：**1729 passed／1 failed／1730 total**。mac-server 704／1，其餘 1025／0（`apps/mac` 648 與 `agent-sdk` 60 在 mac-server 失敗後另外補跑）。
- 失敗：`services/mac-server/test/start-guard.test.ts`「refuses the real folder without the launchd marker, even spelled differently」，`Test timed out in 5000ms`，沒有斷言失敗。整套 mac-server 共 6 次都在這一項逾時，各次前後的 1 分鐘負載在 5.8～15 之間（另一個專案的 e2e 同時在跑）。
- 單獨跑該檔（21:26，負載約 13～14）：預設逾時 6／6 通過；診斷用 30 秒逾時加 verbose 再跑一次，6／6 通過，該項 3.5 秒。沒有改測試或逾時設定。
- 開發總監決定照常升級，測試另記 QC-155。
- 打包版整套 e2e（一般模式，背景，臨時資料）：125 passed／0 failed／10 skipped／135 total，7.8 分鐘，負載 8.4 → 5.6。動效模式沒有跑。

### 備份與升級（2026-11-30 03:58～03:59）

- 完整副本：`~/CreatorHub-backups/20261130T115855Z-pre-f3efcd2`（245 MB，`diff -rq` 無差異，`integrity_check` ok，schema 0030）。
- installer 備份：`20261130T115902298Z-manual`（ok）。
- `upgrade --yes`（03:59:02–03:59:06）exit 0，沒有觸發自動回滾。

### 升級後

- `/health` commit f3efcd2；launchd running（pid 73919，runs 1）。
- plist 有 `CREATORHUB_LAUNCHED_BY=launchd`（`plutil -lint` ok，launchd 環境也讀到）。
- 安裝的服務與 App 和建置產物相同；App、`qc-ocr` 簽名驗證通過。`server.prev`（0fdf197）與 `app.prev` 在。
- schema 30，沒有新遷移（0026～0030 的 `applied_at` 沒有改變），`integrity_check` ok。
- 資料快照（各表筆數與雜湊、`library/` 303 個檔案）：升級前、升級後、App 抽查後相同；只有 `change_log` 因安裝器備份多 1 筆（875 → 876）。
- 日誌：升級後只有 level-30，err.log 0 位元組。4xx 只有一次 `GET /api/v1/session` 401（03:59:16，CLI 假權杖檢查）。
- CLI `--help`、`mcp`（假權杖）exit 0。既有 `creatorhub` MCP 連線（Agent 權杖，沒讀權杖）`server_status` 回 f3efcd2，`assets_search`「任务」16 筆。
- 沒有下載語意模型：`~/CreatorHub` 沒有 `models/` 與 `.onnx`。

### 正式版 App 抽查（使用者同意重開；只瀏覽）

- 用選單「退出 qiu-creator」正常結束舊版（等同 ⌘Q），沒有跳出提示。
- **第一次開錯副本：** 以 App 名稱開啟時，macOS 開到發版 worktree 的建置（`qiu-creator-release/apps/mac/release/…`，bundle id 相同），不是安裝版。發現時 worktree 已移除。正常結束它，改用完整路徑開 `/Applications/qiu-creator.app`（行程路徑已核對），下列抽查全部在安裝版重做，結果相同；抽查後保持開著，畫面退回開啟時的編輯頁。
- LaunchServices 仍登記著建置目錄的舊副本（含 `qiu-creator-qc032`、本次 worktree 路徑）。沒有改系統登記。之後抽查要用完整路徑開啟並核對行程路徑；較早幾次升級的抽查沒有核對路徑。
- 電腦操作：本次的存取申請逾時沒有回應，用的是本會話先前已核准的 App 存取；全螢幕控制申請也逾時，所以只用背景操作。
- 選單「前往 › 后退／前进」：編輯頁 → 全部作品 → 素材库 之後，後退到全部作品、再後退到編輯頁、前進到全部作品、再前進到素材库，四步都正確。
- 頂欄側欄開關（收起、展開）、後退、前進：背景點擊（輔助使用 `AXPress`）有反應。**這不經過 macOS 的拖曳區判定，不能證明實體滑鼠點得動。**
- 「设置 › 素材搜索」：模型「未下载 · 约 413 MB」，來源顯示 hf-mirror.com 優先、Hugging Face 備援，連線為系統代理（macOS 網路設定）。沒有點「下载…」，沒有打開同意框。
- 每次開啟 App，影片編輯頁發兩次 video-understanding `estimate`（200）；`ai_jobs` 維持 32。
- 抽查畫面含真實內容，沒有提交截圖。

### 回滾方式（只跑過 dry run，沒有執行或演練；需使用者同意）

- 本次沒有新遷移，0fdf197 讀得了目前的資料庫：結束 App 後執行 `deploy/qc.sh rollback --yes`。
- plist 對應：升級、自動回滾、手動回滾都由執行 `qc.sh` 的 checkout 重寫 plist。用含 QC-152 的版本執行時 plist 帶標記，0fdf197 不讀這個變數。之後要再換回 f3efcd2，必須從含 QC-152 的 checkout 執行；從更舊的 checkout 寫出的 plist 沒有標記，新版會拒絕啟動，手動回滾不會自動換回。
- 資料備份見上；先前各次備份沒有刪除。

### NOT_VERIFIED

- 頂欄按鈕與紅綠燈用實體滑鼠點擊；⌘[ ⌘]。
- 下載同意框的內容；語意模型實際下載、語意搜尋與找相似。
- QC-151 全文指令、QC-154 選單方向鍵在正式版與真實資料上的行為。
- 動效模式 e2e；回滾實際執行；自動回滾在實機上的行為（只有安裝程式單元測試）。

## 升級到 8b95bfe（2026-12-01，CoverCard 無限重繪修正、QC-155）：升級成功

### 範圍

- 使用者同意「修好合併後就發版」（決策記錄 2026-12-01）。固定用 `8b95bfe`，不含之後的 main（migration 0031 不在內）。
- 出貨內容相對 f3efcd2：CoverCard 重繪修正、固定關閉的 v2 開發用介面、QC-155 測試整理；服務原始碼沒有變，沒有新遷移。

### 建置與檢查

- 安裝版 commit `8b95bfe6b03da43f5cf11391be2d8840d711f46a`（無 `-dirty`），built_at `2026-12-01T15:18:06.599Z`，**最高 migration id `0030`**；ad-hoc 簽名、未公證，`codesign --verify --deep --strict` 通過。
- 沒有執行打包出的 `server.mjs`（升級由 launchd 啟動除外）。
- `pnpm typecheck`、`pnpm lint`、`pnpm format:check` 通過；`pnpm test`（一次一個套件）**1774 passed／0 failed／1774 total**，結束時 1 分鐘負載 14。
- 打包版整套 e2e（一般模式，臨時資料，等 qc-bugfix 釋放測試鎖後執行，08:07–08:19）：**131 passed／7 failed／16 skipped／154 total**。
  - 7 個失敗都需要把外框切到 v2：`shell-switch`、`shell-v2-from-v1`、`shell-v2-sidebar-width`（2 個）、`shell-v2`、`ui-components` 的 v2 項、`work-v2`。打包版固定 v1、沒有開關，所以找不到開關或 `data-shell` 一直是空的。這是這些測試沒有在打包版略過，不是出貨行為錯誤。
  - `shell-v2-from-v1` 的第一步（v1、發布資料有封面裁切框、含 React commit 次數偵測）通過，失敗在下一步切 v2；記錄中沒有 `Maximum update depth`。
  - 開發版建置上的這些測試我沒有重跑。`apps`、`packages`、`services`、`e2e` 與修正 commit `1ceb611` 沒有差異；該 commit 的記錄（`qc161-m2/render-loop.md`）是 v1 全套一般 138／0／16、動效 139／0／15。
  - 動效模式本次沒有跑。

### 備份與升級

- 完整副本：`~/CreatorHub-backups/20261201T162104Z-pre-8b95bfe`（250 MB，`diff -rq` 無差異，`integrity_check` ok，schema 0030）。
- installer 備份：`20261201T162118950Z-manual`（ok）。
- `upgrade --yes`（08:21:18–08:21:25）exit 0，先寫 plist 再換版，沒有觸發自動回滾。升級前正式版 App 沒有在執行。

### 升級後

- `/health` commit 8b95bfe；launchd running（pid 61897，runs 1）；plist 有 `CREATORHUB_LAUNCHED_BY=launchd`。
- 安裝的服務與建置產物相同，App 的 `app.asar` 相同、簽名驗證通過。`server.prev`（f3efcd2）與 `app.prev` 在。
- schema 0030（30 筆，`applied_at` 沒有改變），`integrity_check` ok。
- 資料快照（各表筆數與雜湊、`library/` 303 個檔案）：升級前、升級後、App 抽查後相同；只有 `change_log` 因安裝器備份多 1 筆。
- 日誌只有 level-30，err.log 0 位元組；唯一的 4xx 是假權杖 CLI 檢查的 `GET /api/v1/session` 401。
- CLI `--help`、`mcp`（假權杖）exit 0；既有 `creatorhub` MCP 連線（Agent 權杖，沒讀權杖）回 8b95bfe，`assets_search`「任务」16 筆。

### 正式版 App 抽查（只看，不改內容）

- 以完整路徑開 `/Applications/qiu-creator.app`，行程路徑核對無誤。
- v1 外觀；「设置 › 关于」只有版本、構建時間、資料目錄，沒有介面版本開關。
- App 恢復的分頁停在發布資料，封面裁切框可見（捲動過右側面板）。渲染行程 CPU：
  - 背景 16 秒：`%cpu` 每秒取樣都是 0.0，累計 CPU 時間 1.10 → 1.10 秒；
  - 拉到前景後 15 秒：全為 0.0，1.13 → 1.13 秒；
  - 看過設定頁再回到該畫面後 30 秒：1.35 → 1.38 秒。
- 沒有在舊版上量對照值（升級前 App 沒有開；舊版的空轉情形見修正記錄）。
- 5180 埠沒有監聽。仍在執行的開發版 Electron 屬於其他會話的測試（`qiu-creator-qc161-backend-m4`），沒有動。
- 抽查後 App 保持開著。

### 回滾方式（只跑過 dry run，需使用者同意）

- 沒有新遷移：結束 App 後從含 QC-152 的 checkout 執行 `deploy/qc.sh rollback --yes`，回到 f3efcd2（會帶回 CoverCard 空轉問題）。

### NOT_VERIFIED

- 其他平台頁籤與其他作品的發布資料 CPU；拖曳裁切框（會寫入，沒有做）。
- 回滾實際執行；動效模式 e2e；開發版建置上的 7 個 v2 測試（本次）。

## 升級到 433d757（2026-12-02，QC-161 M7：v2 成為預設）：升級成功

### Plan

1. 從 `433d757` 開乾淨 worktree，建置、打包。
2. 打包版 `pnpm gate --app`；紅燈先回報總監。
3. 全綠後完整備份、升級，核對 0031、plist、資料。
4. 正式版 App 抽查（只看）；寫發布說明。

### 版本

- 安裝版服務 commit `433d75788d1ceab5ceb096af3e67169eba1addee`（無 `-dirty`），built_at `2026-12-03T05:40:48.281Z`，版本 0.1.0（App 檔案的 CFBundleShortVersionString 是 0.0.0；「設定 › 關於」顯示服務版本）。**最高 migration id `0031`**（`variant_revision_actor`，三個可為空的欄位）。
- 打包用 `433d757`；之後 main 前進到 `9ec6919`，只多了 `e2e/specs/ui-components.spec.ts`（產品程式沒變），所以 gate 第二次在 `9ec6919` 上跑，App 與服務建置沿用。
- 簽名：ad-hoc、未公證，`codesign --verify --deep --strict` 通過；`qc-ocr` 簽名通過；安裝的服務與建置產物相同，`app.asar` 相同。
- 發布說明：[release-notes.md](../qc161/release-notes.md)（含 0031 回滾說明）。

### 發版 gate（`pnpm gate --app`，打包版，一般／動效／v1 三條 lane）

- 第一次（`433d757`，開始負載 3.2，共 1083 秒）：typecheck、lint、format 通過；unit 1846／0／1846（12 個套件）；e2e 一般 220 passed／1 failed／11 skipped／232，動效 220／1／11／232，v1 160／0／10／170。唯一紅燈 `ui-components.spec.ts:179`：點不到「開啟元件總覽」，因為打包版依決定不顯示元件總覽（error-context 顯示已在「設定 › 關於」頁、沒有該按鈕）。已回報總監，不放寬測試。
- 測試專員修 spec（打包版改為斷言按鈕不存在），合併為 `9ec6919`。
- 第二次（`9ec6919`，開始負載 1.9，共 1057 秒）：全綠。
  - typecheck 16 秒、lint 33 秒、format 11 秒：ok。
  - unit 33 秒：1846 passed／0 failed／1846 total，12 個套件。
  - e2e：一般 221 passed／0 failed／0 flaky／11 skipped／232；動效 221／0／0／11／232（991 秒）；v1 退路 160／0／0／10／170（334 秒）。v1 lane 排除 37 個 v2 only，known 0。啟動 e2e 時負載 7.2，結束時 8.8（均 < 15）。
  - 這包含打包版動效 lane 與 shell-switch（切回舊版再切回）。

### 備份與升級（2026-12-02 22:20，UTC 12-03 06:20）

- 升級前正式版 App 沒有在執行。
- 完整副本：`~/CreatorHub-backups/20261203T062041Z-pre-9ec6919`（654 MB，`diff -rq` 無差異，`integrity_check` ok，schema 0030）。這份含使用者已下載的語意模型（`models/` 2 個 `.onnx`），沒有動。
- installer 備份：`20261203T062049200Z-manual`（ok）。
- `upgrade --yes`（22:20:49–22:20:57）exit 0，沒有自動回滾。

### 升級後

- `/health` commit 433d757；launchd running（pid 65461，runs 1）；plist 有 `CREATORHUB_LAUNCHED_BY=launchd`，`plutil -lint` ok。
- `server.prev` 是 8b95bfe，`app.prev` 在。
- schema：`0031 variant_revision_actor`（`applied_at` 2026-12-03T06:20:55Z），`0030` 沒有重跑；`integrity_check` ok；`platform_variant_revisions` 多了 `actor`、`applied_from`、`undo_of` 三欄。
- 資料快照（各表筆數與雜湊用升級前固定的欄位，含 `library/` 316 個檔案、模型目錄）：升級前、升級後、App 抽查後相同；只有 `schema_migrations`（30 → 31 筆）與 `change_log`（安裝器備份）按預期變化。
- 日誌升級後只有 level-30，err.log 0 位元組；唯一的 4xx 是假權杖 CLI 檢查的 `GET /api/v1/session` 401。
- CLI `--help`、`mcp`（假權杖）exit 0。

### 正式版 App 抽查（只看，不改內容）

- 以完整路徑開 `/Applications/qiu-creator.app`（行程路徑核對無誤，沒有發版 worktree 的行程）。偏好檔沒有存過 `shell`，第一次啟動就是 **v2**：頂列分頁、創作／適配／發布模式列、檢查器按鈕、狀態列的「已儲存」；紅綠燈在左上角，側欄開關緊接在右邊，沒有被蓋住。
- 「設定 › 關於」：有「使用舊版介面」開關（目前關）；**沒有**「元件總覽 · v2」和「設計樣本 · v2 token」。我沒有切換開關（會改使用者的介面偏好）；切回舊版與切回 v2 靠打包版 gate 的 shell-switch。
- 渲染行程 15 秒 CPU 0.0%（0.33 → 0.33 秒）。
- 抽查畫面含真實內容，沒有提交截圖。

### 回滾方式（只有說明，沒有執行；需使用者同意）

- 0031 是加法，但 8b95bfe 不認得它：回滾要先對資料庫執行 `VARIANT_REVISION_ACTOR_ROLLBACK_SQL`（`services/mac-server/src/db/migrations.ts`），再結束 App，從含 QC-152 的 checkout 執行 `deploy/qc.sh rollback --yes`。
- 或用升級前備份 `20261203T062041Z-pre-9ec6919` 還原（備份之後的修改會遺失）。

### 其他發現

- 5180 埠有人在用：`node scripts/dev.mjs`（pid 45299，cwd 為主 checkout `apps/mac`，20:55 啟動），是總監的開發版，不是這次發版留下的，沒有動。

### NOT_VERIFIED

- 打包版動效的實際觀感（只有 gate 的動效 lane）；v1 退路在真實資料上的樣子（沒有切換）；紅綠燈雙擊與實體滑鼠點擊。
- 回滾（0031 rollback SQL 與 `qc.sh rollback`）實際執行。
- 語意搜尋在真實資料上的行為（本次沒有觸發）。

## 升級到 b3e0cfc（2026-12-03，QC-189～193：介面調整）：升級成功

### 範圍

- 使用者 2026-12-03「現在發版」。固定用 `b3e0cfc57d200ccf154e931f17b77c3b2c785523`（從 433d757 起只有 `apps/mac`、`e2e`、`packages/i18n` 與文件；`services/`、`packages/contracts`、`packages/installer`、`deploy/`、鎖檔、各 `package.json` 都沒有變，沒有新遷移）。
- 內容：QC-189（側欄搜尋靜止不像被選中）、QC-190（側欄底欄對齊狀態列）、QC-191（階段小標籤在頂列正中、側邊欄入口一套、⌥⌘0／⌃⌘1–6、分頁列可捲動並恢復「已經開啟」提示）、QC-192（發布傳送結果不再是小捲動框）、QC-193（作品卡草稿標記）。發布說明見 [release-notes.md](../qc161/release-notes.md)。

### 版本

- 安裝版服務 commit `b3e0cfc57d200ccf154e931f17b77c3b2c785523`（無 `-dirty`），built_at `2026-12-03T23:07:29.744Z`，版本 0.1.0；**最高 migration id `0031`**。
- ad-hoc 簽名、未公證，`codesign --verify --deep --strict` 通過；`qc-ocr` 簽名通過；安裝的服務與建置產物相同，`app.asar` 相同。

### 發版 gate（`pnpm gate --app`，打包版，一般／動效／v1 三條 lane）

- 15:07–15:29，共 1303 秒，開始負載 4.8；全綠，第一次就過：
  - typecheck 21 秒、lint 40 秒、format 15 秒：ok。
  - unit 46 秒：1846 passed／0 failed／1846 total，12 個套件。
  - e2e 一般 231 passed／0 failed／0 flaky／11 skipped／242（634 秒）；動效 231／0／0／11／242（1217 秒）；v1 退路 169／0／0／10／179（485 秒，排除 38 個 v2 only，known 0）。三條 lane 啟動時負載 10.6（< 15），結束時 14.95。
- 本次沒有紅燈，沒有放寬或重跑任何測試。

### 備份與升級（15:29–15:30）

- 升級前正式版 App 沒有在執行。
- 完整副本：`~/CreatorHub-backups/20261203T232957Z-pre-b3e0cfc5`（658 MB，`diff -rq` 無差異，`integrity_check` ok，schema 0031）。
- installer 備份：`20261203T233002688Z-manual`（ok）。
- `upgrade --yes`（15:30:02–15:30:10）exit 0，沒有自動回滾。

### 升級後（只用唯讀方式；沒有對真實資料跑測試或自動操作，沒有執行打包出的 `server.mjs`）

- `/health` commit b3e0cfc；launchd running（pid 27359，runs 1）；plist 有 `CREATORHUB_LAUNCHED_BY=launchd`，`plutil -lint` ok。
- `server.prev` 是 433d757，`app.prev` 在。
- **migration 仍是 0031**（31 筆，沒有新增或重跑）；`integrity_check` ok。
- 資料快照（各表筆數與雜湊用安裝前固定的欄位，含 `library/` 320 個檔案、模型目錄 2 個 `.onnx`）：安裝前、安裝後、App 開啟後完全相同；只有 `change_log` 因安裝器備份多 1 筆（3568 → 3569）。
- 日誌升級後只有 level-30，err.log 0 位元組；唯一的 4xx 是假權杖 CLI 檢查的 `GET /api/v1/session` 401。CLI `--help`、`mcp`（假權杖）exit 0。

### 正式版 App 抽查（只看，不改內容）

- 以 `open -g /Applications/qiu-creator.app` 開啟，行程路徑核對無誤（沒有發版 worktree 的行程）。偏好檔沒有存過 `shell`，第一次啟動就是 **v2**。
- 頂列正中有階段小標籤（目前階段「創作」）；側欄的搜尋靜止時沒有被選中的底色；側欄底欄（設定圖示與「本機服務正常」）和作品底部的狀態列同一水平；作品右側只有一顆側邊欄開關。
- 渲染行程空閒 15 秒 CPU 0.0%（0.22 → 0.22 秒）。
- 我沒有展開小標籤、沒有按快捷鍵（會改畫面狀態；手動按鍵由使用者試）。抽查畫面含真實內容，沒有提交截圖。

### 回滾方式（只有說明，沒有執行；需使用者同意）

- 回到 433d757：結束 App 後從含 QC-152 的 checkout 執行 `deploy/qc.sh rollback --yes`。兩版都是 0031，不用動資料庫。
- 或用升級前備份 `20261203T232957Z-pre-b3e0cfc5` 還原（備份之後的修改會遺失）。

### NOT_VERIFIED

- ⌃⌘1–6、⌥⌘0／⌥⌘1–3 在真實 macOS 與輸入法下會不會被攔截。
- 階段小標籤滑過展開、分頁列捲動、「已經開啟」提示在正式版上的實際觀感（只有 gate 的 e2e）。
- 回滾實際執行。

## 升級到 ff22c332（2026-12-04，QC-194～199、201、202：介面調整）：服務升級成功；App 端抽查待使用者重開後做

### 範圍

- 使用者 2026-12-04「現在發版」。固定用 `ff22c332edcf919034b5740fdb62013904305f5e`。相對 b3e0cfc5：`apps/mac`、`e2e`、`packages/i18n`、`packages/platform-preview`、新的內部套件 `packages/platform-icons`（QC-198，Simple Icons 的三個 CC0 字形，記在 `docs/dependencies.md`；不是 npm 依賴）和文件。`services/`、`packages/contracts`、`packages/installer`、`deploy/` 沒有變；鎖檔只多了這個工作區套件，沒有新的外部依賴；沒有新遷移。
- 內容：QC-197（階段扇形、作品分頁只在作品頁）、QC-196（「已儲存」只留狀態列）、QC-198（平台真實圖標，視頻號暫代）、QC-194、QC-195、QC-199、QC-201；QC-202 只改測試。發布說明見 [release-notes.md](../qc161/release-notes.md)。

### 版本

- 安裝版服務 commit `ff22c332edcf919034b5740fdb62013904305f5e`（無 `-dirty`），built_at `2026-12-05T07:16:23.138Z`，版本 0.1.0；**最高 migration id `0031`**。
- ad-hoc 簽名、未公證，`codesign --verify --deep --strict` 通過；`qc-ocr` 簽名通過；安裝的服務與建置產物相同，`app.asar` 相同。沒有執行打包出的 `server.mjs`。

### 發版 gate（`pnpm gate --app`，打包版，一般／動效／v1 三條 lane）

- 23:16–23:40，共 1411 秒，開始負載 4.8；全綠，第一次就過：
  - typecheck 19 秒、lint 37 秒、format 14 秒：ok。
  - unit 44 秒：1853 passed／0 failed／1853 total，13 個套件。
  - e2e 一般 242 passed／0 failed／0 flaky／11 skipped／253（855 秒）；動效 242／0／0／11／253（1330 秒）；v1 退路 176／0／0／10／186（433 秒，排除 40 個 v2 only，known 0）。三條 lane 啟動時負載 8.0（< 15），結束時 11.8。
- 沒有紅燈，沒有放寬或重跑任何測試。

### 備份與升級（23:40）

- 完整副本：`~/CreatorHub-backups/20261205T074032Z-pre-ff22c332`（660 MB，`diff -rq` 無差異，`integrity_check` ok，schema 0031）。
- installer 備份：`20261205T074041112Z-manual`（ok）。
- `upgrade --yes`（23:40:40–23:40:47）exit 0，沒有自動回滾。
- 升級時使用者的 App（12-03 15:30 啟動，pid 28537）開著，沒有動它；它仍是舊版畫面，要使用者自己 ⌘Q 再重開（總監指示：可能有未存內容）。

### 升級後（只用唯讀方式；沒有對真實資料跑測試或自動操作）

- `/health` commit ff22c332；launchd running（pid 10600，runs 1）；plist 有 `CREATORHUB_LAUNCHED_BY=launchd`，`plutil -lint` ok。
- `server.prev` 是 b3e0cfc5（回滾目標），`app.prev` 在。
- **migration 仍是 0031**（31 筆，沒有新增或重跑）；`integrity_check` ok。
- 資料快照（各表筆數與雜湊用安裝前固定的欄位，含 `library/` 320 個檔案、模型目錄 2 個 `.onnx`）：安裝前與安裝後完全相同；只有 `change_log` 因安裝器備份多 1 筆（3570 → 3571）。
- 日誌升級後只有 level-30，err.log 0 位元組。CLI `--help`、`mcp`（假權杖）exit 0。
- 偏好檔沒有存過 `shell`（重開後會是 v2）。

### 回滾方式（只有說明，沒有執行；需使用者同意）

- 回到 b3e0cfc5：結束 App 後從含 QC-152 的 checkout 執行 `deploy/qc.sh rollback --yes`。兩版都是 0031，不用動資料庫。
- 或用升級前備份 `20261205T074032Z-pre-ff22c332` 還原（備份之後的修改會遺失）。

### NOT_VERIFIED

- **App 端抽查全部未做**：首次啟動是 v2、階段扇形（左下角、滑過展開）、作品分頁在其他頁收成「已開 N 個作品」、狀態列的「已儲存」、平台真實圖標與視頻號暫代圖標、圖示列的頂列。等使用者自己重開 App 後，由總監另行通知再做。
- 扇形在真實滑鼠與觸控板上的手感（展開時機、雙指縮放）。
- 回滾實際執行。

## 發版 2d236453（2026-12-14）：Mac 部署與 iPhone 內部 TestFlight 0.2.0 (23)

### 範圍

- 使用者 2026-12-14 要求發版（總監轉達原話「做完直接發版」）；關閉執行中的 Mac App 並更新，使用者同意（原話「可以，關掉更新」）。固定用 `2d236453ca0946ada244f7f38ec5f1baba513bd9`。
- 相對已安裝的 `2ba8a11c`：Bot 頁首、液態玻璃、漸進模糊、吉祥物（mobile-bot-parity）、mobile-bot-scroll、mobile-dark-blur、mobile-bot-cleanup（撤回、刪除與動畫）；後端 mobile-bot-cleanup-api（migration **0036** `bot_message_removal`：`bot_tasks` 加 `text_recalled_at`、`reply_deleted_at`；`DELETE /api/v1/bot/tasks/:id/text`、`/reply`）；memory-retract-test。mobile 新增三個原生模組（`expo-linear-gradient`、`@react-native-masked-view/masked-view`、`@shopify/react-native-skia`），所以 iOS 原生建置完整重來。

### Mac：打包版 gate

- `pnpm gate --app`（打包版，15:33–15:58，共 1491 秒，開始負載 5.0）：全綠，沒有紅燈，沒有放寬或重跑任何測試。
  - typecheck 20 秒、lint 47 秒、format 17 秒：ok。
  - unit 60 秒：2056 passed／0 failed／2059 total（3 項跳過），14 個套件。
  - e2e 一般 300 passed／0 failed／0 flaky／11 skipped／311（947 秒）；動效 300／0／0／11／311（1385 秒）；v1 退路 210／0／0／10／220（388 秒，排除 51 個 v2 only，known 0）。一般與動效 total 相同。三條 lane 啟動時負載 7.2，結束時 9.7。
- 打包版 `codesign --verify --deep --strict` 通過；`qc-ocr` 簽名通過。沒有執行打包出的 `server.mjs`，也沒有跑 `smoke-artifact`。

### Mac：備份與部署（16:07）

- 完整副本：`~/CreatorHub-backups/20261214T235830Z-pre-2d236453`（1.0 GB，`diff -rq` 無差異，`integrity_check` ok，schema 0035）。
- LoopX 升級前檢查：`run`、`worker.py`、`worker.sb` 與安裝的 `loopx/lib` 相同，`runtime.py doctor` 通過（2.4.2／Python 3.11.15／Node 22.23.3／SQLite 3.51.3）。
- 升級前以選單「退出 qiu-creator」正常結束使用者開著的 App（pid 99382，12-13 15:19 起從 `app.prev` 副本執行；升級會換掉 `app.prev`，所以先退出）。沒有強制結束。
- installer 備份：`20261215T000732917Z-manual`（ok）。`upgrade --yes`（16:07:32–16:07:39）exit 0，沒有自動回滾。
- 升級後：
  - `/health` commit `2d236453`、built_at `2026-12-14T23:32:53.866Z`、版本 0.1.0（App 檔案版本欄仍是 0.0.0）；launchd running（pid 2092，runs 1）；plist 有 `CREATORHUB_LAUNCHED_BY=launchd`，`CREATORHUB_LOOPX_DIR` 指向 `~/Library/Application Support/qiu-creator/loopx`。
  - **0036 已套用**（`applied_at` 2026-12-15T00:07:38Z），`bot_tasks` 有 `text_recalled_at`、`reply_deleted_at`；0035 沒有重跑；`integrity_check` ok。
  - `server.prev` 是 `2ba8a11c`（回滾目標），`app.prev` 在；安裝的服務與建置產物相同，`app.asar` 相同，簽名通過。
  - 資料快照（各表筆數與雜湊，含 `library/` 551 個檔案、模型目錄 2 個 `.onnx`）：安裝前與安裝後相同；只有 `schema_migrations`（35 → 36 筆）與 `change_log`（安裝器備份）按預期變化。
  - 日誌升級後只有 level-30，err.log 0 位元組；唯一的 4xx 是假權杖 CLI 檢查的 `GET /api/v1/session` 401。CLI `--help`、`mcp`（假權杖）exit 0。
- App 以 `open -g /Applications/qiu-creator.app` 重開，行程路徑為 `/Applications/qiu-creator.app/Contents/MacOS/qiu-creator`（沒有 `app.prev` 或發版 worktree 的行程）；畫面是 v2，空閒 10 秒渲染 CPU 0.0%。

### iOS：TestFlight 0.2.0 (23)

- 來源 `2d236453`。App Store Connect 上已有 build 19–22（22 是 12-14 05:23 上傳），總監原指示的「接 18」已過期，改用 `asc builds next-build-number` 算出的 **23**。
- 上傳身分：`com.qiuge.creatorhub`、版本 0.2.0、build 23；IPA 簽章驗證通過，描述檔為 `iOS Team Store Provisioning Profile`，`aps-environment` 是 production；`ExportOptions.plist` 的 `testFlightInternalTestingOnly` 為 true。IPA 29,495,903 位元組，SHA-256 `f62647b23e40427124868f094164d2bde31894ea13dec413af48e2c50067dd1a`。
- 16:20 上傳，Apple 回報 `processingState` **VALID**；`internalBuildState` **IN_BETA_TESTING**、`externalBuildState` NOT_APPLICABLE；加密聲明 `usesNonExemptEncryption=false`；測試說明（zh-Hans）已加。沒有 beta app review 送審紀錄，沒有外部群組。Internal 群組（自動取得所有 build）的測試員可見；`asc builds groups list` 回 0 個明確群組是因為它是自動群組。
- 過程中遇到兩個問題，都在上傳前，沒有任何東西傳到 Apple：
  1. `pod install` 在沒有 UTF-8 語系時 Ruby 編碼錯誤（`LANG`／`LC_ALL=en_US.UTF-8` 後正常）。
  2. `asc workflow run testflight_internal` 封存出的 IPA build 號是 3：Expo 產生的 `Info.plist` 把 CFBundleVersion 寫死成 `app.json` 的 `buildNumber`，工作流的 `CURRENT_PROJECT_VERSION=23` 不生效，Apple 回 "The bundle version must be higher than the previously uploaded version"。改成照 `deploy/mobile-testflight.sh` 的做法，先把 `ios/app/Info.plist` 的 CFBundleVersion 設 23，再 `asc xcode archive`（確認封存內是 23）、`export`、`publish --upload-only`，再補加密與測試說明。建議之後把這一步補進工作流（見交付訊息）。

### 回滾方式（只有說明，沒有執行；需使用者同意）

- Mac 回到 `2ba8a11c`：0036 只加欄位，但 `2ba8a11c` 不認得它。結束 App 後，先在停服狀態對資料庫執行 `BOT_MESSAGE_REMOVAL_ROLLBACK_SQL`（`services/mac-server/src/db/migrations.ts`，會刪掉 `text_recalled_at`、`reply_deleted_at` 與 0036 記錄，已撤回／刪除的標記會消失），再 `deploy/qc.sh rollback --yes`。或用備份 `20261214T235830Z-pre-2d236453` 還原（備份之後的修改會遺失）。LoopX 的 `state/` 不在備份內，另行保全。
- iOS：TestFlight 上舊的 build 22 仍可用；不需要刪除 build 23（可在 App Store Connect 讓它過期）。

### NOT_VERIFIED

- 使用者 iPhone 實機安裝 0.2.0 (23)、Bot 新頁面與撤回／刪除動畫、APNs 登記與鎖屏送達。
- 0036 的撤回與刪除在真實資料上的行為（沒有對真實資料做任何寫入）；回滾實際執行。
- Mac App 重開後只看了一張畫面，沒有逐頁抽查。

## 發版 7182be56（2026-12-15）：iPhone 內部 TestFlight 0.2.0 (24)

- **範圍：** 只發手機，不部署 Mac（使用者 2026-12-15 睡前授權今晚發版，經總監轉達）。內容：Bot 訊息長按選單（複製、選取文字、查看技術細節、刪除）、首頁頂部第二版漸層模糊。
- **提交：** origin/main `7182be56`（固定，不含之後合併的外出連線程式）。
- **建置前檢查：** `apps/mobile` `tsc` 通過；`pnpm test` 254 passed／0 failed／254 total。
- **不需更新 Mac 服務：** 與已部署的 `2d236453` 比對，`services/`、`packages/`、資料庫 migration 沒有變動；手機端新增的程式沒有新的 `/api/v1` 呼叫（長按選單的刪除沿用 0036 已有的 `DELETE /api/v1/bot/tasks/:id/...`）。
- **流程：** 這次是第一次完整跑修正後的 `testflight_internal` 工作流（`2e6c5a16`），十一個步驟全部成功，包含新加的 `verify_archive`。`QC_IOS_BUILD_NUMBER` 由 `asc builds next-build-number` 取得，ASC 上前一版是 23，所以這版是 **24**；`CFBundleVersion` 沒有再被 Expo 寫死的舊值卡住。
- **Apple 狀態：** build id `0ccd84fc-33e4-4c49-b6b4-82a3ed2feb4f`，`processingState` VALID，`usesNonExemptEncryption=false`，`internalBuildState` IN_BETA_TESTING，`externalBuildState` NOT_APPLICABLE；沒有送外部審核。測試說明（zh-Hans）已填。
- **清理：** 刪除 `apps/mobile/.asc/runs` 與 `~/Library/Caches/qiu-creator-TestFlight/build-24`。
- **NOT_VERIFIED：** 實機安裝 build 24、長按選單與漸層模糊的實際畫面、刪除在真實資料上的行為；IPA 簽章與描述檔沒有逐項重驗（上一版驗過，工作流沒變）。

## 發版 8829ca08（2026-12-15）：Mac 部署（強化 API 鑑權）

- **內容：** 強化 API 鑑權；AI 生圖費用未知時一定先確認；外出連線的 Mac 端（預設關閉）；手機用的小圖與預覽圖；migration 0037（`device_certificates`）。
- **提交：** 本機分支 `release/mac-20261215` 的 `8829ca08`（部署時尚未推送）。工作樹乾淨、非 dirty 建置。
- **打包：** `pnpm install --frozen-lockfile`、`pnpm build`（services/mac-server，frpc 15,608,002 bytes 與固定版本一致）、`pnpm package`；`codesign --verify --deep --strict` 通過。
- **`pnpm gate --app`**（09:24 起，1910 s，開始負載 8.5）：
  - typecheck 36 s、lint 91 s、format 29 s，全綠。
  - 單元測試 2197 passed／0 failed／2202 total（14 個套件）。
  - e2e 一般 303／0／11 skipped／314 total（1177 s）；動效 303／0／11／314（1589 s）；v1 退路 213／0／10／223（522 s）。一般與動效 total 相同；三條 0 failed。lane 開始負載 14.9，結束 14.5。
- **部署前：** LoopX 三個檔案與執行環境一致，doctor 通過；`~/CreatorHub` 完整備份 `~/CreatorHub-backups/20261215T181027Z-pre-8829ca08`（1.0 GB，`diff -rq` 相同，備份庫 `integrity_check` ok、works 45、schema 0036）。
- **App：** 關閉前確認進程只有主程序、gpu-process 與 utility，沒有任何 `--type=renderer`，視窗清單也無視窗（無編輯中內容），再用 AppleEvent 正常結束（沒有 kill）。
- **部署：** `deploy/qc.sh upgrade --yes` 成功（10:24:31–10:24:41），installer 備份 `20261215T182431559Z-manual`；上一版服務保留為 `server.prev`（`2d236453`），舊 App 為 `app.prev`。
- **部署後確認：**
  - `/health` 回報 commit `8829ca08`、版本 0.1.0；launchd running，plist 仍有 `CREATORHUB_LAUNCHED_BY`、`CREATORHUB_LOOPX_DIR`。
  - migration 0037 已套用；`integrity_check` ok；各表筆數與部署前一致（works 45、paired_devices 7），只多了新表 `device_certificates`（0 筆）與 schema 版本 36→37。
  - 服務目錄與 App 的 `build-info`、`app.asar` 與建置一致；App 簽章驗證通過。
  - 不帶權杖對 `/api/v1/session` 做一次 GET：401。
  - 外出連線維持關閉：沒有 frpc 程序，沒有 8443 的監聽；沒有執行 `relay-import`，也沒有動中轉伺服器。
  - `mac-server.err.log` 0 bytes；日誌近 400 行沒有 warn 以上等級。
  - App 已用 `open -g /Applications/qiu-creator.app` 重開（路徑正確），渲染程序 CPU 0.0%。
- **還原：**
  - 一般：`deploy/qc.sh rollback --yes`（服務回 `server.prev`，App 回 `app.prev`）。
  - 因 0037 已套用，回滾前先在停止服務的資料庫上執行 0037 的還原 SQL（`services/mac-server/src/db/migrations.ts` 的 `DEVICE_CERTIFICATES_ROLLBACK_SQL`），或直接用上述備份還原整個資料目錄。**這次都沒有執行。**
- **NOT_VERIFIED：** 現有手機的實機連線（資料庫裡配對紀錄筆數不變，沒有用手機實測）；App 畫面逐頁檢查（只確認程序健康）；外出連線開啟後的行為；0037 的還原 SQL 實跑。

## 發版 80e802ff（2026-12-15）：Mac 部署、iPhone TestFlight 0.2.0 (25)、中轉就緒

- **內容：** 手機端外出連線（登記、連線頁、診斷、外出看圖與影片）、Mac 中轉入口的路徑處理、整條鏈路的自動測試；沒有新的 migration（資料庫維持 0037）。第一次嘗試 `760a4d1d` 因 typecheck 與單元測試紅燈沒有部署，修正後以 `80e802ff` 重做。
- **打包：** `pnpm install --frozen-lockfile`、service `pnpm build` 與 `pnpm build:frpc`（frpc 以固定 SHA-256 核對）、`pnpm package`；`codesign --verify --deep --strict` 通過；工作樹乾淨。
- **`pnpm gate --app`**（12:47 起，1757 s，開始負載 4.5）：
  - typecheck 24 s、lint 65 s、format 20 s，全綠。
  - 單元測試 2222 passed／0 failed／2225 total（14 個套件，不含 apps/mobile 的輸出格式；90 s）。略過項目：`mac-server test/bot-loopx.test.ts` 2/6、`test/bot.test.ts` 1/22（既有的環境略過）。`relay-phone.test.ts` 13 項全部執行、0 略過；`relay-tunnel.test.ts` 16 項全部通過（用真的 frpc）。
  - apps/mobile 單元測試另計：360 passed／0 failed／0 skipped。
  - e2e 一般 303／0／11 skipped／314（1095 s）；動效 303／0／11／314（1560 s）；v1 退路 213／0／10／223（507 s）。一般與動效 total 相同；lane 開始負載 7.5，結束 15.4。
- **部署前：** LoopX 三個檔案與環境一致，doctor 通過；`~/CreatorHub` 完整備份 `~/CreatorHub-backups/20261215T…-pre-80e802ff`（1.0 GB，與原資料逐檔比對相同，備份庫完整性 ok、作品 45、schema 0037）。
- **關閉 App 的判斷：** 系統閒置約 20011 秒，比 App 重開後的執行時間（3 小時 12 分）長，表示重開後沒人碰過；再用 AppleEvent 正常結束（沒有 kill）。
- **部署：** `deploy/qc.sh upgrade --yes` 成功，installer 備份 `20261215T213758825Z-manual`；上一版服務保留為 `server.prev`（`8829ca08`），舊 App 為 `app.prev`。
- **部署後確認：** `/health` 回報 `80e802ff`；launchd running，plist 仍有 `CREATORHUB_LAUNCHED_BY`、`CREATORHUB_LOOPX_DIR`；資料庫各表筆數與部署前完全一致（schema 維持 0037）；服務目錄與 App 的 `build-info`、`app.asar`、`frpc` 與建置一致；簽章通過；不帶權杖 GET `/api/v1/session` 回 401；錯誤日誌 0 bytes；App 用 `open -g /Applications/qiu-creator.app` 重開，渲染程序 CPU 0.1%。外出連線維持關閉：沒有 frpc 程序、沒有 8443 監聽。
- **TestFlight：** `testflight_internal` 工作流 11 步全部成功，build **25**（0.2.0），Apple 處理 VALID，內部 `IN_BETA_TESTING`、外部 `NOT_APPLICABLE`，沒有送外部審核。
- **中轉就緒：**
  - `deploy/qc.sh relay-import --yes` 成功，隧道設定與機密由服務自己存進 Keychain；沒有跳出授權視窗；匯入後外出連線仍關閉、沒有 frpc 程序。明文檔先保留，等使用者實際連通後再刪。
  - 中轉主機的 frps 改為對外監聽（先備份設定，只重啟 frps，沒動網站與其他服務）。
  - 從這台 Mac 以實體網卡（繞過 Shadowrocket）對外確認：**不帶用戶端憑證被拒絕**（`certificate required`）；**帶正確憑證但權杖錯誤被拒絕**（主機日誌看到真實公網來源 IP 與權杖不符）；**公開代理埠連不上**（被拒絕，因為外出連線關著、沒有代理）。
  - 改動前後主機上的網站、反向代理、容器（5 個、狀態雜湊相同）、可用記憶體都沒有變差。
- **還原：**
  - Mac：`deploy/qc.sh rollback --yes`（本次沒有 migration，不需要資料庫還原）；或用上述備份還原資料目錄。
  - 中轉主機：把 frps 設定改回只聽回環並重啟 frps（設定備份在主機的設定目錄）；完整移除步驟見 [中轉安裝紀錄](mobile-relay-ecs.md)。
- **NOT_VERIFIED：** iPhone 實機安裝 build 25 與外出連線實際連通（包含帶正確憑證與權杖的完整登入與公網來源 IP 的 PROXY 結果）；Mac App 逐頁畫面；明文檔刪除（待使用者連通後）。
