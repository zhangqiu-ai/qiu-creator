# 手機中轉：中轉主機安裝 frps（通用紀錄）

- 日期：2026-12-15；對應 [中轉設計](../mobile-relay-plan.md) 2.1 節、[階段 0 驗證](mobile-relay-frp.md) 第 9 節
- 授權：使用者 2026-12-15 授權在中轉主機安裝與維護 frp（範圍見 [決策記錄](../decisions.md)）
- 主機位址、埠號、帳號、防火牆與其他服務的細節不放在公開倉庫，另存在倉庫外的維運筆記

## 1. 結論

frps 0.72.1 已安裝為 systemd 服務、開機自動啟動。**安裝後預設只綁回環位址，不對外**；要上線時才改成對外，並由總監通知。安裝沒有影響主機上原有的網站與其他服務（前後比對狀態、記憶體、回應都無變差）。

## 2. 做了什麼

1. 在 Mac 下載 `frp_0.72.1_linux_amd64.tar.gz`，核對 SHA-256 `2cd1ea94ad059d457d52a74a5346fa7807ed196187405e834f5547df20ee4394` 相符後才使用，只安裝 `frps`。
2. 隧道 CA、伺服器憑證（SAN 為主機 IP，EKU `serverAuth`）、Mac 用戶端憑證（EKU `clientAuth`）與權杖都在 Mac 產生，用 OpenSSL 3，EC P-256 具名曲線、SHA-256。CA 私鑰與用戶端私鑰絕不上傳主機。
3. 主機端：獨立系統帳號 `frps`（無登入 shell）、`/opt/frp/frps`、`/etc/frp/`（`root:frps`，目錄 750、檔案 640）、systemd 單元。範本在 [`deploy/relay/frps.toml`](../../deploy/relay/frps.toml) 與 [`deploy/relay/frps.service`](../../deploy/relay/frps.service)。
4. 單元的資源限制與沙盒：`MemoryHigh=192M`、`MemoryMax=256M`、`CPUQuota=50%`、`LimitNOFILE=4096`、`OOMScoreAdjust=500`、`Restart=always`，加 `NoNewPrivileges`、`ProtectSystem=strict`、`ProtectHome`、`PrivateTmp`、`PrivateDevices`、`ProtectKernel*`、`RestrictAddressFamilies`、`RestrictNamespaces`、`CapabilityBoundingSet=`。
5. 安裝後的預設綁定：`bindAddr` 與 `proxyBindAddr` 都是 `127.0.0.1`（範本的 `0.0.0.0` 是上線時的值）。

## 3. 驗證

用 SSH 本地轉發把控制埠與代理埠帶到 Mac，跑臨時 frpc 與假的本機後端（不是 creator-server）：

| 項目 | 結果 |
| --- | --- |
| 正確憑證與權杖登入 | 成功，代理建立 |
| 經隧道連到假後端 | 通，PROXY v2 解出的來源與 frps 日誌一致 |
| 不帶用戶端憑證 | 拒絕：`tls: certificate required` |
| 憑證正確、權杖錯誤 | 拒絕：權杖不符 |
| frpc 以 IP 連線 | 設 `transport.tls.serverName` 為主機 IP 後憑證驗證通過 |

資源：frps 閒置與持續下載時 RSS 約 13 MB、cgroup 記憶體約 22 MB，CPU 在 60 秒內累計約 1 tick；systemd 的記憶體、CPU、OOM 與檔案數限制都確認生效。滿載測試受限於測試路徑，只量到 51–260 KB/s，未達 300 KB/s。

## 4. 還原

只動 frp 相關檔案：

```bash
sudo systemctl disable --now frps
sudo rm -f /etc/systemd/system/frps.service
sudo systemctl daemon-reload
sudo rm -rf /opt/frp /etc/frp
sudo userdel frps
```

暫時停用：`sudo systemctl disable --now frps`。

## 5. 上線前

1. 把 `frps.toml` 的 `bindAddr`、`proxyBindAddr` 改成對外並重啟 frps。**改之前先確認主機的防火牆與雲端安全群組的實際狀況**，因為綁對外位址後的可達性取決於它們。
2. Mac 端：升級服務後執行 `deploy/qc.sh relay-import --yes` 匯入隧道設定與機密（由服務自己寫入 Keychain）。CA 私鑰不匯入，保留在 Mac 的另一個 0700 資料夾，備份方式另定。

## 6. NOT_VERIFIED

- 公網來源 IP 的 PROXY v2 結果與從公網連入的行為。
- 128 條連線與接近 320 KB/s 的滿載資源用量。
- 重開機後 frps 自動啟動（只確認 `enabled`）。
- 伺服器憑證到期與更換流程。
