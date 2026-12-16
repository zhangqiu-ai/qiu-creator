# 依賴記錄

新增或升級依賴時更新本表：授權、版本、用途、替代方案。版本以 `pnpm-lock.yaml` 為準，這裡記錄選型理由。

套件管理：pnpm 12.21.0（`packageManager` 欄位，透過 `corepack pnpm` 執行）。pnpm 12 預設的供應鏈政策（發布未滿一天的版本不解析、install script 需允許）保持開啟；`pnpm-workspace.yaml` 的 `allowBuilds` 只允許 `esbuild` 與 `electron`（QC-002：`electron` 的 install script 從 GitHub Releases 下載 Electron 執行檔，`@electron/get` 以套件內附的 `checksums.json` 驗證 SHA-256）。

## 關鍵選擇

### TypeScript：釘 5.9.x，不用 7.0

- npm 最新是 TypeScript 7.0.2（原生版）。
- `typescript-eslint` 8.72.2 的 peer 範圍是 `typescript >=4.8.4 <6.1.0`，不支援 7.x；lint 規則是交付門檻，不能放棄型別感知 lint。
- Vitest 5 與 tsx 用 esbuild／Vite 轉譯，不依賴 `tsc` 版本，兩者都相容，所以瓶頸只有 typescript-eslint。
- 決定：`typescript ~5.9.3`。等 typescript-eslint 正式支援 7.x 後另開任務升級。
- 替代方案：TS 7 + oxlint／Biome（型別感知規則較少，暫不採用）；TS 6.0（同樣在 typescript-eslint 範圍內，但生態成熟度不如 5.9）。

### SQLite：better-sqlite3 13，不用 `node:sqlite`

- better-sqlite3 13.2.0 在套件內附帶預編譯二進位檔（`prebuilds/`），Node 24.14 / darwin-arm64 直接載入，無需 node-gyp 或 install script。
- 實測內建 SQLite 3.54.1，含 FTS5（`trigram` 分詞器可用於中文子字串搜尋）與 WAL。
- 同步 API 讓「核對 revision → 寫檔 → 寫庫」在同一個事件迴圈片段內完成，同一行程內的並發請求不會交錯。
- 替代方案：`node:sqlite`（Node 24 內建，無原生依賴，但仍標為實驗性／release candidate，API 與 FTS5 支援隨 Node 版本變動）。若日後 Electron 打包遇到原生模組問題，再評估切換。

### 可續傳上傳：tus 1.0.0（@tus/server + @tus/file-store）

- 選 tus 而非自訂分塊協議：開放標準，伺服器與用戶端都有成熟實作；第二期 iPhone／iPad（React Native）可直接用 tus-js-client 或 api-client 內建的極簡 tus 用戶端，不必再設計協議。
- @tus/server 2.4.7（MIT）以 `handle(req, res)` 掛在 Fastify 路由上（`reply.hijack()`），鑑權沿用 `/api` 的 Bearer hook；@tus/file-store 2.1.2（MIT）把進行中的上傳存在 `data/uploads/`，斷線後 `HEAD` 取得 `Upload-Offset` 從斷點續傳。
- 上傳完成時在 `onUploadFinish` 做 magic bytes 校驗、大小上限與 sha256 去重，再移入素材庫；不通過就刪檔並回 413／415。
- 已知問題：FileStore 建構時以非同步 `mkdir` 建目錄，callback 內直接 `throw`；目錄在那瞬間被刪會變成未捕捉例外。服務端以子類別改成同步建立（見 `src/routes/assets.ts` 的 `UploadFileStore`）。可考慮回報上游。
- 替代方案：自訂 `POST/PATCH/HEAD` 分塊協議（少一個依賴，但要自己維護用戶端與邊界情況）；@fastify/multipart（不支援續傳）。

### 類型判斷：file-type（magic bytes）

- file-type 22.3.0（MIT，純 ESM，Node ≥ 22）從檔頭判斷實際類型，不看副檔名。白名單：JPEG、PNG、GIF、WebP、HEIC／HEIF、AVIF、MP4／M4V、MOV、WebM、MP3、M4A、WAV。
- Markdown 沒有 magic bytes：只有在檔名是 `.md`／`.markdown`、偵測不到任何二進位簽章、且內容是不含 NUL 的合法 UTF-8 時才接受。
- 替代方案：libmagic（`file` 指令，需外部程式）、自寫簽章表（維護成本高）。

### 縮圖：sharp

- sharp 0.35.5（Apache-2.0），以 `@img/sharp-*` 預編譯套件提供 libvips（LGPL-3.0，動態連結），不需 install script。產出 WebP（最長邊 512px）到 `cache/thumbnails/`，可隨時刪除重建。
- 打包注意：Electron／發版時要帶上對應平台的 `@img/sharp-darwin-arm64` 與 `@img/sharp-libvips-darwin-arm64`；libvips 為 LGPL，需保留其授權聲明。
- 替代方案：macOS `sips`（只限 Mac、功能少）、jimp（純 JS，慢且格式少）。

### 視頻元資料：ffprobe（外部程式，不打包）

- 只在找得到時使用：`CREATORHUB_FFPROBE` 指定的路徑 → `PATH` → `/opt/homebrew/bin`、`/usr/local/bin`。找不到時任務照常成功，素材 `metadata_status` 記為 `unavailable`，介面不顯示時長／尺寸，不報錯。
- 授權與打包：FFmpeg 為 LGPL-2.1+，啟用 GPL 元件（例如 Homebrew 預設建置含 x264／x265）時整體為 GPL。為避免把 GPL 二進位檔隨 App 散布，**目前不打包 ffprobe**，由使用者自行安裝（`brew install ffmpeg`）。若日後要內建，需改用 LGPL-only 建置並附原始碼取得方式，屆時另行決定。
- 本機實測：Homebrew ffprobe 9.0.2。測試一律用假 ffprobe 腳本，不依賴本機安裝。

### 視頻卡片幀：ffmpeg（外部程式，不打包）＋ App 截幀（QC-061）

- 作品庫視頻卡的封面幀，有 ffmpeg 時由伺服器用 ffmpeg 取（`-ss <封面時間> -frames:v 1`，輸出 PNG 再用 sharp 轉 WebP 512）。尋找順序比照 ffprobe：`CREATORHUB_FFMPEG` → `PATH` → `/opt/homebrew/bin`、`/usr/local/bin`。授權與打包同上：**不打包**。
- 沒有 ffmpeg，或 ffmpeg 解不開某支視頻時，列表標 `needs_frame`，由 App 用隱藏的 `<video>` 加 canvas 截取封面那一幀，上傳到 `PUT /works/:id/thumbnail-frame`。Chromium 本身就能解 H.264、HEVC、VP9、AV1，所以不靠 GPL 工具也能拿到準確的封面幀。
- 評估過但沒採用：
  - macOS Quick Look（`qlmanage -t`）：內建、0.15 秒，但無法指定時間，取到的幀不準。
  - 用 `osascript -l JavaScript` 呼叫 AVFoundation 的 `AVAssetImageGenerator`：傳 `CMTime` 結構時 osascript 直接崩潰（exit 139），不可靠。
  - 內建一個小的 Swift 工具：準確，也沒有授權問題，但需要發版流程在打包時編譯並簽章；以後如果要讓伺服器在沒開 App 時也能產生，再另外評估。
- 測試一律用假 ffmpeg 腳本，或關閉 ffmpeg（`ffmpeg: null`），不依賴本機安裝。

### 資料夾監控：chokidar 6

