# 手機公網中轉階段 0：frp 隧道本機驗證

- 日期：2026-12-15；對應[中轉設計](../mobile-relay-plan.md)第 2、10 節
- 環境：macOS 27.0（Apple Silicon），frps、frpc、假後端都在同一台 Mac，監聽全部綁回環位址，用臨時憑證與權杖
- 沒有連使用者的伺服器或網域，沒有改 Shadowrocket，沒有碰真實服務。測試腳本是一次性的，沒有提交

## 1. 結論

**可以用 frp，版本用 v0.72.1，不要用更舊的。** 六則公告都修在這個正式版。來源 IP、雙向 TLS、關閉 `tcpMux` 後的連線隔離都符合設計。

原設計有三處要改：

1. **心跳改成 5 秒、逾時 15 秒，兩端一致。** 網路無聲中斷時，恢復時間從約 27–29 秒降到 12–14 秒。
2. **不能假設「重啟 frpc 就會立刻恢復」。** frps 還握著舊連線時，新的 frpc 會被拒絕，而且固定等 30 秒才重試，比不重啟還慢。做法見第 5 節。
3. **320 KB/s 硬上限碰到就會拖慢所有連線。** 它由上傳、下載和所有連線共用，也不分優先順序。Mac 端的限速必須一直低於它。

## 2. 安全公告

來源是 frp 官方 GitHub 的安全公告與 v0.72.1 發布說明。六則都在 2026-12-11 公布，公告的修復版本欄位都寫 0.72.1，該版同日以正式版發布。

