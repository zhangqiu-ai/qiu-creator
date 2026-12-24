# 手機經公網中轉連到 Mac：設計方案

狀態：使用者 2026-12-15 核准第 11 節的推薦（第 5 項 Face ID 鎖不在這次範圍）。服務端與手機端已合併；下文是設計方案，現行行為見[架構](architecture.md)的「公網中轉入口」。實機各步的驗收狀態以 `.tasks` 為準。依據是 [AGENTS.md](../AGENTS.md) 的「網路」規則和[決策記錄](decisions.md) 2026-12-15 條目。

已知環境（使用者 2026-12-15 確認）：中轉機 2 vCPU、2 GiB 記憶體、3 Mbps 頻寬（約 375 KB/s），與現有網站共用；iPhone 和 Mac 都使用 Shadowrocket。

標記：`[實測]` 在臨時目錄用假中轉和獨立的 iOS 27 模擬器驗過；`[原始碼]` 讀過已安裝版本的程式碼；`[文件]` 查過官方文件，網址在文末；`NOT_VERIFIED` 尚未驗證，彙整在第 10 節。

## 0. 結論

```text
iPhone App                               阿里雲 ECS               Mac（家中不開埠）
fetch / SSE / 圖片 / 影片 / 上傳下載 / WebView
   │ http://127.0.0.1:<隨機埠>/_g/<隨機碼>/…
   ▼
App 內閘道（原生模組）
   │ TLS 1.3 + 裝置憑證 ───────────► frps 公開埠 ◄── 隧道 ──── frpc（主動外連）
   │ （中轉機只看得到密文）          只轉 TCP                    │ PROXY v2 + 密文
   │                                                            ▼
   └────────────── TLS 在這裡終止 ─────────────► 127.0.0.1 公網專用 listener
                                                 限流 → 驗憑證 → 路由白名單 → 權杖 → API
```

| 問題 | 建議 |
| --- | --- |
| 隧道 | frp ≥ 0.72.1，只用純 TCP 代理，用獨立子網域和獨立埠。不改現有 nginx 和網站。 |
| 伺服器憑證 | Mac 自建 CA，App 只信任這一個 CA。不需要 Let's Encrypt，也不需要任何 DNS 金鑰。 |
| 裝置憑證 | 私鑰在 iPhone 的 Secure Enclave 產生，無法匯出；Mac 簽發憑證，可立即撤銷。 |
| 五條載入路徑 | 現成套件做不到全部帶憑證。改由 App 內的本機閘道統一處理，六條路徑（加上 WebView）都實測通過。 |
| 公網入口 | 同一個服務程序內的獨立 listener，預設關閉。路由白名單獨立維護，沒列的一律 404。 |
| 3 Mbps 頻寬 | 中轉上傳加下載最多用 290 KB/s，文字、Bot、SSE 優先。列表只載縮圖，原圖和影片點了才載，大檔可續傳或等回家再傳。 |
| Tailscale | 只有偵測到它正在執行才嘗試。Shadowrocket 開著時直接略過，不等待。 |
| 配對和簽發 | 禁止從公網呼叫，只能在家裡的區網做。 |

**最大的風險點已有解法，而且符合「進到 API 前就拒絕」。** 沒有憑證、憑證由其他 CA 簽發、憑證已撤銷、使用 TLS 1.2，這四種連線在 TLS 階段就斷了，到達 HTTP 處理函式的請求數是 0 `[實測]`。

## 1. 用戶端憑證：各條路徑能不能帶

### 1.1 現成套件的情況

| 路徑 | 現用實作 | 直接帶用戶端憑證 | 依據 |
| --- | --- | --- | --- |
| API 請求 | `expo/fetch` 58.1.1 | 不行。連線代理沒有處理憑證詢問，只留了自訂 `URLSessionConfiguration` 的入口 | `[原始碼]`；同類的預設 `URLSession` 連線失敗 `[實測]` |
| SSE | 同上 | 不行，原因相同 | `[原始碼]` |
| 圖片 | `expo-image` 58.0.19（SDWebImage 5.21） | 可以，但要寫原生程式。SDWebImage 有 `urlCredential` 設定，expo-image 沒有開放給 JS | `[文件]``[原始碼]` |
| 影片 | `expo-video` 58.0.14（AVPlayer） | 不行。`AVURLAsset` 直接載入 https 時，憑證詢問的回呼一次都沒觸發 | `[實測]` |
| 下載 | `expo-file-system` 58.0.16 | 不行。自建的 `URLSession` 沒處理憑證詢問，也沒有擴充點 | `[原始碼]` |
| 上傳 | `expo/fetch`（直傳與 tus） | 不行，與 API 請求相同 | `[原始碼]` |
| 公眾號預覽裡的圖 | `react-native-webview` 14.0.1 | 主頁面有原生設定可用；內嵌 HTML 的子資源是否生效未驗 | `[原始碼]``[實測]` 未設憑證時圖片載不出來 |

把憑證放進系統共用的 `URLCredentialStorage` 也沒用，`URLSession` 和 `AVURLAsset` 都不會取用 `[實測]`。

### 1.2 推薦：App 內本機閘道

寫一個約數百行的 Swift 原生模組（Expo 本地模組），用 Apple 的 Network framework：

1. 只在 `127.0.0.1` 的隨機埠監聽。
2. 每條新連線先看第一行請求，路徑必須以 `/_g/<隨機碼>/` 開頭，否則回 403。
3. 通過後，對中轉機開一條 TLS 1.3 連線，帶上裝置憑證，並只信任釘選的 CA。
4. 之後只搬運位元組，不解析、不快取、不記錄內容。

App 的其他程式只要把 base URL 換成閘道位址。結果 `[實測]`：

| 項目 | 結果 |
| --- | --- |
| 一般請求 | 200，Mac 端看到正確的憑證身分與來源 IP |
| SSE | 每 0.3 秒一則，逐則到達，沒有被緩衝 |
| 圖片、WebView 內嵌圖片 | 正常解碼 |
| AVPlayer | 正常播放；可跳到第 4 秒取出精確的影格（Range 可用） |
| 下載 | 完整 |
| 上傳 32 MB | 完整 |
| 憑證私鑰放 Secure Enclave | 可用，且無法匯出 |
| 中轉機換成假憑證 | App 在握手時中斷，假中轉沒收到任何請求資料 |
| 同機其他程序不帶隨機碼直接連閘道埠 | 403 |

上表用的是原生 `URLSession`、`AVPlayer`、`WKWebView`。階段 2 已在 Release 設定的正式 App 上，用 Expo 套件重跑六條路徑與 WebView 內嵌圖片，全部通過 `[實測，模擬器]`。

要處理的細節：

- **隨機碼只驗每條連線的第一個請求。** 同一連線後續請求會直接放行 `[實測]`。連線屬於本 App 的程序，其他 App 拿不到，所以可以接受。隨機碼不能寫進日誌。
- **隨機碼前綴要由 Mac 的公網 listener 去掉**，再交給路由。已實作，規則見 [architecture.md](architecture.md) 的「公網中轉入口」。
- **退到背景。** Apple 的舊技術文件 TN2277 建議進背景時關閉監聽、回前景重開 `[文件]`。作法：`AppState` 回到前景時先檢查閘道，必要時重開。模擬器退到背景 40 秒再回來仍可用 `[實測]`，真機的暫停與回收行為 `NOT_VERIFIED`。
- **圖片快取。** 網址含隨機碼，每次啟動都會變，`expo-image` 要改傳固定的 `cacheKey`，否則快取全部失效（見 8.4）。
- **不支援 iOS 背景傳輸。** App 被暫停時閘道也停了。現在的上傳下載都是前景進行，沒有退步；以後要做背景下載得另外設計。

### 1.3 沒有採用的替代方案