- chokidar 6.0.0（MIT，Node ≥ 22.22，唯一依賴 readdirp）。用 `awaitWriteFinish`：檔案大小在設定時間內（預設 2 秒）不再變化才觸發 add／change，寫一半的檔案不會被索引；`atomic: true` 把編輯器「刪除＋重建」式的存檔合併成一次 change；`followSymlinks: false`。
- 已知限制：macOS 的 FSEvents 在大量 I/O 時可能延遲（測試中在多個測試檔並行時量到 12–14 秒）或合併事件。對策：每 10 分鐘對所有掛載做一次完整重掃，且服務啟動時一定重掃，保證最終一致；自動測試改用 chokidar 的 polling 後端以求穩定，原生後端在實機證據中驗證。
- 替代方案：Node 內建 `fs.watch({ recursive: true })`（無 awaitWriteFinish、無 atomic 合併，需自行實作）、@parcel/watcher（原生模組，需 install script）。

## 執行期依賴

| 套件 | 版本 | 授權 | 用在 | 用途 | 替代方案 |
| --- | --- | --- | --- | --- | --- |
| fastify | ^5.12.8 | MIT | mac-server | HTTP 服務 | Hono、Express |
| @fastify/swagger | ^9.9.3（鎖 9.9.4） | MIT | mac-server | 從路由 schema 產生 OpenAPI 3 | 手寫 OpenAPI、zod-openapi |
| @fastify/swagger-ui | ^6.1.4 | MIT | mac-server | `/docs` 互動文件 | Scalar、Redoc |
| fastify-type-provider-zod | ^7.0.0 | MIT | mac-server | 以 Zod 4 契約做請求驗證、回應序列化、OpenAPI 轉換 | @fastify/type-provider-typebox（需改用 TypeBox） |
| better-sqlite3 | ^13.2.0 | MIT | mac-server | SQLite（WAL、FTS5） | `node:sqlite`（見上） |
| zod | ^4.6.7 | MIT | contracts、api-client、mac-server、agent-sdk（QC-087：MCP 工具參數） | 共用契約與執行期驗證 | Valibot、TypeBox |
| commander | ^15.1.0 | MIT | agent-sdk | `creatorhub` CLI 解析 | yargs、citty |
| @modelcontextprotocol/sdk | ^1.32.2 | MIT | agent-sdk | `creatorhub mcp`（QC-087）：MCP 官方 TypeScript SDK，提供 stdio 伺服器、工具與 resources 註冊、Zod 4 參數轉 JSON Schema，測試用它的 client 與 in-memory transport。依賴 zod `^3.25 \|\| ^4.0`，與 contracts 共用 zod 4。會帶進 HTTP／OAuth 傳輸用的間接依賴（express、hono、cors、jose、ajv、eventsource 等，授權為 MIT、BSD-2-Clause（json-schema-typed）、ISC（zod-to-json-schema）），只在 agent-sdk，`creatorhub mcp` 只用 stdio，不載入也不開埠；不進 Mac App，也不進 `server.mjs`。QC-094 起 esbuild 把 CLI 打成服務產物裡的 `creatorhub.mjs`，只帶進實際 import 到的部分（stdio 伺服器，約 1.7 MB） | 自己實作 JSON-RPC 與 MCP 協定（協定細節多、版本演進快）；fastmcp（社群包裝，多一層依賴） |
| @tus/server | ^2.4.7 | MIT | mac-server | tus 1.0.0 可續傳上傳伺服器 | 自訂分塊協議 |
| @tus/file-store | ^2.1.2 | MIT | mac-server | tus 上傳暫存（`data/uploads/`） | — |
| file-type | ^22.3.0 | MIT | mac-server | magic bytes 類型判斷 | libmagic |
| sharp | ^0.35.5 | Apache-2.0（libvips：LGPL-3.0） | mac-server | 圖片縮圖與尺寸 | sips、jimp |
| opencc-js | ^1.4.2 | MIT（字表 Apache-2.0，來自 OpenCC） | domain（mac-server 與 Mac App 共用）；mac-server（QC-103） | 搜尋比對的繁轉簡逐字字表：domain 只載入 `dict/TSCharacters`（約 29 KB），不載入詞組表與轉換器（QC-068）。QC-103：mac-server 直接依賴，把 Agent 寫入作品的文字轉成目標字體，載入 `opencc-js/t2cn`（`tw → cn`，約 107 KB）與 `opencc-js/cn2t`（`cn → tw`，含簡轉繁詞組表，約 1.1 MB），第一次轉換時才建立轉換器；只進服務的建置產物，不進 Mac App | 自帶字表檔（需自行更新）；`opencc`（npm，原生 C++ 綁定，要編譯，Electron 與服務都多一個原生模組）；`chinese-conv`／`chinese-s2t`（只有逐字表，簡轉繁的一對多字常錯）。選 opencc-js：已是現有依賴、純 JS、與 OpenCC 同一份字表 |
| pinyin-pro | ^3.29.5 | MIT | domain（mac-server 與 Mac App 共用） | 搜尋的拼音比對（QC-079）：逐字取所有讀音（多音字全收、不帶聲調），支援全拼、首字母、混用；安裝約 1.1 MB；與 OpenCC 字表一起打包後，搜尋模組 minify 約 501 KB、gzip 約 163 KB | 自帶拼音字表（需自行維護）；`tiny-pinyin`（不支援多音字）；不做拼音搜尋 |
| chokidar | ^6.0.0 | MIT | mac-server | 外部資料夾監控 | fs.watch、@parcel/watcher |
| undici | 8.12.4（釘死） | MIT | mac-server | 語意模型下載（QC-150）：只在要走代理時，才用它的 `ProxyAgent`（CONNECT）和 `fetch`；直連時用 Node 內建的 fetch。Node 內建的 fetch 本身就是 undici，但沒有公開 `ProxyAgent`。純 JS，會打包進 `server.mjs`。這個版本原本就在 lockfile 裡（openai 的選用依賴），選它是為了不改變 openai 解析到的版本。**注意：** 載入 undici 會換掉 Node 全域 fetch 用的 dispatcher，曾讓 Gemini 影片上傳的測試失敗。所以第一次要用時才載入（`loadUndici`），載入後立刻還原原本的 dispatcher（有測試）。 | `NODE_USE_ENV_PROXY=1`（只能整個行程設定，launchd 拿不到系統代理）；`https-proxy-agent` 加 `node:https`（要改寫成 http 模組的 API）；自己寫 CONNECT 隧道 |
| @huggingface/tokenizers | ^0.2.0（鎖 0.2.0） | Apache-2.0 | mac-server | 語意搜尋（QC-143）：用模型自帶的 `tokenizer.json`（Gemma）把查詢文字轉成 token。純 JS，沒有依賴，約 360 KB | `@huggingface/transformers`（約 10 MB，但固定綁 onnxruntime-node 1.30.0 和 sharp，會裝兩份 runtime）；自己寫 SentencePiece 解碼（容易出錯） |
| exif-reader | ^2.0.3（鎖 2.0.3） | MIT | mac-server | 素材搜尋（QC-142）：解析 sharp 讀出的原始 EXIF，只取拍攝時間與相機（GPS 不讀）。純 JS、沒有依賴、附型別，約 40 KB | exifr（功能多、較大）；ExifReader（瀏覽器取向）；用 `qc-ocr` 的 ImageIO 一起讀（沒有 helper 時就讀不到 EXIF，測試也要靠假資料）|
| @anthropic-ai/sdk | ^1.9.0 | MIT | mac-server | Claude（Messages API）adapter（QC-021） | 自寫 fetch（官方建議用 SDK；型別與錯誤類別省工） |
| openai | ^7.57.0 | Apache-2.0 | mac-server | GPT（Responses API）adapter（QC-021） | 自寫 fetch |
| @google/genai | ^3.4.0 | Apache-2.0 | mac-server | Gemini（`generateContent`、之後的檔案上傳）adapter（QC-021） | 自寫 fetch；舊的 `@google/generative-ai`（已停止維護） |
| @napi-rs/keyring | ^2.1.2 | MIT | mac-server | macOS Keychain 存取 AI 金鑰（QC-021） | `security` 命令列（明文會出現在參數中，不採用）；keytar（已封存） |
| @peculiar/x509 | ^3.1.0 | MIT | mac-server | 公網中轉：建立私有 CA，簽發伺服器與裝置憑證。Node 內建 `crypto` 能解析但不能簽發 X.509。只在開啟外出連線時載入，打包進 `server.mjs`。間接依賴：@peculiar/asn1-*、tsyringe（MIT）、asn1js（BSD-3-Clause） | `openssl` 命令列（私鑰要落地成檔案，不採用）；自寫 DER 編碼 |
| reflect-metadata | ^0.2.2 | Apache-2.0 | mac-server | @peculiar/x509 用的 tsyringe 在載入時需要的 polyfill，沒有就丟例外 | 無（隨 @peculiar/x509 移除） |
| tsx | ^4.23.15 | MIT | mac-server、agent-sdk | 直接執行 TypeScript 原始碼（`node --import tsx`、CLI bin）；M0 尚無建置步驟 | 之後改為 `tsc` 建置產物；Node 原生 type stripping（不支援 `.js` → `.ts` 對應） |