| 公告 | 等級 | 影響版本 | 內容 | 與我們的設定 |
| --- | --- | --- | --- | --- |
| [GHSA-m5jp-qc7p-f2f6](https://github.com/fatedier/frp/security/advisories/GHSA-m5jp-qc7p-f2f6) | 高 | ≤ 0.72.0 | **未登入者可耗盡 frps 記憶體** | 只影響 `tcpMux = true`（預設值）的控制埠。我們關閉它，所以版本和設定兩邊都擋住 |
| [GHSA-gpq3-9rvw-2jh4](https://github.com/fatedier/frp/security/advisories/GHSA-gpq3-9rvw-2jh4) | 高 | ≤ 0.72.0 | HTTP 代理的密碼可被繞過 | 不用 HTTP 虛擬主機 |
| [GHSA-m3x8-pv32-xxx2](https://github.com/fatedier/frp/security/advisories/GHSA-m3x8-pv32-xxx2) | 中 | ≤ 0.72.0 | 閒置的 WebSocket 連線會擋住後面的登入 | 我們的 frpc 用 TCP，但控制埠預設也接受 WebSocket，所以仍需要這個修復 |
| [GHSA-7rh6-7gch-3qrq](https://github.com/fatedier/frp/security/advisories/GHSA-7rh6-7gch-3qrq) | 中 | 0.48.0–0.72.0 | tcpmux 代理只設密碼時等於沒驗證 | 不用 |
| [GHSA-983r-g5hf-5j7h](https://github.com/fatedier/frp/security/advisories/GHSA-983r-g5hf-5j7h) | 中 | 0.50.0–0.72.0 | XTCP 的 `allowUsers` 沒有生效 | 不用 XTCP |
| [GHSA-r5mx-g35w-pj6r](https://github.com/fatedier/frp/security/advisories/GHSA-r5mx-g35w-pj6r) | 中 | ≤ 0.72.0 | XTCP QUIC 缺少驗證 | 不用 XTCP |

記憶體那則的修法：登入前開超過兩條串流，或 30 秒內沒登入，frps 就關閉連線。沒有重現官方的攻擊程式，修復狀態以官方說明為準。另外測了我們的設定：對控制埠開 1000 條不說話的連線，frps 在 10 秒後全部關閉，隧道照常可用，記憶體約 38 MB。

### 下載檔案

只從 `github.com/fatedier/frp/releases` 下載。壓縮檔與官方校驗檔、GitHub API 的摘要一致。

| 檔案 | 大小（bytes） | SHA-256 |
| --- | --- | --- |
| `frp_0.72.1_darwin_arm64.tar.gz` | 13,219,871 | `05b04f1b23ada78c1bd683f510914e4631e8726a3c069a2ab0327600b0aea6cc` |
| `frp_sha256_checksums.txt` | 1,645 | `25e9b50d74676f474b17b5033b40deeb4b6199dd379ececcad34a2360fb91df0` |
| 解壓後的 `frpc` | 15,608,002 | `fb1e949d1a9450acc24a5b4f29843b1541c2ba56fa3c2b0507b05ef8c7fcdc55` |
| 解壓後的 `frps` | 19,307,218 | `e4a27bc3954662948b8642753fb42ea8bd90cfffcfb0707de23d0469a0b3ff4e` |

校驗檔和壓縮檔來自同一個地方，只能證明檔案沒有損壞或中途被換。官方沒有提供 GitHub 建置證明（查詢回 404）。ECS 要用的 `frp_0.72.1_linux_amd64.tar.gz` 這次沒有下載，官方公布的 SHA-256 是 `2cd1ea94ad059d457d52a74a5346fa7807ed196187405e834f5547df20ee4394`；使用前先確認機器是 x86_64。

## 3. 來源 IP 與互相阻塞

**PROXY v2 正確。** 三種來源各開 40 條並行連線，後端收到的來源 IP 和來源埠與用戶端實際值完全相同：

| 來源 | 正確／總數 |
| --- | --- |
| `127.0.0.1` | 40／40 |
| 這台 Mac 的區網位址（連線沒有離開本機） | 40／40 |
| IPv6 `::1` | 40／40 |

**關閉 `tcpMux` 有效。** 在 frpc 和 frps 之間放一個限速 375 KB/s 的中繼，跑滿時量另一條連線的來回時間：

| 情況 | `tcpMux = false` 中位數／最大 | `tcpMux = true` 中位數／最大 |
| --- | --- | --- |
| 閒置 | 8 ms／10 ms | 9 ms／15 ms |
| 另一條正在下載 | 16 ms／21 ms | 2.7 秒／5.5 秒 |
| 另一條正在上傳 | 16 ms／23 ms | 4.1 秒／4.1 秒 |

限制：中繼在連線之間公平輪流，也沒有模擬延遲和丟包。`tcpMux = true` 的樣本只有 2–3 個，因為每次都要等好幾秒。真實的 ECS 出口可能讓所有封包排同一個隊，仍要靠 Mac 端限速。

## 4. 隧道 TLS 與權杖

| frpc 的情況 | 結果 |
| --- | --- |
| 正確憑證加正確權杖 | 連上，約 60 ms |
| 沒有憑證 | 拒絕：`certificate required` |
| 其他 CA 簽的憑證 | 拒絕：`certificate required` |
| 拿伺服器憑證當用戶端憑證 | 拒絕：`bad certificate` |
| 憑證正確、權杖錯誤 | 拒絕：登入失敗 |
| 關閉 TLS | 拒絕：連線被重設 |
| 要求 `allowPorts` 以外的埠 | 能登入，但代理被拒絕，該埠沒有開啟 |
| frps 憑證由其他 CA 簽發，frpc 有設 `trustedCaFile` | frpc 拒絕連線 |
| 同上，frpc **沒設** `trustedCaFile` | **照樣連上** |

施工要注意：

- frpc 一定要設 `transport.tls.trustedCaFile`，否則不會驗證對方是不是真的中轉機。
- frps 的控制埠拒絕 TLS 1.1，接受 1.2 和 1.3。在 v0.72.1 的 TLS 設定程式中沒有看到最低版本的選項。這只關係到隧道；手機連線的 TLS 在 Mac 終止，最低版本由我們自己控制。
- macOS 內建的 `openssl` 是 LibreSSL 3.3.6。預設產生的 EC 憑證 frp 不接受：曲線參數沒有用具名格式，簽名用 SHA-1。若用它產生 CA，要明確指定 `ec_param_enc:named_curve` 和 `-sha256`。

## 5. 恢復時間

每種情況 3 次，單位秒，從故障排除或動作完成那一刻算起。「無聲中斷」指封包直接消失、兩端都收不到關閉通知，用來代表換網路或 NAT 失效。

心跳 10 秒、逾時 30 秒（原設計）：

| 情況 | 恢復秒數 |
| --- | --- |
| frps 強制結束，3 秒後重開 | 3.7／3.5／3.8 |
| frps 強制結束，60 秒後重開，frpc 不動 | 15／15.3／14 |
| 同上，frps 回來後重啟 frpc | 0.3／0.6／0.1 |
| frpc 強制結束後立刻重開 | 0.1／0.1／0.1 |
| frpc 暫停 15 秒後繼續 | 立刻（< 0.1） |
| frpc 暫停 60 秒後繼續 | 0.1／0.1／0.1 |
| frpc 暫停 60 秒後重啟 | 0.1／0.1／0.1 |
| 無聲中斷，frpc 不動 | 29.1／27.8／26.5 |
| 無聲中斷，**立刻重啟 frpc** | **30／30／30** |
| 同上，frps 逾時改 15 秒，只重啟一次 | 30.1／30.1／30.1 |
| 同上，frps 逾時 15 秒，每 3 秒重啟一次直到成功 | 14.1／13.7／13.7 |
| 無聲中斷，立刻重啟，設了 `clientID` | 36.2／35.2／35.8 |

心跳 5 秒、逾時 15 秒（建議）：

| 情況 | 恢復秒數 |
| --- | --- |
| 無聲中斷，frpc 不動 | 14.2／12.8／11.5 |
| 無聲中斷 40 秒後才重啟 frpc | 0.1／0.1／0.1 |
| 正常結束 frpc 後重開 | 0.1／0.1／0.1 |
| 375 KB/s 跑滿 90 秒（8 條下載、4 條上傳） | 沒有誤斷：登入 1 次，12 條連線都在 |

**舊連線佔住名稱的原因。** 重啟後的 frpc 是新的身分，frps 還保留舊連線時會回 `proxy [creator] already exists`；frpc 啟動代理失敗後固定等 30 秒才重試（原始碼 `startErrTimeout`），所以光縮短 frps 逾時沒有用。frpc 自己重連時沿用原身分，frps 會直接換掉舊連線，不會衝突。`clientID` 沒有幫助，反而更慢，不要設。

**建議 mac-server 這樣處理：**

1. 偵測到睡眠超過 15 秒：醒來立刻重啟 frpc。frps 那時應該已經清掉舊連線。
2. 換網路或睡眠較短：先不重啟，讓 frpc 自己重連，最多約 15 秒。
3. 重啟後 3 秒內沒有恢復，或日誌出現 `already exists`：每 3 秒再重啟一次，不要等它自己的 30 秒。
4. 長時間連不上中轉機：frpc 的重試間隔最長 20 秒，可以接受，不必另外處理。

## 6. 頻寬上限

`bandwidthLimit = "320KB"`。單位是 KiB，等於 327,680 bytes/s，約 2.6 Mbps。下表是穩定後 12 秒的平均（KiB/s）：

| 情況 | client 模式 | server 模式 |
| --- | --- | --- |
| 1 條下載 | 323 | 320 |
| 1 條上傳 | 321 | 317 |
| 2 條下載 | 160 + 160 | 160 + 160 |
| 1 條下載加 1 條上傳 | 213 + 107 = 320 | 107 + 213 = 320 |

- **上傳、下載和所有連線共用同一個額度**，兩種模式都一樣。原始碼中讀和寫也是用同一個限速器。
- client 模式的 2 條下載第一次量到 128 + 128，重測 20 秒是 160 + 160，採用重測值。
- 開頭會放行約 1 秒的額度：單條下載第一秒有 608–624 KiB，短暫超過 3 Mbps。
- 選 server 模式：上限在中轉機執行，frpc 出錯時仍有效。不過數值是 frpc 登記時帶過去的，防不了被入侵的 Mac。

**碰到上限時，其他連線也會被拖慢。** 用小封包量來回時間：

| 情況 | 中位數 | 最大 |
| --- | --- | --- |
| 1 條大流量頂住上限 | 100–200 ms | 201 ms |
| 2 條同方向大流量 | 200–500 ms | 501 ms |
| 上傳和下載同時 | 300 ms | 301 ms |
| Mac 端自己限在約 284 KiB/s，沒有碰到上限 | 1 ms | 47 ms（95% 在 27 ms 內） |
| Mac 端想送 400 KiB/s，實際被壓到 325 | 24 ms | 89 ms |

所以 Mac 端的總限速要把**上傳和下載合起來**算，維持在 300 KB/s 以下，320 KB/s 只當保險。

## 7. 記憶體與 CPU（macOS，只供參考）

每格取樣 30 秒，閒置與全部關閉後為 15 秒。記憶體是 `footprint` 的數字，CPU 是佔單核的比例。

| 情況 | frps 記憶體 | frps CPU | frpc 記憶體 | frpc CPU |
| --- | --- | --- | --- | --- |
| 沒有 frpc | 7 MB | 0% | — | — |
| frpc 已連上，閒置 | 8 MB | 0% | 8 MB | 0% |
| 40 條連線，閒置 | 15 MB | 0.03% | 15 MB | 0.03% |
| 40 條連線，跑滿 3 Mbps | 19 MB | 0.40% | 18 MB | 0.03% |
| 128 條連線，跑滿 3 Mbps | 37 MB | 0.69% | 32 MB | 0.26% |
| 全部關閉後 | 37 MB | 0.06% | 32 MB | 0% |

比原設計的推估低。連線關閉後，15 秒內記憶體沒有下降。`MemoryMax=256M` 看起來很寬裕，但要在 Linux 上確認。開始時負載 14.4，結束時 29；同樣的測試先前另跑過一輪（開始負載 21.7），CPU 都在 1% 以下。

## 8. frpc 的簽名與打包

**現況：**

- arm64 執行檔只有連結器產生的 ad-hoc 簽名：沒有 Team ID、沒有強化執行環境，也沒有公證。`codesign --verify --strict` 通過，`spctl` 判定 `rejected`。
- 只連結系統函式庫，最低系統 macOS 12.0，授權 Apache-2.0。
- 用 `curl` 下載的檔案沒有 quarantine 屬性，這次可以直接執行。用瀏覽器下載則可能被 Gatekeeper 擋下。

**依現在的安裝方式（個人使用、ad-hoc 簽名、`qc.sh` 複製），不需要公證。** frpc 由 mac-server 啟動，建議放在服務產物的 `bin/frpc`，與 `bin/qc-ocr` 同樣處理，不必放進 `.app`：

- 建置時釘住版本和壓縮檔的 SHA-256，不符就停止。
- 隨附 frp 的 `LICENSE`，並在 `docs/dependencies.md` 記錄。
- 安裝器的必要檔案清單加上 `bin/frpc`。
- 升級跟著服務一起換，不讓 frpc 自己更新。服務停止時要確認 frpc 也結束。

**以後若要公證分發，要另外處理：**

- Apple 要求每個執行檔都有 Developer ID 簽名、強化執行環境和安全時間戳，[不接受 ad-hoc](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)。這台 Mac 只有 Apple Development 和 Apple Distribution 憑證，沒有 Developer ID。
- frpc 要用我們的憑證重新簽名，先簽它再簽外層 App。重新簽名會改變雜湊，所以官方 SHA-256 要在簽名前核對。
- 若放進 `.app`，[輔助執行檔應放在 `Contents/MacOS`](https://developer.apple.com/documentation/bundleresources/placing-content-in-a-bundle)，不要放進 `Contents/Resources`。

## 9. 推薦設定

除了標明處，以下設定都在這次測試中用過。`<…>` 是要填的值。

frps（ECS）：

```toml
bindAddr = "0.0.0.0"            # 測試時是 127.0.0.1
bindPort = <控制埠>
auth.method = "token"
auth.tokenSource.type = "file"
auth.tokenSource.file.path = "<權杖檔>"
allowPorts = [{ single = 8443 }]  # 測試用 18443
maxPortsPerClient = 1
detailedErrorsToClient = false
transport.tcpMux = false
transport.maxPoolCount = 5
transport.heartbeatTimeout = 15
transport.tls.force = true
transport.tls.certFile = "<隧道伺服器憑證>"
transport.tls.keyFile = "<隧道伺服器私鑰>"
transport.tls.trustedCaFile = "<隧道 CA>"
# 不設 webServer、metricsServer、vhost*、kcpBindPort、quicBindPort、sshTunnelGateway
```

frpc（Mac）：

```toml
serverAddr = "<中轉 IP>"
serverPort = <控制埠>
loginFailExit = false
auth.method = "token"
auth.tokenSource.type = "file"
auth.tokenSource.file.path = "<權杖檔>"
transport.tcpMux = false
transport.poolCount = 2
transport.heartbeatInterval = 5
transport.heartbeatTimeout = 15
transport.tls.enable = true
transport.tls.certFile = "<隧道用戶端憑證>"
transport.tls.keyFile = "<隧道用戶端私鑰>"
transport.tls.trustedCaFile = "<隧道 CA>"
# 不設 clientID

[[proxies]]
name = "creator"
type = "tcp"
localIP = "127.0.0.1"
localPort = <公網 listener 的埠>
remotePort = 8443
transport.proxyProtocolVersion = "v2"
transport.bandwidthLimit = "320KB"
transport.bandwidthLimitMode = "server"
```

## 10. NOT_VERIFIED

| 項目 | 何時驗 |
| --- | --- |
| Linux 上 frps 的記憶體、CPU，以及 systemd 的 `MemoryMax`、`CPUQuota` 等限制 | 部署前 |
| Mac 真實睡眠、喚醒與合上螢幕。這次只暫停 frpc 程序和丟棄封包 | 階段 4 |
| 真實換 Wi-Fi、NAT 失效、Shadowrocket 直連與 TUN 的影響 | 階段 5 |
| 真實網路延遲、丟包和 ECS 出口排隊時的互相阻塞 | 階段 5 |
| 官方記憶體耗盡攻擊程式在 0.72.1 上的結果 | 沒有重現，依官方修復說明 |
| 公開埠被大量連線攻擊時的行為 | 階段 1 壓測，防護靠 Mac 限流與阿里雲 |
| `maxPortsPerClient` 的效果；隧道憑證到期、更換與撤銷 | 施工階段 |
| frpc 由 launchd 服務啟動時的系統權限提示與防火牆提示 | 整合 mac-server 時 |
| 重新簽名、公證後的 frpc；electron-builder 如何處理內嵌執行檔（官方頁面這次讀不到內容） | 決定公證分發時 |
| 連續運作數天的穩定性與記憶體變化 | 試用期 |