| 方案 | 不採用的原因 |
| --- | --- |
| 每個套件各自打補丁 | 要維護五處原生修改，`expo-file-system` 沒有擴充點，Expo 每次升級都可能壞 |
| 裝置金鑰逐請求簽名 | 圖片、影片、WebView 無法自行加簽名標頭。而且驗簽發生在 HTTP 層，任何人都能先完成 TLS 並送進 HTTP 解析器，**不算**嚴格的「進到 API 前就拒絕」。只適合當備案，且要先請使用者放寬條件 |
| 影片先下載再播 | 長影片要等很久，也浪費中轉頻寬 |

## 2. 隧道選型

| | frp | WireGuard + TCP 轉發 | SSH 反向隧道 |
| --- | --- | --- | --- |
| 授權 | Apache-2.0 | 核心 GPLv2；macOS 用的 wireguard-go 為 MIT | OpenSSH（BSD 類） |
| 維護 | 活躍，0.72.1 於 2026-12-11 發布 | 穩定；未查到 wireguard-go 最新標籤 | 活躍，10.6p2 於 2026-11-05 發布 |
| 斷線重連 | 內建心跳與重連 | 無連線狀態，`PersistentKeepalive` 建議 25 秒 | 靠 `ServerAliveInterval`，斷了要由外部重啟 |
| 睡眠喚醒 | 等心跳逾時，或主動重啟 frpc | 最好，下個封包就恢復 | 等逾時，再重啟程序 |
| 真實來源 IP | 內建，frpc 可加 PROXY v2 標頭 | 要在 ECS 另加能送 PROXY 標頭的轉發程式 | 同左；`ssh -R` 本身不傳來源 IP |
| Mac 權限 | 一般使用者 | 要建立 utun 介面，需管理員權限；還會與 Shadowrocket 搶路由 | 一般使用者 |
| ECS 新增的暴露面 | 一個控制埠、一個公開埠 | 一個 UDP 埠、一個公開埠 | 一個公開埠 |
| 多連線互相阻塞 | 關掉 `tcpMux` 後每條連線獨立 | 無 | 所有連線共用一條 TCP，大影片會拖慢 SSE |

**對這台機器的負擔。** 官方文件沒有 frps 的記憶體或 CPU 數據，以下是依 3 Mbps、最多 128 條連線推估，全部 `NOT_VERIFIED`，階段 0 要實測：

| ECS 端 | 閒置記憶體 | 約 40 條連線 | 跑滿 3 Mbps 的 CPU |
| --- | --- | --- | --- |
| frps | 20–40 MB | 30–80 MB | 單核 2% 以下 |
| WireGuard（核心）加轉發程式 | 10 MB 以下 | 10–30 MB | 單核 2% 以下 |
| SSH 反向隧道 | 5–15 MB | 10–30 MB | 單核 2% 以下 |

375 KB/s 的加解密量很小，三者都不會讓 2 vCPU、2 GiB 吃緊，所以資源不是選型的決定因素。真正會和網站搶的是**頻寬**，其次是漏洞造成的記憶體暴增。兩者都用硬上限處理。

nginx 1.18 的 stream 模組不是預設編入，PROXY v2 也要到 1.31.4 才能送 `[文件]`。動它還有影響現有網站的風險，所以不用。

**推薦 frp。** 它直接提供真實來源 IP，不需要管理員權限，也不必碰 nginx。SSH 反向隧道留作備援，frp 若出現嚴重漏洞可以臨時頂上，代價是看不到來源 IP。

**frp 的主要風險要先處理。** 2026-12-11 一次公布六則安全公告，其中一則高風險是「未登入者可耗盡 frps 記憶體」，公告頁沒寫修復版本 `[文件]`。施工前要確認所用版本已修復；另外用系統限制把影響圈住，避免連累同一台機器上的網站。

### 2.1 設定要點

ECS（frps）：

- 用獨立系統帳號執行；systemd 設 `MemoryHigh=192M`、`MemoryMax=256M`、`CPUQuota=50%`（半個核心）、`LimitNOFILE` 和自動重啟，並提高 `OOMScoreAdjust`，記憶體不足時先犧牲 frps，不動網站。
- `transport.tls.trustedCaFile` 指定隧道專用 CA，只接受帶隧道憑證的 frpc；同時設權杖檔。隧道 CA 與手機用的 CA 分開。
- `allowPorts` 只允許一個埠，`maxPortsPerClient = 1`。
- 不開 dashboard、HTTP 虛擬主機、KCP、QUIC、SSH 閘道、xtcp。
- 安全群組只開控制埠和公開埠。建議公開埠 8443，不用 443。

Mac（frpc）：

- `serverAddr` 填 IP，不填網域（原因見 2.2）。
- `loginFailExit = false`；兩端都明確設定心跳 5 秒、逾時 15 秒（階段 0 實測：無聲中斷的恢復時間由約 28 秒降到約 13 秒）。不設 `clientID`，設了恢復更慢。官方的範例檔和參考頁寫的預設值不同（10 與 30 秒），不能依賴預設。
- 兩端 `transport.tcpMux = false`，`poolCount` 設小量預建連線。
- `transport.proxyProtocolVersion = "v2"`，目標是 `127.0.0.1` 的公網 listener。
- 中轉層頻寬硬上限：`bandwidthLimit = "320KB"`、`bandwidthLimitMode = "server"`。階段 0 實測：上傳、下載和所有連線共用這個額度，也不分優先順序，碰到上限會讓其他連線多等 100–500 毫秒，所以只當保險。真正的限速與優先順序在 Mac 做，上傳加下載合計要低於它（見 6.1）。
- 由 mac-server 啟動和監看。關掉公網入口時一併停止。

frps 沒有查到按來源 IP 限制連線數的功能，所以限流在 Mac 做，洪水攻擊要靠阿里雲的基礎防護。

### 2.2 Shadowrocket：Mac 與 iPhone 都要設直連

**先懂假 IP。** Shadowrocket 的 TUN 會替網域回一個 `198.18.x.x` 的假位址。App 連到假位址後，Shadowrocket 查回原本的網域，再依規則決定直連或走代理。所以看到假 IP **不代表設定錯誤**，關鍵是規則有沒有判定為 `DIRECT`。真正的影響有三個：

- 用網域連線時比對的是網域規則；直接連 IP 時比對的是 IP 規則。所以兩種規則都要加。
- 假 IP 不能存下來重用，也不能填進 frpc 設定，換網路或重啟後就失效。
- TUN 可能在本機就回應 TCP 連線，所以「TCP 很快連上」不能證明是直連，要看 TLS 握手時間。

以上運作方式依社群資料與一般 TUN 行為整理。Shadowrocket 沒有公開完整的官方文件，介面名稱和細節要在使用者的裝置上確認（`NOT_VERIFIED`）。

**兩台裝置加同樣的兩條規則：**

```text
DOMAIN,<中轉子網域>,DIRECT
IP-CIDR,<中轉 IP>/32,DIRECT,no-resolve
```

**iPhone 步驟：**

1. 打開 Shadowrocket，確認首頁的「全局路由」是「配置」。選「代理」時全部流量走同一節點，直連規則可能不生效。
2. 進「配置」分頁，點目前使用中設定檔右邊的 ⓘ，再進「规则」。
3. 點右上角 ➕，類型選 `DOMAIN`，策略選 `DIRECT`，內容填中轉子網域，儲存。
4. 再點 ➕，類型選 `IP-CIDR`，策略選 `DIRECT`，內容填 `<中轉 IP>/32`，開啟 `no-resolve`，儲存。
5. 把兩條移到最上面。規則由上往下比對，命中第一條就停。
6. 關閉再開啟一次 Shadowrocket 連線。
7. 驗證：到「数据 → 代理」開啟日誌記錄，用創作台 App 走中轉連一次，確認這個子網域的策略是 `DIRECT`。測完關閉日誌。

**Mac 步驟：** 同樣在設定檔的規則裡加這兩條，放最上面並重新連線。frpc 用 IP 連線，靠第二條；自檢用網域，靠第一條。驗證方式是看 Mac 設定頁的握手時間是否回到 300 毫秒以內。

注意事項：