### AI 供應商 SDK 與 Keychain（QC-021）

- 三家都用官方 SDK，不自寫 HTTP：各家的認證標頭、錯誤類別、結構化輸出參數由 SDK 維護，跟得上 API 變動。實際觀察到的差異（以 SDK 為準，不是憑記憶）：
  - `@anthropic-ai/sdk` 1.x 把 API 金鑰放在 `Authorization: Bearer`，並送 `anthropic-version: 2026-10-21`。
  - `@google/genai` 3.x 呼叫 `/v1/models/<model>:generateContent`（REST 文件範例是 `/v1beta`）。
- 三個 SDK 都可以注入 base URL，測試一律指向本機假伺服器；SDK 自帶的重試全部關掉（Anthropic／OpenAI `maxRetries: 0`、Gemini `retryOptions.attempts: 1`），重試由 AI 任務佇列統一管理。
- `@google/genai` 依賴的 `protobufjs` 有 postinstall，內容只是印版本格式警告，在 `pnpm-workspace.yaml` 的 `allowBuilds` 明確設為 `false`。
- `@napi-rs/keyring` 走 Security framework，金鑰不經過命令列參數；附 darwin-arm64／x64 預建二進位，不需要安裝腳本。測試時 `KeychainSecretStore` 會拒絕建立，改用記憶體實作。

### Markdown 編輯器：MDXEditor 4，原始碼模式用純 `<textarea>`（QC-002）

- 實施方案第 2 節指定 MDXEditor；4.5.0 以 Lexical 0.48 為核心，MIT，支援 React 19。
- 視覺模式匯出時會正規化寫法（清單符號、表格對齊、檔尾換行）。為守住原稿：
  - 匯出選項固定為最常見寫法（`-` 清單、`---` 分隔線、`*` 強調、表格不補空白對齊），並補回檔尾換行。
  - 含 HTML、腳註、參照式連結、特殊表格、數學、指令區塊的文件預設進原始碼模式；切到視覺要確認。
  - 原始碼模式用原生 `<textarea>`，不經任何轉換，中文輸入法行為最穩定，內容逐位元組保留。
- 替代方案：Milkdown（ProseMirror，外掛多但 API 變動大）、TipTap + markdown 擴充（Markdown 是附加功能，往返較弱）、CodeMirror 6 原始碼為主加預覽（往返最安全，但沒有所見即所得）。

### Electron 主程序與 preload 建置：esbuild，不用 electron-vite（QC-002）

- 只需要把兩個 TypeScript 入口打成 CommonJS（sandbox preload 必須是單一檔案），esbuild 已在依賴樹內，`scripts/build-electron.mjs` 約 30 行。
- 替代方案：electron-vite 6（整合度高，但多一層抽象與依賴）、electron-forge（含打包，屬發版範圍）。

### 字型：Inter（QC-002）

- **來源**：npm `@fontsource-variable/inter` 5.3.0，其 `files/*.woff2` 由 Fontsource 從 Inter 官方發行版（<https://github.com/rsms/inter>，The Inter Project Authors）產生。
- **授權**：SIL Open Font License 1.1。全文在套件內的 `LICENSE`，隨 App 散布時必須一併附上。OFL 允許隨軟體打包與再散布，但不得單獨販售字型，修改後的版本也不得沿用保留名稱。我們沒有修改字型。
- **載入方式**：renderer 匯入 `wght.css` 與 `wght-italic.css`，Vite 把 woff2 複製進建置產物，以相對路徑載入。CSP 的 `font-src 'self' data:` 不允許遠端字型。各子集以 `unicode-range` 劃分，中文仍由 PingFang TC 顯示。
- **發版時**：「項目發版」打包時，要把 `LICENSE`（OFL）放進 App 的第三方授權說明。
- **替代方案**：直接放官方 woff2（少一個依賴，但要自己維護 `@font-face` 與子集）；只用系統字型（不符合視覺基線）。

### mac-server 建置產物：esbuild 打包 + 複製原生模組 + 附帶 Node（QC-030）

- 需求：服務以建置產物安裝到 `~/Library/Application Support/qiu-creator/server`，不靠 tsx、不靠倉庫的 `node_modules`（使用者 2026-11-18 決定）。
- 做法：`services/mac-server/scripts/build.ts` 用 esbuild（0.28.2，MIT，倉庫已有，Mac App 也在用）把 `src/main.ts` 打成單一 ESM `server.mjs`，`@qiu-creator/*` 與純 JS 依賴全部打包進去。
  - 不能打包的套件連同依賴閉包一起複製到產物的 `node_modules/`，解開所有符號連結。名單見 `EXTERNAL_PACKAGES`：
    - 原生模組：better-sqlite3、@napi-rs/keyring、sharp（含 `@img/sharp-*` 與 libvips）。
    - @fastify/swagger-ui：會從自己套件目錄讀靜態檔。
    - file-type：執行期才用非字面的 `import()` 載入 strtok3，打包器看不到。
  - 把建置時的 Node 執行檔複製成 `bin/node`（Node.js 授權 MIT），確保原生模組的 ABI 一致。
  - QC-094：同一個 esbuild 也把 `packages/agent-sdk/src/bin.ts` 打成 `creatorhub.mjs`（CLI 沒有原生模組，單檔即可），再寫一支 `bin/creatorhub` shell 啟動器，用 `bin/node` 執行它。沒有新增依賴。
- 產物約 200 MB，其中 Node 約 110 MB、libvips 約 20 MB。
- 驗證：`test/build-artifact.test.ts` 把產物複製到倉庫外的資料夾，在沒有倉庫 PATH 的環境啟動，驗證以下幾點：
  - `/health` 的 commit 正確。
  - SQLite 讀寫正常。
  - sharp 能產生縮圖。
  - 安裝位置的 `bin/creatorhub mcp` 能在沒有 Node PATH 的環境用 stdio 列出工具並呼叫 `server_status`（QC-094）。
  - keyring 原生模組能載入，但不讀 Keychain。
  - `/docs` 可用。
  - 產物裡沒有符號連結。