- **遠端設定檔更新會蓋掉手動規則。** 若使用訂閱的設定檔，先複製成本機設定檔再改，或關掉自動更新。只更新節點訂閱不受影響。
- 不要用 `skip-proxy` 代替。社群手冊指出它只是改由 TUN 處理，不等於直連。
- 加了規則仍然異常時，才試著把子網域加進 `always-real-ip`，或把 IP 加進 `tun-excluded-routes`。後者在 macOS 版可能無效，來源只有單一社群設定檔，不能當成依據。
- 不採用手動靜態路由：需要管理員權限，換網路就失效。frpc 的 `connectServerLocalIP` 在 macOS 上能否繞開 TUN 未驗證，只當備案。

**Mac 端偵測。** mac-server 每 5 分鐘自檢一次，喚醒和換網路後也立即做；正在大量傳輸時跳過，避免把塞車誤判成代理：

| 檢查 | 判定異常 |
| --- | --- |
| frpc 設定的中轉位址 | 不是 IP，或落在 `198.18.0.0/15` |
| frpc 連線的本機位址 | 屬於 `utun` 介面。只作輔助，直連規則生效時仍可能經過 TUN |
| 對 frps 的 TLS 握手時間中位數 | 超過 300 毫秒。直連約 45 毫秒，走代理實測是 1.5–5 秒 |
| 完整路徑 | Mac 用一張只能呼叫 `/health` 的自檢憑證，從子網域繞回自己，失敗或過慢 |

異常時在 Mac 設定頁顯示「中轉可能走了代理」和上面的步驟，不自動改任何設定。結果也放進 `GET /session`，讓手機知道慢的是哪一段。手機端的提示見 8.2。

### 2.3 睡眠與喚醒

- mac-server 用計時器偵測時間跳動。睡眠超過 15 秒，喚醒後立刻重啟 frpc。
- 睡眠較短或只是換網路時先不重啟，讓 frpc 自己重連，約 15 秒內恢復。此時 frps 還握著舊連線，立刻重啟反而會被拒絕，frpc 要固定等 30 秒才重試。
- 重啟後 3 秒沒有恢復，或日誌出現 `already exists`，就每 3 秒再重啟一次。數據見[階段 0 結論](evidence/mobile-relay-frp.md)。
- 重連時 frps 可能還握著舊連線，造成代理名稱衝突；要實測恢復時間（`NOT_VERIFIED`）。
- **Mac 睡著時手機一定連不上，任何隧道都一樣。** 這台 Mac 目前接電源時的系統睡眠設定是 1 分鐘，所以公網入口開啟期間，要在接電源時阻止閒置睡眠。專案已有 `SleepGuard` 可沿用。用電池時照常睡眠。合上螢幕的行為要實測。

## 3. 伺服器憑證

| | Let's Encrypt | 自建 CA + App 釘選（推薦） |
| --- | --- | --- |
| 取得方式 | HTTP-01 只能用 80 埠，TLS-ALPN-01 只能用 443 埠，都會碰到現有 nginx | Mac 自己簽發 |
| DNS-01 | 阿里雲 RAM 只能限到整個網域，文件沒有單筆記錄的資源類型，**權限過大，不符合要求** | 不需要 |
| DNS-01 委派 | 可用 CNAME 把驗證交給另一個 DNS 區，但要多管一個服務 | 不需要 |
| DNS-PERSIST-01 | 只需設一次 TXT，最適合，但官方挑戰類型頁尚未列出 | 不需要 |
| 續期 | 效期 2027-02 起 64 天，2028-02 起 45 天，續期失敗就斷線 | 伺服器憑證 397 天，到期前 60 天自動換；CA 10 年 |
| 中轉機被入侵 | 攻擊者控制該子網域的流量，可用 HTTP-01 自己申請一張有效憑證來冒充，除非 App 另外釘選 | 冒充不了，App 不信任其他 CA |
| 公開紀錄 | 子網域會出現在憑證透明度紀錄 | 不會 |

第六項是關鍵：使用公共憑證時，中轉機被入侵就能中間人攔截，違反「中轉機只轉發密文」的用意。

**iOS ATS 是否允許。**

- 用 `URLSession` 時，ATS 開啟後不能在代理回呼裡放寬信任；`NSPinnedDomains` 只是額外檢查，不會讓系統接受私有 CA `[文件]`。所以直接用 `URLSession` 必須加例外網域，不建議。
- Network framework 不受 ATS 管制，由 App 自己負責驗證 `[文件]`。閘道用的正是它，不必加任何 ATS 例外。
- App 到閘道是 `http://127.0.0.1`。現有的 `NSAllowsLocalNetworking` 已足夠 `[實測，模擬器]`。

閘道的驗證程式要同時檢查：憑證鏈只到釘選的 CA、網域名稱相符、未過期、用途是伺服器憑證、TLS 至少 1.3。這段必須有反向測試，因為寫錯就等於沒有驗證。

**私鑰位置。** CA 私鑰和伺服器私鑰都放 Mac 的 Keychain，沿用 `KeychainSecretStore` 的作法，不進資料庫、備份、日誌和倉庫。換 Mac 或 Keychain 遺失時，重建 CA，每台手機重新登記一次。

簽發憑證需要一個 X.509 套件，Node 內建只能讀不能簽。候選是 `@peculiar/x509` 3.1.0（MIT，支援 Node 24）。採用時依規則記入 `docs/dependencies.md`。

## 4. 裝置憑證

### 4.1 簽發（只在區網）

區網目前是明文 http，所以不能讓手機直接相信區網上收到的 CA，否則同網路的人可以掉包。流程：

1. 手機先照現有方式配對，取得裝置權杖。已配對的手機不用重來。
2. 使用者在 Mac 設定頁按「開啟外出連線」，Mac 顯示 QR code，內含一次性的 128 位元隨機碼、CA 公鑰指紋、中轉位址。5 分鐘有效，用一次就作廢。
3. 手機用系統相機掃描，經現有的 `qiu-creator://` 連結打開 App。不需要新增相機套件。掃不了時可手動輸入一串代碼。
4. App 在 Secure Enclave 產生 P-256 金鑰，把公鑰、簽名證明，以及用隨機碼算出的 HMAC 送到 Mac。隨機碼本身不在網路上傳送。
5. Mac 核對權杖、HMAC 和簽名，簽發憑證。回應也帶 HMAC，並附 CA。
6. App 核對 HMAC 和 CA 指紋，存入 Keychain。

「Enclave 產生金鑰、只送公鑰、Mac 簽發、Keychain 組成身分、完成 mTLS」整條路已跑通 `[實測，模擬器]`。QR 與 HMAC 部分尚未實作。

### 4.2 儲存、輪替、撤銷

| 項目 | 設計 |
| --- | --- |
| iOS 儲存 | `AfterFirstUnlockThisDeviceOnly`，不隨 iCloud 或備份轉移。換手機要重新登記 |
| Mac 儲存 | 新表 `device_certificates`：裝置 ID、序號、指紋、公鑰、起訖時間、撤銷時間。不存任何私鑰 |
| 效期 | 397 天。真正的控制是逐次查表撤銷，不靠短效期 |
| 輪替 | 憑證用超過 60 天後，手機下次在區網時自動換新金鑰和新憑證；新憑證成功用過一次，舊的才作廢 |
| 到期提醒 | 剩 30 天提醒使用者回家連一次 Wi-Fi |
| 撤銷 | Mac 設定頁可單獨撤銷外出憑證，或撤銷整台裝置。撤銷時立刻切斷該裝置現有的公網連線，包含 SSE 和影片 |
| 還原備份 | 備份時撤銷過的權限不得復活。`finishRestore` 已處理裝置權杖，要擴充到憑證；資料庫沒有紀錄的憑證一律拒絕 |

**憑證要和權杖綁在一起。** 公網請求的權杖必須屬於同一台裝置，簽名媒體網址裡的 `p` 也必須是同一台。主權杖和 Agent 權杖從公網一律拒絕，即使附了有效憑證。

## 5. 公網入口

### 5.1 獨立 listener