- 替代方案：
  - `pnpm deploy --prod`：工作區套件是 TypeScript 原始碼，Node 不會對 `node_modules` 內的 `.ts` 做型別剝除，仍需轉譯；pnpm 12 對工作區套件的 deploy 也要額外設定。
  - `tsc` 輸出 JS 加完整 production `node_modules`：產物大、要處理工作區套件的路徑。
  - Node SEA（單一執行檔）：原生模組仍要另外放，而且還是實驗性功能。
  - 用系統 Node（Homebrew）執行：Node 大版本升級會讓原生模組的 ABI 不符，服務起不來。

## 執行期依賴：Mac App 與共用前端套件（QC-002）

| 套件 | 版本 | 授權 | 用在 | 用途 | 替代方案 |
| --- | --- | --- | --- | --- | --- |
| react / react-dom | ^19.3.1 | MIT | mac、markdown-editor-web（peer） | UI | Preact（MDXEditor 不支援） |
| @mdxeditor/editor | ^4.5.0 | MIT | markdown-editor-web | 視覺 Markdown 編輯（見上） | Milkdown、TipTap |
| lexical / @lexical/react / @lexical/utils / @lexical/rich-text | ^0.48.0 | MIT | markdown-editor-web | QC-072：唯讀「原樣保留」節點（HTML、腳註、參照連結、數學）的 DecoratorNode 與選取、刪除。與 MDXEditor 4.5.0 內建的 Lexical 同版，不另裝一份（pnpm 解析為同一個）。QC-161 M3：`@lexical/rich-text` 給 v2 自己畫的格式工具列換段落樣式（標題、引用），和 MDXEditor 的段落選單用同一組節點 | 不用（只能用 MDXEditor 內建的節點則無法顯示原樣文字） |
| @fontsource-variable/inter | ^5.3.0 | OFL-1.1（字型）／MIT（打包腳本） | mac | DESIGN.md 指定的 Inter 可變字型（wght 軸，正體與斜體），由 Vite 打進 App，不從網路載入（見「字型」一節） | 直接放 rsms/inter 官方 woff2；系統字體（不符視覺基線） |
| mdast-util-from-markdown | ^2.1.0 | MIT | markdown-editor-web、mac-server、platform-preview | 解析 Markdown，找出要原樣保留的語法（QC-072）、比對結構 | remark（較重） |
| micromark-extension-gfm / mdast-util-gfm | ^3.0.0 / ^3.1.0 | MIT | markdown-editor-web、mac-server、platform-preview | GFM（表格、腳註、刪除線、待辦）解析 | — |
| micromark-extension-frontmatter / mdast-util-frontmatter | ^2.0.0 / ^2.0.1 | MIT | markdown-editor-web、mac-server、platform-preview | YAML frontmatter 解析 | — |
| yaml | ^2.9.1 | ISC | domain（mac-server 經由它） | 讀寫貼圖與視頻作品的 front matter（QC-045/046）。`parseDocument` 保留註解、未知鍵與鍵的順序，App 寫回使用者手寫的檔案時不會丟資料。沒有其他依賴，純 JS，esbuild 直接打包 | js-yaml（MIT，讀寫會丟註解與格式）；gray-matter（依賴 js-yaml，同樣問題）；自寫子集解析器（使用者手寫的 YAML 形式太多，不可靠） |
| motion | ^14.14.0 | MIT | mac（只在 renderer） | 動效（QC-065）：`MotionConfig`、`AnimatePresence`、motion 元件與 layout 動畫，全部經由 `renderer/motion.tsx` 封裝（見下） | 純 CSS transition 與 keyframes；react-spring；GSAP（授權不同） |
| @ui-sdk/core / @ui-sdk/react | 0.1.0-beta.19（釘死，不用 ^） | Apache-2.0 | mac（只在 renderer） | 介面互動行為（QC-124）：選單、彈出層、對話框、焦點、選取、typeahead、拖放與對應的 ARIA。取代 dnd-kit（見下） | Radix UI／Base UI（只有元件，沒有可組合的 behavior）；React Aria（較重）；繼續手寫 |
| toqr | 0.1.1（釘死） | MIT | mac（只在 renderer） | 設定 › 外出連線：把登記連結在本機畫成 QR code（只輸出黑白格，SVG 由 App 畫），不呼叫外部服務。沒有其他依賴；原本就因 Expo 在 lockfile 裡 | uqr（MIT，另含終端與 SVG 輸出）；qrcode（MIT，帶 CLI 與 PNG 依賴） |

QC-084：platform-preview 也用同一組 mdast 套件與版本，實作 `deriveVariantBody`（伺服器與 Mac App 共用的平台正文推導）。這組套件本來就打包在 renderer（markdown-editor-web），沒有新增任何套件；platform-preview 根入口不含 DOM 或 Electron。

QC-010：mac-server 用同一組 mdast 套件與版本，從 Markdown 找出圖片與影音引用（`src/media/markdown-refs.ts`），讓伺服器與編輯器對「什麼算圖片」的判斷一致。沒有新增任何套件。

QC-136：platform-preview 另加 `micromark-extension-math`／`mdast-util-math` 解析 `$…$`、`$$…$$`，給公眾號轉換器用。

| 套件 | 版本 | 授權 | 用在 | 用途 | 替代方案 |
| --- | --- | --- | --- | --- | --- |
| micromark-extension-math / mdast-util-math | 3.1.0 / 3.0.0 | MIT | platform-preview | 公眾號轉換器解析 LaTeX 公式（QC-136） | remark-math（同一組底層，多一層 unified） |
| lowlight（含 highlight.js 11.11.2） | 3.3.0 | MIT（highlight.js：BSD-3-Clause） | platform-preview | 公眾號程式碼高亮：同步、不碰 DOM，切成 token 後由主題換成內聯顏色（QC-136、QC-086） | Shiki（MIT，品質較好，但要非同步載入引擎與語法；轉換器必須是同步純函式） |
| mathjax-full | 3.2.2 | Apache-2.0 | mac（只在 renderer，第一次遇到公式才動態載入） | LaTeX → SVG（每個字形都是 path，不用載字型、不用 DOM），再轉 PNG 給「複製圖 n」與全部匯出（QC-136） | KaTeX（MIT，只能輸出要 CSS 與字型的 HTML，無法直接轉成圖片）；@mathjax/src 4（字型拆成另外的套件，要非同步載入） |
| mermaid | 11.17.2 | MIT | mac（只在 renderer，第一次遇到圖表才動態載入） | Mermaid → SVG（`htmlLabels: false`，才能畫進 canvas 轉 PNG）（QC-136） | 12.x 是兩天前（2026-11-27）才發布的大版本，先用成熟的 11 系列 |

QC-136 的大小與授權注意：
- lowlight 的常用語法跟著主程式一起載入：轉換器是同步的，所以不拆塊。
- MathJax 與 Mermaid（連同它自帶的 KaTeX、cytoscape）只在動態載入的區塊裡，打開沒有公式或圖表的作品不會載入。
- 公眾號規則只參考 gzh-design-skill（AGPL-3.0）的清單，沒有引入它的程式碼、主題 HTML、配色或提示詞。

### 拖放：dnd-kit（QC-062 起用，QC-124 移除）

- QC-124 起，`@dnd-kit/*` 已移除。全 App 的拖放改為以 UI SDK 的 `bindDrag`、`createAutoScroll` 為底，寫在 `renderer/drag.tsx`。
- 畫面與時序沿用 QC-065 的設計：
  - 拖曳時浮起一份副本，其他項目讓位。
  - 放下時有三種落地動畫（`dnd-motion.ts`）。
  - 指標移動 4 px 才開始拖，Esc 取消。
  - 放下後吞掉那一次 click，並擋住圖片的原生拖曳。
- 預覽手機裡的圖片列要能用鍵盤排序，改用 UI SDK 的 `createReorder`（`preview/image-strip.ts`）。
- 原本選 dnd-kit、不用原生 HTML5 拖放的理由仍然成立。分頁列與貼圖格的原生拖入（從 Finder、素材抽屜）維持原生 HTML5 拖放，沒有改。

### 介面互動：UI SDK（`@ui-sdk/core`＋`@ui-sdk/react`，QC-124）

- **決定**：使用者 2026-11-28 選擇「一次全面替換」（見 [決策記錄](decisions.md)）。
  - 鍵盤導覽、焦點、選取、關閉、彈出層、拖放與 ARIA，一律用這兩個套件的 behaviors／primitives 寫。
  - 取代 QC-065 指定的 dnd-kit。`@dnd-kit/*` 已在 QC-124 移除（見上一節）。