- 與現有 7420 埠分開，只綁 `127.0.0.1`，預設關閉。
- 同一個 mac-server 程序，共用服務與資料庫，但進入點、限流、白名單獨立。
- 順序：解析 PROXY 標頭 → 按來源 IP 限流 → TLS 與憑證 → 查撤銷 → 路由白名單 → 權杖與綁定檢查 → 現有的 `deviceAllowed` → 處理函式。
- 區網和 Tailscale 仍走 7420，行為不變。

把 PROXY v2 解析、TLS、撤銷檢查串進 Node 的 `tls` 與 `http` 已跑通 `[實測]`。交給 Fastify 用官方的 `fastify.routing(req, res)`。

放在同一程序的代價是大量握手會佔用主執行緒，所以按 IP 的限流必須在 TLS 之前。若壓測顯示仍會拖慢 Mac，再把入口拆成獨立程序，介面不變。

### 5.2 路由白名單

依手機目前實際呼叫的方法整理。未列的路由回 404，與不存在的路由無法區分。`GET` 包含 `HEAD`。

| 區域 | 方法與路徑（省略 `/api/v1`） |
| --- | --- |
| 基本 | `GET /health`（無前綴）、`GET /session`、`GET /events`、`GET /changes` |
| 作品 | `GET` `POST /works`；`GET /works/facets`；`GET` `PATCH` `DELETE /works/:id` |
| 作品歷史 | `GET /works/:id/revisions`、`GET /works/:id/revisions/:rid`、`POST /works/:id/revisions/:rid/restore` |
| 作品媒體 | `GET /works/:id/media`、`POST /works/:id/media/attach`、`GET /works/:id/generated-images`、`GET` `POST /works/:id/assets` |
| 平台版本 | `GET /works/:id/variants`、`GET` `PATCH /works/:id/variants/:platform`、`GET /works/:id/variants/:platform/checklist`、`POST /works/:id/variants/undo` |
| 頁間對話 | `GET /works/:id/conversation`、`POST /works/:id/conversation/messages` |
| 作品 AI | `POST /works/:id/ai/extract`、`POST /works/:id/ai/extract/estimate`、`POST /works/:id/ai/rewrite`、`POST /works/:id/ai/rewrite/estimate`、`POST /works/:id/ai/jobs/:jobId/accept`、`GET /works/:id/ai/cover-frames`、`POST /works/:id/ai/images`、`POST /works/:id/ai/images/:jobId/keep`、`DELETE /works/:id/ai/images/:jobId/candidates/:index` |
| 發布 | `GET` `POST /works/:id/publications`、`GET /publishing/accounts`、`GET /publications/:id`、`POST /publications/:id/cancel`、`POST /publications/:id/resolve` |
| 項目 | `GET /projects`、`GET /works/:id/projects`、`POST /works/batch/projects` |
| 素材 | `GET /assets`、`GET` `DELETE /assets/:id`、`POST /assets/:id/ai/video-understanding`、`POST /assets/:id/ai/video-understanding/estimate` |
| 上傳匯入 | `POST /assets/uploads`、`POST /assets/uploads/tus`、`HEAD` `PATCH /assets/uploads/tus/*`、`POST /imports/urls`、`GET /jobs/:id` |
| AI 狀態 | `GET /ai/providers`、`POST /ai/providers/:provider/consent`、`GET /ai/models`、`GET` `PATCH /ai/preferences`、`GET /ai/usage`、`GET /ai/jobs/:id`、`POST /ai/jobs/:id/cancel`、`POST /ai/jobs/:id/retry` |
| Bot | `GET` `POST /bot/tasks`、`POST /bot/tasks/:id/resolve`、`POST /bot/tasks/:id/cancel`、`DELETE /bot/tasks/:id/text`、`DELETE /bot/tasks/:id/reply` |
| 記憶與提醒 | `GET` `POST /memory`、`GET` `POST /reminders` |
| 設定（只讀） | `GET /settings/text-script`、`GET /settings/wechat-layout-theme` |
| 簽名媒體 | `POST /media/signed-urls`；`GET /media/v1/works/:id/files/*`、`GET /media/v1/works/:id/thumbnail`、`GET /media/v1/assets/:id/:variant`、`GET /media/v1/image-candidates/:jobId/:index`（這四條無 `/api/v1` 前綴） |

明確不開放：`/devices/*`（含配對、簽發、撤銷）、`/tokens`、`/backups`、`/mounts`、`/trash`、`/docs`、AI 金鑰與供應商設定、撤回 AI 同意、Cloudflare 與轉送服務部署、外部 Agent 專用路由。有些路由裝置權杖本來可以用，但手機目前沒呼叫（例如 `POST /works/batch`、提案的接受與捨棄），也先不開；功能做到時再加。

AI 使用告知的「同意」可以在手機上按（使用者 2026-12-16 決定）。要帶目前的告知版本與 `credential_id`，過期就拒絕；Mac 會記下是哪台裝置、何時同意。撤回仍只能在 Mac 上做。

服務啟動時實際註冊了 213 條路由（不計 `HEAD`），其中 146 條現在允許裝置權杖使用。白名單比它小很多。

### 5.3 保證新路由預設不開放

沿用 MCP 覆蓋測試的作法，以 `server.routes` 為準：

1. 逐一用有效憑證和權杖，從公網 listener 呼叫每條已註冊路由；不在白名單的必須回 404，且處理函式沒被呼叫。
2. 測試中臨時註冊一條新路由，必須回 404。
3. 白名單每一項都必須真的存在，且 `deviceAllowed` 也允許。
4. 白名單全文做成固定清單比對，任何增減都會出現在審查差異裡。

### 5.4 配對端點

**結論：禁止從公網呼叫。** 六位數配對碼只有一百萬種，現有的全域上限是 5 分鐘 30 次，公網攻擊者還能用它讓真正的使用者配不上。更根本的是，尚未配對的手機沒有憑證，開放配對就等於替沒有憑證的人開門，直接違反第三項條件。代價是新手機必須在家裡登記一次。

## 6. 限流與濫用防護

以下是起始值，階段 1 壓測後調整。

| 項目 | 起始值 |
| --- | --- |
| 每個來源 IP 的新連線 | 每分鐘 60，同時 40 |
| 全部公網連線 | 同時 128 |
| PROXY 標頭、TLS 握手 | 2 秒、5 秒內完成 |
| HTTP 標頭 | 10 秒內收完，最大 16 KB |
| 請求內容 | 60 秒沒收到新資料就斷；不設總時長，避免誤殺慢速上傳 |
| 每台裝置的請求 | 每分鐘 300；媒體另計每分鐘 600 |
| 每台裝置的 SSE | 同時 3 條 |
| JSON 大小 | 8 MB，與現有設定相同 |
| 直傳與 tus 單塊 | 32 MB |
| TLS 失敗 | 同一 IP 10 分鐘內 20 次，封鎖 15 分鐘 |
| 權杖錯誤 | 同一憑證 10 分鐘內 10 次，鎖定該憑證 15 分鐘並在 Mac 顯示 |

Node `http` 預設的請求總時限是 300 秒，公網 listener 要改用上述閒置時限，否則 32 MB 上傳在慢速網路會被切斷。

**真實來源 IP。** frps 取得的是 TCP 連線的對端位址，遠端無法偽造；frpc 再以 PROXY v2 傳給 Mac。防偽造規則：

- 公網 listener 只綁 `127.0.0.1`，沒有正確 PROXY 標頭就斷線 `[實測]`，不退回用連線位址。
- 完全忽略 `X-Forwarded-For` 等標頭，`trustProxy` 保持關閉。
- 剩餘風險：中轉機被入侵，或 Mac 上有惡意程式時，來源 IP 可以造假。因此來源 IP 只用於限流和記錄，**不作為授權依據**。
- 手機網路常多人共用一個 IP，所以封鎖時間要短，且不封鎖已經通過憑證的連線。

**日誌。** 只記時間、裝置 ID、憑證序號後 8 碼、來源 IP、方法、路由樣式（例如 `/works/:id`）、狀態碼、大小、耗時。不記完整網址、查詢參數、權杖、隨機碼、簽名與內容。測試用帶假權杖的請求跑一輪，再搜尋日誌確認沒有外洩。日誌沿用現有的大小上限與輪替。

**異常提示。** TLS 失敗暴增、某台裝置被鎖、同一張憑證短時間內從差異很大的網路使用，都在 Mac 設定頁顯示。

### 6.1 頻寬分配與優先順序

ECS 的 3 Mbps 是出站總量。**下載（ECS → 手機）和上傳（ECS → Mac）都會用掉它**，現有網站也從這裡出去。一旦塞滿，封包會在 ECS 排隊，Mac 無法替文字插隊。所以要讓中轉永遠低於瓶頸：

| 用途 | 額度 |
| --- | --- |
| 現有網站保留 | 約 75 KB/s（20%） |
| 中轉合計上限（上傳加下載） | 290 KB/s，必須低於 frp 的 320 KB/s 上限 |
| 其中媒體與大檔，沒有互動請求時 | 最多 290 KB/s |
| 其中媒體與大檔，有互動請求時 | 立即降到 200 KB/s，互動結束 2 秒後恢復 |

在 Mac 的公網 listener 實作，分兩級：

- **互動級**：JSON、Bot、頁間對話、SSE、縮圖。先送，不受媒體額度影響。
- **媒體級**：預覽圖、原圖、影片、上傳、下載。每台裝置同時最多 2 條，其餘排隊；每次只寫 16 KB，讓互動內容能插隊。

上傳用暫停讀取的方式限速，靠 TCP 讓手機慢下來。限速造成的等待不能算進閒置逾時。互動請求的延遲若連續超過 500 毫秒，媒體額度減半，最低 50 KB/s，恢復後再逐步加回；這能應付網站突然變忙。

驗收：用假中轉限制在 3 Mbps，同時下載 500 MB 檔案，Bot 送出請求到收到第一個回應的延遲增加不超過 300 毫秒，SSE 心跳不漏，全程無逾時。

## 7. 威脅分析

| 情況 | 後果 | 防護 | 剩餘風險 |
| --- | --- | --- | --- |
| 中轉機被入侵 | 可以斷線、看到來源 IP、時間與流量大小；偽造來源 IP。現有網站也會受害 | 看不到內容，也冒充不了 Mac（App 釘選 CA）；機器上沒有可解密的私鑰 | 可用性和流量特徵無法保護 |
| frp 有漏洞 | 中轉機被控制或耗盡資源 | 獨立帳號、資源上限、隧道雙向 TLS、關閉用不到的功能、追蹤公告 | 新漏洞公布到更新之間的空窗 |
| frpc 被利用 | 取得 Mac 使用者權限 | 固定版本與雜湊，只連固定 IP 並驗證 frps | frpc 與服務同帳號，影響大。可考慮獨立帳號 |
| 權杖外洩 | 從公網沒有對應憑證就進不來 | 憑證與權杖綁定 | 攻擊者若在同一區網，仍可直接用 7420 |
| 手機遺失 | 已解鎖的手機可以操作 App | 在 Mac 撤銷，立即斷線 | 發現前的空窗。作品在 Mac 有快照可救回。可考慮加 Face ID 鎖 |
| 裝置憑證外洩 | 憑證本身是公開資料，沒有私鑰無用 | 私鑰在 Secure Enclave，無法匯出 | 手機被越獄時，攻擊者可在該手機上借用金鑰 |
| Mac 的 CA 私鑰外洩 | 可簽假裝置憑證、冒充 Mac | 查表驗證：沒登記的憑證即使簽名正確也拒絕 | 能讀 Keychain 的人多半已控制 Mac。要重建 CA |
| 重放 | 側錄的密文無法重放 | TLS 1.3；不啟用 0-RTT；寫入仍有冪等鍵和 `If-Match` | 無明顯風險 |
| 簽名網址外洩 | 沒有憑證開不了 | 綁定裝置，有效 1–2 小時 | 同裝置且未過期時有效 |
| 惡意 App 連本機閘道 | 想借用手機的憑證 | 隨機埠、隨機碼；仍需權杖 | 可造成輕微的本機干擾 |
| DoS | 中轉頻寬塞滿時外出不能用 | 握手前限流、連線上限、隨時可關 | **擋不住大流量攻擊：3 Mbps 很容易被塞滿，同一台機器上的網站也會變慢。** 區網與 Mac 本機不受影響 |

## 8. App 端切換與效能

### 8.1 三條路

順序：區網 → 中轉 → Tailscale（僅在偵測到執行中時）。`endpointRouter.ts` 從 `lan`／`remote` 擴成 `lan`／`relay`／`tailscale`，原本的 remote 位址搬到 `tailscale`。手動模式保留，可以鎖定任一條。

| 項目 | 區網 | 中轉 | Tailscale |
| --- | --- | --- | --- |
| 探測逾時 | 1.8 秒（現值） | 3 秒 | 5 秒（現值） |
| 讀取請求等待回應標頭 | 4 秒（現值） | 10 秒 | 15 秒 |
| 寫入 | 不設短逾時 | 60 秒沒有進展才算失敗 | 同左 |
| AI 慢請求、SSE | 不設總時限；SSE 45 秒沒收到心跳就重連（伺服器每 15 秒送一次） | 同左 | 同左 |

規則：

- 區網和中轉同時探測，**區網一成功就採用**，不等另一條。現有程式會等兩條都有結果，遠端不通時最多要多等 5 秒 `[原始碼]`。
- **Tailscale 預設略過。** iOS 同時只能開一個 VPN（Tailscale 官方文件），Shadowrocket 開著時 Tailscale 必定沒開。閘道模組查看本機介面，只有 `utun` 介面帶 `100.64.0.0/10` 位址時才把它列入候選。只看 `utun` 是因為行動網路本身也可能配發這個網段。
- 沒偵測到就完全不探測，等待時間是 0；中轉失敗時直接顯示原因。有偵測到且中轉失敗，才用 5 秒逾時探測。手動鎖定 Tailscale 但它沒開時，立即提示「請先關閉 Shadowrocket，再開啟 Tailscale」。
- `GET`、`HEAD` 和帶冪等鍵的請求可換路重試一次。其他寫入不自動重試，交給使用者確認，以免重複執行。
- 憑證被拒、401、403、409、429 都不換路。429 依 `Retry-After` 等待。憑證失效要顯示「請回家重新登記」，不能顯示成網路不通。
- 用 Tailscale 或中轉時，每次回到前景和換網路時重探區網。
- 切換後要連續成功 30 秒，才允許因為「比較快」而再切，避免來回跳。
- SSE 斷線用 `Last-Event-ID` 補事件。沒有編號的頁間串流依現有作法重讀對話。
- 閘道只用於中轉。區網和 Tailscale 照舊直連。

改位址時要支援 base URL 帶路徑前綴。現有的 `rewriteRequestOrigin` 只換主機，會把舊前綴重複帶進新網址，必須改成以邏輯路徑組合。

**設計當時的缺陷（已修，見 `apps/mobile/src/lib/endpointRouter.ts`）：** `rewriteMediaOrigin` 只改寫 `/api/v1/` 開頭的網址，但伺服器發出的簽名媒體都在 `/media/v1/`（`SIGNED_MEDIA_PREFIX`），所以切換路線後，已載入的作品媒體仍指向舊位址。現有測試用的是不存在的 `/api/v1/media/signed`，沒抓到。放在階段 3a 修，也可以提前單獨修。

### 8.2 App 發現延遲異常時的提示

閘道每次建立連線都記下握手時間，並查看連線走的介面與位址。直連估計約 150–250 毫秒（手機到 ECS，再到 Mac），實際基準要在 5G 上量（`NOT_VERIFIED`）。

觸發條件：最近 5 次握手的中位數超過 800 毫秒，而且當時沒有媒體傳輸。用 `GET /session` 帶回的 Mac 自檢結果判斷是哪一段慢：