- **版本**：兩個套件都釘死在 `0.1.0-beta.19`，不加 `^`。
  - 來源是 Vercel 的 [vercel-labs/ui](https://github.com/vercel-labs/ui)，授權 Apache-2.0。
  - peer 需要 React ≥ 19、`@types/react` ≥ 19.2.10。
  - `@ui-sdk/core` 沒有其他依賴，也沒有 install script。
- **beta 風險**：0.x 的 beta 版，API 可能在版本之間改變，行為也可能回歸。
  - 版本釘死，升級時整套 e2e（一般與 `QC_E2E_MOTION=on`）都要通過才能合併。
  - 發現是套件本身的 bug 時，在程式裡繞開，並在註解附上連結。要不要回報上游，先問使用者（skill 的 `report-a-bug.md`）。
- **發布時間政策**：pnpm 預設只裝發布滿一天的版本。
  - QC-124 開工時，beta.19 才發布不到一天（2026-11-27 21:25 UTC），所以 `pnpm-workspace.yaml` 暫時加了 `minimumReleaseAgeExclude`，只放這兩個確切版本。
  - 時間一過就移除這個例外（QC-124 最後一個 commit），之後照一般政策安裝。
- **用法**：
  - 一律從各元件自己的 entry 匯入，例如 `@ui-sdk/react/menu`，不從套件根目錄匯入，也不碰 `@ui-sdk/core/internal/*`。
  - 不載入 `@ui-sdk/core/web.css`，畫面沿用我們自己的 token 與 class，只依 `data-slot` 和狀態屬性寫樣式。
  - 全域樣式表頂端宣告 `@layer ui-sdk;`。
- **skill**：
  - 隨 `@ui-sdk/core@0.1.0-beta.19` 的 npm 套件發布（`skills/ui-sdk/`），直接從套件複製，沒有用 `npx skills add`，也沒有連網。
  - 檔案放在 `.agents/skills/ui-sdk/`，給 Codex 等讀 `.agents/skills` 的 Agent。`.claude/skills/ui-sdk` 是指向它的相對 symlink，給 Claude Code。
  - 升級套件時同步更新這份 skill。
  - skill 和 AGENTS.md 衝突時，以 AGENTS.md 為準：註解與 JSDoc 照倉庫寫法；不做 agent-ready（`createAgent`、WebMCP）。
- **替代方案**：
  - Radix UI、Base UI：元件完整，但沒有可以自己組合的 behavior 層，拖放也要另外找。
  - React Aria：功能完整，但體積大、API 較重。
  - 繼續手寫：就是 QC-124 之前的狀態，鍵盤、焦點和 ARIA 散落在各元件裡。

### 動效：motion 14（Framer Motion 的現行套件，QC-065）

- 使用者要求全面引入動效，指名 Framer Motion 與 dnd-kit。`motion` 是 Framer Motion 改名後的現行套件；14.14.0（2026-11-13）是 MIT，peer 支援 React 18／19，沒有 install script。
- 只放在 `apps/mac` 的 renderer。`packages/*` 只有 tokens 數值（`packages/design-tokens` 的 `duration`、`easingCurve`、`spring`、`motionDistance`、`motionScale`），不依賴任何動效套件，所以第二期的 React Native 可以沿用同一套數值。
- 封裝在 `renderer/motion.tsx`。頁面只用這些封裝，不自己寫時長與曲線：
  - `AppMotion`（`MotionConfig`）：只有 `full` 模式允許位移與縮放；`reduced`、`lite` 一律 `reducedMotion="always"`；`off` 的所有時長都是 0。
  - `Presence`：包一層 `AnimatePresence`；`off` 模式下不包，讓退場的元素同步移除。
  - `Animated`：播放 popover、contextMenu、dialog、scrim、panel、toast、listItem、fade 這些預設；退場時設 `inert`，並關掉指標事件。
  - `tween()` 與 `springOf()`：把 tokens 轉成 motion 的 transition。
- 體積：打底階段只用到 `MotionConfig`，renderer bundle 從 2,331 kB 增加到 2,339 kB（未壓縮）。之後各區用上 motion 元件和 layout 動畫時，再量一次並記在這裡。
- 替代方案：
  - 只用 CSS transition 和 keyframes：做不出退場動畫、layout 重排和可中斷的彈簧。
  - react-spring：沒有 layout 動畫和 `AnimatePresence`。
  - GSAP：授權與 React 整合都不如 motion。

### 介面多語言：自建 `@qiu-creator/i18n`，不用 i18next（QC-042）

- 沒有新增第三方套件。`packages/i18n` 是工作區內的套件，約兩百行核心程式加上文案目錄，只用標準的 `Intl`（`PluralRules`、`NumberFormat`、`DateTimeFormat`、`RelativeTimeFormat`）。
- 選自建的原因：
  - 型別：每區以繁體物件定義鍵，简体與 English 缺鍵或多鍵都會 typecheck 失敗；`t()` 的鍵是字面型別聯集，打錯鍵會編譯失敗。i18next 要額外的型別擴充設定才做得到，而且做不到三語同鍵的檢查。
  - 需求簡單：只需要佔位符、英文單複數與 `Intl` 格式化，不需要命名空間載入、後端、語言偵測外掛。
  - 第二期 React Native 直接沿用：純 TS，不依賴 DOM 或 Electron。
- 替代方案：i18next + react-i18next（MIT，生態成熟、有 ICU 外掛；但要另外維護型別擴充，多兩個執行期依賴）；FormatJS／react-intl（ICU MessageFormat 完整，但較重，訊息語法對這個專案過度）。日後需要更複雜的語法（性別、選擇）時再評估遷移，目錄的結構可直接轉成 i18next JSON。

## 開發依賴：Mac App 與共用前端套件（QC-002）

| 套件 | 版本 | 授權 | 用在 | 用途 | 替代方案 |
| --- | --- | --- | --- | --- | --- |
| electron | ^45.3.2 | MIT | mac | 桌面殼層（打包屬發版範圍，未加入 electron-builder） | Tauri（非 Node 主程序，與方案不符） |
| vite | ^8.3.8 | MIT | mac | renderer 開發伺服器（5180）與建置 | webpack |
| @vitejs/plugin-react | ^6.3.0 | MIT | mac | React JSX 與 Fast Refresh | — |
| esbuild | ^0.28.2 | MIT | mac | 主程序與 preload 打包（見上） | electron-vite |
| jsdom | ^31.0.1 | MIT | markdown-editor-web | 測試中掛載真實 MDXEditor 做往返驗證。要求 Node ≥24.15，本機 24.14 可跑但安裝時有 engine 警告 | happy-dom（Lexical 相容性較少驗證） |
| @types/react / @types/react-dom / @types/mdast | ^19.3.0 / ^19.3.0 / ^4.0.4 | MIT | mac、markdown-editor-web、mac-server（只有 @types/mdast） | 型別 | — |

## 開發依賴（根目錄）

| 套件 | 版本 | 授權 | 用途 | 替代方案 |
| --- | --- | --- | --- | --- |
| typescript | ~5.9.3 | Apache-2.0 | 型別檢查（strict） | 見上 |
| typescript-eslint | ^8.72.2 | MIT | 型別感知 lint（`strictTypeChecked`） | oxlint |
| eslint | ^10.15.0 | MIT | lint（flat config） | Biome |
| @eslint/js | ^10.0.1 | MIT | ESLint 推薦規則 | — |
| eslint-config-prettier | ^10.1.8 | MIT | 關閉與 Prettier 衝突的規則 | — |
| globals | ^17.14.0 | MIT | Node 全域變數宣告 | — |
| prettier | ^3.10.1 | MIT | 程式碼格式（Markdown 不格式化，見 `.prettierignore`） | Biome |
| vitest | ^5.1.0 | MIT | 單元與整合測試 | node:test |
| @playwright/test | 1.65.1 | Apache-2.0 | 在原始碼建置的 Electron 上執行跨介面與服務的流程測試（`corepack pnpm test:e2e`） | WebdriverIO |
| @types/node | ^24.19.2 | MIT | Node 24 型別 | — |
| @types/better-sqlite3 | ^9.6.0 | MIT | better-sqlite3 型別 | — |
| esbuild（mac-server 開發依賴） | 0.28.2 | MIT | mac-server 建置產物打包（QC-030，見上） | pnpm deploy、tsc |
| esbuild（wechat-relay 開發依賴） | 0.28.2 | MIT | QC-137：`services/wechat-relay/scripts/bundle.ts` 把轉送 Worker 打成單一 ES module，寫進 `src/generated/script.ts`，部署時原樣上傳到使用者的 Cloudflare。與 mac-server 同一版本，沒有新的第三方套件；Worker 本身不 import 任何套件 | wrangler（要額外帶進 Cloudflare 的 CLI 與其依賴，且要使用者在 Mac 登入；本專案改用 Cloudflare REST API 部署）；tsc 輸出（多檔案，Worker 上傳要單一模組） |

### 打包：electron-builder 26.18.0（QC-032）

- 授權 MIT；只放在 `apps/mac` 的 devDependencies，不進 App 本體。用途：把已經由 vite／esbuild 打包好的渲染層與主程序包成 `qiu-creator.app`（`--mac dir --arm64`，不做 dmg、不公證、不自動更新）。
- 它會從 GitHub Releases 下載 Electron 執行檔並以 `@electron/get` 驗證；該檔已在 pnpm 的 electron 依賴下載過，沿用快取。
- `electron-winstaller`（Windows 安裝檔用）的 install script 在 `pnpm-workspace.yaml` 的 `allowBuilds` 設為 `false`：我們只做 macOS。
- 簽章：`identity: '-'`（ad-hoc）。未簽名的 Electron 在 Apple Silicon 改過 Info.plist 後 `codesign --verify` 失敗、無法啟動。
- 替代方案：@electron/packager（更輕，沒有 builder 的設定檔與 asar 整合，需自己處理簽章）；Electron Forge（較重，含 makers 與 publisher，用不到）。
- 安裝腳本（`packages/installer`）只用 Node 內建模組與 `tsx`（已有），沒有新增執行期依賴。
- App 圖示（QC-041）：`apps/mac/build/icon.svg` 是原稿，`apps/mac/scripts/build-icon.mjs` 用服務端已有的 sharp 轉出各尺寸，再由 macOS 內建的 `iconutil` 產生 `build/icon.icns`。只在開發時執行，沒有新增依賴。

## 未來候選（尚未加入）

目前沒有。Sharp、tus、ffprobe 已於 QC-005 加入，chokidar 於 QC-007 加入，AI SDK 與 keyring 於 QC-021 加入，electron-builder 於 QC-032 加入（見上）。

### 隧道程式：frp 的 frpc（公網中轉，階段 4）

- 版本 **0.72.1**，授權 Apache-2.0，來源是 `github.com/fatedier/frp` 的官方 release。更舊的版本有 2026-12-11 公布的漏洞，不能用，見[驗證結論](evidence/mobile-relay-frp.md)。
- `services/mac-server/scripts/build-frpc.ts` 下載 `frp_0.72.1_darwin_arm64.tar.gz`（13,219,871 bytes，SHA-256 `05b04f1b23ada78c1bd683f510914e4631e8726a3c069a2ab0327600b0aea6cc`），再核對解出的 `frpc`（SHA-256 `fb1e949d1a9450acc24a5b4f29843b1541c2ba56fa3c2b0507b05ef8c7fcdc55`）。任何一項不符就停止建置。
- 下載後留在 `native/frpc/.build/`（不進 git），之後建置不再連網。第一次建置服務產物需要能連到 GitHub。測試不下載；沒有這個檔案時，跑真 frp 的測試會跳過，先跑 `pnpm --filter @qiu-creator/mac-server build:frpc`。
- 隨服務放在 `bin/frpc`（約 15.6 MB），授權全文在 `bin/frpc.LICENSE`。frps 不隨 App 出貨，只裝在中轉機上。
- 升級時同時改版本、大小和兩個 SHA-256，並重跑 `relay-tunnel.test.ts`。
- 替代方案：WireGuard 加 TCP 轉發（要管理員權限）、SSH 反向隧道（拿不到手機的真實 IP），比較見[中轉方案](mobile-relay-plan.md)第 2 節。

### 圖中文字：macOS Vision，本機 Swift 小程式（QC-142）

- 用系統內建的 Vision framework（`VNRecognizeTextRequest`，準確模式，簡中、繁中、英文），沒有新增 npm 套件，也沒有模型要下載。辨識在本機完成，不連網；使用者已決定圖中文字只用本機辨識。
- 實作是 `services/mac-server/native/ocr/main.swift`，用 Xcode 工具鏈的 `swiftc` 編成約 90 KB 的 `qc-ocr`，隨服務建置產物放在 `bin/qc-ocr`（見架構文件「素材庫搜尋（QC-142）」的打包說明）。Vision 與 ImageIO 是 Apple 系統 framework，不需要另外附授權聲明。
- 替代方案：
  - Tesseract（`tesseract.js` 或原生）：中文準確度明顯較差，要附語言資料，約 20–50 MB。
  - PaddleOCR／ONNX：中文很好，但要附約 10–100 MB 的模型和推論引擎。
  - 雲端 OCR：使用者已排除。
  - 用 Node 原生綁定呼叫 Vision（例如 `node-mac-vision` 類的套件）：要多維護一個原生模組，而且社群套件很少更新。

### 語意搜尋模型（QC-143）

只看文件、模型卡、授權和 Hugging Face／npm 的中繼資料（檔案大小和 sha256 取自 HF API），**沒有下載任何模型或大型檔案**。

| 候選 | 授權 | ONNX 檔 | int8 大小（圖＋文） | 中文證據 | 結論 |
| --- | --- | --- | --- | --- | --- |
| **SigLIP 2 B/16-256**（google，onnx-community 轉檔） | Apache-2.0 | 圖片和文字分開的官方轉檔 | 94.7 MB＋283.4 MB，加 tokenizer 34.4 MB，共 412.5 MB | 多語模型；XM3600（36 種語言）T→I R@1 40.7；論文的中文分語言數字只在圖上，讀不到確切值 | **採用** |
| Chinese-CLIP ViT-B/16（OFA-Sys） | 程式碼 MIT，權重沒有另外寫明授權 | Xenova 轉檔是圖文合一的一個檔（只要文字向量也得餵假圖片）；分開的版本只有社群 fp32（約 750 MB）或沒寫授權的轉檔 | 合一 int8 190.8 MB | MUGE R@1 52.1、Flickr30K-CN 62.7、COCO-CN 62.2（零樣本），中文最強 | 備選：中文較強，但轉檔和授權不夠乾淨，英文查詢較弱 |
| jina-clip-v2 | CC-BY-NC-4.0（不可商用） | 圖文合一 | 874 MB | 模型卡沒有中文數字 | 不採用：授權和大小 |

- **推論：** 兩個中文候選的訓練資料都以簡體為主，所以查詢先轉成簡體（`foldForSearch`）。
- **實測（2026-11-29，使用者同意下載，只測 SigLIP 2）：** 29 張測試圖，top-3 簡中、繁中都是 100%，英文 94%；圖片約 45–50 ms 一張、文字約 12–14 ms（Apple Silicon，CPU）。見 [實測記錄](evidence/qc143-real-model-eval.md)。結果足夠，沒有換模型。Chinese-CLIP 不在這次同意範圍內，沒有比較；在真實照片上的表現仍是 NOT_VERIFIED。
- **推論執行環境：onnxruntime-node 1.31.1（MIT）**，2026-11-29 使用者同意後安裝（經總監）。
  - npm 套件解開約 293–308 MB，因為含各平台的二進位檔；macOS 用的 darwin-arm64 是 `onnxruntime_binding.node` 加 `libonnxruntime.1.dylib`。
  - postinstall 只為 Linux CUDA 下載檔案，macOS 不需要；pnpm 12 的 `allowBuilds` 預設也不執行它，沒有加進白名單。
  - 它的 `dependencies`（adm-zip、global-agent、onnxruntime-common）中，只有 onnxruntime-common 在執行時會用到；建置時會照依賴閉包一起複製，都很小。
  - **打包**（`scripts/build.ts`）：加進 `EXTERNAL_PACKAGES`，`pruneOnnxRuntime()` 只保留 `bin/napi-v6/darwin/arm64` 的 binding 和它連結的 `libonnxruntime.1.dylib`（帶版本號的 `libonnxruntime.1.31.1.dylib` 是重複的一份），約 45 MB。`build-artifact.test.ts` 會確認只剩這兩個檔，並且能用服務自帶的 Node 載入。
  - 程式仍在執行時用名稱載入它（`onnx-embedder.ts`），所以將來的建置即使不帶它，其他功能也照常運作（`runtime_available: false`）。
  - 替代方案：`@huggingface/transformers`，內含 runtime，但固定綁 1.30.0；Core ML 轉檔加 Swift helper，比照 qc-ocr，原生速度較快，但要自己轉模型、維護也較多。
- **向量存放：** 不用 sqlite-vec（0.1.9，MIT 或 Apache-2.0，darwin-arm64 版約 160 KB）。向量以 BLOB 存在同一個 SQLite，查詢時在記憶體裡做全量比對，5,000 個素材 p95 15 ms。sqlite-vec 要透過 `loadExtension` 載入原生擴充，而且還是 0.1.x；素材到 10 萬級時再評估。

## 平台圖標（QC-198）

- **Simple Icons 16.39.0**（CC0 1.0，公眾領域，不需署名），只取三個字形：`xiaohongshu`、`wechat`、`tiktok`。不是 npm 依賴：2026-12-04 使用者同意，從 `https://cdn.jsdelivr.net/npm/simple-icons@16.39.0/icons/<slug>.svg` 下載一次，原始檔收進倉庫 `packages/platform-icons/src/svg/`，執行時不從網路抓。版本與 QC-197 原型對齊（見 `docs/evidence/qc197/qc197.md` 第 11 節）。
  - SHA-256：`xiaohongshu.svg` `847cacc807f5c236031a7477381daa67fd829d89f3f80c16a547ff2efe050794`、`wechat.svg` `74b48b3d315337ce79cb644933b5f975e19996f564fcc4138ed67d45674c43ca`、`tiktok.svg` `6f54ac8d325faacea8935bdc44cbed60206a6b408641799e5fea1cba7c1a0af7`；單元測試確認檔案沒被改、`glyphs.ts` 的路徑與檔案相同。
  - 抖音：Simple Icons 沒有，用 TikTok 同一個音符字形換抖音配色（總監轉達的決定）。
  - 視頻號（QC-200）：採用 **Remix Icon 4.6.0**（Apache-2.0 授權）的 `wechat-channels-line.svg`（自 `https://cdn.jsdelivr.net/npm/remixicon@4.6.0/icons/Logos/wechat-channels-line.svg` 下載一次並收進 `packages/platform-icons/src/svg/wechat-channels.svg`，不加 npm 依賴；SHA-256：`c1a3ec376f8a7fb039cb4a13f1d9caf9eb09e1f26a195bd71ea10462029a0335`），放在視頻號橘底 `#FA9D3B` 並移除 `standIn`。
  - 商標：品牌圖形歸各自公司所有，CC0 只涵蓋 Simple Icons 的圖形檔；我們只用來指認平台（指示性使用），不暗示合作或背書。
  - 替代方案：`simple-icons` npm 套件（整套 3000+ 個圖標、安裝要多一個依賴，只用三個不划算）；自繪（有商標與準確度的疑慮）；從平台官網抓 PNG（授權不明，不採用）。

## iPhone／iPad 行動端依賴（QC-229）

`apps/mobile`（`@qiu-creator/mobile`）採用 Expo SDK 58 與 React Native 0.88，與 `apps/mac` 共用 React 19（`^19.3.1`）及所有純 TypeScript 套件（`@qiu-creator/contracts`、`@qiu-creator/api-client`、`@qiu-creator/design-tokens`、`@qiu-creator/i18n`、`@qiu-creator/platform-preview`）。

| 套件 | 版本 | 授權 | 用途 | 替代方案 |
| --- | --- | --- | --- | --- |
| expo | ~58.1.1 | MIT | Expo SDK 58 執行期、Metro 建置與 `expo/fetch` 原生串流（支援 SSE） | React Native Community CLI（需自行維護 Xcode 專案與原生模組連結） |
| react-native | 0.88.1 | MIT | iOS／iPadOS 原生介面渲染核心（Expo SDK 58 預設版本，相容 React 19） | SwiftUI 原生重寫（無法與 Mac 共用 contracts／api-client／platform-preview） |
| expo-router | ~58.0.34 | MIT | 檔案式原生導覽（iPhone 底部 Tab Bar＋Native Stack） | `@react-navigation/native` 手動配置 |
| react-native-screens | ~4.30.1 | MIT | 原生 UINavigationController 與大標題／滑動返回支援 | 純 JS 轉場（缺乏原生手感） |
| react-native-safe-area-context | ~5.11.1 | MIT | 動態島、劉海與 iPad 多工安全區域 | 硬編碼邊距 |
| react-native-gesture-handler | ~3.3.0 | MIT | 原生執行緒手勢識別 | RN 內建 PanResponder（JS 執行緒延遲） |
| react-native-reanimated | 4.7.1 | MIT | 60/120fps 原生執行緒彈簧動效（搭 `react-native-worklets` 0.13.0） | RN Animated API |
| react-native-keyboard-controller | ^1.25.0 | MIT | QC-252：UI 執行緒 60/120fps 鍵盤逐幀鎖步動畫（`KeyboardProvider`＋`useReanimatedKeyboardAnimation`），搭配交互式下拉收起鍵盤，消除鍵盤彈跳與 Tab Bar 雙重偏移 | Reanimated `useAnimatedKeyboard`（已於 Reanimated 4 標記為 deprecated）；RN 內建 `KeyboardAvoidingView`／`LayoutAnimation`（會產生鍵盤收起跳動） |
| expo-haptics | ~58.0.8 | MIT | Apple HIG 觸覺回饋（分頁切換、階段切換、儲存與錯誤） | 無觸覺回饋 |
| expo-blur | ~58.0.6 | MIT | iOS／iPadOS 毛玻璃半透明導覽列與側欄（UIVisualEffectView），同時作為舊版 iOS 與減少透明度時的回退 | 純半透明色塊 |
| expo-glass-effect | ~58.0.6 | MIT | iOS 26/27 原生 Liquid Glass 折射材質（`UIGlassEffect`：`GlassView`、`GlassContainer`、`isLiquidGlassAvailable`），QC-242 用於浮動 Tab Bar 與液態玻璃介面表面 | 僅用 `expo-blur`（缺少 iOS 26 原生光學折射與互動高光） |
| expo-linear-gradient | ~58.0.4 | MIT | mobile-bot-parity：漸進模糊的漸層遮罩與頁面色淡出（頁首、輸入框下方、分頁列），取代分段色條造成的硬邊 | 多條純色帶疊加（有可見分段）；Skia 漸層（較重的原生依賴） |
| @react-native-masked-view/masked-view | 0.3.2 | MIT | mobile-bot-parity：以漸層遮罩多層 `BlurView`，做出連續、無硬邊的漸進模糊。型別綁到另一份 `@types/react`，在 `ProgressiveBlurOverlay.tsx` 以明確的 props 型別包一層 | 原生 `UIVisualEffectView` 加 `CAGradientLayer` 遮罩的自訂 Expo 模組（要自己維護原生碼）；私有 `variableBlur` 濾鏡（私有 API，不採用） |
| @shopify/react-native-skia | 2.14.0 | MIT | mobile-bot-cleanup：Bot 撤回（吹走）與刪除（燒掉）動畫。SkSL 噪聲火焰與燃燒著色器、訊息快照（`MakeImageFromViewTag`）裁成紙屑、餘燼與煙霧粒子；搭 Reanimated 在 UI 執行緒逐幀繪製。需重建 dev client（原生模組） | 只用 Reanimated 動 RN View（做不出噪聲火焰、焦邊與逐片裁切，且大量 View 會掉幀）；`expo-gl` 自寫 GLSL（要自管上下文與貼圖，無現成 RN 快照接口）；Lottie 預錄動畫（無法依實際訊息內容與位置變形） |
| expo-image | ~58.0.19 | MIT | 高效能圖片快取與過渡動畫（作品封面與素材網格） | RN 內建 `Image`（快取較弱） |
| expo-symbols | ~58.0.5 | MIT | iOS 原生 SF Symbols（附跨平台字形回退） | 第三方向量圖標集 |
| expo-secure-store | ~58.0.3 | MIT | 以 iOS Keychain 安全儲存 Mac 服務位址與 Bearer 權杖 | AsyncStorage（明文，不符合安全邊界） |
| expo-application | 58.1.2 | MIT | 讀取已安裝 App 的原生版本與建置編號 | 自寫 Info.plist 橋接或 expo-constants 的 iOS manifest |
| expo-notifications | ~58.1.11 | MIT | 使用者同意後取得原生 APNs 裝置權杖，向配對 Mac 登記並回報通知接收狀態 | 自製 UserNotifications 原生橋接 |
| expo-clipboard | 58.0.4 | MIT | 使用者點擊時複製版本、服務版本與連線類型 | 自寫 UIPasteboard 橋接 |
| expo-localization | ~58.0.5 | MIT | 讀取系統語系設定 | 手動偵測 |
| expo-image-picker | ~58.0.10 | MIT | 從 iPhone／iPad 相簿選取或相機拍攝照片與影片直傳 Mac 素材庫 | 原生 PhotosUI 自寫橋接 |
| expo-file-system | ~58.0.16 | MIT | 將簽名圖片與影片二進位檔下載至本機快取（支援下載進度回報與暫存檔清理），避免直接分享區網 URL | `fetch`＋Base64 手動寫檔（大型影片易爆記憶體）；`react-native-blob-util`（需額外原生設定） |
| expo-media-library | ~58.0.14 | MIT | 請求僅寫入相簿權限（`writeOnly`）並將已下載的本機圖片／影片直接存入 iPhone／iPad 系統相簿（`Asset.create`） | `@react-native-camera-roll/camera-roll`（需額外原生橋接） |
| expo-sharing | ~58.0.24 | MIT | 以原生 iOS 分享表單（UIActivityViewController）分享本機 `file://` 實體檔案，支援存到「文件」、AirDrop 與第三方 App | RN 內建 `Share.share`（傳入遠端 URL 時僅分享連結而非實體檔） |
| expo-video | ~58.0.14 | MIT | iOS／iPadOS 原生 AVPlayer 影片串流播放（QC-240，支援 HTTP Range、全螢幕與子母畫面） | `expo-av`（已棄用）；`react-native-video`（需額外原生設定） |
| react-native-webview | 14.0.1 | MIT | 渲染 `@qiu-creator/platform-preview/wechat` 產出的公眾號行內樣式 HTML 預覽 | 自寫 HTML→RN 轉換器（難以還原公眾號排版） |
| expo-status-bar / expo-linking / expo-constants | ~58.0.x | MIT | 狀態列明暗自適應、Deep Link Scheme 與 Expo 環境常數 | — |

## 創作 Bot 的選配本機執行環境

[LoopX 2.4.2](https://pypi.org/project/loopx/2.4.2/) 的 wheel 宣告 Apache-2.0，隨附 LICENSE、NOTICE 與 LICENSE-MIT。用於受限的任務認領、租約和結案證據。安裝程式固定 wheel 及 SHA-256，使用 Python 3.11.15（PSF）、Node 22.23.3（MIT，內嵌 SQLite 3.51.3）與系統 sandbox-exec。uv 僅用於離線安裝已核對的檔案。詳見 [版本、驗證與停用方式](loopx-runtime.md)。不更換專案原有 Node，也不打包進手機。替代方案是僅使用原生 SQLite 排程，仍能執行交辦，但沒有 LoopX 的獨立收據。

## Memory V2 選配本機推理

Apple Silicon Mac 使用 Python 3.11 獨立環境。MLX、mlx-metal、mlx-lm 0.32.2 採 MIT，tokenizers 0.22.2、Qwen3-Embedding-0.6B 8-bit 及 Qwen3-4B-Instruct-2507 4-bit 採 Apache-2.0。直接依賴、傳遞依賴、來源、授權與校驗值見[鎖檔](../scripts/memory-v2/runtime/runtime.lock.json)。選用原因是本機多語向量與中文結構化判讀可共用 Apple GPU。替代方案為 llama.cpp 與 GGUF，切換需重建索引並重跑語意驗收。下載與啟用方式見[說明](../scripts/memory-v2/README.md)。