| Mac 自檢 | iPhone 有 VPN 介面 | 提示 |
| --- | --- | --- |
| 異常 | 不論 | 「Mac 到中轉的連線變慢，可能走了代理。請在 Mac 的 Shadowrocket 把中轉設為直連。」 |
| 正常 | 有 | 「連線比平常慢，Shadowrocket 可能把中轉送去代理了。」附「查看設定步驟」 |
| 正常 | 沒有 | 「目前網路較慢。」不提 Shadowrocket |
| 連不上，也沒有舊結果 | 有 | 「連不到 Mac。請確認 Mac 已開機，並檢查 Shadowrocket 的直連規則。」 |

- 提示放在連線狀態列，不跳對話框，不打斷寫作。同一網路一天最多提示一次，恢復正常後自動消失。
- 「查看設定步驟」列出 2.2 的步驟，可複製兩條規則。App 不會、也無法自動修改 Shadowrocket。
- 連線診斷頁固定顯示：目前路線、握手時間、是否經過 VPN 介面、是否拿到假 IP、Mac 自檢結果。
- DNS 被改只會造成連不上，不會洩漏資料，因為 CA 是釘選的。

### 8.3 壓縮與傳輸時間

- 只在公網 listener 對 1 KB 以上的 JSON 和文字壓縮，用 gzip 等級 5。以專案內的中文 Markdown 測試，58 KB 壓到 25 KB，9 KB 壓到 4.7 KB；Brotli 等級 4 沒有比較小 `[實測]`。候選套件是 `@fastify/compress`，採用前查版本與授權。
- 不壓縮：圖片、影片、Range 回應、含權杖的回應、**SSE**。SSE 路由用 `reply.hijack()` 直接寫入，並已設定 `no-transform`；仍要加測試，確認第一則事件在 1 秒內到達。

估計時間。按可用頻寬的 80% 計算，不含每次請求約 0.1–0.2 秒的往返；檔案大小是假設值：

| 內容 | 大小 | 3 Mbps 固定（300 KB/s） | 5 Mbps 固定（500 KB/s） | 按流量，峰值設 30 Mbps（3,000 KB/s） |
| --- | --- | --- | --- | --- |
| 一篇文章的文字（壓縮後） | 10 KB | 0.1 秒內 | 0.1 秒內 | 0.1 秒內 |
| 作品列表一頁（壓縮後，無圖） | 30 KB | 0.1 秒 | 0.1 秒 | 0.1 秒內 |
| 30 張縮圖，現行規格每張 30 KB | 900 KB | 3 秒 | 1.8 秒 | 0.3 秒 |
| 30 張縮圖，小規格每張 10 KB | 300 KB | 1 秒 | 0.6 秒 | 0.1 秒 |
| 一張 1600 像素預覽圖 | 150 KB | 0.5 秒 | 0.3 秒 | 0.1 秒 |
| 一張原圖 | 4 MB | 14 秒 | 8 秒 | 1.4 秒 |
| 短影片 | 50 MB | 2 分 51 秒 | 1 分 42 秒 | 17 秒 |
| 長影片 | 500 MB | 28 分 | 17 分 | 2 分 51 秒 |

300 KB/s 等於 2.4 Mbps。碼率高於這個值的影片無法邊下邊播，手機拍的 1080p 通常都超過。按流量那一欄還受手機網路和家中上行速度限制，實際會更慢。

**費用比較。** 上海地域、阿里雲官方價目頁，2026-12-15 查閱，未含優惠與伺服器本身：

| 方式 | 費用 | 適合與風險 |
| --- | --- | --- |
| 固定 3 Mbps（現況） | 每月 71 元 | 費用固定，被攻擊也不會增加帳單。媒體慢 |
| 固定 5 Mbps | 每月 125 元，多 54 元 | 約快 1.7 倍，大影片仍然慢 |
| 按使用流量 | 每 GB 0.8 元，只算出站 | 最快。每帳號每月有 20 GB 中國內地免費額度，BGP 多線的按流量計費才適用，全帳號共用 |

- 單以 71 元計算，按流量約 89 GB 才打平；加上免費額度約 109 GB。經中轉上傳也算出站流量，所以上傳和下載都計費。
- 按流量的風險是**被攻擊時帳單會漲**：以 100 Mbps 持續灌流量估算，每小時約 45 GB、36 元。要把峰值調低並設費用警示。
- 切換方式會一起影響現有網站。兩種方式可以互換且立即生效，是否需要重啟，文件沒寫。
- **不確定：** 以上是 ECS 價格。若這台是輕量應用伺服器，套餐和計費方式不同，不能套用，要由使用者在控制台確認。

**建議先用 3 Mbps。** 依下一節只傳必要內容，日常寫作、Bot 和瀏覽夠用。若常在外面看影片，再改按流量並設峰值上限；升到 5 Mbps 改善有限。

### 8.4 中轉時的媒體規則

| 場景 | 區網 | 中轉 |
| --- | --- | --- |
| 作品列表、素材格、素材條 | 縮圖 | 小縮圖，只載看得到的和下一屏 |
| 正文內的圖、公眾號預覽 | 原圖（現況） | 1600 像素預覽圖，捲到附近才載 |
| 點開大圖 | 原圖 | 先顯示預覽圖，按「載入原圖（4 MB）」才載 |
| 影片 | 點了就播 | 先顯示封面、大小和預估時間，點「播放」才載；不預載、不自動播放 |
| 儲存到相簿、分享 | 原檔 | 原檔，先顯示大小，走 8.5 的流程 |

**現況與缺口** `[原始碼]`：列表、素材格和素材條已經只用縮圖，影片也不會在列表自動播放。但**打開作品時，正文圖片會直接載原圖**，公眾號預覽也是。一篇 10 張圖、每張 4 MB 的作品，在 3 Mbps 下要約 2 分 17 秒，這是最需要先改的地方。影片播放器打開後會立即播放，中轉時要多一步確認。

**縮圖規格。** 用 8 張系統桌布實測，不代表手機照片，定案前要用合成的照片樣本重測：

| 規格 | 中位數 | 範圍 | 每張產生時間 |
| --- | --- | --- | --- |
| 512 像素 WebP 80（現行） | 12 KB | 10–34 KB | 83 毫秒 |
| 400 像素 WebP 70 | 7 KB | 6–20 KB | 68 毫秒 |
| 400 像素 AVIF 50 | 5 KB | 5–11 KB | 124 毫秒 |
| 1600 像素 WebP 75 | 38 KB | 32–134 KB | 186 毫秒 |
| 1600 像素 AVIF 50 | 24 KB | 22–68 KB | 572 毫秒 |

用 8 張合成照片重測（2026-12-15，4032×3024 JPEG，多層雜訊模擬照片細節，原圖中位數 2.8 MB）：

| 規格 | 中位數 | 範圍 |
| --- | --- | --- |
| 400 像素 WebP 70 | 38 KB | 27–44 KB |
| 512 像素 WebP 80 | 76 KB | 55–86 KB |
| 1600 像素 WebP 75 | 391 KB | 215–525 KB |

合成照片的細節比桌布多很多，所以大得多；真實手機照片會落在哪裡仍是 `NOT_VERIFIED`。以這組較差的數字算，10 張預覽圖約 3.9 MB，在 290 KB/s 下約 14 秒，10 張原圖則約 100 秒。預覽圖每張約 0.45 秒產生（量測時負載約 30），之後直接讀快取。

建議：

- 新增兩種規格：`small`（400 像素 WebP 70）給中轉列表，`preview`（1600 像素 WebP 75）給正文和大圖。現行 512 像素照舊。手機三欄格子每格約 390 實體像素，400 足夠。
- 先用 WebP。AVIF 小約三成，但大圖編碼慢三倍，等量過真實照片再決定。
- Mac 第一次需要時產生並存進 `cache/`，原圖不動。沿用現有簽名媒體路由，只增加 `variant` 的值，不增加白名單項目。

**手機快取。** 簽名網址的到期時間和閘道的隨機碼都會變，直接用網址當鍵，同一張圖會反覆下載。改用「素材 ID + 內容雜湊 + 規格」當 `cacheKey`，內容沒變就不再下載。縮圖和預覽圖放磁碟快取，建議上限 500 MB，滿了先刪最久沒用的；原圖和影片不進長期快取。撤銷裝置或登出時清空。

### 8.5 大檔續傳與「等回家再傳」

**現況** `[原始碼]`：

- 上傳：伺服器支援 tus 續傳，未完成的檔案保留 7 天。但 App 先把整個檔案讀進記憶體，32 MB 以下還走不能續傳的直傳，失敗就從頭來。
- 下載：一次下載完，失敗就刪掉已下載的部分。

**改成：**

| 項目 | 設計 |
| --- | --- |
| 上傳 | 中轉時超過 1 MB 一律用 tus，每塊 1 MB（約 3.5 秒）。從檔案逐塊讀取，不整個載入。上傳網址存本機，斷線或重開 App 後先用 `HEAD` 問進度再繼續。完成後核對雜湊 |
| 下載 | 用 Range 每次取 1 MB，接續寫入暫存檔。伺服器替簽名媒體加上 `ETag`（由檔案的 inode、大小與時間算出，內容一改就變；不逐塊重算內容雜湊），續傳時帶 `If-Range`，檔案改過就重來。完成核對大小後才存進相簿 |
| 換路線 | 傳輸記錄存邏輯路徑，不存完整網址，所以在外面傳一半，回家可接著用區網傳完 |
| 簽名過期 | 自動重新簽名，從原進度繼續 |
| App 進背景 | 傳輸暫停，回前景自動繼續。介面要說明，不能假裝在背景傳 |

不用系統的 `resumeData`，因為它綁定原本的網址，換路線就不能用。

**讓使用者選。** 中轉時檔案超過 10 MB，先顯示大小和預估時間，提供：

1. **等連回家裡 Wi-Fi 再傳**（超過 50 MB 時預設選這個）
2. 現在就傳
3. 取消

判斷條件是**連得到區網的 Mac**，不是「有 Wi-Fi」。咖啡店的 Wi-Fi 仍要走中轉。等待中的上傳要先把檔案複製到 App 自己的目錄，避免系統清掉相簿的暫存檔，並檢查剩餘空間。佇列可以查看、改成現在傳、取消；回到家並打開 App 後自動開始。iOS 不保證 App 在背景時會執行，所以文案寫「回家後打開 App 就會繼續」。

這個選擇視窗和傳輸佇列是新介面，要先做原型並經使用者核准。

## 9. 分階段施工

每階段都只用臨時 `CREATORHUB_HOME` 和假中轉，直到階段 5。公網入口預設關閉，所以階段 1–4 可以各自合併，不影響現有使用者。

| 階段 | 範圍 | 角色 | 驗收 | 可獨立合併 |
| --- | --- | --- | --- | --- |
| 0 隧道驗證 | 本機跑真的 frps 與 frpc：PROXY v2、關閉 tcpMux、斷線與喚醒恢復、限速方向、記憶體與 CPU、確認漏洞修復版本。真機上驗閘道的前景背景 | 後端、前端 | 第 10 節相關項目有結果；不成立就回頭改方案 | 只提交結論 |
| 1 Mac 公網入口 | 獨立 listener、憑證表 migration、CA 與簽發、撤銷、白名單、限流、頻寬分級、日誌、壓縮 | 後端 | 5.3 的測試全過；無憑證、錯 CA、已撤銷、換人的權杖都到不了處理函式；撤銷後 SSE 在 1 秒內斷；握手洪水下 7420 的延遲不明顯變差；6.1 的頻寬驗收通過 | 可，預設關閉 |
| 2 App 閘道 | 原生模組、Enclave 金鑰、登記流程 | 前端 | 六條路徑在正式 App 的真實套件上通過；假 CA、錯網域、過期憑證都拒絕；真機背景恢復 | 可，未登記時不啟用 |
| 3a 三路切換 | `endpointRouter`、Tailscale 偵測、媒體網址改寫、延遲提示、診斷畫面 | 前端 | 單元測試涵蓋每種失敗；Tailscale 未執行時探測次數是 0；切換時 SSE 不漏事件、寫入不重複 | 可 |
| 3b 省流量媒體 | `small`、`preview` 規格、快取鍵、正文圖改用預覽圖、點擊才載原圖和影片 | 後端、前端 | 中轉下打開 10 張圖的作品，原圖請求數是 0；重開 App 後縮圖不重新下載 | 可，區網也受益 |
| 3c 續傳與佇列 | tus 逐塊上傳、Range 續傳、等回家再傳 | 原型先行，再前端與後端 | 傳到一半斷線、換路線、重開 App 都能接續；傳完雜湊一致 | 可 |
| 4 Mac 設定頁與 frpc 管理 | 開關、QR、裝置憑證列表、狀態與直連偵測、防睡眠 | 原型先行，再前端與後端 | 原型先經使用者核准；並排圖；關閉後 1 秒內無任何公網連線 | 可，預設關閉 |
| 5 接上真實環境 | ECS 安裝、DNS、Shadowrocket、TestFlight | 總監、項目發版、使用者 | 四項必守條件逐項有證據；5G 下實測延遲、影片、上傳；現有網站前後行為一致 | 發版前跑整套 gate |

階段 1 和 2 可以並行，先定好簽發 API 的 contracts。3b 必須在階段 5 之前完成，否則打開一篇多圖作品就會塞滿頻寬；3c 可以晚一點，但未完成前中轉時要擋下 50 MB 以上的傳輸。資料庫 migration 和跨端架構屬於大改動，建議階段 1 交付時跑整套 gate，由總監判定。新路由要同步 MCP 排除清單，原因是「裝置登記只由使用者在自己的手機和 Mac 上操作」。

**階段 4 後端實作結果（2026-12-15）。** frpc 的啟動與監看、機密匯入、自檢、防睡眠已完成，現行行為寫在[架構文件](architecture.md)的「隧道程式」「自檢」「防睡眠」。和本方案的差異：

- 自檢憑證不呼叫 `/health`，由入口直接回應後斷線，不會進到 HTTP。
- 自檢結果還沒放進 `GET /session`；沒有做 `utun` 介面的判斷；假 IP 段在匯入時就拒絕。
- 只用本機的真 frps 與 frpc 測過。真實中轉機、真實睡眠與合上螢幕仍是 `NOT_VERIFIED`。

**階段 1 實作結果（2026-12-15）。** 現行行為寫在[架構文件](architecture.md)的「公網中轉入口」。和本方案的差異：

- 同一張憑證短時間內從差異很大的網路使用的提示沒有做；目前只有 TLS 失敗暴增和裝置被鎖。
- 延遲異常的判斷用 Mac 端的寫入時間，不是互動請求的延遲，因為 Mac 量不到 ECS 上的排隊。
- 多加三項：同時未通過憑證的連線最多 64 條；公網不接受 `x-http-method-override`；直傳與 tus 分塊必須有 `Content-Length`。
- 登記與憑證錯誤回 403，不回 401。
- 備份之後才簽發的憑證，還原後要重新登記。
- 3c 完成前擋下 50 MB 以上的傳輸由 App 端負責，Mac 沒有擋。
- 上傳開頭約 1 MB 的資料不受 Mac 限速（系統緩衝）。320 KB/s 假中轉下，1 MB 分塊的上傳加下載合計約 270 KB/s，同時的 Bot 請求中位數約 70 毫秒，但個別請求到 0.6–1.2 秒；一次送 30 MB 時合計 318 KB/s，會碰到 frp 上限。把分塊縮小到 128–512 KB 沒有消除尖峰。6.1 的 300 毫秒驗收只在純下載時成立，上傳時的真實延遲要在階段 5 用真的 frpc 量。
- 驗證只用本機假中轉，沒有跑真的 frpc。

### 9.1 一鍵關閉與回滾

由快到慢，任一項都足以關掉公網入口：

1. **Mac 設定頁關閉「外出連線」**：關 listener、切斷現有連線、停 frpc。重啟後仍維持關閉。
2. 服務環境變數 `CREATORHUB_RELAY=off`，優先於設定。介面打不開時用。
3. ECS 上停用 frps 服務。
4. 阿里雲安全群組刪除兩條規則。

關閉後區網和 Tailscale 照常可用。程式回滾時，新表可以保留不用；要移除則附 rollback SQL，只刪憑證表，不動裝置、權杖和作品。App 若遇到不支援中轉的舊版 Mac，視為中轉不可用，改走其他路。

### 9.2 使用者要親自做的事

1. 在阿里雲控制台確認這台是 ECS 還是輕量應用伺服器、目前的計費方式，以及基礎防護額度。
2. 加一筆子網域 A 記錄。
3. 在安全群組和系統防火牆開兩個埠。
4. 核准並執行 frps 安裝。指令由我們準備，每一步先看過再跑。
5. 在 Mac 和 iPhone 的 Shadowrocket 各加兩條直連規則（步驟見 2.2）。
6. 在 Mac 開啟「外出連線」，用 iPhone 在家裡掃一次 QR code。
7. 用 5G 實際試用，確認現有網站正常。

## 10. 未驗證的假設

| `NOT_VERIFIED` | 何時驗 |
| --- | --- |
| frp 0.72.1 已修復六則公告中與我們有關的項目 | 階段 0 |
| frp 的 PROXY v2、`tcpMux = false`、斷線與喚醒後的恢復時間、舊連線佔住代理名稱 | 階段 0。這次沒有下載 frp，只查了文件；假中轉是自己寫的 Node 程式 |
| 隨 App 打包 frpc 的簽名、公證與更新方式 | 階段 0 |
| 閘道在 iPhone 真機上的暫停、回收、耗電和本機連線權限 | 階段 0、2 |
| iPhone 真機的系統日誌是否遮蔽含隨機碼的本機網址（模擬器沒有遮蔽） | 階段 2 |
| Secure Enclave 在真機、鎖屏與重開機後的行為 | 階段 2 |
| Shadowrocket 的介面名稱、規則效果，以及「代理」模式是否忽略規則。資料來自社群手冊 | 階段 5，需使用者操作 |
| frps 在這台機器上的記憶體與 CPU 用量；`bandwidthLimit` 是否同時涵蓋上傳與下載 | 階段 0 |
| 用介面位址判斷 Tailscale 是否執行，在真機上準確 | 階段 3a |
| 縮圖與預覽圖的大小，用真實手機照片（合成照片已量，見 8.4） | 階段 5 |
| 現有網站平時用多少頻寬，保留 20% 是否足夠 | 階段 5 前，請使用者看控制台監控圖 |
| 家中網路的上行速度高於 3 Mbps | 階段 5 |
| 手機經中轉的延遲約 100 毫秒 | 階段 5 |
| 機器類型、計費方式、系統版本、網站目前佔用的記憶體 | 等使用者查 |
| 網域備案有效，子網域和 8443 埠不受備案限制。阿里雲公開文件沒有明確寫到非 80／443 埠 | 階段 5 前向阿里雲確認 |
| 部分公共 Wi-Fi 可能封鎖 8443 | 階段 5。封鎖時退到 Tailscale |
| 第 6 節的限流數值 | 階段 1 壓測 |
| Mac 合上螢幕時能否維持連線 | 階段 4 |

## 11. 需要使用者決定

1. **自建 CA、frp、獨立埠 8443** 這組方案是否可以。推薦：可以。
2. **新手機和換憑證必須在家裡的 Wi-Fi 做**，出門在外不能登記。推薦：接受，這是安全換來的限制。
3. **開啟外出連線時，Mac 接電源就不自動睡眠**（螢幕仍會關）。推薦：接受，否則外出時常連不上。
4. **frps 與現有網站在同一台機器**，被大流量攻擊時網站可能一起變慢。推薦：先共用。2 vCPU、2 GiB 足夠，並限制 frps 最多 256 MB 記憶體、半個核心、320 KB/s；若網站很重要，改用另一台小型伺服器。
5. 手機 App 是否要加 Face ID 鎖，降低手機遺失的風險。推薦：另開任務，不擋這次。

6. **頻寬先維持 3 Mbps**，還是改按流量計費。推薦：先維持，實際用過再決定。
7. **在外面預設只看壓縮過的圖**，原圖和影片要點了才載；超過 50 MB 的檔案預設等回家再傳。推薦：接受。

## 參考來源

查閱日期 2026-12-15。

- frp：[發布頁](https://github.com/fatedier/frp/releases)、[安全公告](https://github.com/fatedier/frp/security/advisories)、[TLS](https://gofrp.org/en/docs/features/common/network/network-tls/)、[真實 IP](https://gofrp.org/en/docs/features/common/realip/)、[用戶端設定](https://gofrp.org/en/docs/reference/client-configures/)、[伺服器設定](https://gofrp.org/en/docs/reference/server-configures/)、[frpc 範例](https://github.com/fatedier/frp/blob/dev/conf/frpc_full_example.toml)
- [WireGuard 快速開始](https://www.wireguard.com/quickstart/)、[wireguard-go](https://github.com/WireGuard/wireguard-go)
- [ssh_config](https://man.openbsd.org/ssh_config)、[sshd_config](https://man.openbsd.org/sshd_config)、[OpenSSH 發布說明](https://www.openssh.org/releasenotes.html)
- [nginx stream proxy](https://nginx.org/en/docs/stream/ngx_stream_proxy_module.html)、[nginx stream core](https://nginx.org/en/docs/stream/ngx_stream_core_module.html)、[PROXY protocol 規格](https://www.haproxy.org/download/3.0/doc/proxy-protocol.txt)
- Apple：[ATS 與不安全連線](https://developer.apple.com/documentation/security/preventing-insecure-network-connections)、[NSPinnedDomains](https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nspinneddomains)、[NSAllowsLocalNetworking](https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsallowslocalnetworking)、[憑證要求](https://support.apple.com/en-us/103769)、[Secure Enclave](https://developer.apple.com/documentation/security/protecting-keys-with-the-secure-enclave)、[TN2277](https://developer.apple.com/library/archive/technotes/tn2277/_index.html)（2011 年，已封存）
- Let's Encrypt：[挑戰類型](https://letsencrypt.org/docs/challenge-types/)、[DNS-PERSIST-01](https://letsencrypt.org/2026/02/18/dns-persist-01)、[效期縮短時程](https://letsencrypt.org/2025/12/02/from-90-to-45)
- [阿里雲 DNS 的 RAM 授權](https://www.alibabacloud.com/help/en/dns/ram-authorization)
- 阿里雲費用：[ECS 價格](https://www.aliyun.com/price/detail/ecs)、[公網頻寬](https://help.aliyun.com/zh/ecs/public-bandwidth)、[變更計費方式](https://help.aliyun.com/zh/ecs/change-the-billing-method-for-network-usage-1)、[CDT 免費額度](https://help.aliyun.com/zh/cdt/internet-data-transfers/)、[輕量伺服器計費](https://help.aliyun.com/zh/simple-application-server/product-overview/billable-items)
- [Tailscale 與其他 VPN](https://tailscale.com/kb/1105/other-vpns)
- Shadowrocket（皆非官方）：[社群手冊](https://github.com/LOWERTOP/Shadowrocket)、[設定欄位整理](https://github.com/Icicno/shadowrocket-config/blob/main/docs/config-reference.md)
- [Node.js TLS](https://nodejs.org/docs/latest-v24.x/api/tls.html)、[Fastify Server](https://fastify.dev/docs/latest/Reference/Server/)、[@peculiar/x509](https://registry.npmjs.org/@peculiar/x509/latest)、[SDWebImage 下載設定](https://raw.githubusercontent.com/SDWebImage/SDWebImage/5.21.0/SDWebImage/Core/SDWebImageDownloaderConfig.h)
