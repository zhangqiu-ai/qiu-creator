## QC-291: M4 · 內嵌瀏覽器把公眾號文章與小紅書圖文存成草稿

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend, backend, mobile

**Done:** 2026-12-24。依使用者 2026-12-18 的兩項決定，Mac 右側瀏覽器可把公眾號文章與小紅書圖文填好並存成草稿，配對的 iPhone／iPad 可發起、查詢與停止；登入、驗證與最後發布只由本人在 Mac 處理。審查時發現任務中的發布防護會擋掉公眾號自己的存稿請求，已改為只放行單一的 `sub=create`／`sub=update`，並補擋小紅書的 `/web_api/sns/vN/note`。只用本機假站測過；App 自己按下存稿的實站全程仍為 `NOT_VERIFIED`。修正已隨 2026-12-24 的 Mac 版 `d00c1736` 安裝。詳見 [M4 證據](../docs/evidence/m4/README.md)。

## QC-290: 文件盤點與補齊

**Priority:** P1 | **Assignee:** qc-docs | **Tags:** docs

**Done:** 2026-12-24。README、DESIGN、架構、Bot、MCP、依賴與發版文件已對齊程式碼，歷史文件加上標示，新增[文件索引](../docs/README.md)。之後每次合併後由文檔專員核對。

## QC-286: Bot 回覆的等待動畫、原地重試與卡片式內容

**Priority:** P1 | **Assignee:** qc-prototype（原型）、qc-bugfix、qc-frontend | **Tags:** prototype, mobile, frontend

**Done:** 2026-12-18。等待時不展示後台過程、重試不多出重複訊息、回覆用卡片呈現並展示發布詳情；Mac 與手機都已合併，隨 Mac `1643f553` 與 TestFlight `0.2.0 (27)` 發出。原型 PT-20261217-002；定期工作與簡報設定由 QC-288 完成。

## QC-288: Bot 網路搜尋、每日簡報與定期工作

**Priority:** P1 | **Assignee:** qc-backend、qc-frontend、qc-mobile | **Tags:** backend, frontend, mobile

**Done:** 2026-12-18。完成網路搜尋／安全讀取、零費用規則式每日簡報與付費定期工作全端實作（依核准原型 `PT-20261217-002` 第 7、8 節與 `qiuge-design` `df827a3`）：（1）`web_search`（Gemini／OpenAI／Anthropic 原生搜尋，強制 ≤200 字隱私邊界、絕不帶作品正文與記憶）與 `web_read`（複用 `safeDownload` SSRF 防護）＋`SourcesCard` 引用；（2）零模型費用規則式每日簡報（可發布／缺資料／久未更新項目，每日最多 1 次，靜音與恢復持久化）＋7 支 `/api/v1/bot/brief`、`/api/v1/bot/schedules*` 路由同步加入 `DEVICE_EXTRA_ROUTES`、`RELAY_ROUTES`、`MCP_EXCLUDED`；（3）付費定期工作引擎（4 欄位確認卡＋就地更改、永遠唯讀執行、Mac 關機錯過不自動補跑並留「現在做」提示、單次費用上限硬停）解鎖 R19 使 `eval:bot --brain steps` 達 **206/206（100%）**；併案完成 Bot 寫入接上 `memory/rules.ts` 與 `memory_sent: MemoryUse[]`；（4）Mac（`BriefSchedulesSettings.tsx` 第 3 分頁＋`BotCards`/`ConfirmationCard`）與手機（`BriefSchedulesSettings.tsx`＋`SettingsScreen` 入口＋`BotCards` 靜音／定期確認／漏跑執行）雙端落地。驗證：`contracts` 117/117、`agent-sdk` 61/61、`mac-server` 2,164/2,164、`mac` 876/876、`mobile` 603/603（含 iOS Hermes bundle 2,890 模組）、Bot 四支 E2E 雙 lane 26/26 全綠。

## QC-281: 記憶 v3 · S4 Mac 與手機介面

**Priority:** P1 | **Assignee:** qc-frontend、qc-bugfix | **Tags:** frontend, mobile

**Done:** 2026-12-18。依核准原型 `PT-20261217-001` 與 `qiuge-design`（`df827a3`，借鑑 `kubai-999-020-choice-controls` 與 `mika-learning-feedback-memory-controls`）完成 Mac 與手機雙端記憶介面：（1）共用契約新增 `MEMORY_PROMPT_VERSION`、`VERIFIED_MEMORY_MODELS`、`isVerifiedMemoryModel`，首次告知三語補上「以及適用的記憶和近期對話」（未提高 `AI_NOTICE_VERSION`）；（2）Mac 與手機各寫作／補齊入口補齊單次「參考我的記憶」Checkbox／Split Menu（0 適用記憶或離線時隱藏，重開重置勾選）；（3）補齊 `memory_unmet` 行內單句提示與一鍵修復（含平台硬上限 `Math.min` 合併規則）；（4）對話 `Sources` 引用區支援 `used`＋`sent`（超過 5 條收合）＋`omitted`；（5）記憶設定頁改版為一條一列（規則自動檢查標示、衝突說明、三點後果忘記確認框）與未驗證模型副標。驗證：`contracts` 117/117、`i18n` 33/33、`mac` 876/876、`creator-memory.spec.ts`（`normal` 4/4、`motion` 4/4、0 `[ui-sdk]` 警告）、`mobile` 597/597 與 iOS Hermes bundle（2,888 模組）全綠。

## QC-287: Bot 的寫作、整理、素材、提醒與記憶工具

**Priority:** P0 | **Assignee:** qc-backend | **Tags:** backend

**Done:** 2026-12-18。完成全部寫作、整理（狀態／標籤／項目／分組／回收站移入與救回）、素材附加／拆離／排序、平台欄位與封面直寫（W15、W16）、圖文與影片描述改寫（W18、W20）及口頭撤回（`last_change_undo`）工具，並完整實作兩道權限分級確認（`< 5` 篇明確可逆整理直接做並可撤銷，`≥ 5` 篇或回收站／改刪既有項目必出確認卡，永久刪除與對外發布永遠拒絕）。新增 51 支 MCP 工具覆蓋測試（`bot-mcp-coverage.test.ts`，42 支由 Bot 涵蓋＋9 支具理由排除），放寬 `reply.ts` `CANNOT` 與清空 `manners.ts` `NOT_YET`。驗證：負載 5.17 下 `bot-*.test.ts` 全數通過、typecheck／ESLint／Prettier 0 錯，`eval:bot --brain steps` 由 173/206 躍升至 **205/206**（僅剩 QC-288 的 R19；不該動手 25/25、不必要確認 0/65）。

## QC-280: 記憶 v3 · S3 起草、改寫、建議與補齊

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** backend

**Done:** 2026-12-18。依 `docs/qiu-creator-memory-architecture-v3.md` 第 7、8 節與 S3 完成寫作端記憶生效與程式級硬規則檢查：（1）擴充 `packages/contracts`（`WritingMemoryModeSchema`、`MemoryRuleSchema`、`MemoryUnmetSchema`、各寫作請求 `memory_mode` 與結果 `memory_sent`/`memory_unmet`/`memory_omitted`，維持 `AiFailureCodeSchema` 舊端相容）；（2）新增 `services/mac-server/src/memory/rules.ts`（`parseRules`/`activeRules`/`checkRules`，涵蓋 `max`、`forbid`、`ending`、繁簡與全形數字正規化、排除 `inferred` 與軟化條件句、豁免 URL／程式碼／引文與既有禁用詞）並升級 `select.ts` 與 `MemoryService.selectForWork`（多項目聯集、任一項目 `inherit=false` 排除個人記憶、SQLite 絕不落庫記憶原文）；（3）接入 `TextAiService`（起草、續寫、改寫、標題建議）、`ExtractAiService`（四平台補齊與 `fit`）及 `ConversationService`，確保 0 記憶或 `off` 時 prompt 逐字不變、外部 Agent 強制 `off`、重試仍未守住記憶偏好時照常寫入並回 `memory_unmet`（平台硬上限照舊擋下）。驗證：負載 3.04 下 `contracts` 114/114、`mac-server` 2,129/2,129（含新增 `memory-rules.test.ts` 77 項、`memory-writing.test.ts` 10 項）、`agent-sdk` 61/61、typecheck／ESLint／Prettier 全綠。

## QC-285: Bot 改成會連續用工具的 Agent：核心與查詢

**Priority:** P0 | **Assignee:** qc-backend | **Tags:** backend

多輪工具執行、逐字輸出、作品查詢與讀取工具（含發布日期範圍）、原地重試與自動重試，並接上記憶（QC-279 一起做）。依 [Bot 升級方案](../docs/creator-bot-agent-plan.md)。整套級驗證。

**Done:** 2026-12-17。Bot 會連續查詢再回答，答案與卡片只取自資料庫；改動要同時符合「AI 判斷作者要現在做」與「只可能是這一篇」才直接寫並可撤銷，否則出確認卡。經三輪獨立審查修正授權、提醒時間、忘記記憶、重試與費用記帳。整套 gate 通過。真實模型、實機、打包版未驗，未發版。

## QC-279: 記憶 v3 · S2 Bot 與作品對話

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** backend

適用的記憶整批附上，模型回報用了哪些；格式小錯先修正，最多重送一次。依方案第 7 節與 S2。依賴 QC-278。

**Done:** 2026-12-17。併在 QC-285 一起交付。真實模型效果由 QC-282 驗收。

## QC-278: 記憶 v3 · S1 撤回範圍與歷史

**Priority:** P1 | **Tags:** backend

**Done:** 2026-12-17。忘記或更正一條記憶，只影響用過它的對話；還原舊備份時已忘記的內容不會回來。新增 migration 0038 與回退。整套 gate 通過。真實資料升級、打包版與真機未驗，未發版。

## QC-283: 標題、描述、標籤一鍵複製（Mac 與手機）

**Priority:** P1 | **Assignee:** qc-frontend、qc-bugfix | **Tags:** frontend, mobile

使用者 2026-12-17 要求，方便手動發布到短視頻平台：標題、描述、標籤各自一鍵複製，標籤帶 # 號，另有一鍵複製全部三項。

手機端已合併（2026-12-17），Mac 端進行中。

**完成 2026-12-17：** 手機與 Mac 都能分別或一次複製標題、描述、標籤（標籤帶 #）。未發版。

## QC-284: 手機作品頁可切換長文、貼圖、視頻

**Priority:** P1 | **Tags:** mobile

**Done:** 2026-12-17。已選類型時再點一次展開選單；搜尋中也可篩三種類型；類型名稱與 Mac 一致（貼圖、視頻）。單元測試與 iPhone 模擬器通過，未發版。iPad、VoiceOver 未驗。

## QC-277: 記憶 v3 介面原型（Mac 與手機）

**Priority:** P1 | **Tags:** prototype, frontend, mobile

**Done:** 2026-12-17。原型在 `docs/design/prototype/html/memory/`，帳本 PT-20261217-001，使用者已核准。iPhone 為手繪，未對照模擬器；真機、VoiceOver、iPad 未驗。

## QC-274: 手機版創作、適配、發布的 AI 介面

**Priority:** P0 | **Tags:** frontend, mobile

**Done:** 2026-12-16。三個階段的欄位旁都有 AI，可撤銷；AI 寫好的平台文字不再被清掉，執行中與離開時未存的字會保留。真實模型在模擬器驗收通過，「改用這句」只用假 AI 驗過。隨 iPhone 0.2.0 (26) 發布。真機、iPad、小尺寸 iPhone、離開時的版本衝突提示未驗。

## QC-268: 創作、適配、發布完整 AI 體驗原型與實作

**Priority:** P0 | **Tags:** prototype, frontend, mobile

**Done:** 2026-12-16。依 PT-20261216-001 實作欄位旁的 AI、一鍵補齊、發布檢查就地修正與對話改稿。隨 Mac 5b1411e8 發布。真實生圖未驗，需使用者另外同意。

## QC-266: AI 填充後端：素材來源、平台規則、多平台

**Priority:** P0 | **Tags:** backend

**Done:** 2026-12-16。素材與影片分析納入依據（併入 QC-083），依平台上限重寫，超限不寫入；起草與續寫只用作者給的事實，缺的標【待補充】，並多一次模型查核。品質後續見 QC-275。

## QC-265: 盤查創作、適配、發布的 AI 功能缺口

**Priority:** P0 | **Tags:** frontend, backend

**Done:** 2026-12-16。缺口逐項補齊，並用真實模型在作品庫副本上反覆驗收；最後一輪 Mac 與手機皆無擋發版項目。每題多半只跑一次，不代表發生率。

## QC-272: 首頁推薦卡片快速滑動時錯亂

**Priority:** P1 | **Tags:** frontend, mobile

**Done:** 2026-12-16。原因是動畫途中量到的卡片高度又回頭影響版面。修正前腳本 150 次有 28 次錯亂，修正後各條件合計 604 次 0 次；手機測試 386 通過。真機流暢度未驗，尚未發版。

## QC-271: 真實模型測試用的作品庫隔離副本

**Priority:** P0 | **Tags:** tooling, safety

**Done:** 2026-12-16。建立、重設、啟動指令在 scripts/ai-lab/。副本切斷推播、外出連線、發布帳號與外部資料夾；預設離線，連網時只放行已設定的 AI 服務。原件與 Keychain 實測未變。

## QC-273: 快捷鍵會改到背景分頁的作品

**Priority:** P0 | **Tags:** frontend, bug

**Done:** 2026-12-16。AI 快捷鍵、說明視窗與衝突視窗只在看得到的那篇生效。新增 4 支 e2e，修正前會紅；相關 e2e 一般、動效、v1 皆 0 失敗。Mac 單元測試曾有一次未留名稱的失敗，之後兩次全過，發版前整套要留意。尚未發版。

## QC-269: 手機作品庫對齊 Bot 頁與 ChatGPT

**Priority:** P1 | **Tags:** frontend, mobile

**Done:** 2026-12-16。內容延伸到狀態列後，頁首改為浮動玻璃，底部改為漸層模糊，卡片精簡並修掉右側紅邊；iPad 一併對齊。手機測試 369 通過。真機流暢度、VoiceOver 朗讀、空庫畫面未驗，尚未發版。使用者 2026-12-16 選定單欄，兩欄封面牆不做。

## QC-267: 查證四個平台的發布規則

**Priority:** P1 | **Tags:** backend

**Done:** 2026-12-16。逐項對照現值、查到的值與來源等級，見 [平台規則](../docs/platform-rules.md)。官方後台頁多半讀不到；抖音圖文標題、公眾號草稿標題、視頻號短標題有矛盾，需在平台實測。AI 填充先取較嚴格的值（QC-266）。

## QC-270: 外出連線誤報「連不上」

**Priority:** P1 | **Tags:** backend

**Done:** 2026-12-16。單次取樣失敗不再算斷線，失敗後 5 秒起自動重查，手機剛用過也會恢復狀態，並記錄失敗原因。單元 995 通過、0 失敗，相關 e2e 一般與動效各 3 通過。原始那次失敗的原因未查到；真實中轉未驗。尚未部署。

## QC-262: AI 生圖費用未知時一定先確認

**Priority:** P1 | **Tags:** frontend

**Done:** 2026-12-15。按下生成時估算還沒回來、失敗或逾時，都當作費用未知並先確認；編輯器配圖與封面生成一起修。手機端目前沒有費用確認，待使用者決定。

## QC-261: 強化 API 鑑權

**Priority:** P0 | **Tags:** backend

**Done:** 2026-12-15。依對到的路由判斷是否需要權杖，預設拒絕，公開路由明確列出；自動測試涵蓋所有已註冊路由。Mac 8829ca08 起生效。

## QC-260: Bot 長按選單與首頁頂部漸層模糊

**Priority:** P1 | **Tags:** frontend, mobile

**Done:** 2026-12-15。長按訊息改成浮起氣泡加選單（複製、選取文字、查看技術細節、刪除），頂部模糊採使用者選定的第二版。0.2.0 (24) 起可用。真機捲動順暢度未驗。

## QC-259: 外出連線（公網中轉）

**Priority:** P0 | **Tags:** backend, frontend, mobile

**Done:** 2026-12-15。Mac 主動外連、TLS 終結在 Mac、每台手機一張可撤銷憑證、路由白名單與限速都已完成，手機閘道到 Mac API 的整條鏈路有自動測試。Mac 80e802ff 與 0.2.0 (25) 已發版，開關預設關閉。真機登記、真實網路、Shadowrocket、iPad 版面未驗。方案見 [中轉方案](../docs/mobile-relay-plan.md)。

## QC-258: Bot 工具調用、推播登記及跨端語言

**Priority:** P0 | **Tags:** backend, frontend, mobile

**Done:** 2026-12-13。共用 Bot 以結構化決策呼叫作品、提醒與記憶服務，加入跨裝置確認與撤回核對。修正 TestFlight 的推播環境判定、語言與停止按鈕遮擋。Mac 5e379a68 已安裝，0.2.0 (18) 已可由 Internal 測試。實機推播送達未驗。詳見 [驗收](../docs/evidence/qc258/README.md)。

## QC-257: 共用記憶與主動跟進

**Priority:** P0 | **Tags:** backend, frontend, mobile

**Done:** 2026-12-12。先封存原文，再整合 Mac 共用記憶、增量整理、作用範圍、引用、撤回重播、檢索與授權提醒。常駐服務及 Mac App 已更新，iOS 0.2.0 (17) 僅供 Internal。開發及打包兩輪 gate、三項真實 LoopX 隔離測試與 23 項模擬器核對通過。保留 SQLite + FTS5，低字面重疊檢索有限。真機 APNs 投遞與系統通知顯示未驗。詳見 [驗收記錄](../docs/evidence/qc257/README.md)。

## QC-251: 真機錄屏後的移動端創作與資料保護優化

**Priority:** P0 | **Assignee:** qc-mobile | **Tags:** mobile, backend, frontend

**Done:** 2026-12-12。問候與長文計數不建稿，明確起草才建稿；續接以作品 ID 重新驗權。未落筆可在原稿重試。作品與素材分頁，插圖先預覽，409 不自動改寫或重刪。HEVC 縮圖改走 ImageIO。鍵盤避讓、捲動跟隨、收合同名標題與素材列、原生版本及圖示同步調整。設計與參考見 `docs/design/mobile-liquid-glass.md` §4.4。

針對性驗證通過。Mobile 90、i18n 33、Mac 服務 6 檔 70 項；Playwright `mobile-assistant-api` 一般、動效、v1 各 6/6。三套件型別、改檔 ESLint／Prettier、iOS 匯出、模擬器建置。iOS 27 隔離模擬器使用 AXe 驗證查詢、起草、續接、插圖、編輯與設置。XCTest 因等待閒置中止。真機中文鍵盤動效、相簿、iPad、外部模型與發版為 NOT_VERIFIED。

## QC-256: 底部導覽列調整為「首頁 → Bot → 作品 → 工具」並重設計 ChatGPT 風格圖示

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** mobile, ui

**Done:** 2026-12-13。依使用者標註調整 iPhone 底部 TabBar 與 iPad 側欄順序為 `index`（首頁）→ `ai-bot`（Bot）→ `works`（作品）→ `tools`（工具），同步更新 `launch-safety.test.ts` 與 `creator-tools.test.ts` 守護；新增 `TabBarIcons.tsx`（無 Reanimated 依賴）以統一 `22pt` 光學字重重設計 4 顆圓潤高質感圖示：首頁（`house`/`house.fill`）、Bot（純 RN 幾何連續圓角可愛雙眼 Bot 頭像，呼應頂部 Bot 頭像且選中挖空自適應膠囊底色）、作品（`book.pages`/`book.pages.fill`）、工具（`circle.grid.2x2`/`circle.grid.2x2.fill`）。併案修正 `SharedBotConversation.tsx:631` 改用 `viewport.keyboardVisible`。設計參考庫 `qiuge-design`（commit `a006ed5`）已查，無直接適用卡片。驗證：Prettier、ESLint（0 錯）、全套件 typecheck（0 錯）、單元測試 113/113 與 iOS bundle（2,395 模組）全綠。

## QC-255: ChatGPT 100% 復刻版 iOS 27 模擬器原生建置與 5 場景視覺驗收

**Priority:** P0 | **Assignee:** qc-mobile | **Tags:** mobile, verification, ui

**Done:** 2026-12-13。完成 `react-native-keyboard-controller ^1.25.0` 原生 CocoaPods 自動連結（119 pods，`xcodebuild` Debug 模擬器建置成功）並於 iOS 27.0 模擬器（`qiu-creator iPhone`）實測連線臨時 `mac-server` 驗收 5 大場景（0 RedBox、0 Crash、0 視覺瑕疵）：（1）首頁 `#FCFCFC` 畫布＋`44×44pt` 浮動玻璃鈕＋3 層露邊純白堆疊卡＋`50pt` 玻璃輸入膠囊；（2）堆疊卡點擊／上拉展開為全寬 `46pt` 純白 CTA 卡片牆且左上鍵平滑 morph 為 `×`；（3）聚焦輸入時游標由置中平滑切回左對齊；（4）Bot 頁頂部漸進高斯模糊罩柔和虛化捲動氣泡＋懸浮 `Bot` 頭像膠囊＋`#039CFE` 亮藍使用者氣泡＋`#F0F0F0` 無雜訊 AI 氣泡；（5）工具 Grid `#F3F3F3` 畫布＋純白 `24pt` 浮卡＋8 色圓角徽章＋`50pt` 玻璃搜尋膠囊。臨時服務、Metro 與 `/tmp/qc255-home` 已清理完畢。

## QC-254: Bot 頁 ChatGPT Dot 風格氣泡、長按原生選單與居中回底玻璃鈕

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** mobile, ui, ai

**Done:** 2026-12-13。重構 `SharedBotConversation.tsx`：（1）使用者氣泡升級為 `#039CFE` 亮藍膠囊＋純白 `16pt` 字與最新輪 `Seen` 時間戳，AI 回覆改為 `#F0F0F0`／`#1C1C1E` 柔和 `22pt` 圓角氣泡；（2）移除每則訊息下方的雜亂複製／ⓘ線框列，改為長按觸發原生 `ActionSheetIOS`（複製／技術細節／重試／取消）；（3）新增滾動離底 >120pt 自動浮現的居中 `36×36pt` 玻璃 `↓` 回底圓鈕並開啟 `keyboardDismissMode="interactive"`。驗證：Prettier、ESLint（0 錯）、typecheck、單元測試 110/110 與 iOS bundle（2,332 模組）全綠。

## QC-252: 60fps 鍵盤鎖步引擎（react-native-keyboard-controller）與 AiBotScreen ChatGPT 全面還原

**Priority:** P0 | **Assignee:** qc-mobile | **Tags:** mobile, ui, motion, bugfix

**Done:** 2026-12-13。導入 `react-native-keyboard-controller ^1.25.0`（MIT，已登記於 `docs/dependencies.md`），於 `app/_layout.tsx` 包裝 `<KeyboardProvider>` 並重寫 `useChatViewport.ts` 為單一公式 UI 執行緒 GPU `translateY` 60fps 鎖步驅動（恆定 `8pt` 鍵盤間距，根治 Bot 頁 `100pt` 疊字彈跳與首頁 `180pt` 白縫），全部對話容器啟用 `keyboardDismissMode="interactive"` 與開鍵盤自動捲底。同步將 `AiBotScreen.tsx` 升級為 `#FCFCFC` 畫布、頂底 `ProgressiveBlurOverlay`、`44×44pt` `FloatingGlassButton`、Bot／作品 `FloatingGlassPill`、串接 `HomeWelcome` 展開態 `=`↔`×` Morph、`50pt` 液態玻璃輸入膠囊與 `#039CFE`/`#F0F0F0` 氣泡。驗證：Prettier、ESLint（0 錯）、typecheck、單元測試 111/111（含 `chat-viewport.test.ts`）與 iOS bundle（2,394 模組）全綠。

## QC-253: 首頁真物理 3 層堆疊卡片牆（Reanimated 連續上拉展開與彈簧回彈）

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** mobile, ui, motion

**Done:** 2026-12-13。重寫 `HomeWelcome.tsx` 為 ChatGPT 風格 3 層露邊純白實體疊卡（`24pt` 圓角、`0.5pt` 描邊、柔和陰影），以 `react-native-reanimated`＋RNGH v3（`usePanGesture`/`useTapGesture`）實現點擊與 `160pt` 連續上拉展開、未達閾值阻尼彈簧回彈、展開後呈現含全寬 `46pt` 純白 CTA 膠囊的完整建議卡片牆，並新增 `expanded`/`onExpandedChange` 受控介面與 Reduce Motion 支援。設計參考庫 `qiuge-design`（commit `a006ed5`）已查，無新增適用卡片。驗證：Prettier、ESLint（0 錯）、typecheck、單元測試 108/108 與 iOS bundle（2,330 模組）全綠。

## QC-251: 全域光影層級反轉、Liquid Glass 浮動外殼、漸進模糊罩、工具 Grid 與滑動 TabBar

**Priority:** P0 | **Assignee:** qc-mobile | **Tags:** mobile, ui, motion

**Done:** 2026-12-13。對齊 ChatGPT iOS 材質與光影層級：（1）新增 `ProgressiveBlurOverlay.tsx`（頂／底漸進高斯模糊＋14 階淡出罩）與 `FloatingGlassButton.tsx`（`44×44pt` 純白玻璃圓鈕與 `FloatingGlassPill`）；（2）`ToolsScreen.tsx` 改為 `#F3F3F3` 畫布＋純白 `24pt` 浮卡＋8 色圓角圖示徽章＋底部長按提示＋`50pt` 玻璃搜尋膠囊；（3）`WorksScreen.tsx` 改為 `#FCFCFC` 畫布＋純白浮卡＋漸進模糊罩；（4）`LiquidGlassTabBar.tsx` 在嚴守無 Reanimated 護欄下，以 RN `Animated`＋`PanResponder` 實作按住橫向滑動（Scrubbing）切換分頁＋觸覺回饋與平滑鍵盤退場。驗證：Prettier、ESLint（0 錯）、typecheck、單元測試 107/107（含 `launch-safety.test.ts`）與 iOS bundle（2,332 模組）全綠。

## QC-250: iOS 27.0 模擬器 5 項關鍵實測驗收與全螢幕 AI 助手極簡返回鍵修正

**Priority:** P0 | **Assignee:** qc-mobile | **Tags:** mobile, verification, ui

**Done:** 2026-12-11。於 `qiu-creator iPhone`（iOS 27.0）在深色系統＋淺色 App 組合下完成 5 項關鍵實測與截圖目視驗收（0 RedBox、0 Crash）：（1）淺色模式系統狀態列（時間／訊號／Wi-Fi／電量）黑字 100% 清晰；（2）作品庫底部升級為 3-Tab 液態玻璃膠囊（作品｜素材｜設定）＋右側獨立 ✨ AI 圓球，且右上角常駐 `🔍` 與 `+`；（3）全螢幕 AI 助手無底欄、單一兩行 Context 膠囊、Markdown 氣泡與底部輸入列完全貼底；（4）素材庫 4 張素材 3 欄網格尾列第 4 張鎖定 1/3 寬度不再撐大巨圖；（5）設定／連線頁主機名與延遲狀態一致。驗收期間揪出 AI 助手左上角出現 `< (tabs)` 返回文字，隨即將 `apps/mobile/app/_layout.tsx` 改為 `headerBackButtonDisplayMode: 'minimal'` 並複測確認為乾淨圓形 `<`。驗證：Prettier、ESLint（0 錯）、typecheck、單元測試 60/60 與 5 張模擬器截圖目視通過；臨時服務與暫存目錄已清理。

## QC-249: 全螢幕 AI 助手沉浸式改版（單一 Context Header、內嵌卡片、Markdown 氣泡、失敗重試與鍵盤自動捲底）

**Priority:** P1 | **Assignee:** qc-mobile | **Tags:** mobile, ai, ui

**Done:** 2026-12-11。配合 QC-247 無底欄全螢幕架構徹底重構 `AiBotScreen.tsx`：（1）將原本 3 層固定橫幅與擠壓頂列收斂為單一可點兩行 Context 膠囊＋統一設定 Sheet（切作品／範圍／模型／刪草稿／新對話）；（2）自動建稿與四平台提取改為對話流內嵌互動卡片（附「打開作品」「刪除草稿」「查看四平台預覽 →」，絕不遮擋氣泡）；（3）補傳變體目標 `variant_revision`、失敗氣泡新增「重試」按鈕、鍵盤彈出自動隱藏快捷晶片並平滑 `scrollToEnd`、快捷列右緣加 5 階淡出漸層；（4）新增 `ChatMarkdownText.tsx` 渲染粗體／行內程式碼／清單，淺色使用者氣泡改為系統藍 `#007AFF`，統一命名為「AI 助手」。設計參考庫 `qiuge-design`（commit `44288e6`）借鑑 `alma-mobile-agent-native-remote-views`、`kubai-999-012-message-bubble`、`hark-chat-persistent-data-cards`。驗證：Prettier、ESLint（0 錯）、typecheck、單元測試 60/60 與 `expo export --platform ios`（2,294 模組）全綠。

## QC-248: 修復素材 3 欄網格尾項巨圖、補齊常駐搜尋與左滑刪除、修正連線主機名與狀態矛盾

**Priority:** P0 | **Assignee:** qc-frontend | **Tags:** mobile, ui, bugfix

**Done:** 2026-12-11。一次修掉實機影片中作品庫、素材庫、設定頁與連線頁的四類問題：（1）`WorksScreen.tsx` 與 `AssetsScreen.tsx` 於 `headerRight` 加入常駐 `🔍` 搜尋按鈕，將搜尋列移出 `ListHeaderComponent` 為 `FlatList` 上方 sticky 列（自動 focus＋iOS「取消」按鈕）；（2）`WorksScreen.tsx` 作品卡片支援原生左滑露出紅色「刪除」鈕（確認 Alert＋`works.trash` 帶 `If-Match` 與 409 重試）；（3）`AssetsScreen.tsx` 以實測容器寬度鎖定 `tileSize` 固定像素寬高，根治 3 欄尾列單張／雙張撐滿整行巨圖 Bug；（4）`SettingsScreen.tsx` 與 `ConnectScreen.tsx` 改由 `remoteUrl`/`lanUrl` 解析 Mac 主機名（不再顯示 `iPhone`）、僅於 `reachable === true` 顯示綠字延遲（消除未連線卻亮 55ms 矛盾）、統一 `Mac` 大小寫與 `v0.2.0 (build)`／`v0.1.0` 版本格式。設計參考庫 `qiuge-design`（commit `44288e6`）已查，無新增適用卡片。驗證：Prettier、ESLint（0 錯）、typecheck、單元測試 60/60 與 `expo export --platform ios`（2,296 模組）全綠。

## QC-246: 修復 AI 對話 empty rewrite、AI 路由免 4 秒 LAN 逾時與強化刪除草稿

**Priority:** P0 | **Assignee:** qc-backend | **Tags:** backend, mobile, bugfix

**Done:** 2026-12-11。根治實機 AI 報錯與刪草稿失敗：（1）`conversation-service.ts` 與 `conversation-prompts.ts` 修復自由對話刪整篇或純 Q&A 誤觸 `empty rewrite`——不改動正文改回引導文案並更新系統提示，補 2 條單元測試（18/18 過）；（2）`endpointRouter.ts` 新增 `isSlowAiRequest`，讓 `/api/v1/ai/*` 與 `/conversation` 豁免 4 秒 LAN 逾時與誤觸 failover；（3）`client.ts` 的 `formatApiError` 保留後端具體錯誤訊息；（4）`WorkMetaSheet.tsx` 呼叫 `works.trash` 補傳 `{ ifMatch }` 並在 409 時自動重抓最新 revision 重試一次。驗證：Prettier、ESLint（0 錯）、`mac-server`／`mobile` typecheck、`conversation.test.ts` 18/18 與 `mobile` 60/60 全綠。

## QC-247: 修復 iOS 淺色狀態列隱形、AI Bot 獨立全螢幕無底欄與 3-Tab 液態玻璃＋獨立 AI 玻璃球

**Priority:** P0 | **Assignee:** qc-mobile | **Tags:** mobile, ui, bugfix

**Done:** 2026-12-11。解決實機淺色狀態列隱形與 AI Bot 底欄三層疊羅漢：（1）`app/_layout.tsx` 於根 `<Stack screenOptions>` 與 iPad `<ScreenStackItem>` 明確綁定 `statusBarStyle: theme.isDark ? 'light' : 'dark'`＋`statusBarAnimation: 'fade'`，徹底解決 `UIViewControllerBasedStatusBarAppearance = true` 下淺色模式狀態列白字隱形；（2）將 `app/(tabs)/ai-bot.tsx` 移至根 Stack `app/ai-bot.tsx`（`floatingTabClearance={0}`，完全無底欄、原生右滑返回）；（3）`app/(tabs)/_layout.tsx` 收斂為 3 分頁（`作品｜素材｜設定`），`LiquidGlassTabBar.tsx` 改為 `<LiquidGlassGroup spacing={10}>` 內左側 3 分頁互動膠囊＋右側獨立 `60×60` 圓形 ✨ AI 液態玻璃球，並強化淺色模式 4 段底部漸層 scrim 防透字；（4）更新 `launch-safety.test.ts` 補上狀態列與 3 分頁回歸守衛。設計參考庫 `qiuge-design`（commit `44288e6`）借鑑 `kubai-fluid-glass-reference` 與 `kubai-scroll-gradient-affordance`。驗證：Prettier、ESLint（0 錯）、typecheck、單元測試 60/60 與 iOS Hermes bundle（2,293 模組）全綠。

## QC-245: iOS 27.0 模擬器深淺色 10 畫面 Shadowrocket 級視覺驗收與原生效能微調

**Priority:** P0 | **Assignee:** qc-mobile | **Tags:** mobile, verification, ui

**Done:** 2026-12-11。於 `qiu-creator iPhone`（iOS 27.0）執行含 `ExpoGlassEffect` 原生連結的完整 Xcode 建置與真實 6 位配對碼實測，逐張目視驗收 Works／AI Bot／Assets／Settings／Connection 深淺色共 10 張截圖（0 RedBox、0 Crash、淺色模式狀態列 100% 清晰、AI Bot 輸入框零重疊、設定／連線頁完全達成 Shadowrocket Inset Grouped 質感、底欄呈現真實光學折射）。實機微調 `LiquidGlassView.tsx`：於原生 `GlassView` 分支移除外層多餘 `shadowStyle`，消除 RN `RCTViewComponentView` 陰影提示。驗證：Prettier、ESLint（0 錯）、`@qiu-creator/mobile` typecheck 與 60/60 單元測試全綠；臨時服務與暫存目錄已清理。

## QC-244: 修復 AI Bot 輸入框重疊並精簡作品庫／素材庫／導覽列為 Shadowrocket 原生質感

**Priority:** P0 | **Assignee:** qc-bugfix | **Tags:** mobile, ui, bugfix

**Done:** 2026-12-11。全面消除影片中對比出的主頁佈局缺陷：（1）`AiBotScreen.tsx` 以 `TAB_BAR_CLEARANCE`＋鍵盤監聽修正底部輸入框被浮動 TabBar 裁切問題、將頂部多層浮動條收斂為單列圓角液態玻璃膠囊、將 3 張多段文字空狀態改為置中極簡標題＋3 顆單行晶片；（2）`WorksScreen.tsx` 與 `AssetsScreen.tsx` 將 `+` 移進導覽列 `headerRight`、移除素材縮圖右上角厚重 `•••` 遮擋徽章並補載入／錯誤 SF Symbol 退路、收斂頂部為單一搜尋膠囊＋單列篩選條，卡片改為無外框 `20pt` 連續圓角與 `colors.fill` 觸感回饋；（3）`app/(tabs)/_layout.tsx` 統一四頁磨砂玻璃導覽列與 `17pt Semibold` 標題。設計參考庫 `qiuge-design`（commit `44288e6`）借鑑 `agent-ui-copy-essential-information` 與 `alma-mobile-agent-native-remote-views`。驗證：Prettier、ESLint（0 錯）、typecheck、單元測試 60/60（含 `launch-safety`）與 `expo export --platform ios`（2,290 模組）全綠。

## QC-243-UI: 以 Shadowrocket InsetGroup 全面重構移動端設定頁與連線頁

**Priority:** P0 | **Assignee:** qc-frontend | **Tags:** mobile, ui

**Done:** 2026-12-11。徹底移除原本零散表單與大段說明文字，全面採用 `InsetSection`/`InsetRow`/`InsetFooter` 復刻 Shadowrocket 極簡分組與次頁鑽取：（1）`SettingsScreen.tsx` 砍掉佔 40% 螢幕的外觀與語言大卡，改為兩列 48pt 入口（外觀走原生 `ActionSheetIOS`，語言走 `OptionPickerSheet`），AI 與創作偏好 6 列全補左側 SF Symbol 與正確 `chevron.right` 區分；（2）`ConnectScreen.tsx` 收斂為三大精簡分組：連線狀態＋彈簧三段路線切換、區網／遠端節點延遲列（點開 `EndpointEditSheet` 編輯）、6 位配對碼與權杖授權列（點開 `PairingCodeSheet`/`TokenPasteSheet`），安全邊界收斂為卡片外單行 `InsetFooter`。設計參考庫 `qiuge-design`（commit `44288e6`）借鑑 `codexsplit-provider-setup-method-groups`。驗證：Prettier、ESLint（0 錯）、typecheck、單元測試 60/60 與 `expo export --platform ios`（2,293 模組）全綠。

## QC-242: 接入 iOS 26 真 expo-glass-effect、手勢拖滑 LiquidGlassTabBar、InsetGroup 與狀態列修復

**Priority:** P0 | **Assignee:** qc-mobile | **Tags:** mobile, ui, motion

**Done:** 2026-12-11。建立對標 Shadowrocket 的原生 iOS 26/27 液態玻璃與設計系統底座：（1）安裝 `expo-glass-effect@~58.0.6` 並升級 `LiquidGlassView`／`LiquidGlassGroup` 採用真實 `UIGlassEffect`（`GlassView`/`GlassContainer`）；（2）升級 `LiquidGlassTabBar` 支援手指橫向拖滑（scrubbing）、`1.045` 按壓透鏡抬升、SF Symbols 彈跳與貼底安全區淡出遮罩（匯出 `TAB_BAR_CLEARANCE = 86`，零 Reanimated 匯入維持 `launch-safety` 全綠）；（3）修復 `ThemeProvider` 以 `Appearance.setColorScheme` 同步系統色系，根治淺色模式狀態列白字隱形，並將色票對齊 Apple HIG（深色 `#000000`/`#1C1C1E`/`#0A84FF`，淺色 `#F2F2F7`/`#FFFFFF`/`#007AFF`）；（4）新增 `InsetGroup.tsx`（`InsetSection`/`InsetRow`/`InsetFooter`，`22pt` 無外框連續圓角、系統填充高亮按壓）並為 `SegmentedControl` 加入 `Animated.spring` 滑動膠囊。設計參考庫 `qiuge-design`（commit `44288e6`）借鑑 `kubai-fluid-glass-reference` 與 `kubai-lumno-tab-switcher`。驗證：Prettier、ESLint（0 錯）、typecheck、單元測試 58/58 與 `expo export --platform ios`（2,290 模組）全綠。

## QC-243-Core: 修復移動端區網／遠端自動切換與連線穩定性（並行競速、故障熱切換、喚醒重試）

**Priority:** P0 | **Assignee:** qc-backend | **Tags:** mobile, bugfix, reliability

**Done:** 2026-12-11。根治實體機連線不穩與自動切換失效問題：（1）`storage.ts` 與 `endpointRouter.ts` 自動清理殘留於 `lan_url` 的 `127.0.0.1:7420`，`auto` 模式採 `Promise.allSettled` 並行探測（LAN 1800ms / Loopback 400ms fast-fail / Remote 5000ms），絕不卡死在回環位址；（2）新增去重 `triggerFailover()`，SSE 中斷或單次請求失敗立刻無感熱切換至健康路線並重建 SSE，並支援探索到的真實區網 IP 雙向切回；（3）`session.tsx` 加入前景切回 1.5s 喚醒補探測（配合 Tailscale／小火箭甦醒）與在線防抖遲滯，消除頻繁離線閃爍。驗證：Prettier、ESLint（0 錯）、`@qiu-creator/mobile` typecheck、單元測試 59/59 全綠。

## QC-241: 移動端發布檢查＋公眾號 4 階段上傳接線與 v0.2.0 (3) 原生模擬器視覺驗收

**Priority:** P1 | **Assignee:** qc-mobile | **Tags:** mobile, verification

**Done:** 2026-12-08。完成 `WorkDetailScreen.tsx` 最後接線（傳入即時 `bodyDraft` 至 `AiCompanion`、於發布頁掛載 `PublishChecklistCard` 含一鍵跳轉修正、於公眾號草稿卡片掛載 `WechatUploadStepper`、同步 `WechatPreviewWebView` `initialTheme`），並在 `qiu-creator iPhone` 完成包含 `ExpoVideo` 原生連結的完整 Xcode 建置與 5 畫面實機模擬器視覺驗收（0 RedBox、0 Crash，安全區與 Apple HIG 留白一致）。驗證：Prettier、ESLint（0 錯）、`@qiu-creator/mobile` typecheck、單元測試 29/29 與 iOS Hermes bundle（2,281 模組）全綠；臨時服務與暫存目錄已清理。

## QC-238: 移動端鍵盤格式工具列、作品屬性管理與歷史／離線草稿／封面／AI 配圖完整接線

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** mobile

**Done:** 2026-12-07。完成移動端創作與管理核心閉環：（1）新增 `markdownFormatting.ts`（9 條單元測試）與 `MarkdownToolbar.tsx`（原碼編輯器鍵盤上方浮動格式列：`H1`/`H2`/`粗體`/`引用`/`清單`/`插入圖片`/`AI 配圖`/`收起鍵盤`）；（2）新增 `WorkMetaSheet.tsx`（狀態切換帶 `base_revision`、專案歸屬、移至回收站確認），並於 `WorksScreen.tsx` 新增狀態篩選膠囊、排序切換與長按開管理抽屜；（3）於 `WorkDetailScreen.tsx` 完整接入 `RevisionHistorySheet`、`offlineDrafts`（斷線暫存＋切回在線自動續傳＋409 不覆蓋）、`AiImageStudioModal` 與互動式封面卡＋`CoverPickerSheet`（徹底移除「請回 Mac 指定封面」阻擋）；（4）更新 `apps/mobile/app.json` 加入 `expo-video` 插件並升版 `0.2.0` (`buildNumber: "3"`)。設計參考庫 `qiuge-design`（commit `9bfb378`）借鑑 `kubai-999-020-choice-controls`、`kubai-999-023-mobile-web`、`nowdex-error-recovery-next-action`。驗證：Prettier、ESLint（0 錯）、`@qiu-creator/mobile` typecheck、單元測試 29/29 與 `expo export --platform ios`（2,278 模組，7.5MB）全綠。

## QC-239: 移動端 AI 助手升級（模型／語言切換、段落範圍、/提取發布資料）＋發布檢查與公眾號 4 階段動態上傳

**Priority:** P1 | **Assignee:** qc-mobile | **Tags:** mobile, ai

**Done:** 2026-12-07。升級行動端 AI 伴隨與發布核心元件：（1）新增 `AiModelPickerSheet.tsx`（支援輸出語言與多廠商 AI 模型分組選擇、品牌徽章與搜尋，同步 Mac 服務端偏好）；（2）升級 `AiCompanion.tsx`：頂部模型與語言切換藥丸、精確 UTF-16 段落目標選擇器（全文或單段改寫）、新增 `/提取發布資料` 快捷晶片並行提取四平台標題／摘要／標籤；（3）新增 `PublishChecklistCard.tsx`（串接 `variants.checklist` 顯示阻塞／建議數與一鍵「去修正」跳轉）；（4）新增 `WechatUploadStepper.tsx`（以 `react-native-reanimated` 完整移植 Mac QC-224 四階段微信綠動態上傳進度：掃光、旋轉弧環、脈動綠點、圖片流動條與失敗重試）。設計參考庫 `qiuge-design`（commit `9bfb378`）借鑑 `amark-agent-editor-selection-context` 與 `agent-toolcall-inline-status-rendering`。驗證：Prettier、ESLint（0 錯）、`@qiu-creator/mobile` typecheck 與單元測試 11/11 全綠。

## QC-240: 移動端素材庫原生影音升級（expo-video 串流、搜尋、相機拍攝、網址匯入與詳情管理）

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** mobile

**Done:** 2026-12-07。全面升級 `apps/mobile` 素材庫體驗：（1）安裝 `expo-video@~58.0.14`（維持 React 19 統一）並登記至 `docs/dependencies.md`；（2）新增 `VideoPlayerModal.tsx`（HTTP Range 串流播放＋全螢幕＋PiP）、`ImportUrlModal.tsx`（貼網址匯入＋分階段進度）與 `AssetDetailSheet.tsx`（中繼資料檢視＋移至回收站含 `asset_in_use` 二次確認）；（3）升級 `AssetsScreen.tsx`：280ms debounce 關鍵字／語意搜尋列、點圖進 `ImageLightboxModal`、點影片進 `VideoPlayerModal`、長按／資訊鈕進詳情、原生 `ActionSheetIOS` 三合一新增（相簿／相機拍攝／網址匯入）。設計參考庫 `qiuge-design`（commit `9bfb378`）借鑑 `captae-download-queue-stage-inspector` 與 `ios-layout-vocabulary-behavior-examples`。驗證：Prettier、ESLint（0 錯）、`@qiu-creator/mobile` typecheck 與 `expo export --platform ios`（2,268 模組，7.4MB）全綠。

## QC-237: 移動端四來源封面選擇器與 AI 配圖工作台（內建公眾號 2.35:1 雙比例安全區規範）

**Priority:** P0 | **Assignee:** qc-bugfix | **Tags:** mobile, ai

**Done:** 2026-12-07。新增 `AiImageStudioModal.tsx`（5 組幾何比例預覽卡，選取 `2.35:1` 公眾號封面顯示中央 1:1 虛線安全區與內建雙比例規範提示、自動套用 QC-225 內建 Prompt；支援風格晶片、張數、即時輪詢與停止生成、一鍵設為封面／插入正文／捨棄候選）、`CoverPickerSheet.tsx`（對齊 Mac QC-226 的「本篇圖片｜AI 生成｜手機相簿｜素材庫」四來源封面選擇器）與 `coverHelpers.ts`（9 項單元測試）。設計參考庫 `qiuge-design`（commit `9bfb378`）借鑑 `wechat-cover-multiple-crop-safe-area` 與 `juice-prompt-starters-loading`。驗證：Prettier、ESLint（0 錯）、`@qiu-creator/mobile` typecheck、單元測試 9/9 全綠。

## QC-236: 移動端前景秒喚醒重連、離線草稿佇列、版本歷史時間軸與 TestFlight 腳本修復

**Priority:** P0 | **Assignee:** qc-mobile | **Tags:** mobile, reliability

**Done:** 2026-12-07。完成四項 P0 基礎設施：（1）`session.tsx` 監聽 `AppState` 切回前景立即重測健康度並重啟 SSE，未配對前維持乾淨 `unconfigured` 狀態不誤報離線紅字，`ConnectScreen.tsx` 重測按鈕改測目前輸入框即時網址；（2）新增 `apps/mobile/src/lib/offlineDrafts.ts` 與單元測試，支援離線暫存草稿並於恢復連線時帶 `base_revision`／`If-Match` 安全續傳（409 不靜默覆寫）；（3）新增 `RevisionHistorySheet.tsx`（Apple HIG `pageSheet` 垂直時間軸檢視歷次版本與一鍵還原）；（4）修復 `deploy/mobile-testflight.sh` 以 `PlistBuddy` 同步寫入 `CFBundleVersion` 並新增 `--version` 參數。設計參考庫 `qiuge-design`（commit `9bfb378`）借鑑 `andromeld-action-timeline`。驗證：Prettier、ESLint（0 錯）、`@qiu-creator/mobile` typecheck、單元測試 11/11、`bash -n` 全綠。

## QC-235: 修復移動端文章內看不到素材（本篇素材列、行內圖片視覺渲染與無損 Front-Matter）

**Priority:** P1 | **Assignee:** qc-mobile | **Tags:** mobile, bugfix

**Done:** 2026-12-07。修復行動端文章「創作」頁僅顯示原始 YAML 與 Markdown 路徑而看不到圖片／素材的問題：（1）新增 `apps/mobile/src/lib/markdown.ts`（`splitFrontMatter`／`joinFrontMatter` 無損拆合 YAML front-matter，編輯回寫 100% 保留；`parseMarkdownBlocks` 解析標題、段落、引用、清單、程式碼與圖片）及 8 支單元測試；（2）新增 `apps/mobile/src/lib/workMedia.ts`，並行呼叫 `works.media`、`workAssets.list` 與 `media.signedAssetUrls` 並轉為絕對 HTTPS 簽名網址，支援 Tailscale HTTPS 直接於 `expo-image` 與公眾號 `WebView` 載入；（3）新增 `WorkAssetsStrip`（「本篇素材」橫向縮圖列＋「+ 插入素材」）、`ImageLightboxModal`（全螢幕大圖與多圖切換）、`InsertAssetModal`（手機相簿上傳或 Mac 素材庫選取）與 `VisualMarkdownView`（預設「視覺」模式原生渲染內文與行內圖片，底部提供「視覺｜原碼」切換）；（4）同步補齊「適配」封面預覽列與「發布」四平台（含公眾號 WebView）簽名圖片顯示。設計參考庫 `qiuge-design`（commit `bdbf2f8`）借鑑 `mail-original-translation-switch` 與 `agent-ui-copy-essential-information`。驗證：Prettier、ESLint（0 錯）、`@qiu-creator/mobile` typecheck、單元測試 8/8 與 `expo export --platform ios`（2,256 模組 Hermes bundle）全綠。

## QC-234: 移動端 asc CLI 一鍵 TestFlight 發版設定與腳本

**Priority:** P2 | **Assignee:** qc-mobile | **Tags:** mobile, release

**Done:** 2026-12-07。參考本機 `Siyue` 的 `asc` 無頭發版模式，新增零密鑰的 TestFlight CLI 發版設定與腳本：（1）`apps/mobile/.asc/ExportOptions.plist`（`app-store-connect`、`export`、`automatic`、Team `9465MM7HUA`、`testFlightInternalTestingOnly: true`、`uploadSymbols: true`）；（2）`apps/mobile/.asc/workflow.json`（對齊 `com.qiuge.creatorhub` / App ID `6844042066`）；（3）可執行腳本 `deploy/mobile-testflight.sh`（自動 `expo prebuild` → `xcodebuild archive` → `asc xcode export` → `asc publish testflight`，支援 `--group`、`--notes`、`--build-number`、`--skip-prebuild`，結束自動清理 `/tmp/`）。驗證：`bash -n`、`plutil -lint`、Prettier、`asc workflow validate`（`{"valid":true}`）與 `--help` 全部通過。

## QC-233: 移動端 TestFlight 正式圖示、iOS 隱私合規設定與 Release `.xcarchive` 打包

**Priority:** P1 | **Assignee:** qc-mobile | **Tags:** mobile, release

**Done:** 2026-12-07。完成 `apps/mobile`（`com.qiuge.creatorhub`）TestFlight 上架前準備與正式 Release Archive 驗證：（1）由 `apps/mac/build/icon.svg` 產出無透明通道 1024×1024 RGB 圖示 `apps/mobile/assets/icon.png`；（2）更新 `app.json` 補齊 `icon`、`ios.buildNumber: "1"`、`ITSAppUsesNonExemptEncryption: false`、`NSAllowsLocalNetworking: true` 及 5 項繁中隱私說明（含 `expo-image-picker` 插件對齊）；（3）更新 `ConnectScreen.tsx` 服務位址提示同時標示 Tailscale HTTPS 與本機模擬器；（4）修復 `apps/mobile/babel.config.js` 在 pnpm 嚴格隔離下 Release bundle 找不到 `babel-preset-expo` 的問題。驗證：Prettier、ESLint、`@qiu-creator/mobile` typecheck、`expo prebuild --platform ios --clean`、`xcodebuild archive`（Release / `iphoneos` / Team `9465MM7HUA`）`** ARCHIVE SUCCEEDED **` 並通過 `builtin-validationUtility -validate-for-store`（產出 `/tmp/qiu-creator-ios.xcarchive`，內嵌 7.25MB `main.jsbundle`）。

## QC-231: 移動端 6 位配對碼流程與原生 iPhone／iPad Simulator 實機編譯驗收

**Priority:** P1 | **Assignee:** qc-mobile | **Tags:** mobile, verification

**Done:** 2026-12-06。完成移動端 6 位配對碼體驗並在真實 iOS 27.0 模擬器（`ProtoFlow iPhone 17`＋`ProtoFlow iPad`）完成原生 Xcode 建置、端到端配對與視覺驗收：（1）`ConnectScreen.tsx` 新增 `6 位配對碼｜手動貼權杖` 分段切換，串接 `client.devices.pair()` 交換 `chd_...` 權杖、寫入 Keychain 並自動跳轉作品庫；（2）實機模擬器捕獲並修復 5 項細節：未簽章模擬器 Keychain 寫入容錯（`storage.ts`）、iPad Split View 底部安全區（`PadSplitShell.tsx`）、iPhone 編輯器底欄安全區（`WorkDetailScreen.tsx`）、連線頁底部留白與一致化提示文案；（3）以臨時 `mac-server` 完成 iPhone 與 iPad 6 位配對碼端到端連線、SSE 同步、作品庫、編輯器、素材庫與深淺色模式實測（0 RedBox、0 Crash），並收錄 10 張實機模擬器截圖驗收。設計參考庫 `qiuge-design`（commit `1daa68c`）已查，無專用 6 位碼卡片。驗證：Prettier、ESLint、`@qiu-creator/mobile` typecheck、`expo export --platform ios`（7.3MB Hermes bundle）全綠；臨時服務與暫存目錄已清理。

## QC-232: Mac 設定頁新增「移動端配對（iPhone／iPad）」與已配對裝置管理

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend, mobile

**Done:** 2026-12-06。於 Mac「設定 › 本機服務」新增 `MobilePairingSection.tsx` 與純函式 `mobile-pairing.ts`，串接 QC-230 的 `client.devices.{createPairCode, list, revoke}`：支援產生等寬大字體 6 位配對碼（含 `tabular-nums` 與即時 5 分鐘倒數＋過期提示＋一鍵複製）、連線位址與金鑰安全說明、已配對 iPhone／iPad 裝置清單與一鍵撤銷；同步補齊 `packages/i18n` 三語目錄（含 `invalid_pairing_code`、`rate_limited` 錯誤文案）與 4 支單元測試。設計參考庫 `qiuge-design`（commit `1daa68c`）借鑑 `kubai-999-028-layout-shift`（等寬數字＋預留寬度防倒數跳動）。驗證：Prettier、ESLint、`i18n`／`mac` typecheck、`i18n` 31/31 與 `mac` 針對性單元測試 12/12（含 `no-hardcoded-chinese`）全綠；e2e 因背景 Xcode 建置負載 > 30 暫標 `NOT_VERIFIED`。

## QC-229: 建立 apps/mobile Expo SDK 58 原生質感 iPhone／iPad 應用

**Priority:** P1 | **Assignee:** qc-mobile | **Tags:** mobile

**Done:** 2026-12-06。建立 `@qiu-creator/mobile`（Expo SDK 58 / React Native 0.88 / React 19 / `expo-router`），無縫串接 `@qiu-creator/contracts`、`@qiu-creator/api-client`（`expo/fetch` SSE＋`/api/v1/changes` 退路）、`@qiu-creator/design-tokens`、`@qiu-creator/i18n` 與 `@qiu-creator/platform-preview`：（1）iPhone 原生底部 Tab Bar＋Native Stack，iPad（`>= 768`）雙欄 `PadSplitShell`；（2）作品庫（搜尋、專案篩選、下拉更新、新建彈窗）、作品詳情三階段（創作 Markdown 編輯器含 `base_revision`＋`409` 衝突提示與 AI 伴隨抽屜／右側欄＋一鍵復原；適配四平台 Inset Grouped 表單；發布四平台模擬預覽含公眾號 `WebView` 四主題排版與草稿箱直傳）、素材庫（網格＋`expo-image-picker` 上傳）與 Mac 連線設定（Keychain 安全儲存與延遲監測）；（3）更新 `eslint.config.js` 與 `docs/dependencies.md`。設計參考庫 `qiuge-design`（commit `1daa68c`）借鑑 `codex-project-chat-artifact-workspace` 與 `juice-prompt-starters-loading`。驗證：`@qiu-creator/mobile` typecheck 0 errors、ESLint 0 errors、Prettier 通過、`expo export --platform ios` 成功編譯 2,247 模組為 Hermes bytecode。

## QC-226: 修復適配頁封面來源切換（正文圖片／AI 生成／上傳／素材庫）選中態高亮與滑動膠囊

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend, bugfix

**Done:** 2026-12-06。修正 `CoverCard.tsx` 的 `.seg.pd-sources__tabs` 使用 `role="tab"`＋`aria-selected` 卻漏配 `.seg` 選中選擇器的問題：（1）`styles.css` 與 `pages-v2.css` 補上 `[role='tab'][aria-selected='true']` 浮起膠囊底色（`var(--ui-bg-surface)`）、字重 `600`、陰影與細邊框，並補未選中 `:hover` 與 `:focus-visible`；（2）`adapt-v2.css` 統一 `.pd-sources__tabs` 軌道外框與內距；（3）`segment-glide.ts` 納入 `aria-selected` 讓動效模式平滑滑動膠囊；（4）`adapt-publish-layout-v2.spec.ts` 補齊選中背景與字重轉移斷言。設計參考庫 `qiuge-design`（commit `1daa68c`）已查，無新增適用卡片。驗證：Prettier、ESLint、`@qiu-creator/mac` typecheck、`adapt-v2`＋`adapt-publish-layout-v2`（5 tests）一般（load 12.93）與動效（load 11.47）兩條全綠。

## QC-230: 移動端可撤銷裝置配對權杖與一次性 6 碼配對 API

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** backend, mobile, auth

**Done:** 2026-12-06。為 iPhone／iPad 實作獨立於外部 Agent 的可撤銷裝置權杖機制：（1）新增 SQLite 遷移 `0033_paired_devices`（含回滾 SQL），以 SHA-256 雜湊保存 `chd_...` 裝置權杖；（2）於 `scopes.ts` 與 `device-pairing-service.ts` 實作 `Principal.kind === 'device'`，放行日常創作／AI／頁間對話／公眾號草稿箱傳送，嚴格回 403 阻擋權杖管理、備份還原、AI 金鑰／設定、Relay 部署與清空回收站；（3）新增 `/api/v1/devices/pair-code`（5 分鐘單次 6 位碼）、`/api/v1/devices/pair`（常數時間比對＋滑動視窗限流 429）、`GET /api/v1/devices` 與 `DELETE /api/v1/devices/:id`（撤銷即時失效含簽名媒體網址）；（4）同步補齊 `packages/contracts`、`packages/api-client`（`client.devices.*`）與 MCP 排除清單（`MCP_EXCLUDED_AREAS`）。驗證：Prettier、ESLint、4 套件 typecheck、`mac-server` 23/23（`devices` 5/5、`agents` 12/12、`session-changes` 6/6）與 `agent-sdk` `mcp-coverage` 6/6 全綠。

## QC-227: 移動端（iPhone／iPad）擬原生互動本地 HTML 原型

**Priority:** P1 | **Assignee:** qc-prototype | **Tags:** prototype, mobile

**Done:** 2026-12-06。建立完全離線可開的 iPhone／iPad 擬原生互動原型（`docs/design/prototype/html/mobile/index.html`、`mobile.css`、`mobile.js`），支援外框即時切換 **iPhone 16 Pro (393×852)**、**iPad Pro 11" 橫屏雙欄 (1194×834)**、**iPad 豎屏 (834×1194)** 與 **淺色／深色模式**（對齊 `packages/design-tokens` `v2Palettes` 與 Apple HIG 毛玻璃層級）。涵蓋四大完整互動流程：（1）作品庫（Large Title 捲動收合、搜尋、項目篩選、iPad 雙欄 Split View）；（2）作品詳情三階段（創作＋AI 底部抽屜／右側欄串流直接寫入與一鍵撤銷、適配四平台 Inset Grouped 表單、發布模擬預覽＋對齊 QC-224 的公眾號草稿箱 4 階段動態上傳進度）；（3）素材庫與相簿上傳 Action Sheet；（4）Mac Tailscale 連線、離線佇列與 QR 配對卡。設計參考庫 `qiuge-design`（commit `1daa68c`）查閱並借鑑 5 張卡片（`alma-mobile-agent-native-remote-views`、`ios-status-summary-card-hierarchy`、`amark-agent-editor-selection-context`、`captae-download-queue-stage-inspector`、`kubai-999-023-mobile-web`）。驗證：`node --check`、Prettier、Headless Chrome Playwright 全流程 `errors: 0`。

## QC-225: 內建公眾號封面設計規範 Prompt 並接入封面生成與 2.35:1 AI 配圖

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** backend, ai, prompt

**Done:** 2026-12-06。依對話 `23eb3105` 總結的微信公眾號封面實戰規範（`2.35:1` 橫圖＋中央 `1:1` 安全區雙入口構圖、8% 外邊距、核心視覺集中中央 `1:1`、左右自然延伸防穿幫、統一配色與克制留白、禁止文字／浮水印／輔助線），新增內建 Prompt `builtin-wechat-cover`（三語名稱「公眾號封面／公众号封面／WeChat cover」，於「管理 Prompt」可檢視與複製成自訂）；於 `image-tasks.ts` 自動套用至公眾號封面 `AI 生成` 與右側「AI 配圖」`2.35:1 公眾號封面` 比例（保留使用者自訂描述與 `prompt_id` 覆寫並計數 `use_count`）。更新 `ai-prompts.test.ts`、`ai-images.test.ts` 與 `prompts-page`/`audit-fixes` 內建數斷言（6→7）。驗證：Prettier、ESLint、`contracts`／`i18n`／`mac-server`／`mac` typecheck、單元測試全過（`contracts` 31/31、`i18n` 31/31、`mac` 全過、`mac-server` `ai-prompts`＋`ai-images` 27/27）；e2e 因多路平行建置時負載 > 60 暫標 `NOT_VERIFIED`，待負載回落補跑。

## QC-224: 微信草稿上傳改為四階段各自帶動效（移除頂部裝飾管線）

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend

**Done:** 2026-12-06。依使用者回饋將公眾號傳送草稿箱動效由頂部單一裝飾管線改為四個實際階段各自呈現：（1）`WechatLayout.tsx`、`useDraftSend.tsx` 與 `adapt-v2.css` 移除頂部 `.v2-wx-pipe` 裝飾管線與不再使用的欄位；（2）`draft.css` 為 `.dr-steps`／`.dr-step` 補上分階段即時動效：進行中階段呈現微信綠微光邊框＋斜向掃光（`qc-dr-sweep`）、編號圓圈改為旋轉綠環＋呼吸光暈（`qc-dr-spin`／`qc-dr-pulse`）、狀態文字帶脈動綠點（`qc-dr-dot`）、正文圖片進度條改為微信綠流動光帶（`qc-dr-bar`）與逐張上傳行高亮、完成階段打勾彈出（`qc-dr-pop`）、等待階段淡化，並遵守 `prefers-reduced-motion` 與 `data-motion='off'|'lite'`。設計參考庫 `qiuge-design`（commit `1daa68c`）已查，無新增適用卡片。驗證：Prettier、ESLint、`@qiu-creator/mac` typecheck、`publish-v2` 與 `adapt-publish-layout-v2`（4 tests）一般（開始負載 14.12）與動效（開始負載 14.99）兩條全綠。

## QC-223: 發布頁正文居左、移除頂列冗餘阻塞鈕、公眾號草稿箱並排傳輸卡片與單行工具列

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend

**Done:** 2026-12-06。依使用者實機檢視公眾號發布頁回饋完成四項重構：（1）`phone-model.ts`、`preview-prefs.ts`、`PreviewPanel.tsx` 將預覽畫面順序改為「正文」在左、「刷到時」在右，預設「正文」；（2）`WorkFrameV2.tsx` 移除模式列右上角冗餘的 `(!) N 項阻塞` 按鈕，只保留預覽工具列單一發布檢查晶片；（3）`PreviewStage.tsx`、`WechatLayout.tsx`、`useDraftSend.tsx` 與 `adapt-v2.css` 將「傳到草稿箱」移入公眾號發布頁並與手機預覽左右並排（`.pv-stage--split`＋`.v2-wx-card`），加入三節點微信綠流動光束傳輸動效（`.v2-wx-pipe`、`qc-wx-beam`、`qc-wx-pulse`，支援 `prefers-reduced-motion` 與 lite 模式）；（4）`PreviewPanel.tsx` 將原本四行零散文字與排版列收斂為單一工具列（`[正文｜刷到時]`、`+ 跟隨`、`排版`、縮放與檢查晶片），狀態／帳號／操作／頁尾整潔歸位進草稿箱卡片。設計參考庫 `qiuge-design`（commit `1daa68c`）已查，無新增適用卡片。驗證：Prettier、ESLint、`@qiu-creator/mac` typecheck、3 支相關 e2e（`publish-v2`、`adapt-publish-layout-v2`、`work-v2`，共 5 tests）一般與動效兩條全綠（負載 3.69–5.34），並實際截圖驗收。

## QC-222: 修復平台分頁列與右側欄底線錯位及圖標溢出裁切／重複狀態徽章

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend, bugfix

**Done:** 2026-12-06。修復適配／發布頁 `.v2-platbar` 三處視覺缺陷：（1）`adapt-v2.css` 將 `.v2-platbar` 改為 `height: 40px; box-sizing: border-box;` 與右側邊欄頁首（`.side__head` 40px）底邊橫線完全齊平，並支援橫向平滑捲動避免窄窗右側貼邊裁切；（2）`PreviewPanel.tsx` 將平台分頁圖標改為 16px 並移除溢出場外且與右側警告圖標重複的 `.pi__dot` 狀態角標，收緊分頁內距使四個平台分頁留白均衡。設計參考庫 `qiuge-design`（commit `1daa68c`）已查，無新增適用卡片。驗證：Prettier、ESLint、`@qiu-creator/mac` typecheck、`adapt-v2`（4/4）與 `platform-icons`（2/2）一般與動效兩條全綠。

## QC-221: AI 配圖排素材分頁第一位、同步 v2 動效曲線、精簡適配工具列冗餘平台名與 AI 按鈕

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend

**Done:** 2026-12-06。依使用者實機試用兩輪回饋完成四項改進：（1）`EditorPage.tsx` 與 `editor-v2.css` 將「AI 配圖」置於素材分頁分段切換首位並設為預設（「插入素材」入口仍自動切至素材抽屜），同步修正 `.v2-assets-side__body > .panel.drawer` 寬度填滿並消除雙捲軸留白；（2）`v2-motion.ts` 統一右側邊欄開關的面板與主欄動效為同一組 `out` 曲線與 `base` 時長、階段切換改以 `opacity: 0.25`＋`fast` 同步滑入且不再讓平台列閃白，解決慢半拍與先隱藏再調整的體感；（3）`PublishData.tsx` 移除適配欄位工具列中重複的平台圖標與平台名稱（僅顯示欄位名）；（4）`PreviewPanel.tsx` 移除適配工具列冗餘的「AI 智能完善」按鈕（統一由右側 AI 面板 `/提取發布資料` 與 `⌥⌘E` 觸發，生成中保留「停止」）。設計參考庫 `qiuge-design`（commit `1daa68c`）已查，無新增適用卡片。驗證：Prettier、ESLint、`@qiu-creator/mac` typecheck、5 支相關 e2e（`stage-fan-v2`、`adapt-v2`、`motion-v2`、`states-v2`、`mode-early-v2`）一般與動效兩條全綠。

## QC-220: 移除階段下拉快捷鍵提示、為輸出語言與 AI 廠商／模型加上擬真品牌圖標

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** frontend

**Done:** 2026-12-06。依使用者回饋完成兩項視覺美化：（1）`WorkFrameV2.tsx` 與 `work-frame-v2.css` 移除階段下拉選單中多餘的 `⌥⌘1–3` 快捷鍵文字（保留無障礙屬性與鍵盤支援）並收緊選單寬度為 124px；（2）新增 `AiBrandIcon.tsx`（含 Gemini 漸層星標、DeepSeek 藍鯨、Anthropic／Claude 陶紅星芒、OpenAI 六瓣花、Qwen、Kimi、Zhipu GLM、xAI Grok、Doubao、Meta Llama、Mistral、New API 節點圖標，依模型名稱自動辨識真實廠商並涵蓋中轉站模型，以及跟隨原文／简／繁／En 四種輸出語言圖標），全面接入 `AiChoices.tsx` 的語言清單、模型分組頁首、各模型列與輸入框語言模型晶片。設計參考庫 `qiuge-design`（commit `1daa68c`）已查，無新增適用卡片。驗證：Prettier、ESLint、`@qiu-creator/mac` typecheck、`no-hardcoded-chinese` 2/2、3 支相關 e2e（`stage-fan-v2`、`ai-language-model-prompt`、`ai-model-fallback`）一般（4/4）與動效（4/4）全綠。

## QC-219: AI 支援刪除段落（修復 empty rewrite）＋右上角階段切換改為點擊不自動收合下拉選單

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** backend, frontend, bugfix

**Done:** 2026-12-06。依使用者實機回饋完成兩項修正：（1）`services/mac-server/src/conversation/conversation-service.ts` 與 `conversation-prompts.ts` 在非全文目標（`scope !== 'full'`）允許 `rewrite_target` 傳空字串 `""` 以執行刪除，整段刪除自動收攏多餘空行、句內刪除直接拼接，保留寫前快照與一鍵復原（補單元測試 `conversation.test.ts` 16/16 通過）；（2）`WorkFrameV2.tsx` 與 `work-frame-v2.css` 將右上角階段切換改為直向下拉選單（`.v2-stage-sw__menu`），保留懸停展開、滑鼠跟隨垂直滑動高亮與快捷鍵提示，點擊切換階段後保持展開不立即收合（移出、點外或 Esc 收合）。設計參考庫 `qiuge-design`（commit `1daa68c`）已查，無新增適用卡片。驗證：Prettier、ESLint、`mac-server`／`mac` typecheck、`conversation.test.ts` 16/16、4 支相關 e2e（`stage-fan-v2`、`work-v2`、`adapt-v2`、`motion-v2`）一般（7/7）與動效（7/7）全綠。

## QC-218: AI 配圖整合進素材（第 2 位）、選取段落持續底色與對話引用、右上角顯示目前階段與懸停動效

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend

**Done:** 2026-12-06。依使用者實機試用回饋完成三項調整：（1）`work-keys.ts` 與 `WorkFrameV2.tsx` 將「素材」調至右側邊欄第 2 位（`⌃⌘2`），`EditorPage.tsx` 於素材面板頂部以 UI SDK `SegmentedControl` 整合「素材」與「AI 配圖」（原碼工具列「配圖」同步導向素材→AI 配圖），並移除 AI 面板「…」選單的 AI 配圖項目；（2）`EditorPage.tsx` 對選取段落加 `[data-ai-sel]` 持續底色高亮（焦點移入 AI 輸入框不消失），`YejianPanel.tsx` 於輸入框頂部加可關閉的 `.yj-quote` 引用卡，送出後作者氣泡附帶可點定位的 `.yj-u__quote` 段落引用；（3）`WorkFrameV2.tsx` 與 `work-frame-v2.css` 將右上角階段切換收合態改為顯示目前階段（圖示＋創作／適配／發布），展開態加入 `qc-stage-sw-in` 過渡、滑鼠跟隨滑動高亮膠囊（`.v2-stage-sw__hover`）與圖示微抬互動效（支援 `prefers-reduced-motion` 與 `data-motion='off'|'lite'`）。設計參考庫 `qiuge-design`（commit `1daa68c`）已查，無新增適用卡片。驗證：Prettier、ESLint、`i18n`／`mac` typecheck、單元測試（`i18n` 31/31、`no-hardcoded-chinese` 2/2）、5 支相關 e2e（`stage-fan-v2`、`yejian-v2` 含新增 QC-218 選取引用測試、`work-v2`、`adapt-v2`、`settings-ai-motion`）一般與動效兩條全綠。

## QC-217: 右欄改名 AI、階段切換併入右上角主按鈕、側邊欄按鈕移至頂列右上角、右欄底線對齊與舊版服務 404 提示

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend, bugfix

**Done:** 2026-12-05。依使用者實機試用回饋完成五項改動：（1）`packages/i18n/src/catalog/yejian.ts` 三語將「頁間」改為「AI」，新增 `yejian.serviceOutdated`；（2）移除左下角 `<StageFan />`，在 `WorkFrameV2.tsx` 將階段切換合併至模式列右上角主按鈕（`.v2-stage-sw`），保留 hover 自動展開為 UI SDK `SegmentedControl`（創作／適配／發布）、Esc 收合與 ⌥⌘1–3 展開 900ms；（3）於 `ShellV2.tsx` 頂列右端新增 `#v2-top-end`，透過 portal 將右側邊欄開關移至視窗頂列右上角；（4）對齊 `.side__head` 高度為 40px 與主編輯工具列（`.v2-edtb`）底線齊平；（5）於 `conversation-session.ts` 辨識 Fastify 路由 404（`Route ... not found`），改顯示 `yejian.serviceOutdated` 取代誤導的「找不到項目，可能已被刪除」，並補單元測試。設計參考庫 `qiuge-design`（commit `1daa68c`）已查，無新增適用卡片。驗證：Prettier、ESLint、`i18n`／`mac` typecheck、單元測試（`i18n` 31/31、`conversation-session` 7/7、`no-hardcoded-chinese` 2/2）、9 支相關 e2e（`stage-fan-v2`、`title-rename-v2`、`motion-v2`、`yejian-v2`、`yejian-adapt-publish-v2`、`yejian-flows-v2`、`adapt-v2`、`adapt-publish-layout-v2`、`publish-v2`）一般與動效兩條全綠。

## QC-159: e2e 自動版面檢查（多寬度）

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3, test

**Done:** 2026-12-05。v1 共用檢查器、壓力資料與基線（`layout-matrix.spec.ts`）加上 v2 零例外版面矩陣（`layout-matrix-v2.spec.ts`，涵蓋 760／1024／1280／1440／1728 及 1024×768／760×640 × 三語 × 側欄 180／208／320／圖示列 × 全部頁面與三種編輯器）皆已接上；本輪補齊適配與發布階段打開頁間右側邊欄（`L開-adapt-Rai`、`L開-publish-Rai`）之覆蓋，並於最新主線（含 QC-215／QC-216／QC-200）跑完一般（18/18，924s，開跑負載 2.40）與動效（18/18，1334s，開跑負載 6.66）全數 0 違規通過。

## QC-200: 視頻號換上官方圖標

**Priority:** P3 | **Assignee:** qc-bugfix | **Tags:** frontend

**Done:** 2026-12-05。採用 Remix Icon 4.6.0（Apache-2.0 授權）的 `wechat-channels-line.svg`（收進 `packages/platform-icons/src/svg/wechat-channels.svg`，SHA-256 鎖死），更新 `channels.ts` 並移除 `standIn`／`data-stand-in`，補記 `docs/dependencies.md` 來源與授權，並同步本地 HTML 原型（`sync.mjs`）。同步修正 `platform-icons.spec.ts` 對 QC-216 頁間檢查結果卡與無 `data-stand-in` 的斷言。驗證：`platform-icons` typecheck、單元測試 7/7、ESLint／Prettier、`platform-icons` e2e 一般（2/2，4s）與動效（2/2，5s）全綠。

## QC-211: 頁間 e2e

**Priority:** P1 | **Assignee:** qc-test | **Tags:** test

**Done:** 2026-12-05。新增 `e2e/specs/yejian-flows-v2.spec.ts`（10 項測試，列入 `e2e/v1-lane.json` 的 `v2Only`）：覆蓋快回覆不出草擬筆、慢回覆 300ms 出草擬筆與等待停止、停止改寫無殘留與重試寫入、一次寫入留快照標模型與立即顯示／一次復原、等待中編輯衝突（409 候選卡）、等待中切適配／換平台／換作品、SSE 斷線重連補齊、往上捲「回到最新」、減少動態效果靜態範圍線。於含 QC-215／QC-216 之最新主線跑一般（10/10，19s，load 8.67）與動效（10/10，23s，load 8.34）全綠，無產品缺陷。

## QC-216: 適配／發布接上頁間

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend

**Done:** 2026-12-05。適配欄位聚焦即時切換頁間目標與快捷動作（標題→`/縮短標題`、摘要→`/縮短摘要`、標籤→`/補標籤`、封面→`/提取發布資料`），移除欄位旁舊 AI 按鈕（工具列保留 `AI 智能完善` ⌥⌘E）；發布工具列檢查晶片與「N 項阻塞」對文章改開頁間「檢查發布」結果卡（定位、去修改／連接帳號、超字數一鍵縮短、接著討論，即時重算），取代 QC-215 暫放彈出層（貼圖／視頻無頁間維持對話框），並補 `/定位正文` 快捷動作；收尾 QC-209 遺留：回覆中「第 N 段」可點定位原稿段落，以及 `ConversationMessage`／`conversation.stream` 擴充 `error_detail`（自 `ai_jobs.error_detail` 帶出，免 DB migration）並以 `TechnicalDetails` 呈現。驗證：contracts／i18n／mac typecheck、ESLint、MCP 覆蓋 61/61、單元測試（apps/mac 732/732、conversation 15/15）、5 支 e2e 一般（17/17）與動效（17/17）全綠，並排圖見 `docs/evidence/qc216/`。

## QC-215: App 適配／發布改為兩欄新版（中央版面）

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** frontend

**Done:** 2026-12-05。依核准原型 PT-20261205-002 重做適配與發布中央版面：適配為當前平台「發布資料」左標籤表單、欄位工具列與「查看原稿」唯讀參考（左內距 56px 與收合扇形保持 ≥ 8px 間距）；發布中央只留預覽、工具列檢查摘要晶片＋暫放彈出層、阻塞提示置於主按鈕旁、點預覽標題／封面跳回適配欄位；三個階段狀態列皆無平台標記；≥ 960 停靠右側邊欄不重疊。整套 gate 三條 lane（normal／motion／v1）全綠，8px 斷言修正後補跑 `stage-fan-v2` 一般（24s）與動效（40s）全過，並排圖與差異清單見 `docs/evidence/qc215/`。

## QC-209: 頁間右欄（v2 AI 檢查器改為作品對話）

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend

**Done:** 2026-12-05。頁間取代 v2 AI 檢查器：對話串與串流、回到最新、結果卡（定位／復原／差異、舊卡收合）、衝突候選卡、目標晶片、兩個快捷動作與 `/` 指令、語言與模型一顆晶片、空狀態範例、⌘Z 復原；舊能力全搬入；正文寫入接 QC-210 揭示。順修：AI 寫入後復原被舊遠端副本擋住、編輯器每次 render 重訂閱導致選取遺失、確認雲端告知後頁間不更新。gate：單元 1899/0，e2e 每 lane 5 失敗中 4 條修正、1 條高負載，修後針對性全綠（總監採納，未重跑整套）。遺留併入 QC-216。

## QC-212: 本地 HTML 原型：頁間對齊正式軟體並搬進 repo，補齊 v2 主要畫面

**Priority:** P1 | **Assignee:** qc-prototype | **Tags:** prototype

**Done:** 2026-12-05。`docs/design/prototype/html/`（file:// 可開、不連網，token／Icon／字型由 tools/sync.mjs 從程式同步，App 擷取經 e2e fixture）。頁間與 v2 對齊；適配／發布依評估稿重做為兩欄（PT-20261205-002）；作品庫、項目、素材庫、AI 工作台、Prompt、設定三頁、⌘K、空狀態（PT-20261205-003），與 App 只差字形邊緣。使用者核准 002、003。

## QC-210: 頁間正文揭示動效（筆尖與橡皮）

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend

**Done:** 2026-12-05。`RevealLayer`（aria-hidden，CSS Custom Highlight 讓底下已寫入的正文透明，疊層重畫同位置字形，不跳位）；只擦實際改動的詞；同行後文隨筆尖推移或收攏，任何一格空白 ≤ 1 字寬（實測 6／12 px）；跨行、Markdown、刪除、>60 字降級為區塊標記＋差異；減少動態效果與 lite 靜態、測試模式直達。先接現有 v2 改寫，對話待 QC-209。e2e reveal-v2 一般／動效各 3/3，v1 lane 列 v2Only。

## QC-208: 頁間後端：作品對話、串流、改寫工具、MCP

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** backend

**Done:** 2026-12-05。Migration 0032 `work_conversation_messages`（附回滾）；GET／POST／DELETE conversation，停止沿用 job cancel；Anthropic（作品塊 prompt caching）、OpenAI Responses、New API、Gemini 串流，`conversation.stream` SSE、約 400 ms 落庫可補齊；`rewrite_target` 只改本輪目標（正文 acceptAi 快照、平台欄 variants 帶 aiJobId、衝突留候選）；檢查發布走既有規則；歷史 16k 截斷；MCP `work_conversation_get`，送出與清空列排除。順修：跑過 AI 的作品無法永久刪除（ai_jobs.source_revision FK）。gate：typecheck／lint／format／單元 1883/0 通過；e2e 高負載下一般 245/0、v1 176/1、動效 241/4，失敗皆為負載症狀，低負載單跑全過（總監採納）。真實供應商串流 NOT_VERIFIED。

## QC-213: 游標在正文時，雙擊分頁改名失效

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

**Done:** 2026-12-05。根因：點分頁觸發 focusEditor，EditorPage 的 rAF 在下一幀把游標放回正文，搶走剛開的改名欄位焦點，blur 被當成取消（只在有存下 range 時發生）。改為改名欄位持有焦點時不搶。e2e rename-tab-caret 修正前紅、修正後綠；一般 6/6、動效 6/6、v1 4/4（負載 12–30 下全綠，通過不受負載影響，總監採納）。

## QC-207: 「頁間」作品助手原型

**Priority:** P1 | **Assignee:** qc-prototype | **Tags:** prototype

**Done:** 2026-12-05。PT-20261205-001 核准：互動頁加 19 張畫板；兩輪修正（擦寫不留空行、狀態列無平台標籤、目標字數更新、去技術碼；物理筆尖與橡皮，短句 1.07 秒）。使用者定名「頁間」、動效 B。

## QC-206: AI 面板「簡體中文」與模型晶片高度不齊

**Priority:** P3 | **Assignee:** qc-bugfix | **Tags:** frontend

使用者 2026-12-05 截圖：AI 面板底部輸入框上方的輸出語言鈕「簡体中文」和模型鈕「Gemini · 3.5-flash-lite」高度不一致，要對齊（同高、同基線、同圓角）。小改動輕交付。

**Done:** 2026-12-05。根因：v2 的 `.ai2__choices` 沒套共用 `.ai-choices` flex 列，兩個 inline-flex 按鈕落在行內基線上被帶偏；包裝層加 `ai-choices`，沒寫死高度。e2e 斷言兩鈕 height／y 相等（拿掉修正會紅）。一般／動效／v1 各 2/2。子會話約 3 分鐘，派工到合併約 7 分鐘。

## QC-205: 改名時同步正文首個相同的 H1

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** frontend

使用者 2026-12-05 決定「相同時一起改」：改作品標題時，若正文第一個區塊是 H1 且文字和舊標題完全相同，H1 一起改成新標題；不同就不動。適用所有改名入口（頂列雙擊、分頁雙擊、作品庫重新命名），放在共用改名路徑。寫正文照既有規則：帶 base_revision、寫入前快照、歷史可一鍵恢復；編輯器開著且有未存內容時，以編輯器當下內容與版本為準，不能蓋掉使用者剛打的字。優先一個請求同時更新標題與正文（同一 revision）；API 不支援時說明方案，改 API 要同步 MCP 與 docs/architecture.md。針對性驗證；補 e2e（相同→同步、不同→不動、有未存編輯、409）。

**Done:** 2026-12-05。@qiu-creator/domain 新增 renameLeadingHeading（略過 front matter 與空行，只認 ATX `#` 且文字與舊標題完全相同）；WorkSession.rename 對開著的作品改草稿（未存的字一起存、同一 revision、編輯器重載），作品庫等未開作品走同一 PATCH（title＋markdown＋base_revision，讀到的 revision 不同就只改標題、讓 409 照常）。architecture.md 改名一節更新；服務端 PATCH 與 MCP 不變。驗證（針對性）：domain 65、mac 713 單元；e2e 一般 12/12、動效 12/12、v1 10/10；typecheck／eslint／prettier 乾淨（負載 <6.2）。派工 05:09 → 合併 05:29（中途改用新規則並移除證據檔）。

## QC-204: 作品頁頂列標題雙擊原地改名

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** frontend

使用者 2026-12-05 截圖（作品頁頂列「秋哥助手 / 共享盘里的老 Excel 不用重写！…」）：「支持雙擊原地改名」。頂列麵包屑裡的作品標題雙擊變成輸入框，Enter／失焦存、Esc 取消、空白不存；走和分頁雙擊改名（QC-052）同一條改名路徑，帶 base_revision、409 照既有提示處理；長標題輸入框不撐破頂列。先查清楚作品標題與正文第一個 H1 的關係（截圖裡兩者相同），寫在交付說明，不改既有同步規則。互動用 UI SDK；動工前重查設計參考庫。補 e2e（雙擊、Enter、Esc、衝突），v1 lane 依情況列 v2Only。

**Done:** 2026-12-05（中途改為針對性驗證）。頂列標題雙擊變 RenameField（UI SDK Input，全選原標題），Enter／失焦存、Esc 取消、空白不存；走 renameTab 同一路徑帶 base_revision，409 照分頁改名提示並還原；長標題不擠走右側按鈕（1440、1024）；唯讀作品不提供；提示加「雙擊可改名」。作品標題與正文首個 H1 是分開的（標題存 DB／revision，H1 在 Markdown；只有外部資料夾首次索引取 H1），改名不動 H1——是否要同步待使用者決定。驗證：typecheck／lint／format 過；單元 1853/0；e2e title-rename-v2、library-actions、editor-tabs、shell-v2 一般 13/13、動效 13/13、v1 9/9（負載 5–6.5），409 是真衝突、拿掉雙擊兩支新測試都會失敗。派工 04:50 → 交付 05:07 → 合併 05:08。NOT_VERIFIED：深色截圖。

## QC-203: 適配狀態列拿掉各平台摘要

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

使用者 2026-12-05 截圖（適配階段底部狀態列「公众号：全部已填 · 小红书 超出上限 · 抖音 超出上限 · 视频号 超出上限」）：「下面的標籤可以不要，太多信息了。」頂部平台分頁已經帶圖標與完成狀態，狀態列重複。拿掉適配狀態列左側的各平台摘要；狀態列右側（原稿 rN、儲存狀態含重試／對照）不變。發布狀態列只有目前平台一條，維持。DESIGN.md「平台圖標」出現位置與狀態列相關規則跟著改；docs/decisions.md 已記。補 e2e（適配狀態列沒有平台摘要、平台分頁仍有圖標與狀態），既有斷言改掉而非放寬。

**Done:** 2026-12-05（輕量級，第一張）。拿掉適配狀態列整個左側（含目前平台那段，使用者圈的是整行），連帶 adaptNow、其他平台清單、相關樣式與三語系文案；右側原稿 rN＋儲存狀態、發布狀態列、頂部分頁圖標與狀態不動。DESIGN.md 跟著改。e2e adapt-v2、work-v2、platform-icons 舊斷言改成斷言「沒有」，沒放寬。驗證：typecheck／lint／format 過；單元 i18n 31、mac 709；e2e 7 支 spec normal 23／motion 23／v1 11 全過（負載 4.5–8.4）。派工 04:50 → 交付 04:58 → 合併 04:59。待測試專員在 main 補整套 gate。

## QC-202: QC-199 新測試「⌥↑ 之後馬上搜尋」偶發失敗

**Priority:** P2 | **Assignee:** qc-test | **Tags:** test

QC-201 第一次 gate 動效 lane：`prompts-page.spec.ts:245`（QC-199 新增）在攔住重新載入時，預期首列「週報」卻看到「小紅書口吻」；單跑 3 次都過。可能是攔截只擋第一個 GET，頁面還有別的重新整理（變更事件、搜尋觸發的查詢等）讓新順序提早出現。查清原因，讓測試穩定地重現 QC-199 的情境；不放寬斷言、不加重試、不加長逾時；若是產品還有別條路徑搶焦點，一併修。

**Done:** 2026-12-04。產品沒問題，是測試：⌥↑ 後清單會重新載入兩次——頁面自己的 reload，和 prompts.changed 變更事件（去抖 200ms，QC-140）觸發的 reload；舊測試只攔第一個，lane 慢時第二個先回來、新順序提早出現。改成攔住全部、依序放行（先頁面自己的、再變更事件的），斷言更嚴（等到 2 個被攔、伺服器順序在最後核對）。舊測試在慢 lane 5/5 失敗，新測試通過且仍抓得到 QC-199 的 bug。gate（開跑負載 2.39）全綠。證據 docs/evidence/qc202-delivery.md。

## QC-201: 扇形上雙指縮放會捲動正文

**Priority:** P3 | **Assignee:** qc-frontend | **Tags:** frontend

QC-197 測試專員複驗發現：觸控板雙指縮放（帶 ctrlKey 的 wheel）在扇形上會被轉送去捲正文，扇形外不會。StageFan 的 onWheel 開頭略過 ctrlKey，補 e2e（扇形上 ctrlKey wheel 不捲動）。

**Done:** 2026-12-04。StageFan 的 onWheel 遇 ctrlKey 直接 return；stage-fan-v2 的滾輪步驟加 ctrlKey wheel 不捲、隨後一般 wheel 仍捲 200（拿掉修正會失敗）。DESIGN.md 補一句。gate 第二次（開跑負載 6.2）：unit 1853/0；一般 242/0/11、動效 242/0/11、v1 176/0/10；第一次動效 lane QC-199 的新測試失敗一次（→QC-202）。

## QC-197: 階段切換改成正文左下角半透明扇形；分頁只在編輯時顯示

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend, prototype

使用者 2026-12-04：QC-191 把「創作／適配／發布」放在頂列正中「真不是很合適，會影響很多東西」。改為放在正文區左下角，半透明扇形，滑鼠移上去以動效展開、移開收起；要優雅、讓人眼前一亮，UI／UX 都要做到極致。同時：頂列的作品分頁不要一直顯示，只有在編輯作品時才顯示。新互動，先出原型由使用者核准再實作。

**Started:** 2026-12-04。原型 PT-20261204-001 使用者核准變體 A（docs/evidence/qc197/qc197.md、docs/design/prototype/qc197/stage-fan.html）。接在 QC-196 之後。

**Done:** 2026-12-04。原型 PT-20261204-001 變體 A 實作：QC-191 頂列小標籤拿掉；正文左下角四分之一圓扇形（收合 r48、展開 r140 三瓣，意圖延遲、標籤錯開、clip-path 命中、radiogroup「工作階段」、玻璃材質與減少透明度／lite 退路），只在作品頁；讓位：打字時插入點留在扇形上方、toast 讓開、選單壓過、拖檔淡到 35%；非作品頁分頁收成「已開 N 個作品 ⌄」（⌘n、關閉全部），⌘1–9 任何頁可用。測試專員獨立驗收退修 2 項後複驗通過：扇形上滾輪轉送給正文捲動容器（passive）；適配左欄左內距 56px，收合扇形不壓任何一行。新 e2e stage-fan-v2.spec；既有 spec 改走扇形／收合分頁，沒有放寬（window-chrome 非作品頁控制項 4→3、6→4 是規格隱藏）。gate（開跑負載 10.22，測試專員另跑 3.94）全綠：unit 1853/0；一般 241/0、動效 241/0、v1 175/0。毛玻璃 240 格 p95 18.5ms。證據 docs/evidence/qc197/。NOT_VERIFIED：實機滑鼠／觸控板捲動距離（含慣性）、VoiceOver、真實「減少透明度」、輸入法候選窗位置、Retina 前景毛玻璃成本、打包版。後續 QC-201（雙指縮放）。

## QC-199: prompts-page 搜尋高亮 e2e 偶發失敗

**Priority:** P2 | **Assignee:** qc-test | **Tags:** test

從 QC-135 拆出、提高優先級：`e2e/specs/prompts-page.spec.ts:91`「搜尋：命中的字標出來」在一般 lane 偶發失敗（清空搜尋框後列表仍停在篩選結果）。QC-198 六次 gate 失敗三次，其中兩次開跑負載僅 2.9／8.8；單跑 70 次全過（含 3 workers＋CPU 滿載 30 次）。已經在拖慢各任務交付。要做：找出根因（產品的搜尋清空競態，還是測試的觀測時機），修正並補能穩定重現的證據；不放寬斷言、不加重試、不加長逾時。產品 bug 就修產品並寫明。

**Done:** 2026-12-04。產品 bug：PromptsPage 的 ⌥↑／⌥↓ 存好順序、重新載入後，在下一格無條件 focus() 被移動的列，使用者已在搜尋框打字時焦點被搶、按鍵被吃，搜尋停在命中結果。修法：只在焦點已掉到 body 時才還給該列。新 e2e 在測試伺服器攔住重新載入的 GET，穩定重現：修前 10/10 失敗、修後通過。gate（開跑負載 2.73）全綠。證據 docs/evidence/qc199-delivery.md。

## QC-198: 四平台用真實圖標標示

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

使用者 2026-12-04 截圖（適配／發布的平台分頁「小紅書／公眾號／抖音／視頻號」）：「對應平台的真實圖標要做上，這樣才能一眼看出是哪個平台」。要求：平台名稱前加各平台真實品牌圖標（小紅書、微信公眾號、抖音、微信視頻號），出現平台名稱作為辨識的地方一致使用（平台分頁、狀態列、發布檢查、篩選、設定等）；完成度狀態（✓／!）仍要看得出來。使用者追加：「平台的真實圖標要善用啊，我看你都很少用！」——先盤點全 App 所有提到平台的地方（分頁、預覽、發布檢查標題、狀態列、作品卡草稿標記、篩選、同步對話框、設定帳號、匯入任務、歷史紀錄等），凡是用來辨識平台的位置都用真實圖標，並把規則寫進 DESIGN.md。圖標來源要可合法使用並記錄在 docs/dependencies.md；個人工具、不上架，作為辨識用途。接在 QC-195 之後。

**Done:** 2026-12-04。新套件 packages/platform-icons：`<PlatformIcon platform size status? label?>`，Simple Icons 16.39.0（CC0）三個 SVG 收進倉庫、雜湊與 QC-197 原型相同。16 處換上（適配／發布分頁含狀態點、狀態列、發布檢查標題、預覽角標、同步與套用對話框、封面候選、素材篩選與檢視、字數晶片、作品卡草稿標記、草稿設定等），盤點表含「不適用」原因在 docs/evidence/qc198-delivery.md。DESIGN.md 新增「平台圖標」規則（手機模擬畫面內仍不放官方標誌）；dependencies.md 記授權。和 QC-196 在狀態列衝突，rebase 後圖標在左、儲存狀態在右。新單元 7、e2e platform-icons.spec。gate 第 7 次（開跑負載 4.1）：unit 1853/0；一般 241/0/11、動效 241/0/11、v1 175/0/10；前幾次失敗為 prompts-page（→QC-199）、asset-viewer／data-protection 逾時。NOT_VERIFIED：視頻號為暫代圖標（data-stand-in，等使用者給官方圖標，只改 channels.ts）；抖音用 TikTok 字形加抖音配色待使用者看；打包版。

## QC-196: 「已儲存」頂列與狀態列重複

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** frontend

使用者 2026-12-04：作品頁頂列右上角「✓ 已儲存」和底部狀態列「✓ 已儲存 15:27」重複。決定：拿掉頂列那個，只留狀態列（字數旁、帶時間、衝突時附「對照」）。取代 2026-12-02「v2 儲存狀態常駐顯示」中頂列的部分（見 docs/decisions.md）。接在 QC-194 之後。

**Done:** 2026-12-04。頂列「已儲存」拿掉（右側不留空洞、分頁不動）；原本發布的狀態列沒有儲存狀態、失敗／衝突只靠頂列，改為三個階段的狀態列都顯示，適配、發布也接上「重試」「對照」。新 e2e save-state-v2.spec（v2Only，三支，舊程式反向檢查都失敗）；shell-v2、save-chip、ai-save-motion、image-post、states-v2 的頂列斷言改到狀態列，沒有放寬。gate（開跑負載 5.53）：unit 1846/0；一般 239/0/11、動效 239/0/11、v1 173/0/10。證據 docs/evidence/qc196/。NOT_VERIFIED：實際斷線、窄狀態列、打包版。

## QC-194: 側欄收成圖示列時，分隔豎線穿過頂列

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** frontend

**Done:** 2026-12-04。只改 frame-v2.css、只在 rail 生效：把手在頂列高度內畫成頂列底色＋末 1px 頂列底線色，圖示列第一列補同一條底線，頂列從左到右連成一片；展開不變，懸停／拖曳／焦點改經 --v2-handle 變數（數值不變）。新 e2e rail-top-bar-v2.spec（capturePage 讀實際像素，淺深 × rail／展開 × 作品庫／作品頁，列 v2Only，反向檢查會失敗）。gate（開跑負載 14.71）：一般 232/0/11、動效 232/0/11、v1 169/0/10；首跑高負載三個無關逾時，重跑全綠。證據 docs/evidence/qc194/。NOT_VERIFIED：e2e 視窗無紅綠燈、過場中間格、打包版。

## QC-195: 作品卡草稿標記仍會遮住項目標籤

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

**Done:** 2026-12-04。根因：.plabel__group 不能收縮、標籤膠囊不裁切，窄卡片裡「#n」溢出膠囊畫到草稿標記底下；QC-193 的測試只量膠囊自身盒子。修法：group 改 display:contents、標籤 overflow:hidden，收縮順序專案名→系列名，「›」「#n」不縮；草稿標記完整，卡片 ≤184px 且有系列時退成純圖示（tooltip／aria 不變）。新 e2e library-draft-overlap.spec（4 寬度 × 格狀／列表，bounding box 不相交、#n 在膠囊內）。gate（開跑負載 13）：unit 1846/0；一般 235/0/11、動效 235/0/11、v1 173/0/10。證據 docs/evidence/qc195-*。NOT_VERIFIED：打包版。

## QC-191: 創作／適配／發佈切換移到頂部置中、hover 顯示

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend, prototype

**Done:** 2026-12-03。原型 PT-20261203-001 使用者核准後實作：頂列以視窗中心為準的階段小標籤（偏移 0，hover 140/280ms 展開收合、可中斷、減少動態效果直接切換、Tab／←→／Esc、⌥⌘1–3 換階段並展開 900ms），分頁列右界固定、壓縮後捲動、760 寬「＋」收進選單；麵包屑行改為本階段工具＋側邊欄開關＋主按鈕；側邊欄入口只留一套（⌥⌘0 開關、⌃⌘1–6 分頁，對照表在 work-keys.ts）。快捷鍵依實作時修正（使用者確認）。gate（rebase 後）：一般 231/0/11、動效 231/0/11、v1 169/0/10。測試專員獨立驗收：約 20 支既有 spec 無放寬斷言，54 種版面組合偏移 0，tooltip 在 760／1024 不裁切。NOT_VERIFIED：實機滑鼠拖曳視窗、英文 tooltip 長度、實機 ⌥⌘／⌃⌘ 數字鍵是否被系統攔截、打包版。證據 docs/evidence/qc191/。

## QC-193: 作品庫卡片的草稿箱標記擠歪版面

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

**Done:** 2026-12-03。卡片中段固定兩行（狀態／類型／日期單行、日期靠右；項目＋草稿標記，項目先截斷），每張卡都有；標記精簡成「已送草稿」「草稿失敗」「傳送中 n/m」，完整資訊在 tooltip 與 aria-label，已修改未重傳以小圓點示意；標題最小高度改 2.8em 讓一行／兩行標題卡對齊；列表檢視同步。新 e2e library-draft-chip.spec.ts。gate（負載 4.0）：unit 1846/0；一般 230/0/11、動效 230/0/11、v1 169/0/10。證據 docs/evidence/qc193-*。NOT_VERIFIED：Agent 審閱鈕與標記同卡、打包版。

## QC-192: 發布頁「已送到草稿箱」結果卡在小捲動框裡

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

**Done:** 2026-12-03。根因：v1 `.wx-layout`（max-height 45%＋自身捲動＋框線底色）被 v2 右欄的傳送狀態沿用，自動高度下解成約 70px 小窗。adapt-v2.css 讓 `.wx-layout--v2` 取消上限、捲動與框，跟整欄一起捲；按 × 後發布檢查以 transform 滑上補位（v2-motion followGap，減少動態效果直接到位）；DESIGN.md 補規則。新 e2e draft-result-area.spec.ts（假服務；淺／深／窄 × 進度、取消確認、失敗、完成、×、原草稿不在）。gate 第四次（負載 3.6）：unit 1846/0；一般 226/0/11、動效 226/0/11、v1 165/0/10；前兩次紅為負載 17–22 下他 spec 失敗，單獨重跑皆過。證據 docs/evidence/qc192-*。NOT_VERIFIED：打包版。

## QC-190: 側欄底欄與編輯器狀態列底部對齊

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** frontend

**Done:** 2026-12-03。側欄底欄改用 --ui-status-bar 高度（含邊框），與作品框架狀態列同一條線、同高、文字中線一致（原差 17px，rail 差 51px）；rail 改成一列置中。只改 frame-v2.css，無新 token。新 e2e sidebar-foot-v2.spec.ts（淺深色 × 創作／適配／發布／rail，容差 ≤1px，反向驗證會紅）。gate 負載 4.75：unit 1846/0；一般 223/0/11、動效 223/0/11、v1 162/0/10。證據 docs/evidence/qc190/。NOT_VERIFIED：打包版、1440×900 以外尺寸。

## QC-189: 側欄搜尋常駐高亮

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** frontend

**Done:** 2026-12-03。側欄搜尋靜止時無底色、無邊框，與側欄同底；hover／焦點用 bg-hover，面板開啟（側欄或 ⌘K）與按下用 bg-selected，按鈕加 aria-expanded；移除全部 !important，只用既有 v2 token，QC-182 展開起點不變。新 e2e sidebar-search-v2.spec.ts（淺深色＋rail，反向驗證會紅）。gate 負載 2.72：unit 1846/0；一般 222/0/11、動效 222/0/11、v1 161/0/10。證據 docs/evidence/qc189/。NOT_VERIFIED：打包版。

## QC-161: 全軟體 UI／UX 重構

**Priority:** P0 | **Assignee:** qc-frontend（M0）＋ qc-prototype（M1） | **Tags:** M3, prototype, frontend

完成摘要：M0～M7 全部完成。v2 外殼（創作／適配／發布三模式、inspector、量測式自適應工具列、UI SDK、v2 動效）成為預設，設定 › 關於 保留「使用舊版介面」一個版本。M7 六條件：v2-lane known 0、QC-176、QC-177、打包 gate --app 全綠、M0 feature-map 65 列 ✅、gate 翻轉（一般／動效跑 v2，v1 退路跑一般）。2026-12-03 發版安裝 433d757（gate --app 在 9ec6919：unit 1846/0；一般 221/0（232）、動效 221/0（232）、v1 退路 160/0（170）），migration 0031，備份 ~/CreatorHub-backups/20261203T062041Z-pre-9ec6919；發布說明 docs/qc161/release-notes.md。NOT_VERIFIED：動效實際觀感、真實資料上切回 v1、回滾實際執行。後續：QC-178（大作品打字）、下一版移除 v1 程式碼。

**Completed:** 2026-12-03

## QC-181: 搜尋時每打一個字就閃一次（使用者回饋）

**Priority:** P0 | **Assignee:** qc-frontend | **Tags:** M3, frontend

完成摘要：搜尋改為無感刷新——新結果到達前保留上一次結果，不再每打一字閃一次；新增 search-steady.spec。隨 M7 合併（main，2026-12-02）。

**Completed:** 2026-12-02

## QC-177: v2 搜尋比 v1 慢約 100 ms

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** M3, frontend

完成摘要：v2 搜尋與打字不慢於 v1（搜尋 60 vs 61.5 ms；打 40 字 2511 vs 3261 ms）。取捨：創作模式下發布快覽在打字停頓 600 ms 後才更新。隨 M7 合併（main，2026-12-02）。

**Completed:** 2026-12-02

## QC-188: ai-undo-shortcut（⌘Z）間歇失敗

**Priority:** P0 | **Assignee:** qc-bugfix | **Tags:** M7, e2e

完成摘要：根因是產品競態——還原要走服務，第二次 ⌘Z 在第一次還原讀回前到達，看到舊狀態，重複撤同一次潤色。EditorPage 的 ⌘Z／⇧⌘Z 改成把後到的按鍵排在進行中的還原之後，再重新判斷最近的 AI 寫入。新增「⌘Z 連按兩下」spec（v1／v2，修前必敗）。連跑 ×30：修前 main motion 4/100 失敗；修後 main normal、motion 各 360/360；合上 qc161-m7 亦各 360/360。gate：unit 1842/0；e2e normal 249/0（260）、motion 250/0（260）、v2 156/0（186）。

**Completed:** 2026-12-02

## QC-182: v2 動效補齊（使用者回饋）

**Priority:** P0 | **Assignee:** qc-prototype（動效清單與示範）→ qc-frontend（實作） | **Tags:** M3, frontend, prototype

完成摘要：v2 動效照 docs/qc161/motion-v2.md 補齊：只動 transform／opacity（motion-v2.spec 逐格取樣驗證）；側欄收合先淡出文字再移動、展開先到位再淡入，減少動態只淡入淡出；inspector／適配抽屜的離場副本 inert、aria-hidden、不吃指標並會移除；全域搜尋一次只亮一列、⌘K 一律從上方正中出現；換頁內容淡入、頁首不動。錄影（完整、減少動態、規則一 1/4 速）在 docs/evidence/qc182/。gate：unit 1842/0；e2e normal 243/0（254）、motion 244/0（254）、v2 148/0（178）。qc-test 審查無阻擋。未做（各有理由見 evidence）：C8 選中項跨群組滑動、C4 拖到極限提示、E3 列表交錯進場、H4 流程不變；C5 雙擊重設由 QC-187 完成。NOT_VERIFIED：打包版動效、紅綠燈位置（M7 打包 gate 時驗）。

**Completed:** 2026-12-02

## QC-187: v2 頁面焦點、對話框下的側欄把手、雙擊重設

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

完成摘要：App.tsx 新增 goFrom(route)（換頁＋focusPageTitle），所有不經側欄的換頁入口改走它（作品庫、素材庫、AI 工作台、Prompt、匯入、編輯頁、⌘K）；素材檢視與上一頁／下一頁不在範圍。styles.css 的 QC-130 modal／fullscreen 規則加上 .v2-frame__handle。ShellV2 的 ResizableHandle 雙擊回 208px 並存檔，補 aria-valuetext。新增 frame-a11y-v2.spec 三條（修前皆紅）。gate：unit 1842/0；e2e normal 245/0、v2 123/0、motion 246/0；合併 main 後 v2 lane 150/0/29。NOT_VERIFIED：全螢幕下 v2 把手隱藏無 e2e；各入口未逐一讀屏驗證。

**Completed:** 2026-12-02

## QC-186: v2 貼圖／視頻的平台字數膠囊點了沒反應

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

完成摘要：ImagePostEditor、VideoWorkEditor 的 openPreview 在 v2 改成先 askPlatform 再 setMode(adapt)（和 PublishGlance 相同），v1 不變。新增 count-chip-platform.spec，貼圖、視頻在兩種外殼各跑一次，修正前 v2 會失敗。另外修好 overlay-contrast-v2 toast 那一則的競態（第二個作品用專屬內文），連跑 20/20。gate：單元 1842/0；e2e 一般 233/0、v2 111/0、動效 234/0。

**Completed:** 2026-12-02

## QC-180: v2 側欄與頂列合為一體、全域搜尋、拿掉工作區標頭（使用者試用回饋）

**Priority:** P0 | **Assignee:** qc-frontend | **Tags:** M3, frontend

完成摘要：側欄改成從頂到底的一整欄，紅綠燈、開關、‹ › 都在側欄頂列，收成 52 的圖示列時也是一整欄。工作區標頭和選單拿掉：回收站移進「作品」組，設定改用底部按鈕和 ⌘,，外觀放在「設定 › 外觀」。⌘K 和側欄搜尋開啟全域搜尋面板（作品、項目、素材、Prompt、設定、指令），面板沒有遮罩，邊框用 overlay。搜尋框靜止時是填色底，hover 時加深，聚焦時才出現外框。模態對話框的淺色遮罩加深，對比 ≥3:1。附 Codex 對照、搜尋框三種狀態、矩陣圖。gate 全綠（負載 8.8）。

**Completed:** 2026-12-02

## QC-185: v2「新建作品」選單缺鍵盤功能和說明（⌘N）

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** M3, frontend

完成摘要：v1 和 v2 共用 NewTypeItems，包含類型說明、數字標記、底部按鍵說明。⌘N 打開後焦點在第一項，按 1～3 直接建立。附 v1 對 v2 並排圖。

**Completed:** 2026-12-02

## QC-184: v2 浮動層的邊界對比不足（選取工具列 1.26:1）

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

完成摘要：根因是 v2 浮動層的邊框讀 --qc-line，而它被映到 --ui-border-subtle。新增 overlay-v2.css，以 --ui-border-overlay 指向 border-control，套用在選取工具列、問 AI 清單、右鍵選單、下拉選單、工作區選單。對比從修正前的 1.15–1.33 提高到淺色 3.33／3.05、深色 3.27／3.11。toast 和 tooltip 是反相實心底，不需要邊框。新增 overlay-contrast-v2.spec（12 條），selection-toolbar 加上「v2 邊框寬度 > 0」。附 6 張並排圖。known 降到 32。

**Completed:** 2026-12-02

## QC-183: AI 配圖插入正文後，按 ⌘Z 不能撤回

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

完成摘要：規則和 QC-176 相同。AI 配圖插入正文後，焦點在正文時按 ⌘Z 會整批撤回：產生 restore 版本、伺服器端也退回。插入之後如果自己打了字，先撤打的字，再按一次才撤圖。⇧⌘Z 可以放回。改寫和配圖都做過時，依共同的寫入序號從最近一次開始撤。設為封面不接 ⌘Z：封面不在正文裡，接了會在不相干的時候被拿掉；封面照舊用「復原」按鈕，有單元測試保證。v1、v2 都有 e2e。gate：單元 1842/0；e2e 一般 219/0、v2 99/0、動效 220/0。

**Completed:** 2026-12-02

## QC-179: v2 預覽裡的「回原稿編輯」入口沒反應

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

完成摘要：7 個按鈕、3 個動作（goEdit 標題／封面／標籤、editSource、markCut）。v2 的 goEdit 先切到適配；onEditSource 先切到創作，等編輯器上了畫面再設選取並聚焦。另修第二個根因：PublishData 原本聚焦第一個 textarea，結果抓到 Select 的隱藏代理，改成找 textarea.pd-input／.pd-tags__input，並逐 frame 重試直到真的聚焦。新增 preview-edit-entries.spec.ts，修正前 v2 會失敗。known 44→42。gate：單元 1841/0；e2e 一般 217/0、v2 93/0、動效 218/0；合併 main 之後 v2 lane 97/0。

**Completed:** 2026-12-02

## QC-176: AI 寫入正文後，按 ⌘Z 不能復原這次寫入

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

完成摘要：焦點在正文時（視覺或原始碼模式），只要正文還是 AI 寫入後的樣子，⌘Z 就整批撤回這次寫入，效果和結果卡上的「復原」相同：會產生 restore 版本、伺服器端退回、先存檔、409 照舊。AI 寫入後使用者又打了字，⌘Z 先撤自己的輸入，退回到寫入後的樣子再按一次，才撤 AI 寫入。⇧⌘Z 只在剛撤回、之後沒有打字也沒有存檔時，把這次寫入放回來。InlineAi 自己的 ⌘Z 拿掉，統一走同一條路。v1、v2 都有 e2e，修正前都會失敗。gate：單元 1841/0；e2e 一般 216/0、v2 87/0、動效 217/0。NOT_VERIFIED：AI 配圖插入的復原另有流程，這次沒動。

**Completed:** 2026-12-02

## QC-175: v2 作品載入中點「發布」，載入完又被還原成「創作」

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** M3, frontend

完成摘要：不是產品缺陷，是測試輔助程式的問題。新作品還在抓取時，`.tab-pane:not([hidden])` 仍然指向上一件作品，showStage 把「發布」點在上一件作品上。測試改成先等該作品的分頁變成 selected 再切模式，3 支 wechat 在 v2 各跑 4 次，28/28 通過。產品方面，模式列要等作品載入後才出現；載入中的快捷鍵已由 QC-173 處理。另外依總監要求，點作品卡時立即給回饋（v2，c30a4be，隨 M6 第三批合併）。

**Completed:** 2026-12-02

## QC-174: ai-workbench.spec.ts 動效模式下跳轉後偏差 3px

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** M3, test

完成摘要：測試量得太早，產品程式不改。失敗的那一行是 :157，結果欄裡 sticky 工具列離欄頂的距離。.aiw__done 有 qc-item-in 進場動畫（scale 0.98→1），框高約 1900px，縮放中心在正中，scale 0.9968 時頂端就會偏 3px。改成先等 .aiw__done 的 transform 變成 none、opacity 變成 1 再量；容差、斷言、逾時都沒動。v2 用同一頁，也一併涵蓋。動效 24/24、一般 8/8；gate 全綠。

**Completed:** 2026-12-02

## QC-173: v2 剛打開作品就切模式不可靠（快捷鍵被吃、預覽一直隱藏）

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** M3, frontend

完成摘要：作品還在抓取時按 ⌥⌘1–3，會記住並套用到正在打開的作品；useSlot 會跟著 slot 變化，slot 晚出現或被換掉時，預覽會重新掛上。mode-early-v2 新增兩則 e2e，修正前都會失敗：一則由測試伺服器扣住作品的 GET，一則把 slot 拿掉再放回。和 M6 第二批一起合併。

**Completed:** 2026-12-02

## QC-171: 動效模式下兩則提示進場時重疊（image-post.spec.ts:217）

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

完成摘要：提示堆疊是測試問題，產品沒有改。正常負載下間距 17→8px，一路遞減、不重疊；把 CPU 節流 8 倍時，進場那幾個 frame 會短暫重疊，但那時新的提示 opacity 是 0，看不到。測試改成等兩則都 transform none、opacity 1 才量，斷言不動。editor-tabs 的 tab--flash 被洗掉是產品問題，M6 第一批的 a649d84 已經修了；這張卡補上不受時間影響的回歸測試，在修正前的程式會失敗。gate：單元 1832/0；e2e 一般 200/0/10、v2 65/0/29、動效 201/0/9。

**Completed:** 2026-12-02

## QC-172: start-guard 子行程測試在高負載下逾時

**Priority:** P2 | **Assignee:** qc-backend | **Tags:** M3, test

完成摘要：根因是 main.ts 先靜態載入整個伺服器才做檢查，連拒絕啟動都要付完整的載入成本。改成 main.ts 只靜態 import start-guard，通過檢查後才動態 import service-main。拒絕啟動的時間在負載 14.6 下從 1.78 秒降到 0.14 秒，被拒絕時伺服器程式完全不會載入。測試改在同一行程內執行，全部用臨時資料夾，覆蓋不變；子行程測試只留一支端到端，另加一支靜態檢查確認 import 順序。打包後的產物（esbuild 單一檔案）照樣會拒絕。gate 全綠：單元 1832/0；e2e 一般 192/0/10、v2 57/0/29、動效 193/0/9。

**Completed:** 2026-12-02

## QC-170: v2 按 End 後打字，字被插在點擊的位置

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

完成摘要：不是產品問題。macOS 的 End 鍵是「捲到文件尾」，不會移動游標。v1 的段落撐滿整欄，點元素中心時游標本來就落在行尾；v2 的段落只有文字寬，點中心就落在字中間。改成用 Meta+ArrowRight 移到行尾，斷言不動。這支從 known 移除，known 剩 70。另有 7 支 spec 也是點元素中心再按 End，交給測試專員統一修正。

**Completed:** 2026-12-01

## QC-169: editor-v2.spec.ts:66 在動效模式約一半失敗

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

完成摘要：產品的版面跳動，v1、v2 都有。UI SDK Tabs 會讓離開中的分頁面板留在頁面上直到退場動畫結束，兩個 flex:1 的面板各分一半高度，約 150 ms 後新的才變整高。改成離開中的面板脫離版面（position:absolute），疊在原處淡出。e2e 新增逐 frame 量測，確認抽屜高度不跳動；修正前 4/6 失敗，修正後 24/24 通過。

**Completed:** 2026-12-01

## QC-168: 選單的 group-label key 重複（UI SDK 警告）

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

完成摘要：MenuGroupLabel 放在 MenuRadioGroup 裡時，key 取的是外層的 radio group；同一個 radio group 裡有好幾個帶標題的 MenuGroup，key 就撞在一起，加 id 也沒用。改成每個帶標題的區塊各自一個 MenuRadioGroup，共用同一個 value 和處理函式，跨區塊單選的行為不變（公眾號排版主題、素材庫 AI 篩選）。開啟 dev 檢查後，修正前 3 支有 10 則警告，修正後 0。gate：單元 1820/0，e2e 一般 187/0/10、v2 41/0/29，動效 187/1/9（失敗的是既有的 editor-v2:66，另開卡）。

**Completed:** 2026-12-01

## QC-167: 動效模式下 Escape 偶爾收不掉選取工具列

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

完成摘要：根因在產品程式。在工具列裡按 Escape 時，`backToText()` 會把選取放回去，因而觸發 selectionchange，200 ms 後工具列又冒出來；動效模式的退場動畫把中間的空檔壓到約 90 ms，輪詢偶爾錯過。改成選取還原後標成「已用過」，和 run() 的做法相同。新增 v1、v2 各一條 e2e：修正前動效模式 6/6 失敗，修正後動效連跑 40/40、一般模式 24/24；pnpm gate 全綠。

**Completed:** 2026-12-01

## QC-126: e2e 提速（覆蓋不變）

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3

完成摘要：新增 `pnpm gate`，一條指令跑 typecheck、lint、所有單元套件（每個都跑完再合計），以及兩種模式同時跑的 e2e（含 v1／v2 版面矩陣）。只在原始碼有變時才 build，矩陣從 6 拆成 18 支。交付閘門從約 41–46 分鐘降到 14–16 分鐘；連跑五輪，兩種模式每輪的 total 都相同。另有 `pnpm gate --app` 給打包版，v2 測試在打包版明確略過。AGENTS.md「驗證與交付」已更新。偶發：第 2 輪動效模式的 selection-toolbar.spec.ts:167 在負載 13.2 時失敗一次，之後各重跑都通過，先記錄。

**Completed:** 2026-12-01

## QC-162: 小紅書預覽卡標題第三行被裁半

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** M3, frontend

完成摘要：併入 QC-161 M3 修掉。標題改成兩行加省略號，滑鼠移上去顯示完整標題，附前後對照截圖（docs/evidence/qc161-m3/shots/m3-qc162-before-after.png）。

**Completed:** 2026-12-01

## QC-166: publish-data.test.ts 偶發失敗

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** M3, test

完成摘要：根因在產品程式。`JobWatch.check()` 在查詢進行中又被呼叫時，直接回傳那次舊查詢，任務完成的通知因此被吃掉，畫面要等下一次輪詢（3 秒）才更新；所有 AI 功能都共用這段程式。改成查詢途中被呼叫的話，結束後再補查一次。修正前 5 次都失敗，修正後原測試連跑 30 次、8 行程並行 24 次都通過。新增 6 個固定順序的單元測試。單元 1810/0；e2e 一般 142/0/16、動效 143/0/15。

**Completed:** 2026-12-01

## QC-163: 介面文案殘留「NOT_VERIFIED」字樣

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

完成摘要：三種語言共 6 則文案的「NOT_VERIFIED」改成「尚未實測／尚未实测／not yet tested」，發布資料摘要的說明改成「以公眾號實際為準」。新增 i18n 測試：目錄裡只要出現開發標記或內部任務編號就失敗。單元 1805/0；e2e 一般 142/0/16、動效 143/0/15。

**Completed:** 2026-12-01

## QC-164: 重新載入後只恢復部分作品分頁

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

完成摘要：v1、v2 都能重現（快速開三篇後馬上重新載入，一個分頁都沒恢復）。根因是所有分頁變化共用一個 300 毫秒的延遲存檔，重新載入或結束 App 時直接丟掉。改成開啟、關閉、切換、排序都立刻寫檔，標題與編輯模式照舊延遲，資料格式不變。新增單元測試和 tab-restore e2e。單元 1792/0；e2e 一般 142/0/16，動效也是 0 failed。

**Completed:** 2026-12-01

## QC-165: 編輯器同一分頁出現兩個內容區

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

完成摘要：不是真的掛了兩個編輯器。MDXEditor 把內容區的 class 也套在空白文件的佔位元素上（v1、v2 都一樣），沒有重複儲存，也沒有 409。改成只在真正可編輯的元素上掛 class，並加上單元測試和 v1／v2 e2e（修正前失敗）。單元 1775/0；e2e 一般 139/0/16、動效 140/0/15。

**Completed:** 2026-12-01

## QC-155: start-guard 測試在整套跑時逾時

**Priority:** P2 | **Assignee:** qc-backend | **Tags:** M3, backend | **Completed:** 2026-11-30

路徑規則改為同行程內對 `startRefusal`／`comparable` 的單元測試（大小寫、結尾斜線、`..`、建立前後、符號連結含 home 本身、帳號 home 兩方向、標記只認 'launchd'、相鄰名稱放行），子行程只留 4 個端到端例子、每個 it 一個行程（含改大小寫的符號連結）。覆蓋由 6 個 it 增為 10 個；變異測試（拿掉 toLowerCase／realpath／帳號 home 各至少 1 個失敗）。沒有加長逾時、加重試或放寬斷言。子會話：整套 mac-server 連跑 5 次 709／0（負載 2.9→9.6），test 1734／0；未跑 e2e（只改測試檔）。合併後 lint、typecheck、mac-server 709／0。限制：沒在負載 15 下重現。

## QC-151: 「全文」指令的結果另外顯示、可複製，不改寫正文

**Priority:** P3 | **Assignee:** qc-frontend | **Tags:** M3, frontend | **Completed:** 2026-11-29

全文指令結果放在 AI 面板「全文結果」，可複製（Markdown）、重新生成、移除，不寫入正文、不產生版本；選取範圍改寫照舊直接寫入。沿用 `POST /ai/rewrite` 只排候選、不呼叫 accept，不需後端路由、MCP 不變。e2e 不碰真實剪貼簿（文字複製走 `qcE2e.clipboard`）。順修 QC-143 找相似快速 ⌘[ 後「前進」消失（76e2e1b）。參考庫 5fcdcda（kubai-ai-writing-panel 等）。驗證見 QC-150 前端合併組合。證據 `docs/evidence/qc151-fulltext-results.md`、`qc151-shots/`。

## QC-150: 語意模型下載來源：鏡像優先、官方來源備援、跟隨系統代理

**Priority:** P2 | **Assignee:** qc-backend ＋ qc-frontend | **Tags:** M3, backend, frontend | **Completed:** 2026-11-29

後端（已於稍早合併）：hf-mirror.com 優先、huggingface.co 備援，允許主機與逐跳重定向，跟隨 HTTPS_PROXY／scutil 系統代理（PAC、SOCKS 標 unsupported 直連），狀態 API 加 `sources`／`network`；實網實測通過（`qc150-real-download.md`）。前端：同意框與「設定 › 素材搜尋」顯示來源、連線方式、下載中來源，兩個來源都失敗時逐一說明原因並保留重新下載。QC-150 前端＋QC-151 組合（跟上 QC-154 後的 main）：test 1730／0；e2e 一般 125 passed／10 skipped／0 failed，動效 126／9／0（負載約 9–14）。合併後 typecheck、lint、e2e tsc、apps/mac 648／0、i18n 30／0。NOT_VERIFIED：PAC／SOCKS 實機、真實網路下的介面。證據 `docs/evidence/qc150-sources-fe.md`、`qc150-151-combo.md`、`qc150-shots/`。

## QC-154: 公眾號排版主題選單鍵盤套用偶發失敗

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** M3, frontend | **Completed:** 2026-11-29

產品缺陷：選單打開時 UI SDK 已把焦點放到第一項，App 晚一幀才再移焦點，剛按的 ↓ 被拉回、↩ 選到原本那項。修公眾號主題、預覽縮放、作品庫「新建」（舊版可能建成「文章」）、編輯器「插入」四個選單（`ui-sdk-fixes.ts`）。新確定性 e2e `menu-open-keys.spec.ts` 舊版全紅、修正後 40／40。子會話：test 1720／0；e2e 一般 119 passed／10 skipped／0 failed，動效 120／9／0（另一輪一般模式「複製到公眾號 › 全部匯出」在負載 8→18 逾時 1 次，不計）。合併後 typecheck、lint、e2e tsc、apps/mac 638／0。參考庫 5fcdcda。NOT_VERIFIED：打包後 App、實機鍵盤。證據 `docs/evidence/qc154-delivery.md`。

## QC-152: 服務誤啟動防護：沒有指定資料目錄時拒絕開真實資料

**Priority:** P1 | **Assignee:** qc-backend ＋ qc-release | **Tags:** M3, backend | **Completed:** 2026-11-29

新增 `start-guard.ts`：未設 CREATORHUB_HOME，或指向真實 ~/CreatorHub（解析符號連結、忽略大小寫、比對 $HOME 與帳號 home）卻沒有 `CREATORHUB_LAUNCHED_BY=launchd` 時 exit 2、不建立任何檔案。launchd 範本帶標記；installer 升級與手動回滾改為先寫 plist 再換 build，舊 plist 升級時一併更新（與 qc-release 對齊；打包 App 不啟動服務，不需標記）。新增 `scripts/smoke-artifact.ts`（臨時 HOME、port 0），build.ts 註明產物不可直接執行。子會話：test 1720／0；e2e 一般 115 passed／10 skipped／0 failed，動效 116／9／0。合併後 typecheck、lint、e2e tsc 通過，mac-server 705／0、installer 44／0；apps/mac 第一次 637／1（負載約 9，其他會話在跑 e2e，失敗項未記下），之後連兩次 638／0。下次發版生效（目前安裝的 0fdf197 尚無此防護）。

## QC-153: 正式版頂欄按鈕滑鼠點不動、前進／後退結果不一致

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3, frontend | **Completed:** 2026-11-29

根因一：Electron 依 `app-region` 元素在版面樹的先後算拖曳區，`.chrome`（no-drag）排最前，被後面的 `.sb__top`、分頁列、頁首的 drag 蓋掉；改為在拖曳區挖出按鈕位置，浮層打開時頂列暫停拖曳。根因二：分頁列也收到選單「前往 › 後退／前進」指令，當成跳到第 NaN 個分頁而叫出編輯頁並多記一步。另修左上兩處標題與紅綠燈重疊。新 e2e `window-chrome.spec.ts`（舊版紅）。開發版實機真實滑鼠驗證通過。子會話：test 1696／0；e2e 一般 118 passed／10 skipped／0 failed，動效 119／9／0。合併後 typecheck、lint、e2e tsc、apps/mac 638／0。參考庫 5fcdcda。NOT_VERIFIED：打包後 App、全螢幕、雙擊空白頂列、⌘[ ⌘]／手勢／側鍵實機。偶發 `wechat-layout` 鍵盤套用（基底也有）記入 QC-135。證據 `docs/evidence/qc153-delivery.md`。

## QC-143: 素材庫搜尋升級（二）：本機語意搜尋與找相似

**Priority:** P2 | **Assignee:** qc-backend ＋ qc-frontend | **Tags:** M3, backend, frontend

**Completed:** 2026-11-29（後端 212bf35、c8802b2、83822ab、5bb2de2；前端 50bfbb3、d8a55f8；merge 500102f）

依 PT-20261129-005。後端：遷移 0030，SigLIP 2 B/16-256 int8（Apache-2.0，約 413 MB）＋ onnxruntime-node 1.31.1（打包只留 darwin-arm64），向量 BLOB 同庫、記憶體點積；影片 10%／50%／90% 三格；編碼器延遲載入、閒置 5 分鐘釋放；門檻下限 0.08＋與最高分差 ≤0.04；模型下載 Range 續傳＋sha256、自動重試、驗證時刪掉所有不符的檔案；用電池時降速；MCP `asset_find_similar`。真模型實測（29 張測試圖，無使用者資料）：top-3 簡中／繁中 100%、英文 94%；圖片 p50 45–50 ms、文字查詢 12–14 ms。前端：「語意相近」組（相似度、顯示全部、符合 0 個時上移）、找相似（右鍵／檢視器／⌘⇧S，參考圖標記、回到原結果、連續找相似並接前進／後退）、模型邀請卡與同意框（資料全取自 API、同意前不發請求）、下載進度／暫停／續傳／失敗重新下載、索引彈出層「語意」層與降速提示、新設定分類「素材搜尋」。與原型差異：電源開關改為固定說明、圖中文字辨識開關記 QC-149、索引暫停沒做（後端無 API）、不顯示剩餘時間。測試：前端 test 1695／0；e2e 一般 115 passed／10 skipped／0 failed，動效 116／9／0；合併後 typecheck、lint、apps/mac 638／0。NOT_VERIFIED：真實網路下載、真機電池降速、真實照片準確度、三語截圖。待使用者決定：模型下載來源（鏡像／代理）。證據 `docs/evidence/qc143-semantic-search-fe.md`、`qc143-shots/`、`qc143-real-model-eval.md`、`qc143-semantic-search-benchmark.md`。

## QC-141: App 頂欄重新設計並加入前進／後退

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** M3, prototype, frontend

**Completed:** 2026-11-29（83e124d，merge aeca605）

依 PT-20261129-004（使用者照推薦核准）。`hiddenInset`、紅綠燈 (16,16)，拿掉獨立標題列與側欄品牌列；側欄收合、‹、› 固定在 x=84（全螢幕 x=12）；側欄頂部、作品分頁列、右側邊欄分頁列與各頁頁首統一 44px 頂列，空白處可拖曳、分頁仍可拖曳排序；服務狀態移到側欄底部；移除作品頁標題左邊的 ‹ 返回。前進／後退：每視窗一條歷史（最多 50 筆、不寫磁碟）、⌘[ ⌘]（capture 階段，Lexical 與原始碼模式有效）、滑鼠側鍵、選單列「前往」、右鍵或長按歷史清單（10 筆）；記頁面、作品、素材檢視，不記篩選排序搜尋與右側邊欄；已關閉分頁放回原位、回收站作品說明頁、永久刪除略過、捲動位置恢復。新增 z-index `chrome: 13`。刪除 `sidebar-logo-toggle.spec.ts`（QC-063 行為已被取代，檢查移到 `window-chrome.spec.ts`）。子會話：test 1679／0；e2e 一般 111 passed／10 skipped／0 failed，動效 112／9／0。合併後 typecheck、lint、apps/mac 630／0，prompts-page／window-chrome／selection-toolbar／asset-search／image-copy e2e 18／18。NOT_VERIFIED：紅綠燈實際外觀、雙擊頂列空白放大／縮到 Dock（交給 macOS 原生拖曳區，需使用者試）、實體滑鼠側鍵、非作品庫頁的捲動恢復、三語版面截圖。證據 `docs/evidence/qc141-titlebar-fe.md`、`qc141-shots/`。

## QC-144: Prompt 頁編輯內容較多時被遮擋且無法捲動；兩個框合併為一個

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

**Completed:** 2026-11-29（6784e43、證據 bc54dc8，merge 7438a2f）

根因：左右兩欄放在會換行的 flex 列，欄高跟著內容長、超出視窗被裁掉。改為兩欄各自捲動，內容框長到可視高度後框內捲動，框底「告訴 AI…」＋「生成」固定可見。合併為單一「內容」框：空內容依描述寫完整指令、有內容依指示修改，AI 由 App 帶 base_revision 直接寫入（409 不覆蓋），框底「AI 已改寫 · 撤銷」，「歷史」用既有 AI 任務紀錄提供「恢復改寫前」；拿掉描述框、「有候選未保留」與候選對照。內建指令唯讀。未改服務／API／MCP。子會話：test 1671／0；e2e 一般 110 passed／10 skipped／0 failed，動效 111／9／0；合併後 typecheck、lint、apps/mac 617／0。限制：手動修改不在歷史裡（完整版本歷史記為 QC-148）。NOT_VERIFIED：實機中文輸入法、真實 AI。證據 `docs/evidence/qc144-delivery.md`、`qc144-shots/`。

## QC-142: 素材庫搜尋升級（一）：中繼資料、全文索引、圖中文字

**Priority:** P1 | **Assignee:** qc-backend ＋ qc-frontend | **Tags:** M3, backend, frontend

**Completed:** 2026-11-29（後端 a4f6c19、3488a87，前端 3340ddc，merge aeacfab）

依 PT-20261129-005（使用者照推薦核准）。後端：遷移 0029 assets_fts（trigram＋search_fold＋拼音）、背景索引器、Swift `qc-ocr`（Vision 本機 OCR）、EXIF 只取拍攝時間與相機（GPS 不讀）、命中原因 `matches`、篩選（引用、時間、AI 模型／用途／平台、有圖中文字／備註／標籤）、facets、單張重新辨識；5,000 素材最慢 p95 45.1 ms。前端：一個搜尋框（⌘F）、「符合」依相關度或最新、兩排加顯示全部、每張卡一行命中原因與高亮、篩選膠囊與數量、沒有結果時清除篩選或在回收站找、索引狀態彈出層與重建、素材資訊欄（⌘I；標籤備註可編輯、圖中文字可複製與重新辨識、EXIF、複製提示詞）。子會話：test 1651／0；e2e 一般 106 passed／10 skipped／0 failed，動效 107／9／0。合併時與 QC-145 在 AssetViewer.tsx 的 import 衝突，已解；合併後 typecheck、lint、apps/mac 612／0、asset-search／image-copy／ai-images-library e2e 5／5。未做：自訂時間範圍、「用這個提示詞再生成…」、右鍵「素材資訊」。NOT_VERIFIED：真實 Vision OCR、超大素材庫的打字回應速度。發版注意：建置機需 Xcode／CLT（`xcrun swiftc`），`bin/qc-ocr` 需在安裝位置可執行。證據 `docs/evidence/qc142-asset-search-fe.md`、`qc142-shots/`、`qc142-asset-search-benchmark.md`。

## QC-145: 圖片在任何地方都能複製到剪貼簿

**Priority:** P0 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

**Completed:** 2026-11-29（1f83b4b、證據 1c2f054，merge 3631cf6）

共用複製動作（主程序 `copy-image.ts`）：素材讀原檔、服務 URL 只收本機、畫面自繪圖交像素；WebP／GIF／HEIC／AVIF 以 macOS `sips` 轉 PNG，原檔只讀；QC-136「複製圖 n」改走同一動作（順修 WebP 讀不到）。全域圖層讓任何 `<img>` 支援右鍵「複製圖片 ⌘C」、⌘C 與選單列「拷貝」，檢視器與大圖預覽有工具列按鈕；輸入框、選取文字、編輯器打字時不攔 ⌘C，編輯器只在選中單張圖時複製圖片；圖片上小氣泡回饋，不用 toast（DESIGN.md「複製圖片」）。限制：動圖只取第一幀；長邊上限 8192、64 MB 上限；作品庫卡片封面與文章頂部封面條只能複製 512 px 縮圖（另記 QC-147）；`<video>` 畫面不可複製。子會話：test 1659／0；e2e 一般 108 passed／10 skipped／0 failed，動效 109／9／0；合併後 typecheck、lint、apps/mac 607／0。NOT_VERIFIED：真實系統剪貼簿貼到微信／公眾號後台／Figma、打包後 App、實機 ⌘C。證據 `docs/evidence/qc145-delivery.md`、`qc145-shots/`。

## QC-140: 選取浮動工具條看不清、點 Prompt 後跑位被遮擋、自訂 Prompt 沒同步

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3, frontend

**Completed:** 2026-11-29（9764f3b、證據 5428bfd，merge bd5d0ff）

工具條改反色（ink 底、bg 字，只用既有 token）；「語氣」與 Prompt 清單改 UI SDK Popover，工具條不再跑位，清單朝遠離選取處展開、不夠就翻面並限高捲動；App 監聽 `prompts.changed`，新增／修改／刪除 prompt 即時更新（含其他視窗與 Agent）；「全文」指令原本無處可執行（缺陷），右側 AI 面板列出並可改寫整篇；內建指令名稱跟介面語言；滑鼠換頁後標題不再出現焦點框（鍵盤照常）。新 e2e：selection-toolbar 6 條、page-focus 1 條（舊版皆紅）。子會話：test 1610／0；e2e 一般 101 passed／10 skipped／0 failed，動效 102／9／0。合併後 typecheck、lint、apps/mac 592／0；與 QC-138、QC-142 自動合併的 DESIGN.md、styles.css 未另跑全套 e2e（由 QC-145 在新 main 上的全套涵蓋）。待使用者決定：「全文」指令會改寫整篇正文（摘要類會把文章換成摘要）。範圍外發現記為 QC-146。證據 `docs/evidence/qc140-delivery.md`、`qc140-shots/`。

## QC-138: 「發布編輯」改版為「發布資料」面板（標題、摘要、標籤、封面＋AI 提取）

**Priority:** P1 | **Assignee:** qc-backend ＋ qc-frontend | **Tags:** M3, prototype, frontend, backend

**Completed:** 2026-11-29（後端 6359afc、7d9702d，前端 29506f1，merge f616a57）

依 PT-20261129-003（使用者照推薦核准）。分頁改名「發布資料」，拿掉手機外框：四張卡（標題：跟隨原稿／自訂、三條候選、更口語／帶數字／提問式／換一批；摘要／描述：不跟隨原稿，小紅書不顯示；標籤：AI 建議與項目常用；封面：UI SDK ImageCropper 裁切框，公眾號另有 1:1，來源正文圖片／AI 生成／上傳／素材庫）＋小「刷到時」縮圖；平台完成度（缺項琥珀點、完成 ✓、超限紅）；「AI 從正文提取」（⌥⌘E）逐欄直接填入、單欄與整次撤銷、不覆蓋手改、部分失敗就地重試；「套用到其他平台」依限制調整、各平台 409 分開處理。後端：遷移 0028（summary_override、field_marks、ai_job_id）、`/ai/extract`、revert、apply、裁切框、MCP `variant_revert`／`variants_apply`（提取不開放 MCP）。舊手機發表頁移除。順修 UI SDK Radio 分段控制選中狀態不可見。測試：單元 1619／0；e2e 一般 98 passed／10 skipped／0 failed，動效 99／9／0；合併後 typecheck、lint、全套單元 1633／0。未做：封面 AI 分頁內的回收站項目、逐字填入動效。NOT_VERIFIED：真實 AI 提取、離線、套用時單一平台 409 的重試畫面、摘要／描述上限、「裁到邊緣」提示準確度。證據 `docs/evidence/qc138-publish-data-fe.md`、`docs/evidence/qc138-shots/`。

## QC-139: AI 生成的圖片一律自動存進素材庫

**Priority:** P1 | **Assignee:** qc-backend ＋ qc-frontend | **Tags:** M3, backend, frontend

**Completed:** 2026-11-29（後端 8dd339a，前端 6de5ea3，merge 2194099）

根因：QC-070 的候選只在暫存快取（24 小時），要按「保留」才入庫，切頁後清單也不再顯示。修正：job 完成時每張圖寫進素材庫（磁碟檔案，內容雜湊去重），帶 provider、模型、提示詞、作品、平台、用途、比例、生成時間（遷移 0027 `asset_ai_sources`）；「保留」只做插入或設封面，不再建第二份；「捨棄」改移到回收站可還原；升級時補進未過期候選（冪等）。前端：AI 圖片面板顯示已存進素材庫、「這件作品生成過的圖」，選封面可回看生成過的封面（平台、比例篩選），素材庫 AI 標記、「AI 生成」篩選與來源資訊卡；三語。MCP 同步。測試：單元 1609／0；e2e 一般 94 passed／10 skipped／0 failed，動效 95／9／0；合併後 typecheck、lint、apps/mac 583／0。NOT_VERIFIED：真實圖片模型、數百張 AI 圖的版面與速度（目前最多讀 100 張、無分頁）。證據 `docs/evidence/qc139-ai-images-library-fe.md`、`docs/evidence/qc139-shots/`。

## QC-137: 公眾號草稿箱直傳（經使用者自己的 Cloudflare 轉送）

**Priority:** P2 | **Assignee:** qc-backend ＋ qc-frontend | **Tags:** M3, backend, frontend

**Completed:** 2026-11-29（後端 b4d6438，前端 4f64611，merge 938291b）

依 PT-20261129-002（使用者核准）。路線 Mac → 使用者 Cloudflare 上本專案自己的轉送 Worker（repo 內，只開測試、傳圖、傳封面、建立／更新草稿；不回傳原始權杖、CORS 不開放）→ 微信。Keychain 只存 Cloudflare API Token 與 Worker 網址＋RELAY_TOKEN；AppSecret 只寫成 Worker secret，Mac 不落地。App 內五步連接與部署、重新部署（版本落後提示）、更換 AppSecret／權杖、解除連接；傳送為長任務（排版、壓縮與上傳圖片、封面、建立或更新草稿，可取消、部分失敗可重試或略過），公式與圖表由 App 先畫 PNG 交給服務；傳送紀錄與錯誤碼對應。傳送、部署、帳號不開放 MCP。遷移 0026。測試：單元 1592／0；e2e 一般 93 passed／10 skipped／0 failed，動效 94／9／0（只用假 Cloudflare 與假微信）。NOT_VERIFIED：真實部署、真實建草稿與更新、Cloudflare 出口 IP 與白名單、錯誤碼說明是否涵蓋真實情況、系統通知外觀。帳號卡「已傳 N 次」未顯示（服務端無計數）。證據 `docs/evidence/qc137-wechat-draft-fe.md`、`docs/evidence/qc137-shots/`。

## QC-136: 公眾號排版主題與一鍵複製到後台

**Priority:** P2 | **Assignee:** qc-backend ＋ qc-frontend | **Tags:** M3, prototype, frontend

**Completed:** 2026-11-29

依 PT-20261129-001（使用者照推薦核准）。後端 33e5205：wechat_mp 平台版本加 `layout_theme`（sujian／qingdan／liubai／moxian），伺服器回 `layout_theme_effective`，使用者在 App 選的主題成為新作品預設（Agent 改的不影響），遷移 0025 可逆，MCP `variant_update` 涵蓋。前端 afb7f5b／aa4c3d0：`@qiu-creator/platform-preview/wechat` 純函式轉換器（全內聯樣式、`span leaf`、全形標點、design-tokens 色，規則有單元測試），公眾號正文預覽即貼上結果，「複製到公眾號」（首次說明、原位已複製、失敗另存 HTML），待上傳圖片清單（逐張複製、全部匯出，公式 MathJax、圖表 Mermaid 轉 PNG），剪貼簿夾帶圖片為實驗開關，各種狀態；QC-086 併入。新依賴 lowlight、mathjax-full、mermaid 11、micromark/mdast math，已記錄。測試：單元 1548 passed／0 failed；e2e 一般 89 passed／10 skipped／0 failed，動效 90／9／0；合併後 typecheck、lint、受影響測試通過。貼進真實公眾號後台、複製圖能否直接貼上、20,000 字上限 NOT_VERIFIED，待使用者親測。AI 加工第二批。證據 `docs/evidence/qc136-wechat-layout-fe.md`、`docs/evidence/qc136-shots/`。

## QC-134: 關閉對話框與浮層時畫面閃兩下

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend

**Completed:** 2026-11-29（ca15af2，merge 30375c2）

根因：`useExitFade` 的退場副本保留原 class，插入時 CSS 進場動畫（`qc-fade-in`、`qc-dialog-in`、`qc-pop-in`）重播，浮層先消失一幀再淡入、縮放後才淡出；減少動態效果同樣受影響；側欄副本也一樣。修正：`stillPicture()` 用行內 `animation:none !important` 凍結副本。順帶修好：確認框 Esc 被頁面層再用一次，選取清空後卡片上移 52 px（作品庫、回收站、素材庫）；側欄收合冒橫向捲軸（`.shell overflow:clip`）；⌘W 在對話框上關掉整個視窗（改成只關最上層）；HoverCard 與工具提示改為淡出。新增逐幀 e2e `overlay-close-flicker.spec.ts`（28 種關法 × 一般／減少動態），在 e45eea9 上失敗、修後通過；DESIGN.md 加「關閉浮層」。參考庫 c8e0f02：animation-easing、stable-sidebar-toggle，並註明缺口。子會話：test 1503/0；e2e 一般 86/0/10、動效 87/0/9。合併後 lint、typecheck、e2e tsc 通過，apps/mac 561/561。NOT_VERIFIED：Lite 模式、真實全螢幕 Space 切換。

## QC-133: 發版前檢查（6ddd319）

**Priority:** P1 | **Assignee:** qc-frontend（代 qc-test，額度已滿） | **Tags:** test, release

**Completed:** 2026-11-29（證據 d7d6ca6 merge e45eea9；升級證據 9ebd12a merge 2216ad3）

GO。typecheck、lint 通過，test 1501/0/1501；e2e 一般 85/0/10；動效第 1 次負載 38.9 不計、第 2 次 1 failed（`image-post.spec.ts:217` 動畫中量位置，現版 20 次失敗 1 次、cbc1737 20/20，屬測試時序）、第 3 次 86/0/9。dev 抽查 7 項通過、22 張截圖。發版：本機 c3cceee → e45eea9，備份 `20261129T005600681Z-manual`，schema 仍 0024（無新遷移），/health commit e45eea9，err.log 0 位元組。測試債：`image-post.spec.ts:217` 要等動畫結束；`library-actions.spec.ts:55` 截圖步驟仍用 QC-124 前的選單 class。

## QC-129: 單件刪除不再跳確認框

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

**Completed:** 2026-11-28（a662808＋證據 724e11d，merge 326c532）

單件託管作品（右鍵、批量列、⌘⌫）直接進回收站，給 8 秒「復原」提示，連續刪除各有一個提示；多件刪除、單件外部作品且原檔還在（可勾選移到 macOS 垃圾桶）仍先確認，焦點改在「取消」；原檔已不見的外部作品直接刪。永久刪除、清空回收站不變；只改作品，素材／指令／項目／分組未動。選單文字：直接刪寫「刪除」，會問的寫「刪除…」。DESIGN.md 補規則。參考庫 c8e0f02：overlay-selection、toast-vs-notification、card-deletion、risk-confirmation-button-semantics。子會話：test 1501/0；e2e 一般 85/0/10、動效 86/0/9。合併後 lint、typecheck、e2e tsc、format:check 通過，apps/mac 559/559。NOT_VERIFIED：打包版、原檔不見的外部作品無 e2e。

## QC-128: 統一工具提示（取代原生 title）

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** frontend

**Completed:** 2026-11-28（c00974c，merge ebc4e79）

新增共用 `Tip.tsx`（UI SDK Tooltip，同側共用 controller）：懸停 500 ms、鍵盤聚焦立即出、同組接續即出、離開 150 ms 關；作為 description，按鈕保留各自 `aria-label`。取代收合側欄圖示提示、`SidebarProjects` 五顆按鈕、編輯側欄按鈕，移除 CSS `::after` 與 `useRailTip`。側欄服務狀態改成 UI SDK HoverCard（含按鈕，具名 group）。時間值進 design-tokens `tooltip`，DESIGN.md 加「工具提示」。參考庫 c8e0f02：hover-timing、hover-shortcut-teaching、overlay-selection。截斷全文仍用原生 title；其餘約數十處按鈕說明可日後換 `Tip`。子會話：e2e 一般 85/0/10、動效 86/0/9（第一次動效負載 35 不計）。合併後 lint、typecheck、e2e tsc 通過，apps/mac 556/556，design-tokens 6/6。

## QC-124: 介面互動行為全面換成 UI SDK

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend

**Completed:** 2026-11-28（qc124-ui-sdk 到 b178d4d，merge 885f39a）

`@ui-sdk/core`＋`@ui-sdk/react` 0.1.0-beta.19 釘死，取代 dnd-kit。對話框、大圖、選單、popover、listbox、拖放改用 UI SDK behaviors／primitives，開在 top layer；toast 堆疊改成常駐層，modal 打開時仍在最上面、可點。合併 QC-130 層級表，`drag.tsx` 改讀 `--qc-z-menu`；DESIGN.md「層級」補 top layer 規則（toast 也在較晚打開的右鍵選單之上，與原表不同，接受）。刻意保留：歷史面板行內確認、編輯分頁列、作品庫卡片 ⌘／⇧ 選取、原生開關與 radio（見 `docs/evidence/qc124-ui-sdk.md`）。子會話：apps/mac 556/556；e2e 一般 85/0/10、動效 86/0/9；overlay-layers 兩種模式 3/3。合併後 install、lint、typecheck、e2e tsc 通過，apps/mac 556/556，design-tokens 6/6，platform-preview 27/27。回滾點：tag `pre-ui-sdk`。

## QC-130: 側欄拖曳把手的藍線浮在對話框上面

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** frontend

**Completed:** 2026-11-28（5a4c305＋證據 8b484ca，merge d88bd6b）

原因：`.sb__handle` z-index 20 高過遮罩 10。對話框、大圖、全螢幕打開時側欄與編輯側欄把手都不可見、不可 hover、不可聚焦；全部 z-index 收進 `packages/design-tokens` 一張層級表並寫進 DESIGN.md，toast 仍在對話框上。新增 `layers.test.ts` 與 `overlay-layers.spec.ts`（舊版 3/3 失敗）。子會話：test 1485/0；一般 e2e 84/0/10；動效第三次 85/0/9（前兩次各 1 條不同的舊不穩定測試，基底也重現）。合併後 lint、typecheck、e2e tsc 通過，apps/mac 546/546。NOT_VERIFIED：打包版、實機全螢幕。

## QC-123: AI 直接寫入正文（保留快照、可復原）

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** backend, frontend

**Completed:** 2026-11-28（865a521，merge 6f0e330）

App 內 AI 改寫（選取工具列、AI 面板、預覽「縮寫」、prompt）完成即直接寫入，畫面留行內 diff 加「復原」（⌘Z）與「完成」，面板列出改動；寫入被擋時才退回候選。視頻描述建議直接寫入加復原提示。服務端拿掉每個權杖的 allow_direct_body_edit，write 權限即可直接改正文（欄位保留、無遷移）；MCP `work_update_body`／`work_restore_revision` 對 write 權杖開放，`work_propose_edit` 留給只能提案的權杖與既有提案；說明改為直接寫。權杖設定四項權限統一成開關並標明立即生效（QC-125 I）。快照、Agent 標示、409 照舊。合併後 lint、typecheck、e2e tsc 通過；apps/mac 542、agent-sdk 57、contracts 26、i18n 30 全過；mac-server 611/612，`build-artifact` 在負載 56 時失敗、單獨重跑通過。

## QC-127: 體檢修正（匯入失敗、孤字、按下回饋、空狀態）

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

**Completed:** 2026-11-28（074d6ca）

匯入任務載入失敗只替換列表區、頁籤數字未知顯示「—」、側欄徽章與頁面同一份清單；不能重試的錯誤碼改給「編輯網址」或只能移除；標題 `balance`／卡片 `pretty`；`.btn` 按下回饋（`instant`）；AI 工作台拿掉停用按鈕、Prompt 頁預設選中指令。取捨照子會話推薦（`http_error` 保留重試等）。子會話 test 1481/0、e2e 一般 81/0/10、motion 82/0/9。合併後 lint、typecheck、e2e tsc 通過；apps/mac 541 中 1 條在負載 31 時逾時，單獨重跑 8/8 通過。

## QC-125: 照 vibedesign 999 系列體檢現有介面

**Priority:** P2 | **Assignee:** qc-prototype | **Tags:** prototype

**Completed:** 2026-11-28（edef662）

25 張 `kubai-999-*`（全為 concept）逐張對照 Mac 端，附 33 張截圖。無 P1；建議 4 個 P2（刪除確認與復原重複、子選單缺斜移安全區、tooltip 全用原生 title、匯入載入失敗時錯誤與空狀態並存）與 5 個 P3（中文標題孤字、按鈕無按下回饋、被擋匯入仍給重試、空狀態放停用按鈕、權杖設定勾選與開關混用）。子選單安全區由 QC-124 的 UI SDK 內建處理。報告 `docs/evidence/qc125-vibedesign-audit.md`。

## QC-122: 各頁頁首固定，不跟著內容捲動

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** frontend

**Completed:** 2026-11-28（b0b4014）

各頁頁首固定、只有內容區捲動，捲到頁首下方時加細分隔線；項目頁分組 sticky 停在頁首下方。DESIGN.md 寫成全域規則。子會話：lint、typecheck、單元與兩種全套 e2e 0 failed。與 QC-121 合併後 lint、typecheck、e2e tsc 通過，apps/mac 538/0；合併後的全套 e2e 留給發版前檢查。

## QC-121: 分組 ⋯ 按鈕移到名稱旁邊

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

**Completed:** 2026-11-28（c9be895）

⋯ 緊跟在名稱、數量、系列、Agent 標示後面（1440 寬時由相距約 1008px 改為 4px），網格與列表一致；常駐淡色，hover／focus／選單打開加深；拖曳提示仍靠右。順修同源：⋯ 淡色與改名欄字級原本被共用樣式蓋掉。test 1477/0，e2e 兩種模式 0 failed。

## QC-120: 發版前檢查（QC-117／118／119）

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3

**Completed:** 2026-11-28（346c554；發版 c3cceee）

在 3d41893 上驗收：閘門全過，單元 1477/0/1477，e2e 一般 72/0/10/82、motion 73/0/9/82，三項抽查有截圖，結論可發版。qc-release 升級本機 23ff9fa → c3cceee，無遷移（schema 0024），備份 `20261128T132201374Z-manual`，打包冒煙通過，資料筆數與雜湊一致。總監核對 /health commit c3cceee、err.log 0 位元組。證據 `docs/evidence/qc120-prerelease.md`、`docs/evidence/qc033-install.md`。

## QC-119: Agent 只寫入、沒回報時不標「沒有回報」

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** backend

**Completed:** 2026-11-28（865fd06）

依決策 2026-11-28：只靠操作推導的狀態，最後一次操作後顯示工作中 60 秒，之後回閒置，不再轉「可能已停止」；「可能已停止」只用在 Agent 自己回報 working 而 TTL 過了、之後沒有新操作的情況，10 分鐘回閒置。`agent_status_report` 描述與 MCP 伺服器說明提醒 Agent 做完回報 done。App 端 `agent-live.ts` 同步。DESIGN.md、architecture.md、contracts 註解已更新。合併後 lint、typecheck、e2e tsc 通過；apps/mac 537/0、mac-server 610/0、agent-sdk 57/0；子會話全套 e2e 兩種模式都是 0 failed。

## QC-118: 分組名稱原地雙擊改名、分組資訊好找好改

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

**Completed:** 2026-11-28（43e5121）

項目頁分組名稱可雙擊原地改名（沿用 `RenameField`，雙擊不觸發收合或拖曳）；在分組標題列按右鍵打開和 ⋯ 同一份選單；未分組兩者都沒有。重名和 409 走現有錯誤提示。DESIGN.md 已更新。`pnpm test` 1462/0/1462，e2e 一般 70/0、motion 71/0。與 QC-117 合併後 lint、typecheck、e2e tsc 通過，apps/mac 535/0/535。

## QC-117: 貼圖圖片雙擊看大圖

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** frontend

**Completed:** 2026-11-28（a51198b）

重用素材庫的 `Lightbox.tsx`。貼圖頁：雙擊圖片卡或選中後按空白鍵打開，從卡片位置展開；←→ 在本作品的圖片間切換，跳過缺圖；Esc 關閉後焦點回到原卡片；單擊選中、拖曳、⌥←→、⌫ 不變；在「設為封面」或「移除」上雙擊不會打開。文章正文（視覺模式）雙擊圖片也能打開，←→ 依文件順序切換，空白鍵不觸發。單元測試 532/0/532，e2e 一般模式 71/0/10/81、motion 模式 72/0/9/81。證據 `docs/evidence/qc117-image-lightbox.md`。

## QC-116: 發版前檢查（QC-113、QC-114、QC-115）

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3

可發版（c1816f5）。單元 1459/0/1459；e2e 一般 69、動效 70，0 failed；MCP 分組實測通過；0023→0024 遷移、回滾、再升級演練通過。打包版煙霧測試由 qc-release 在升級前補做，2/2 passed。已發版：本機升級到 23ff9fa，schema 0024，備份 `20261127T171544930Z-manual`，/health 正常、err.log 0 位元組，既有作品、項目筆數與雜湊不變，全部在未分組。證據 `docs/evidence/qc116-prerelease.md`、`docs/evidence/qc033-install.md`。NOT_VERIFIED：使用者自己的 App 在真實資料上的項目頁、真實安裝上帶權杖的 MCP 分組工具（需重連 MCP）。

**Completed:** 2026-11-27

## QC-114: 項目分組與系列（Mac 介面）

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** frontend

完成（f9e6646）。方案 A 項目頁分段：未分組在上、段首折疊（依項目記住）、sticky、系列膠囊、Agent 標記、「⋯」選單、「＋ 新分組」；系列「第 N 集」與列表「集」欄，拖曳插入線或右鍵「往前一集／往後一集」改集數；拖曳歸組（虛影、虛線框、跟手標籤、多選、Esc、折疊組停 0.6 秒展開、拖段首排序）；右鍵與批次列「移到分組」含「新分組…」；全部作品卡片「› 分組 #集數」；樂觀更新、跟 `project.groups_changed`、409 重載；成功不跳 toast（QC-115）。沒有分組的項目維持原本平鋪。與原型差異：右鍵選單無圖示、列表段首不 sticky、跟手標籤是膠囊。驗證：合併後 mac 523、i18n 30、mac-server 607 全過；子會話報 e2e 一般 69、動效 70，0 failed。證據 `docs/evidence/qc114/`、`docs/evidence/qc114-project-groups.md`。NOT_VERIFIED：實機觸控板拖曳手感、簡中與英文版面寬度、近 100 組效能。

**Completed:** 2026-11-27

## QC-113: 項目分組與系列（後端、API、MCP）

**Priority:** P2 | **Assignee:** qc-backend | **Tags:** backend

完成（7de3e4a）。遷移 0024：`project_groups` 表，`work_projects` 加 group_id、position（只加不刪，附 `PROJECT_GROUPS_ROLLBACK_SQL`）。`ProjectGroupService` 與分組 CRUD、`/groups/assign` 路由（PATCH 無版本 428、過期 409）。系列集數只算不在回收站的作品，永遠 1..n，移出、進回收站、還原時重排。刪分組作品回未分組；項目軟刪除時分組隱藏、還原時回來、清除時刪掉。作品回應帶各項目的分組名與集數。MCP 新增 `project_group_create`／`update`／`delete`、`works_assign_group`，`project_get`、`work_get` 帶分組，propose-only 權杖 403。自定規則：同項目分組名不重複（409 `group_name_taken`）、每項目最多 100 組、每次歸組最多 200 件、歸組全有或全無（`work_not_in_project`／`work_in_trash`）。驗證：合併後 mac-server 607、agent-sdk 56、contracts 26、api-client 22、i18n 30、mac 503 全過；子會話報 e2e 一般 67、動效 68，0 failed。NOT_VERIFIED：大量分組效能。

**Completed:** 2026-11-27

## QC-115: 降低提示頻率，只提醒重要事項

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** frontend

完成（86824c1）。打開已經有分頁的作品時，分頁看得到（至少一半在分頁列內）只聚焦並閃一下；收在分頁列外時捲回來並提示。Mac 端所有 toast 逐一盤點：錯誤、需要接著做、可復原、畫面上看不到結果的保留；純確認的拿掉，沒人用的三語文案一併刪除。「已恢復上次的 N 個分頁」連同「全部關閉」按鈕拿掉。原則寫進 DESIGN.md「提示（Toast）」，推翻 QC-075「語言／模型改了以 toast 告知」。同源缺陷：分頁列寬度在右側邊欄出現後改變時重新捲動，讓作用中分頁留在畫面內。減少動態效果下仍保留分頁閃動。驗證：單元 1430/0，e2e 一般 68 passed／0 failed，動效 69 passed／0 failed。NOT_VERIFIED：打包版、系統層級的減少動態效果。範圍外：素材庫批次移除全是外部素材時仍顯示「復原」；貼圖編輯頁的提案失敗用中性色。

**Completed:** 2026-11-27

## QC-106: 項目內作品分組／系列（原型）

**Priority:** P2 | **Assignee:** qc-prototype | **Tags:** prototype

原型 PT-20261126-002 完成（f195730），使用者 2026-11-27 核准方案 A「分段標題」與十一個問題全部推薦。三個方案（A 分段標題、B 看板、C 側欄二級清單）各有截圖，證據在 `docs/evidence/qc106-prototype/`；決策記在 `docs/decisions.md`。實作拆成 QC-113（後端）與 QC-114（前端）。NOT_VERIFIED：畫布上傳、三語版面、拖曳動畫時間、大量分組效能。

**Completed:** 2026-11-27

## QC-110: 發版前檢查與升級（QC-102～104、108、109、111）

**Priority:** P1 | **Assignee:** qc-test, qc-release | **Tags:** M3

**Completed:** 2026-11-26（f9def4d、b472fcc）

第一輪（a057917）擋下 QC-103 誤轉原文，開 QC-111。重跑於 a8df1e9：unit 1439 passed；e2e 一般 67、動效兩種模式皆 0 failed；真實 `creatorhub mcp` 10 個情境全過。使用者授權「做完直接發版」，qc-release 升級本機到 4501a9f，schema 0023，備份 `20261126T162622745Z-manual`；總監複核 /health 為 4501a9f、err.log 0 位元組。已受 QC-102 影響的兩個真實作品仍需重新掛附件。

## QC-109: 作品文字字體設定介面

**Priority:** P3 | **Assignee:** qc-frontend | **Tags:** frontend

**Completed:** 2026-11-26（41d09a6）

設定 › Agent 與 MCP 加「作品文字字體」（簡體／繁體，選了就存，預設值會標明）；項目設定加「跟隨全域（目前字體）／簡體／繁體」，隨對話框儲存、409 時一併重載。兩處說明只影響 Agent 新內容，三語文案。連續快速切換依序儲存、以最後一次為準。測試：desktop 504 passed；e2e 失敗只有當時未合併的 QC-111 三項。英文與簡中版面、VoiceOver NOT_VERIFIED。

## QC-111: 簡繁轉換誤轉使用者原文（QC-103 缺陷）

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** backend

**Completed:** 2026-11-26（ac689ca）

Agent 修改既有作品時只轉相對於基準（PATCH 對目前內容、提案對 base_revision、平台版本對目前顯示）新增或修改的行；用與提案 hunk 相同的行級 diff，未改的行逐字保留。標題沒變不轉，標籤只轉新加的。代價：同一段改一個字整段會轉。e2e：兩支與字體無關的測試設 zh-Hant；`agent-proposals.spec.ts:62` 改為 Agent 改的行應為簡體，並加斷言使用者標題逐字不變。測試：unit 1410 passed；e2e 一般 65、動效 66 passed，皆 0 failed。

## QC-108: 素材檢視實作（方案 B 圖庫檢視）

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** frontend

**Completed:** 2026-11-26（e74a942）

素材庫取消右側常駐側欄與多選批次側欄；單擊在主區開 `AssetViewer`（工具列、淡化資訊行、84px 縮圖條、按 I 浮出的資訊卡），← → 切換、Esc 回網格並保留捲動與焦點、F 全屏、空白鍵播放或開 QC-077 燈箱；Markdown 排版閱讀與原文切換；多選改為頁首「已選 N」動作列；回收站共用檢視。視頻素材卡改為在 App 端擷取一格當縮圖。與原型的差異：視頻與音訊用原生控制（無 ±15 秒、進度條懸停縮圖、大波形），返回網格沒有縮回動畫，記為 QC-112。測試：desktop 500 passed；e2e 一般 63、動效 64 passed，失敗只有 QC-111 的 3 個已知項。真實 macOS 全螢幕、動效錄影、英文與簡中版面 NOT_VERIFIED。

## QC-104: 素材庫視頻無法全屏播放

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** frontend

**Completed:** 2026-11-26（c132d35）

根因：`hardenSession()` 拒絕所有權限請求，連 `fullscreen` 也拒，原生播放器的全屏鈕失效。改為只對 App 自己的畫面允許 `fullscreen`，其餘權限照舊拒絕；Esc 先退全屏、焦點回播放器。e2e 涵蓋素材庫、素材檢視、視頻作品編輯頁。平台預覽的手機框只顯示封面、沒有播放器。視頻素材卡沒有縮圖是另一處程式，併入 QC-108。真實 App 進入 macOS 全螢幕 NOT_VERIFIED。

## QC-103: Agent 寫入作品的文字統一簡繁字體

**Priority:** P2 | **Assignee:** qc-backend | **Tags:** backend

**Completed:** 2026-11-26（ba80289）

全域設定 `work_text_script`（預設 `zh-Hans`，`GET/PUT /api/v1/settings/text-script`，只限主權杖），項目欄位 `text_script` 可覆寫（migration 0023 只加一欄）。Agent 權杖的作品新建、修改、提案候選、平台版本、批次加標籤，用 opencc-js 1.4.2 轉字體，只轉字不換詞；Markdown 的程式碼、HTML、網址不動；回應帶 `script_conversion`。session、`server_status`、MCP instructions 與五個工具說明告知目標字體；多個項目覆寫不一致時用全域。測試：mac-server 592、agent-sdk 54 passed（合併後）。設定介面另開 QC-109。

## QC-105: 素材檢視改為內容優先（原型）

**Priority:** P2 | **Assignee:** qc-prototype | **Tags:** prototype

**Completed:** 2026-11-26（266e9b9）

原型 PT-20261126-001 給出燈箱、圖庫檢視、網格內展開三個方案，使用者核准方案 B 與全部推薦，決策見 `docs/decisions.md`。實作開為 QC-108。

## QC-102: Agent 掛到貼圖／視頻作品的附件，編輯頁看不到

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** backend, frontend

**Completed:** 2026-11-26（f9fbdcd）

根因：貼圖和視頻作品只讀原稿 front matter，Agent 掛附件只寫 `work_assets` 表；`copy_into_work`、帶 `work_id` 的 URL 匯入、調整順序、解除掛載也有同樣問題。修法：這些路徑都同步寫 front matter，每次是一個可恢復、標明 Agent 的版本；`position` 生效，不合用途或類型回 400；URL 匯入到貼圖或視頻作品需要 `write`。文章行為不變，MCP 說明、`docs/architecture.md`、`docs/mcp-plan.md` 已更新。測試：根目錄 1374 passed；e2e 一般 64、動效 65 passed，皆 0 failed。已受影響的兩個真實作品不會自動顯示，需升級後重新掛載。

## QC-100: QC-095～098 發版前檢查與升級

**Priority:** P1 | **Assignee:** qc-test ＋ qc-release | **Tags:** M3 | **Done:** 2026-11-25

發版前檢查（`docs/evidence/qc100-prerelease.md`）：45876bc 全套 1356／0、e2e 一般 63 passed／0 failed、動效 64 passed／0 failed；途中發現 MCP 斷線 exit 13，開 QC-101 修正後在 dc4272b 補驗，打包版 `agent_status_report` working／done、關 stdin 與 SIGTERM 皆 exit 0。qc-release 升級本機到 8d73900，備份 `20261125T162321945Z-manual`，schema 0022；總監複核 /health。帶權杖的真實 Agent 回報、新介面截圖 NOT_VERIFIED。

## QC-101: `creatorhub mcp` 在 client 關閉 stdin 後以 exit 13 結束

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** M3 | **Done:** 2026-11-25

`serveMcpStdio` 在 stdin end／close、SIGTERM、SIGINT 時關閉 transport，exit 0、stderr 無警告；stdin 錯誤會拋出。子行程測試補斷言。合併後 lint、typecheck、format 通過，agent-sdk 47／0／47。

## QC-097: Agent 即時狀態（介面與動效）

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** M3, frontend | **Done:** 2026-11-25

依 PT-20261125-001 實作作品卡（外框光繞行、Agent 標籤、骨架、剛完成、提案待審、出錯、可能已停止）、列表狀態條與 Agent 欄、側欄與頁首「● N」彈出框、編輯頁提示條與同時打字提醒；接 QC-096 服務（初始 GET、SSE `agent.activity`、重連重抓）；只動畫畫面內且上限 12 件，減少動態效果與測試模式無循環。合併後 lint、typecheck、format 通過，mac 477／0／477、i18n 30／0／30；交付時全倉 1356／0、e2e 一般 63 passed／0 failed、動效 64 passed／0 failed。證據 `docs/evidence/qc097-agent-live.md`。編輯頁圖片佔位上的 Agent 步驟未做（開 QC-099）。

## QC-098: Agent 回報的 done／error 也保留步驟文字

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** M3, backend | **Done:** 2026-11-25

所有回報狀態保留清理過的 step，推導狀態為 null；`agent_status_report` 說明與 architecture.md 同步。合併後 lint、typecheck、format 通過；mac-server 563／0／563、agent-sdk 43／0／43。

## QC-096: Agent 即時狀態（後端與 MCP）

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** M3, backend | **Done:** 2026-11-25

依（權杖, 作品）在記憶體推導 working／done／needs_attention／error／stale／idle（60 秒、2 分鐘、10 分鐘；needs_attention 由待審提案推導，重啟後仍在）；`POST /api/v1/agents/status`（MCP `agent_status_report`，import／write／propose 任一，step 清理至 24 字，TTL 預設 120 秒上限 900）；`GET /api/v1/agents/activity`（主權杖，含全域與項目計數）；SSE `agent.activity`（不寫 change_log）；api-client `client.agents`。合併後 lint、typecheck、format 通過；mac-server 562／0／562、agent-sdk 43／0／43、contracts 26／0／26、api-client 22／0／22。真 Agent 呼叫與 App 顯示 NOT_VERIFIED（後者由 QC-097）。

## QC-095: 原型：Agent 工作中的即時狀態與動效

**Priority:** P1 | **Assignee:** qc-prototype | **Tags:** M3, prototype | **Done:** 2026-11-25

PT-20261125-001 使用者核准，七點照推薦（見 `docs/decisions.md` 2026-11-25）：外框光繞行、Agent 標籤與回報步驟、2／10 分鐘逾時、完成 8 秒淡出、需要處理不動畫、側欄「● N」、服務端推導加 `agent_status_report`、只動畫可見卡片且上限 12。截圖 `docs/evidence/qc095-prototype/`。

## QC-093: MCP 驗收與發版

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3 | **Done:** 2026-11-24

在 e989492 乾淨 checkout 驗收：全套單元測試 1324／0／1324，兩種 e2e 模式 0 failed，MCP SDK client 經 stdio 跑 10 個情境 10／10，migration 0021／0022 可升級與回滾；證據 `docs/evidence/qc093-mcp-acceptance.md`。真 Agent（Claude Code）因使用者選擇跳過，NOT_VERIFIED。qc-release 升級本機到 4b52c37，備份 `20261124T232254458Z-manual`，schema 0022，真實安裝的 `creatorhub --help` 可執行；`creatorhub mcp` 實際連線與新版介面截圖 NOT_VERIFIED。

## QC-094: 安裝時附帶 creatorhub CLI，MCP 設定帶真實路徑

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** M3, backend | **Done:** 2026-11-24

完成摘要：服務建置把 agent-sdk CLI 打包成 `creatorhub.mjs` 與啟動器 `bin/creatorhub`（用服務自帶的 Node），installer 固定裝在 `~/Library/Application Support/qiu-creator/server/bin/creatorhub`，隨升級與回滾一起換；`/api/v1/session` 回報 `cli`（只限主權杖），「複製 MCP 設定」帶真實路徑與 `CREATORHUB_URL`，開發模式另標示。全套 1324 passed／0 failed；e2e 一般 61／0、動效 62／0。真實安裝與 launchd NOT_VERIFIED（交 qc-release）。證據 `docs/evidence/qc094-cli-install.md`。

## QC-091: MCP 相關介面實作

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** M3, frontend | **Done:** 2026-11-24

完成摘要：依 PT-20261124-001 實作側欄「Agent 提案」與收件匣（逐處勾選、重疊停用採用、簡易唯讀三欄比對）、編輯頁「提案」分頁與改動處標亮、「設定 › Agent 與 MCP」（範圍、直接修改確認、限定項目、活動記錄與恢復上一版、複製 MCP 設定）、歷史版本 Agent 標記、「項目設定…」描述與規則即時試算、作品卡「由 Agent 歸入」標示與保留／復原。修了兩個產品問題（範圍勾選延遲、卡片彈出框事件冒泡）。單元 1317 passed；e2e 一般 61 passed／10 skipped／0 failed，動效 62／9／0。MCP 設定的 CLI 路徑仍是範例，轉 QC-094。證據 `docs/evidence/qc091-agent-ui.md`。

## QC-092: 項目自動歸屬

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** M3, backend | **Done:** 2026-11-24

完成摘要：項目加 `description`、`rules`（migration 0022 可回滾）；`@qiu-creator/domain/project-rules` 確定性評分（資料夾 0.9、網域 0.7、標題關鍵字 0.6、標籤 0.6、正文關鍵字 0.35，1−Π(1−w)，大小寫／全半形／繁簡摺疊）；候選與最近 20 篇試算（不儲存）；`auto_assign` ≥0.8；歸屬記錄來源（user／agent／rule），手動不被覆蓋，保留與復原只限主權杖。MCP 新增 `projects_suggest`、`project_rules_preview`。全套 1297 passed／0 failed；e2e 與真實 Agent NOT_VERIFIED（QC-093）。證據 `docs/evidence/qc092-project-auto-assign.md`。

## QC-089: Agent 提案、直接修改開關、活動記錄與權杖限定項目（後端）

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** M3, backend | **Done:** 2026-11-24

完成摘要：`propose` 範圍與提案（穩定 id 的修改處、部分採用、重疊回 409 附三方文字、捨棄保留 30 天、`/proposals/counts`）；`allow_direct_body_edit`（預設關，改正文與恢復版本都需要，否則 403）；權杖限定項目（範圍外一律 404，列表、事件、提案都過濾）；活動記錄 `GET /tokens/:id/activity`；`change_log.actor`；revision 加 `agent` 欄位（`source` 不變）；migration 0021 可回滾。MCP 新增 `work_propose_edit`、`proposals_list`、`proposal_get`、`work_update_body`。既有行為改變：write 權杖不能再直接改正文。全套 1281 passed／0 failed；e2e 與真實 Agent NOT_VERIFIED（QC-093）。證據 `docs/evidence/qc089-agent-proposals.md`。

## QC-088: MCP 匯入與寫入工具

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** M3, backend | **Done:** 2026-11-24

完成摘要：21 個匯入與寫入 MCP 工具（新建作品、本機檔案經 tus 上傳、網址匯入、任務追蹤、素材連結與排序、中繼資料、平台版本、回收站與批量、項目建立／修改／刪除／恢復與歸屬、版本恢復），409／428 帶重試提示，輸入嚴格驗證；`MCP_PENDING` 清空，項目排序與已棄用的 generate／draft 列入排除。`variant_get` 改用 `VariantView`。全套 1260 passed／0 failed。真實 Agent 連線 NOT_VERIFIED（QC-093）。證據 `docs/evidence/qc088-mcp-write.md`。

## QC-090: 原型：Agent 提案收件匣、權杖設定、項目描述與規則

**Priority:** P1 | **Assignee:** qc-prototype | **Tags:** M3, prototype | **Done:** 2026-11-24

完成摘要：PT-20261124-001 使用者核准，七個未決問題照推薦（見決策記錄 2026-11-24）。提案收件匣（逐處勾選、衝突須三方比對）、「設定 › Agent 與 MCP」權杖範圍／直接修改開關／限定項目／活動記錄、項目描述與規則試算（0.8 自動、0.5–0.8 建議）、作品卡 Agent 歸入標示與歷史標記。三方比對畫面只畫入口、簡中與英文未驗證。截圖 `docs/evidence/qc090-prototype/`；後端需求在帳本。

## QC-087: MCP 基礎與唯讀工具

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** M3, backend | **Done:** 2026-11-24

完成摘要：`creatorhub mcp`（stdio，`@modelcontextprotocol/sdk`），12 個唯讀工具與 3 個 resources，`--toolsets`；新增 `GET /api/v1/changes`（變更分頁）與 `GET /api/v1/session`（權杖身分與範圍，`any` 權限）；`mcp/coverage.ts` 路由覆蓋表與覆蓋、權限一致測試；設定範例寫入 `docs/architecture.md`。全套 1250 passed／0 failed。真實 Agent 連線 NOT_VERIFIED，留給 QC-093。證據 `docs/evidence/qc087-mcp-readonly.md`。

## QC-085: 編輯頁全高右側邊欄：預覽／AI／歷史／素材分頁，操作移到左欄

**Priority:** P1 | **Assignee:** qc-prototype → qc-frontend | **Tags:** M3, prototype, frontend | **Done:** 2026-11-23

- PT-20261123-002 A 案（使用者本人核准）。邊欄與編輯欄同高，分頁預覽／AI／歷史／素材；左欄兩列操作；寬度 400–760 記住、收合 44px 圖示欄、⌥⌘0／⌘⇧P／⌘⇧I；空間不足先縮到 400，編輯區小於 960 才改抽屜。發版前修正 81b59c6（measure(0) 競態造成 new-api 偶發、1280 寬時誤成抽屜）。單元 1233／0；e2e 兩種模式 0 failed。已安裝 941a935（備份 20261124T045226448Z-manual）。

## QC-084: 編輯頁平台預覽重新設計：正文跟隨原稿、三畫面真實模擬、原位編輯、手機縮放

**Priority:** P1 | **Assignee:** qc-prototype → qc-backend ＋ qc-frontend | **Tags:** M3, prototype, backend, frontend | **Done:** 2026-11-23

- PT-20261123-001 v2（使用者本人核准）。後端：平台版本只存標題、封面、圖片順序、標籤覆寫值，正文由 deriveVariantBody 推導；遷移 0020 可逆，舊正文保留為 legacy。前端：每平台「發布編輯／刷到時／正文」三畫面左右切換，原位編輯、AI 標題與封面、409 在欄位內處理；單一捲動、縮放、跟隨、截斷線、收合。發版前修正 84c3cf8（公眾號摘要、editor-tabs 時序、100% 遮擋）。單元 1220／0；e2e 一般 58／0、動效 59／0。已安裝 3088f62（備份 20261123T162301573Z-manual）。選封面「上傳…」未做；觸控板手勢 NOT_VERIFIED。

# Done

## QC-082: 中轉站讀不到模型清單時，模型選單仍要能選 New API 已設定的模型

**Priority:** P1 | **Assignee:** qc-backend ＋ qc-frontend | **Tags:** M3, backend, frontend | **Done:** 2026-11-22

- 後端 b0eb192：清單失敗時先用快取、否則用已存模型，回 `fallback` 與原因。前端 862d7e0：選單照常可選並以警示底色提示「清單讀取失敗，使用已存模型」＋原因（快取時附時間）；順修右側面板模型選單溢出。e2e 一般 58／0、動效 59／0。

## QC-081: new-api.spec、settings-v4.spec 偶發失敗（發版前要清掉）

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3 | **Done:** 2026-11-22

- 皆為測試端競態：假服務的模型清單忽略 delayMs；「AI 服務」按鈕的無障礙名稱在狀態點出現後改變。修正後兩支各 20／20（兩種模式），未修改的 main 在負載下 14／20、3／20 失敗。

## QC-076: 平台預覽併入作品編輯頁；編輯區 AI 只留改寫與圖片，標題與封面移到平台預覽

**Priority:** P1 | **Assignee:** qc-prototype → qc-backend ＋ qc-frontend | **Tags:** M3, prototype, frontend | **Done:** 2026-11-22

- PT-20261122-004（總監代核准）。預覽改為編輯頁右側分欄（⌘⇧P），文章／貼圖／視頻共用，獨立頁刪除；平台切換、版本表單、手機模擬；AI 標題依平台字數、點選套用可復原；AI 封面依平台比例、保留只設該平台；窄視窗「版本｜手機」；AI 面板只留改寫與圖片；入口盤點十項處理。接受：插圖格保留「設為封面」（作品封面）；「用作品封面」僅以比例顯示裁切不產生檔（NOT_VERIFIED）。

## QC-075: AI 輸出語言、Prompt 庫頁面、工具列快速切換模型與插入 prompt

**Priority:** P1 | **Assignee:** qc-prototype → qc-backend ＋ qc-frontend | **Tags:** M3, prototype, backend, frontend | **Done:** 2026-11-22

- PT-20261122-003（總監代核准）。後端 b041243（語言偏好、prompts 表 0019、AI 建議指令、記住模型）；前端 1ce61d1：工具列「Prompt」⌘K 快選、語言與模型切換（服務端同步）、候選標示語言與模型、Prompt 頁（內建唯讀可複製、AI 建議候選＋diff、排序、匯出匯入、空狀態）。單元 1186／0；e2e 一般 57／0、動效 58／0。Prompt 頁拖曳排序、原生存檔／開檔對話框 NOT_VERIFIED。

## QC-079: 搜尋支援拼音（pinyin-pro）；關鍵字高亮改為醒目的黃色

**Priority:** P1 | **Assignee:** qc-backend ＋ qc-frontend | **Tags:** M3, backend, frontend | **Done:** 2026-11-22

- 後端 baabced：pinyin-pro 全拼／首字母／混用／多音字／繁體，命中範圍對回中文字，查詢時比對（大量時變慢另開 QC-080）。前端 52034d1：token hit／onHit（淺 #FFE03D／#1C1B19，深 #F2C94C／#161615），拼音命中標在中文字上，各處共用。單元 1153／0；e2e 一般 48／0、動效 49／0。合併時 DESIGN.md 與 QC-078 衝突，總監保留 QC-079 文字並改用「回收站」。

## QC-078: 「最近刪除」改名為「回收站」

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** M3, frontend | **Done:** 2026-11-22

- 作品與素材全部文案改為回收站／Trash（含動作、確認框、提示、空狀態、無障礙名稱），文件同步，i18n 測試鎖住三語不殘留舊詞；API 與資料欄位不變。

## QC-077: 素材庫支援查看大圖（Quick Look 式預覽）

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** M3, frontend | **Done:** 2026-11-22

- 雙擊／空白鍵／點預覽開啟，Esc／空白鍵／遮罩關閉；縮放、拖曳平移、視頻播放、←→ 切換、檔名尺寸序號；先縮圖後原圖；從縮圖位置展開、減少動態效果時淡入；關閉焦點回卡片。單元 1136／0，e2e 兩種模式 47／0。

## QC-074: AI 圖片生成動畫簡化；縮寫／擴寫候選與下方圖片重疊

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** M3, frontend | **Done:** 2026-11-22

- 生圖等待改為單一訊號、圖片較慢淡入不縮放、退場只淡出（DESIGN.md 同步）；候選佔據真實版面高度，下方內容讓位、縮寫平順收回。e2e 一般 47／0、動效 48／0。

## QC-073: 動效開啟時 7 個 e2e 失敗（發版阻擋）

**Priority:** P0 | **Assignee:** qc-frontend | **Tags:** M3, frontend | **Done:** 2026-11-22

- 根因：淡出副本保留 role／aria-modal 被當成開著的圖層（吞掉 ⌘A、⌘⌫、⌘W）→ 副本加 data-leaving、`hasOpenLayer` 排除；ContextMenu 任何 capture scroll 都關閉 → 只在來源捲動區域真的捲動時關；右鍵「改狀態 ▸」子選單因 onClose 每次換新而被清掉計時器 → ref；提示堆疊前 115ms 重疊 → 新提示自 150% 下方以 snappy 升起；視窗變窄時側欄過渡未停 → 非使用者觸發時立即停止；sidebar 測試 locator 排除 ghost。新增 library-status-menu.spec（130 件）。e2e 一般與動效模式各 46 passed／9 skipped／0 failed。共用規則加「e2e 兩種模式都要跑」。

## QC-070: 文章編輯加 AI 圖片／封面生成與選取浮動工具列

**Priority:** P1 | **Assignee:** qc-prototype → qc-backend ＋ qc-frontend | **Tags:** M3, prototype, backend, frontend | **Done:** 2026-11-22

- 原型 PT-20261122-002（總監代核准）。後端：New API 生圖與封面作業、候選暫存 24h、保留寫 ai_accepted、URL 下載防 SSRF、費用估算或「無法預估」。前端：視覺模式選取浮動工具列（不搶焦點、⌘J 進入），原始碼模式直立工具列；文字原位 diff 候選（保留 ⌘↩／捨棄 esc）；配圖同比例佔位→淡入→保留寫入 assets；右側「圖片」分頁（插圖／封面、比例、張數、記錄、設為封面）。e2e 45 passed／9 skipped。真實 New API 呼叫 NOT_VERIFIED。

## QC-072: 拿掉切到視覺模式的「HTML 可能被改寫」確認，改成視覺模式保留原文

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** M3, frontend | **Done:** 2026-11-22

- 進視覺前把 HTML、腳註、參照式連結、特殊表格、`$$` 數學、`:::` 指令換成佔位節點，視覺模式唯讀顯示原文（`<img>` 顯示成圖片含寬高），可刪除；存回時換回原文，未動部分逐位元組相同。切換不再詢問。測試 raw.test 11 類×3、e2e raw-syntax（背景模式）。總監合併後複核 typecheck、lint、markdown-editor-web 61／61。

## QC-071: 「已儲存」不要一直顯示

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** M3, frontend | **Done:** 2026-11-22

- SaveChip 平常不顯示；未儲存淡色、儲存中超過 150ms 才顯示、已儲存約 2 秒後淡出；失敗／衝突／離線持續醒目可點。固定寬度槽位，版本號與字數不移動。測試 save-chip.test（5）、e2e save-chip（2）。

## QC-069: 項目頁與側欄的資訊架構簡化

**Priority:** P1 | **Assignee:** qc-prototype → qc-frontend | **Tags:** M3, prototype, frontend | **Done:** 2026-11-22

- PT-20261122-001（總監代核准）＋追加卡片項目標籤與顏色輪替。側欄：全部作品、未分類 → 項目 → 素材 → 工具（AI 工作台、平台預覽），底部最近刪除與設定。頁首一行：標題＋淡字（N 個作品／搜尋時 N 個結果 · 共 M 個）＋搜尋、篩選彈出層（類型＋狀態，0 停用）、檢視切換、新建；移除概覽列與兩列膠囊。卡片項目標籤（第一個名稱＋「+N」），列表「項目」欄。順修篩選 Esc 偶發不關閉。e2e 40 passed／8 skipped。英文與簡中篩選版面截圖、封面卡的內文／標籤命中行 NOT_VERIFIED。

## QC-068: 搜尋即時高亮關鍵字；側欄收合／展開加過渡動畫

**Priority:** P1 | **Assignee:** qc-backend ＋ qc-frontend | **Tags:** M3, frontend, backend | **Done:** 2026-11-22

- 共用比對規則 `@qiu-creator/domain/search`（NFKC、大小寫、opencc-js 繁轉簡逐字）；migration 0018 只重建 FTS 索引；1–2 字搜內文；`match_excerpt`。前端作品庫卡片／列表／摘要／項目頁／最近刪除／素材名稱即時高亮（組字中不標），只命中內文時顯示命中段；側欄收合改 transform＋opacity（sidebar-morph.ts，逐幀驗證寬度不變）。同根因修正：取消追蹤誤提交的 test-results/.last-run.json。e2e 39 passed／8 skipped。圖片／視頻封面底部命中條 NOT_VERIFIED。與 QC-069 同一版發。

## QC-067: 作品庫超過 200 件時舊作品看不到（缺分頁）

**Priority:** P1 | **Assignee:** qc-frontend ＋ qc-backend | **Tags:** M3, frontend | **Done:** 2026-11-22

- 後端 cursor 分頁、facets、refs、項目 sole_count（0f21547）；前端一頁 60 件捲到底自動載入、篩選與數量交給服務端、⌘A 以 refs 選取整個篩選、SSE 重讀保留捲動位置（bedb0e4）。e2e 37 passed／7 skipped，新增 320 件分頁 spec。首屏 60 張比原本 200 張快約 20%。未做虛擬化；refs 超過 10,000 件回 413 僅顯示錯誤（NOT_VERIFIED）。與 QC-068、069 同一版發。

## QC-065: 全面引入動效設計（Motion／Framer Motion、dnd-kit）

**Priority:** P1 | **Assignee:** qc-prototype ＋ qc-frontend | **Tags:** M3, frontend, prototype | **Done:** 2026-11-22

- DESIGN.md「動效」規格（總監代核准）；`motion`、dnd-kit 依賴；`renderer/motion.tsx` 封裝與 full／reduced／lite／off 四種模式；六區落地：殼層、浮層、作品庫、貼圖、設定與 AI、項目（含儲存狀態與 AI 完成）。發版前：乾淨 checkout 全套 11 套件全過、e2e 36 passed／7 skipped、錄影 7／7；打包版 300 件效能檢查無長任務、無明確卡頓（偶發單幀 150–187 ms 在動效關閉時也有）。證據 `docs/evidence/qc065-*`。120 Hz 實際體感與 GPU 成本 NOT_VERIFIED。發現作品庫缺分頁，開 QC-067。

## QC-066: 根目錄 lint 在 e2e 有 30 個錯誤

**Priority:** P1 | **Assignee:** qc-test | **Tags:** M3 | **Done:** 2026-11-21

- 修正三個 spec 中 `page.evaluate` 的 DOM 型別，根目錄 `eslint .` 由 30 錯誤降到 0，無 eslint-disable、未放寬規則。AGENTS.md 與共用規則的交付閘門改為根目錄 `pnpm lint`（涵蓋 e2e），`pnpm -r lint` 不能代替。

## QC-062: 作品庫加「項目」分類

**Priority:** P1 | **Assignee:** qc-prototype → qc-backend ＋ qc-frontend | **Tags:** M3, prototype, backend, frontend | **Done:** 2026-11-21

- 原型 PT-20261121-003（總監代核准）。後端：migration 0017_projects、項目 CRUD／排序／封存／軟刪除、作品多對多、批量加入移出、項目用到的素材、事件、CLI。前端：側欄項目（dnd-kit 排序、拖卡片加入、鍵盤排序自實作＋三語播報）、卡片色點、右鍵與批量「項目 ▸」、項目頁概覽、編輯頁所屬項目、素材庫篩選；design-tokens 加動效 tokens 與 CSS 變數；測試模式 `data-motion="off"`。全倉單元全過、e2e 28／28。
- 接受的偏差：鍵盤排序不用 dnd-kit KeyboardSensor；作品卡片拖放僅滑鼠（鍵盤走選單）；側欄首項仍叫「作品庫」。待補：收合 56 px 圖示列在項目很多時不能捲動、深色／英文／簡中截圖、動效錄影（併入 QC-065 交付）。

## QC-061: 作品庫卡片顯示真正的縮略圖

**Priority:** P1 | **Assignee:** qc-frontend ＋ qc-backend | **Tags:** M3, frontend, backend | **Done:** 2026-11-21

- 後端：列表帶簽名 `card_image.url` 與 `excerpt`；`/works/:id/thumbnail` 有 ffmpeg 用 ffmpeg，沒有則 App 截幀 `PUT thumbnail-frame`（2 MiB、sharp 驗證、version 防舊幀）；縮圖只在 cache。前端：視頻封面幀＋時長徽章、貼圖封面＋張數、文章首圖或文字預覽、缺檔圖示＋徽章。打包版（qc-release 以 30ae100 打 `--mac dir`）背景模式 e2e 1／1 與截圖通過。證據 `docs/evidence/qc061-*`。與 QC-062、063、065 同一版發。

## QC-064: e2e 視窗完全不出現在螢幕上（QC-060 不足）

**Priority:** P0 | **Assignee:** qc-test | **Tags:** M3 | **Done:** 2026-11-21

- 背景模式下視窗永不顯示（不再 `showInactive()`），`backgroundThrottling: false`＋`paintWhenInitiallyHidden`，Playwright 經 CDP 操作與截圖；另支援以 `CREATORHUB_E2E_PROFILE` 指定打包 App 的 userData（QC-061 打包驗證用）。用 CGWindowList 量測：8 項 8／0／8、整套 25／0／25，測試視窗上螢幕 0 次（負載 7.8–9.4）。證據 `docs/evidence/qc064-e2e-hidden-window.md`。暫停整套 e2e 的規則解除。

## QC-063: 側欄收合按鈕併入 Logo（hover 切換）

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** M3, frontend | **Done:** 2026-11-21

- 移除獨立按鈕；Logo hover／focus-visible 時換成切換圖示，帶三語 tooltip 與 ⌃⌘S；收合狀態同位置展開；VoiceOver 名稱；服務綠點保留。e2e `sidebar-logo-toggle.spec.ts`（26 passed，於暫停規則前）。證據 `docs/evidence/qc063-logo-sidebar-toggle.md`。待與 QC-061 一起發版。

## QC-060: 端到端測試在背景執行，不搶前景與焦點

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3 | **Done:** 2026-11-21

- 只有 e2e fixture 設 `CREATORHUB_E2E_BACKGROUND=1`：App 設為 accessory、隱藏 Dock、`showInactive()`，原生對話框回「沒選」，不開 Finder 或外部連結；正式 App 行為不變。新增 background-run spec。整套 e2e 25／25，期間前景 App 為 Electron 0 次（對照組 2 次）。證據 `docs/evidence/qc060-e2e-background.md`。

## QC-057: 設定頁重新設計：每個分類獨立頁面，AI 服務重整並加連線測試

**Priority:** P1 | **Assignee:** qc-prototype → qc-backend ＋ qc-frontend | **Tags:** M3, prototype, frontend, backend | **Done:** 2026-11-21

- 原型 PT-20261121-002 由總監代核准（畫布未上傳，依帳本）。後端：`POST /ai/providers/:provider/test`（免費列模型探測，10 秒）、`last_test` 保存、429 分 quota／rate_limited（Gemini 看 QuotaFailure／ErrorInfo）、`/ai/defaults`、`unpriced_jobs`、New API `base_url`／`base_url_host`。前端：每分類一頁、⌘,、記住分類；外觀主題卡＋語言分段、本機服務、備份紀錄表、資料夾狀態列、關於；AI 服務四分頁、供應商雙欄、測試結果卡、用途、用量、隱私。全倉 991／0／991、e2e 24／24。證據 `docs/evidence/qc057-*`。尚未發版。

## QC-059: editor-tabs e2e 游標還原偶發失敗

**Priority:** P2 | **Assignee:** qc-test（診斷）→ qc-bugfix（修正） | **Tags:** M3 | **Done:** 2026-11-21

- 產品競態：游標只靠非同步 `selectionchange` 保存。修正為在離開前景的 layout cleanup 同步讀取游標（`rememberSelection()`），並把重現案例寫成永久 e2e。證據 `docs/evidence/qc059-caret-race.md`。

## QC-056: AI 工作台版面重整（捲動後錯位）

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** M3, frontend | **Done:** 2026-11-21

- 左欄設定固定、右側結果獨立捲動；結果區分段標籤跳轉（摘要、時間點、封面建議、標題建議、簡介建議）；最近任務可選、選中清楚、失敗可看原因並重試；用量收合在左欄底部。1280–1920 寬都成立。證據 `docs/evidence/qc056-ai-workbench-layout.md`。

## QC-055: 作品編輯頁視頻 AI 誤報「尚未設定 Gemini 金鑰」

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3, bug, frontend | **Done:** 2026-11-21

- 根因：`VideoSession` 只在建立時讀一次狀態，`noKey` 不會重設。新增 `ai-status.ts`（`notifyAiStatusChanged`／`watchAiStatus`），金鑰、告知、模型變更、視窗回前景、面板重新顯示時重讀。補單元與 e2e（假 Gemini）。

## QC-054: New API 模型改成下拉選擇（自動查詢模型清單）

**Priority:** P1 | **Assignee:** qc-backend ＋ qc-frontend | **Tags:** M3, backend, frontend | **Done:** 2026-11-21

- 後端 `GET /ai/providers/new-api/models`（10 分鐘快取、refresh、錯誤分流）；前端可重用的模型下拉元件：開啟才查、對話／全部、未定價標記、手動輸入後備、已存模型不在清單提示、Base URL 缺 /v1 一鍵採用建議。全倉 965／0／965、e2e 23／23。第一次整套 e2e 有 editor-tabs 失敗一次，開為 QC-059。證據 `docs/evidence/qc054-model-picker.md`。

## QC-053: 已刪除作品在其他地方的殘留

**Priority:** P3 | **Assignee:** qc-backend | **Tags:** M3, backend | **Done:** 2026-11-21

- references 只列現存作品，最近刪除中的另列 `in_trash`，不觸發 asset_in_use；`GET /assets/:id/works` 不列已刪除作品。CLI 加 works delete／restore／batch／list --trash（write 權限，無永久刪除，必須帶 revision）。URL 匯入指定已刪除作品回 409 work_in_trash。全倉 962／0／962、e2e 20／20。證據 `docs/evidence/qc053-trash-followups.md`。前端提示開為 QC-058。

## QC-052: 作品庫：原地改名、右鍵選單、多選批量、卡片縮小

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** M3, frontend | **Done:** 2026-11-21

- 卡片最小寬 164 px、16:10，1440 寬一列 6 張；卡片標題、列表列、分頁標籤雙擊改名（組字 ↩ 不提交，開著的作品走 WorkSession 佇列，409 不寫入）；自繪右鍵選單（三語即時切換、鍵盤可操作），外部作品可複製路徑／在 Finder 顯示；⌘／⇧／⌘A 多選與批量列（改狀態、加減標籤、刪除）；刪除確認＋撤銷提示；最近刪除可還原、永久刪除需再確認。
- 全倉 928／0／928、e2e 20／20。證據 `docs/evidence/qc052-library-actions.md`。待與 QC-054／055／056 一起發版。

## QC-051: 作品刪除進「最近刪除」、可還原，支援批量操作

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** M3, backend | **Done:** 2026-11-21

- migration 0016_work_trash（加欄位與 work_exclusions 表，回滾 SQL 有測試）。DELETE /works/:id 需 base_revision；POST /works/:id/restore；永久刪除 DELETE /trash/works(/:id)（需 confirm，owner），每小時清超過 30 天者；POST /works/batch（trash／restore／set_status／標籤，逐項回報，冪等鍵）；列表 scope=active|trash；刪除中作品寫入回 409 work_in_trash；事件 work.trashed／restored／deleted。改名沿用 PATCH title（貼圖／視頻寫 front matter，文章只改標題）。
- 外部作品永久刪除記入 work_exclusions 不再收回；託管作品永久刪除前先把被素材庫引用的檔案搬到 library/assets。全倉 905／0／905、e2e 18／18。證據 `docs/evidence/qc051-works-trash.md`。範圍外三項開為 QC-053。

## QC-046: 視頻作品創作

**Priority:** P1 | **Assignee:** qc-backend + qc-frontend | **Tags:** M3, backend, frontend | **Done:** 2026-11-21

- 後端見 QC-045／046 後端合併。前端：新建視頻、選取或上傳視頻、播放器與重點時間點時間軸、8 格幀條與「用目前畫面」由 App 截圖當封面、抖音 3:4／視頻號 6:7 裁切、共用文案加平台覆寫（inherit）、抖音／視頻號預覽。Gemini 理解：預估費用＋勾選同意才送出、長視頻預設低解析度、超過 2 GB 或 3 小時事前阻擋、失敗重試、建議先看 diff 再採用（ai_accepted，可復原）、時間點「待核驗」「超出片長」。`qc-asset://` CORS 只放行本 App。順修 SSE 回音被當成別處修改的順序問題。
- 全倉 885／0／885、e2e 18／18，全用假 Gemini。證據 `docs/evidence/qc046-video-work.md`。小修開為 QC-050。

## QC-049: sidebar.spec 不穩定與貼圖預覽橫向捲軸

**Priority:** P3 | **Assignee:** qc-bugfix | **Tags:** M3, bug | **Done:** 2026-11-21

- sidebar.spec 所有「動作後立刻讀」改成等待式斷言，期望值不變、未加逾時或重試；一般負載與加壓各連跑 30 次全過。原本那次失敗無法重現，NOT_VERIFIED。
- 貼圖側欄 `.post__side` 寬 385 px，容納 340 px 手機模擬框加 padding 與捲軸，不再橫向溢出；新增 expectPreviewFits 回歸斷言（先紅後綠）。
- 全倉 871／0／871、e2e 16／16。證據 `docs/evidence/qc049-sidebar-flake-preview-scroll.md`。

## QC-045: 貼圖作品創作

**Priority:** P1 | **Assignee:** qc-backend + qc-frontend | **Tags:** M3, backend, frontend | **Done:** 2026-11-21

- 後端見 QC-045／046 後端合併。前端：新建選類型（⌘N，視頻在 QC-046 前停用）、類型篩選數量、卡片縮圖與張數、類型空狀態。貼圖編輯器放進分頁框架：3:4 圖片格、拖曳／⌥←→ 排序、⌫ 移除加復原、多種加圖方式、上傳中／失敗／檔案遺失重新指定、平台張數與字數 chip（只提示）、封面三種裁切、歷史、側邊預覽、外部掛載唯讀圖片。共用提示佇列（最多 2 則堆疊）、素材抽屜說明列固定底部。
- 全倉 871／0／871、e2e 16／16。證據 `docs/evidence/qc045-image-post.md`。

## QC-048: 匯入錯誤細節與平台版本警告的三語文案

**Priority:** P3 | **Assignee:** qc-frontend | **Tags:** M3, frontend | **Done:** 2026-11-21

- 匯入錯誤原文收進「技術細節」並去金鑰；平台版本警告依 code／limit／actual 組三語文案。與 QC-045 同分支。

## QC-047: 作品編輯多分頁

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** M3, frontend | **Done:** 2026-11-21

- 側欄右側的分頁列：類型圖示、未存點、衝突、AI 候選、溢出捲動與「全部分頁」選單（搜尋、狀態、⌘ 編號、關閉其他）、拖曳排序、重複開啟聚焦並閃一下。切換保留模式、草稿、游標、捲動與側欄面板。最多同時載入 8 個編輯器，有未存、衝突或 AI 狀態的不卸載。關閉未存：重試儲存／不儲存並關閉／取消，可重新開啟找回。重開 App 恢復全部、只載入作用中。⌘1–9、⌘⇧[ ]、⌘W，關閉視窗改 ⌘⇧W，原生選單三語。
- 順修：切換語言時已開的編輯器工具列原地更新文字（QC-042 遺漏，分頁常駐後變明顯）。
- 全倉 853／0／853、e2e 14／14。證據 `docs/evidence/qc047-editor-tabs.md`。畫布讀不到，依 ledger 施工。

## QC-043: 服務端產生的文字跟隨介面語言

**Priority:** P3 | **Assignee:** qc-backend | **Tags:** M3, backend | **Done:** 2026-11-21

- AI 首次使用告知、預算提醒、AI 任務錯誤、備份錯誤改由服務端回代碼與參數，介面依語言組句。技術細節收進共用的可展開元件，不翻譯；服務端與介面各去一次金鑰。遷移 0014 `ai_jobs.error_detail`。舊欄位保留相容。同意只綁版本與 credential_id，切換語言不需重新同意。New API 名稱與 `credential_changed` 也改由介面翻譯。英文字數統一用 words。
- 全倉 805／0／805、e2e 9／9。證據 `docs/evidence/qc043-server-text.md`。

## QC-044: 原型：貼圖／視頻創作與多分頁編輯

**Priority:** P1 | **Assignee:** qc-prototype | **Tags:** M3, prototype | **Done:** 2026-11-21

- PT-20261121-001，畫布第 41 版，9 張畫板（新建選類型、貼圖、視頻、多分頁、三語版面，及四張深色）。10 個待決問題由總監代為核准，決定記在 changes.json `decisions`。
- 核准時畫布因網路錯誤讀不到，依 ledger 核准；施工以畫布為準。

## QC-042: 介面多語言（简体中文／繁體中文／English）

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** M3, frontend | **Done:** 2026-11-21

- 新共用套件 `packages/i18n`（不依賴 Electron，約 1,230 鍵，三語缺鍵即 typecheck 失敗，`Intl` 格式化，用語表）。設定 → 外觀加語言卡（跟隨系統／简体／繁體／English），即時切換含原生選單、檔案面板標題、`<html lang>`，開窗前決定語言。
- 錯誤改依錯誤碼顯示文案。舊安裝升級寫入 `zh-Hant`，新安裝跟隨系統。AST 檢查禁止介面元件寫死中文（只允許平台預覽的平台自身文字）。
- 全倉 790／0／790、e2e 8／8。證據 `docs/evidence/qc042-i18n.md`。NOT_VERIFIED：實機改 macOS 語言後自動跟隨、打包版選單與首畫面、真實 preferences 遷移、素材庫／匯入／平台預覽／AI 工作台的英文逐頁截圖、VoiceOver。

## QC-039: 作品編輯插入素材與貼上圖片

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** M3, ui, api | **Done:** 2026-11-19

- 新增 `POST /works/:id/media/attach`：把素材複製到託管作品自己的 `assets/`（同內容沿用、同名自動改名、絕不覆蓋、暫存檔加 link），建立連結；外部作品回 409 `attach_external_unsupported`，不寫外部資料夾；不寫 `.md`。
- 插入選單、`/` 斜線選單、素材抽屜（⌘⇧I）、Finder 拖入（插入線、固定在可視區的虛線框、靠邊自動捲動）、⌘V 貼上（上傳中／完成／失敗可重試或移除），視覺與原始碼模式都可用。貼上的暫存檔在成功、取消、移除時清掉，啟動與結束時再清一次。
- 素材引用回傳 `independent_copy`，QC-037 刪除確認框分別說明「獨立複本不受影響」與「真的會缺圖」的作品。順修 QC-010 媒體解析在 attach 後顯示「未儲存」佔位圖。
- 全倉 753／0／753、e2e 7／7。證據 `docs/evidence/qc039-editor-insert.md`。NOT_VERIFIED：真實 Finder 拖曳與系統剪貼簿、抽屜拖進文中（無 e2e）、大檔續傳、多掛載資料夾、VoiceOver。

## QC-037: 素材庫刪除與編輯

**Priority:** P1 | **Assignee:** qc-backend + qc-frontend | **Tags:** M3, ui, api | **Done:** 2026-11-19

- 後端：遷移 0013，PATCH／DELETE／restore／trash／references／batch API，30 天清除，外部原檔只在選擇時移到系統垃圾桶。
- 前端：全部／未引用／最近刪除三段；素材資訊可編輯（名稱、標籤、替代文字、備註），600 ms 自動儲存，409 逐欄重套、同欄衝突讓使用者選；刪除依引用與託管／外部分流，預設焦點在取消，附復原（⌘Z）；多選批次加標籤與移除；最近刪除可恢復、永久刪除、清空並提示缺圖作品。
- 全倉 713／0／713、e2e 5／5。證據 `docs/evidence/qc037-asset-api.md`、`qc037-assets-ui.md`。NOT_VERIFIED：介面觸發真實 `/usr/bin/trash`、`markdown_referrers` 提示與 `asset_file_missing` 只有單元測試、200 個以上素材、VoiceOver。

## QC-038: 設定頁重排與主題切換

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** M3, ui | **Done:** 2026-11-19

- 設定頁左側分類導覽（外觀、本機服務、備份與還原、AI 服務、資料夾、關於），內容欄獨立捲動並隨捲動標示分類。主題淺色／深色／跟隨系統卡片，預設跟隨系統，即時套用並存於主程序偏好、開窗前套用。深色對比 ≥ 6.89:1、淺色 ≥ 5.18:1。備份列表預設 3 份可展開。側欄與設定頁共用同一服務狀態來源。
- 全倉 697／0／697、e2e 4／4。證據 `docs/evidence/qc038-*`。NOT_VERIFIED：真實切換 macOS 外觀、打包後首次開窗不閃色、VoiceOver。

## QC-041: 側邊欄重設計與 App 圖示

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** M3, ui | **Done:** 2026-11-19

- 側欄分組（創作、素材、AI），設定固定左下；預設 232px，可拖曳／方向鍵調整 200–320，雙擊恢復；⌃⌘S 收成 56px 圖示列附 tooltip；寬度與收起狀態記住；窄於 900px 自動用圖示列。服務狀態點綠／紅（還原中琥珀），hover／聚焦顯示詳情浮層。
- App 圖示方案 B（q 字標），SVG 產出 icns／png，接入 electron-builder。
- 全倉 672／0／672、e2e 3／3（分支上）；合併後 apps/mac 185／185。證據 `docs/evidence/qc041-*`。

## QC-040: 編輯頁捲動時內容被遮擋

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** M3, bug, ui | **Done:** 2026-11-19

- `.editor__body` 不再整體捲動；正文與側面板各自捲動，面板分頁列 sticky；窄於 820px 改上下排列、面板限高 45%。
- 新 e2e `editor-scroll.spec.ts`（修正前紅、修正後綠）；全倉 660／0／660；前後截圖在 `docs/evidence/qc040-*`。

## QC-036: 安裝器升級時 launchd bootout／bootstrap 競態

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3, bug | **Done:** 2026-11-19

- `Run.bootout()` 送出後輪詢 `launchctl print` 直到服務移除（100 ms、最多 10 秒），一次套用到 upgrade、自動回滾、rollback、install 清理、uninstall；超時丟中文錯誤，不換版本。不加 bootstrap 重試。
- 假 launchctl 模擬延遲移除與虛擬時鐘，新增 7 項；修正前 7 failed，修正後 installer 39／39；全倉 660／0／660（負載 3.0，取鎖）。
- 範圍外：超時時舊服務已收到 SIGTERM，可能已停，訊息只說檔案在原位（記 QC-017）；`waitHealthy` 用真實時鐘。

## QC-035: 接入 New API 中轉站（文字 AI）

**Priority:** P2 | **Assignee:** Codex（使用者直接指派） | **Tags:** M2 | **Done:** 2026-11-19

- 新供應商 `new-api`：OpenAI 相容 Chat Completions，HTTPS、結尾 `/v1`、禁止重新導向；Base URL 與金鑰一起存 Keychain，唯寫。換憑證須重新確認告知，排隊中的舊任務不會送往新設定。遷移 0012（`ai_providers.credential_id`、`ai_jobs.credential_id`）。
- 設定頁新增 New API 列，編輯器 AI 面板可選文字供應商。新開發依賴 `@playwright/test` 與 e2e 測試。
- 總監驗收：typecheck、lint、prettier 通過；全倉 653／0／653（負載 9，取鎖）；e2e 1／1。結果仍為候選加 diff，不覆蓋原文。
- 未走原型核准（使用者直接指派）；未驗證：真實中轉站呼叫、遷移 0012 後回滾舊版。

## QC-032: 打包與安裝腳本

**Priority:** P1 | **Assignee:** qc-release | **Tags:** M3 | **Done:** 2026-11-18

- electron-builder 產出 ad-hoc 簽名 arm64 `qiu-creator.app`（262 MB；未簽名在 Apple Silicon 無法啟動，故用 `identity: '-'`）。
- 新套件 `packages/installer`，入口 `deploy/qc.sh <install|upgrade|rollback|uninstall>`：預設乾跑、`--yes` 才執行；只有真實 HOME 才碰 launchd；安裝前檢查埠、已載入服務、既有檔案；升級先備份（失敗中止），`/health` 驗新版，失敗自動回滾，保留 `server.prev`／`app.prev`；解除安裝不刪 `~/CreatorHub` 與日誌。
- 全倉 649／0／649（負載 4.57，取鎖）；試打包與臨時 HOME 冒煙全過。證據 `docs/evidence/qc032-packaging.md`。
- NOT_VERIFIED：真實 launchd、真實 /Applications 安裝、安裝後整合畫面、Gatekeeper，留給 QC-033。

## QC-034: ai-text 改寫接受測試的順序假設

**Priority:** P2 | **Assignee:** qc-test | **Tags:** backend

### 完成摘要

- 判定為測試的順序假設，不是產品缺陷：假服務依請求到達順序回應，AI 執行器並行 2 個任務，請求到達順序偶爾與建立順序不同。排除去重與結果寫錯（任務 id 不同、各只執行與請求一次）；對調排程可 3／3 確定性重現。
- 只改測試（+5／−1）：每個任務完成後才建立下一個，並斷言三個前提狀態；同類測試已檢查。低負載 30／30，全倉 617／617（基底即當時 main）。證據 `docs/evidence/qc034-ai-text-flake.md`。合併 2026-11-18。

## QC-031: 設定頁備份還原與建置版連線修正

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** M3, frontend

### 完成摘要

- 設定頁「備份」區：清單（種類、大小、完整性）、上次與下次每日備份、最近錯誤、目錄與「在 Finder 顯示」、立即備份、還原二次確認（預設焦點在取消）。App 層 BackupSession 追蹤還原：等服務重載後全 App 重新取資料；處理 409 `backup_failed`（明確「未還原」）、503 `restoring`、`restart_required`、逾時「再等一次」。顯示服務版本。
- 建置版 renderer 改由 `qc-app://renderer` 提供，CSP 依實際服務位址產生（QC-017 該條）；副作用：作品庫格狀／清單偏好首次回預設。
- 使用者 2026-11-18 核准原型缺口提案 15 項。Electron 實機對真實服務 33／33。NOT_VERIFIED：60 秒「再等一次」與外部還原事件只有單元測試、Finder 點擊、asar 打包後載入、launchd 自動重啟、VoiceOver。證據 `docs/evidence/qc031-*`。

## QC-020: mounts 「寫一半的檔案」測試依賴真實時間間隔

**Priority:** P3 | **Assignee:** qc-test | **Tags:** backend

### 完成摘要

- 根因：chokidar 寫入穩定判斷用真實時鐘，事件迴圈在負載下停頓超過穩定視窗就提早索引。MountService 加可注入 `Scheduler`（僅供測試，預設不變，+16／−4），測試改手動時鐘、事件驅動。突變檢查有效；壓力 30／30、低負載 20／20。證據 `docs/evidence/qc020-mounts-clock.md`。

QC-020、QC-031 一起合併後全部閘門通過，617／0／617（負載 13.7）。第一次合併驗證 tus「went silent」測試在負載升到 37 時失敗 1 次，單獨重跑 8／8 通過，不算數；再出現就開單。合併 2026-11-18。

## QC-030: 服務建置產物、SQLite 備份還原與睡眠保護

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** M3, backend

### 完成摘要

- 建置：esbuild 打包加原生模組，產物內附 Node（約 110 MB），可複製到任意目錄獨立執行；`/health` 回 commit 與 built_at（可選）。launchd 範本改指向安裝目錄；日誌由服務輪替（10 MB × 5）。
- 備份：每日線上備份與手動備份，三種（daily／manual／pre_restore）各留 14 份，完整性檢查；還原先做 pre_restore 安全備份（失敗回 409 `backup_failed`、不改任何東西），寫標記後在同一行程重建服務，開庫前替換資料庫，事件序號接續；無法重載時回 `restart_required`。還原期間寫入回 503 `restoring`。全部 owner-only。
- 崩潰恢復：SIGKILL 後重啟持久測試；防閒置睡眠用 `caffeinate -i -w`，有長任務才持有。
- NOT_VERIFIED（留 QC-033）：launchd 實機載入、合蓋與電源、真實睡眠喚醒。證據 `docs/evidence/qc030-ops.md`。
- 總監合併後全部閘門通過，586／0／586（負載 14.8）。合併 2026-11-18。

## QC-029: AI 任務的重啟沿用遠端檔與文字任務去重

**Priority:** P2 | **Assignee:** qc-backend | **Tags:** M3, backend

### 完成摘要

- 根因：服務關閉的中止被當成使用者取消，刪了遠端檔。改為關閉時保留 `remote_state`，重啟後先查遠端檔：處理中或可用且離到期 1 小時以上就沿用，否則刪舊檔重傳；未傳完的上傳同一根因，一併保留續傳。
- 改寫與平台候選：支援 `Idempotency-Key`；相同參數與 source_revision 的排隊或執行中任務直接回傳（`in_progress: true`），不重複計費。前端沿用回傳的任務即可，無需改動。
- 持久測試補在 `ai-video.test.ts`、`ai-text.test.ts`。總監合併後全部閘門通過，566／0／566（負載約 3）。合併 2026-11-18。

## QC-026: M3 驗收記錄

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M3

### 完成摘要

- 驗收四項全過：視頻原檔直接上傳、結果保存並跨重啟沿用；AI 不覆蓋原文（候選、409、可恢復、平台候選不寫入）；防重複（快取不計費、reanalyze 才計費、6 並行只 1 任務 1 上傳、冪等鍵）；任務狀態與失敗原因可見（429、金鑰無效、拒答、缺金鑰、未確認告知、處理失敗、取消重試、SIGKILL 重啟續跑）。
- 另測：金鑰不出現在回應、SSE、資料庫、資料夾、畫面與 web storage；所有 /ai 路由對 Agent 權杖 403；撤回告知或刪金鑰後排隊任務不送出；月度提醒不阻擋。API 層持久測試 23 項，Electron 實機 62／62 連續 4 次。
- 兩個觀察開為 QC-029。NOT_VERIFIED：真實 Gemini／Claude／GPT 呼叫與真實 Keychain（待使用者同意並自行存金鑰）、建置產物、本地模型。證據 `docs/evidence/qc026-acceptance.md`。
- 總監合併後全部閘門通過，557／0／557（負載約 4）。合併 2026-11-17。**M3 完成。**

## QC-027: 編輯器衝突對話框的版本號顯示相同

**Priority:** P2 | **Assignee:** qc-frontend | **Tags:** M3, frontend

### 完成摘要

- 根因：衝突對話框用 `baseRevision` 當「你的修改基於」，但收到遠端新版本或 409 後它已指向伺服器版本。改為記錄衝突開始時草稿的基準（`conflictBase`／`draftBase`），AI 採用帶候選的 `source_revision`。一般編輯的 409 同一根因，一併修。
- 持久測試 `conflict-base.test.ts`，Electron 4／4 附截圖。總監合併後 534／0／534。合併 2026-11-17。

## QC-025: AI 工作台頁與設定頁 AI 金鑰

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** M3, frontend

### 完成摘要

- AI 工作台：選視頻對話框、送出前確認（告知與費用分兩區，consent 成功才送出）、低解析度、重複分析提示（重新分析會計費）、上傳位元組進度與階段進度、取消、失敗重試、結果五區（時間點標需核驗與超出片長，點擊跳素材檢視器該秒播放）、月度用量與最近任務。
- 設定頁 AI 服務：每家金鑰 password 輸入，只在元件局部狀態、送出即清空、錯誤遮蔽；刪除與撤回告知二次確認；文字／視頻模型選擇；月度提醒金額；本地模型停用註明延後。QC-024「前往設定」直接捲到 AI 區。
- 15 項原型缺口依總監核可實作；與原型不同：拿掉範本選擇、「加入候選」改「複製」、拿掉「此服務不再詢問」。截圖在 `docs/evidence/qc025-acceptance.md`。Electron 實機 45／45。
- 總監合併後全部閘門通過，測試 529／0／529（負載約 3–7）。合併 2026-11-17。

## PT-20261117-002: QC-024 編輯器 AI 面板 8 個補充狀態

**Priority:** P2 | **Assignee:** qc-prototype | **Tags:** M3, prototype

### 完成摘要

- 照實作畫進 MacEditor（畫布第 33 版 1794963039-364c），帳本 approved（總監小型狀態補充授權）。畫布渲染 NOT_VERIFIED。回報的原型與實作不一致開為 QC-027、QC-028。合併 2026-11-17。

## QC-024: 編輯器 AI 改寫與平台標題候選介面

**Priority:** P1 | **Assignee:** qc-frontend | **Tags:** M3, frontend

### 完成摘要

- 編輯頁右側 AI 面板（`ai-session.ts` 邏輯、`AiPanel.tsx` 畫面）：改寫候選依句子 diff 逐處勾選、採用（⌘↩）／插入／重試／捨棄、生成中與停止、失敗重試、無候選、補充指令（組字中不觸發）、採用後復原（新 revision）；採用 409 轉為草稿並開衝突對話框。四平台標題候選，寫入時逐平台帶 base_revision，無版本先從原稿建立並列出新建平台。
- 原型未畫的 8 項依總監核可實作（金鑰／告知提示、供應商自動選擇、語氣輸入、標題分頁狀態、新建版本、復原後提示、409 草稿、選取擴展成段落），截圖在 `docs/evidence/qc024-acceptance.md`，待 qc-prototype 補登畫布。
- 與 QC-023 合併後補兩個錯誤碼訊息（`fix/qc024-ai-error-codes`）。Electron 實機 39／39。合併 2026-11-17。

## QC-023: Gemini 原生視頻理解

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** M3, backend

### 完成摘要

- `POST /assets/:id/ai/video-understanding`（只收素材 id）與 `…/estimate`：官方文件查證（2026-11-17）寫進 architecture，2 GB、時長、格式超限在送出前回 413／400／415，不在本機轉檔。
- 可續傳上傳自行實作（SDK 無進度與續傳），8 MiB 分段，進度事件；取消、429／逾時重試續傳，結束後刪遠端檔。結構化結果每個時間點標需核驗。
- 快取鍵 = 檔案雜湊＋任務類型＋提示詞版本＋模型＋解析度；命中不送不計費，`reanalyze` 才重送；進行中不重複。遷移 0010。
- 與 QC-024 一起合併後複跑：全部閘門通過，測試 515／0／515（負載約 30，無失敗）。證據 `docs/evidence/qc023-gemini-video-run.md`。合併 2026-11-17。

## QC-022: 文字 AI：標題／簡介／標籤候選與文章改寫候選

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** M3, backend

### 完成摘要

- 平台候選 `POST /works/:id/ai/suggestions`：一次呼叫產生四平台標題／簡介／標籤各 3 個，依 `PLATFORM_LIMITS` 附上限警告；不寫入，記下各平台版本號供前端帶 `base_revision` 採用。簡介暫用正文上限檢查。
- 改寫 `POST /works/:id/ai/rewrite`（潤色、縮寫、擴寫、語氣、自訂指令，全文或選取範圍）；採用 `POST /works/:id/ai/jobs/:jobId/accept` 由前端送最終全文，以 `source_revision` 為 base，過期回 409；新版本來源 `ai_accepted` 並記 `ai_job_id`，可恢復。停止與重試沿用 QC-021 的 cancel／retry。
- 原文以「素材非指令」包裝進提示詞；日誌中原文、結果、金鑰出現 0 次。遷移 0009，contracts 只增不改。
- 總監合併後複跑全部閘門通過，測試 476／0／476（負載約 3）。證據 `docs/evidence/qc022-text-ai-run.md`。合併 2026-11-17。

## QC-021: AI 任務基礎：供應商介面、Keychain 金鑰、任務佇列與用量記錄

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** M3, backend

### 完成摘要

- Gemini、Claude、GPT 三家 adapter 用官方 SDK（`@google/genai`、`@anthropic-ai/sdk`、`openai`），base URL 可注入，SDK 自帶重試關閉；本機假伺服器測通文字、結構化 JSON、拒答與安全攔截。Claude 預設開啟伺服器端拒答備援（`fallbacks: "default"`），總監已對照 Claude API 指引核實。
- 金鑰用 `@napi-rs/keyring` 存 Keychain，API 只能存刪不回傳，測試環境碰 Keychain 直接丟錯；帶版本號的首次使用告知，缺金鑰或未確認回 409。
- 獨立 AI 任務執行器（並行 2）：取消、重跑、冪等、SSE、重啟續跑，429／逾時／故障最多重試 3 次。費用：送出前估算、完成後估算實際、月度超額提醒不擋。`/api/v1/ai/*` 只限 owner。
- 總監合併後複跑 typecheck／lint／format 通過，測試 465／0／465（負載約 3）。證據 `docs/evidence/qc021-ai-foundation-run.md`。合併 2026-11-17。

## QC-018: markdown-editor-web 測試在高負載下逾時

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** M2, frontend

### 完成摘要

- 根因：第一個測試承擔 jsdom／CodeMirror／Lexical 冷啟動，pnpm 預設 4 套件並行造成約 36 行程搶 10 核。外部負載 20 對照：預設並行 4／4 逾時，一次一個套件 0／4。
- 修法：根目錄 `test` 改為 `pnpm -r --workspace-concurrency=1 test`，README 與 AGENTS.md 同步；未動逾時、斷言、重試。剩餘風險：外部負載 40 時單獨跑約 2／15 逾時（接受，於負載低時驗收）。證據 `docs/evidence/qc018-editor-test-timeout.md`。合併 2026-11-17。

## QC-019: 平台版本刪除後重建，版本號重用導致靜默覆蓋

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** M2, backend

### 完成摘要

- 平台版本 revision 單調遞增：刪除留墓碑列並佔一個 revision、歷史保留，讀取與列表對墓碑回 404，重建從 max+1 起算；整數 If-Match 不變，前端不用改。
- 回歸測試加上 QC-014 的 `it.fails` 轉為一般通過測試。驗收：總監合併後複跑 441／0／441。合併 2026-11-17。

## QC-014: M2 三方衝突與平台版本驗收

**Priority:** P1 | **Assignee:** qc-bugfix | **Tags:** M2

### 完成摘要

- API 層持久測試 `m2-three-party.test.ts`：托管與外部掛載作品的三方矩陣、六種先後順序、10 個並行存檔恰好 1 勝、恢復舊 base 409、檔案消失 409 `source_missing`、四平台互不串改。
- Electron 實機 38／38（連跑 5 次），腳本 `docs/evidence/qc014-run.sh`，紀錄 `docs/evidence/qc014-acceptance.md`。發現唯一缺陷即 QC-019。NOT_VERIFIED：建置產物啟動、極小時間窗跨行程寫入、FSEvents 延遲量化。合併 2026-11-17。

## QC-016: SSE external_revision 測試在高負載下逾時

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** M2, backend

### 完成摘要

- 根因：測試輔助 `collect` 訂閱 SSE 後只固定等 50 ms，高負載時連線晚於事件而漏收；伺服器行為正確未改。
- 修法：訂閱前取 `feed.latestSeq()` 當 Last-Event-ID、移除固定等待；新增延遲連線回歸測試（先紅後綠）。負載 25 對照：舊版 4／60 失敗、新版 0／60。證據 `docs/evidence/qc016-sse-external-flake.md`。合併 2026-11-17。

## QC-013: 四平台模擬預覽（M2 前端 3/3）

**Priority:** P0 | **Assignee:** qc-frontend | **Tags:** M2, frontend

### 完成摘要

- `packages/platform-preview`：純 TS 的 `buildPreviewModel()` 加四個模擬模板，畫面元件在 `./react`，不綁死 Electron；全部標「模擬」、無官方標誌。
- 平台預覽頁：各平台獨立 revision、自動儲存（組字中不存）、從原稿建立／重新產生（先確認）、即時超限警告；409 時由使用者選「載入最新」或明確「以我的修改覆蓋」（舊版留在歷史）。
- 驗收：總監合併後複跑 417／0／417（含 QC-016）；Electron 實機 20/20，證據 `docs/evidence/qc013-acceptance.md`。NOT_VERIFIED：實體輸入法、VoiceOver、雙實機視窗、上限是否符合真實平台、影片預覽、建置版。合併 2026-11-17。

## QC-009: 平台版本 API（M2 後端 2/2）

**Priority:** P0 | **Assignee:** qc-backend | **Tags:** M2, backend

### 完成摘要

- 四平台 PlatformVariant 存 SQLite（只追加歷史表做快照，單一交易），整數 revision；寫入需 base_revision 或 If-Match（缺 428、過期 409 附目前版本）。
- 規則草稿（不呼叫 AI）、單平台重新產生、刪除；`PLATFORM_LIMITS` 參考值放 contracts，超限照存並回 `warnings`，`checkVariantLimits()` 純函式供前端共用；SSE 事件；`client.variants`。
- 測試涵蓋四平台互不串改與並發 409。驗收：總監合併後複跑 397／0／397。範圍外：平台版本恢復 API、AI 產生平台版本（M3）。合併 2026-11-17。

## QC-011: Mac 作品管理與編輯完整化（M2 前端 2/3）

**Priority:** P0 | **Assignee:** qc-frontend | **Tags:** M2, frontend

### 完成摘要

- 作品庫即時刷新；外部修改提示（有未存修改或組字中暫停自動儲存，可比對合併）；版本恢復（diff 加確認，409 不覆蓋）；狀態與標籤走同一儲存佇列；檔案遺失唯讀與自動恢復；外部來源標示；Markdown 圖片走簽名網址（不載入外部 http 圖片）；素材引用。
- 驗收：總監合併後複跑 397／0／397；Electron 實機 31/31，證據 `docs/evidence/qc011-acceptance.md`。NOT_VERIFIED：實體鍵盤輸入法、VoiceOver、Finder 實開、簽名網址實機換新、外接硬碟拔除、建置版啟動。合併 2026-11-17。

## QC-010: 版本恢復、作品中繼資料與 Markdown 圖片解析（M2 後端 1/2）

**Priority:** P0 | **Assignee:** qc-backend | **Tags:** M2, backend

### 完成摘要

- 讀單一歷史版本、恢復為新 revision（帶 base_revision，衝突 409，不改寫歷史）；狀態與標籤 PATCH 補齊。
- `/works/:id/media` 解析托管與外部作品的相對圖片路徑（防穿越、不跟隨符號連結，外部圖片只登記不搬移）；`GET /assets/:id/works` 反查引用作品。
- `POST /api/v1/media/signed-urls`：HMAC 簽名網址綁定路徑、到期（1 小時）與權杖主體，撤銷權杖即失效；Bearer 路由不接受簽名，Range 行為一致。
- 驗收：總監合併後複跑 323／0／323。合併 2026-11-17。

## QC-012: Mac 素材庫、匯入任務與設定頁（M2 前端 1/3）

**Priority:** P0 | **Assignee:** qc-frontend | **Tags:** M2, frontend

### 完成摘要

- 素材庫（列表、檢視器、原圖與影音播放）、上傳（直傳與 tus）、URL 匯入、任務列表（進度、原列重試）、掛載管理、Agent 權杖（明文只顯示一次）；設定頁含服務狀態與托管目錄。
- 主程序 SSE 經 IPC 推給 renderer（共用通道）；媒體經 `assetMediaUrl()` 走主程序代理 `qc-asset://`（白名單 thumbnail／stream 加 UUID，Range 直通）。
- 原型中缺 API 的控制項不顯示，排入 QC-015、QC-004。驗收：總監合併 QC-010 後複跑 355／0／355；Electron 播放器實機 6/6。合併 2026-11-17。

## PT-20261117-001: M2 補充狀態（原型）

畫布第 31 版：外部檔案遺失、版本恢復確認、外部掛載來源標示、平台上限警告。總監依小型修改權限核准 2026-11-17；畫布實際渲染 NOT_VERIFIED。

## QC-007: 外部目錄掛載與資料夾監控（M1 後端 3/3）

**Priority:** P1 | **Assignee:** qc-backend | **Tags:** M1, backend

### 完成摘要

- `/api/v1/mounts`（管理限主權杖）與 CLI；外部 `.md` 只索引不搬移，拒絕 9 類不安全路徑（穿越、符號連結逃逸、CREATORHUB_HOME 等），符號連結一律不跟隨。
- Chokidar 監控（正式用 FSEvents，測試用 polling 後端避免系統事件延遲）；寫一半的檔案等寫完才索引；自身寫入不回授；啟動與每 10 分鐘重掃補漏。
- 改名以內容雜湊接回同一作品；刪除只標 missing（寫入回 409 `source_missing`），放回即恢復；卸載不動檔案。寫回外部檔前核對 revision，快照存在 library 內；原子寫入保留原檔權限位元。
- 驗收：總監合併後複跑全倉 276／0／276，typecheck、lint、format 通過；證據 `docs/evidence/qc007-mount-run.md`。範圍外：外部資料夾的圖片未索引；「檔案已遺失」介面待 M2。合併 2026-11-16。

## QC-006: URL 匯入、匯入任務與冪等（M1 後端 2/3）

**Priority:** P0 | **Assignee:** qc-backend | **Tags:** M1, backend

### 完成摘要

- `POST /api/v1/imports/urls`、`GET /api/v1/jobs/:id`、`POST /api/v1/jobs/:id/retry`；下載完走 QC-005 素材登記。
- SSRF：每跳只解析一次且全部須為公網位址，連線釘在已檢查的 IP（防 DNS 重綁定）；重定向最多 5 次逐跳重驗；擋回環／私網／鏈路本地／CGNAT／IPv4 對映 IPv6／NAT64／6to4／Teredo；Content-Type 白名單、大小與三段逾時。
- 冪等鍵（`works` 建立與 URL 匯入，每權杖一組；同鍵異內容 422；Agent 權杖未帶 428）。Agent 權杖分 `read`／`import`／`write`，未列路由預設只限主權杖，只存 sha256；`import` 權杖可查自己的任務。CLI `import url`、`jobs get`。
- 驗收：總監合併後複跑 200／0／200，typecheck、lint 通過；證據 `docs/evidence/qc006-curl-run.md`（只用本機假上游）。合併 2026-11-16。

## QC-002: Electron Mac 最小工程與編輯器（M0 前端）

**Priority:** P0 | **Assignee:** qc-frontend | **Tags:** M0, frontend

### 完成摘要

- `apps/mac`（Electron + React + Vite，只走 api-client）、`packages/markdown-editor-web`（MDXEditor，可視／原始碼切換、IME 安全）、`packages/platform-preview` 骨架、`packages/design-tokens`（核准的「暖白克制」token，Inter 隨附）。
- 作品庫（網格／列表、篩選、窄視窗）、編輯器（自動儲存、revision、歷史）、409 衝突對話框（查看差異、保留雙方、手動合併）、服務離線與重連、深色模式；關窗後服務照常。
- 驗收：總監合併後複跑全倉 262／0／262（含 apps/mac 40、markdown-editor-web 15），typecheck、lint、format 通過；證據 `docs/evidence/qc002-acceptance.md` 與 18 張截圖。
- NOT_VERIFIED：實體鍵盤系統輸入法、圖片顯示（待素材 URL 對應）、VoiceOver、與畫布並排比對、打包後執行。合併 2026-11-16。

## QC-008: 追查 tus 續傳偶發卡死（QC-005 遺留）

**Priority:** P2 | **Assignee:** qc-bugfix | **Tags:** M1

### 完成摘要

- 原始卡死 270 次壓力嘗試未重現（NOT_VERIFIED，推論為 tsx watch 重啟或舊 FileStore 非同步 mkdir）。
- 另修無聲斷線佔鎖：tus PATCH 加 60 s socket 閒置逾時（`tusIdleTimeoutMs` 可調），先紅後綠回歸測試；壓力腳本 `scripts/tus-stress.ts`。
- 驗收：總監複跑 114／0／114。合併 2026-11-16。

## QC-005: 素材庫、上傳與變更事件（M1 後端 1/3）

**Priority:** P0 | **Assignee:** qc-backend | **Tags:** M1, backend

### 完成摘要

- 素材 API；小檔直傳（≤32 MiB）與 tus 1.0 續傳；magic bytes 類型判斷、分類大小上限、sha256 去重；素材存 `library/assets/<id>/`，作品–素材關聯與排序。
- SQLite 持久任務佇列（重啟續跑、退避重試）：Sharp 縮圖（`cache/` 可重建）、ffprobe 元資料（缺席時降級，不打包 GPL 元件）。
- SSE `/api/v1/events`（header 鑑權、`Last-Event-ID` 補發）、FTS5 中文搜尋。
- 驗收：總監複跑 111／0／111，typecheck、lint 通過；curl 證據 `docs/evidence/qc005-curl-run.md`。偶發 tus 卡死未重現，另開 QC-008。合併 2026-11-16。

## PT-20261116-001: Mac 原型 v0.1 與視覺基線

使用者 2026-11-16 核准畫布第 24 版（8 張 Mac 畫板），視覺基線「暖白克制」已寫入 DESIGN.md。

## QC-001: 搭建 monorepo 骨架與 Mac 服務最小主鏈路（M0 後端）

**Priority:** P0 | **Assignee:** qc-backend | **Tags:** M0, backend

### 完成摘要

- pnpm 12 workspace、TS 5.9（typescript-eslint 尚不支援 7.x）、ESLint／Prettier／Vitest；contracts（Zod 4，第三章全部實體與作品 API DTO）、domain、api-client、agent-sdk（`creatorhub works create/list`）。
- mac-server：Fastify 5 + better-sqlite3（WAL、FTS5 trigram），只新增式遷移；Bearer 權杖（未設時建立 0600 權杖檔）；作品建立／列表／讀取／修改，原子寫入、每版不可變快照、`base_revision`／`If-Match` 衝突回 409、外部修改自動記為 `external` 版本；Range 視頻流；`/docs` OpenAPI；launchd plist 範本（未安裝）。
- 驗收：總監複跑 typecheck、lint 通過，測試 69／0／69；curl 證據 `docs/evidence/qc001-curl-run.md`。冪等鍵只有資料表唯一鍵，M1 匯入中心再強制。合併 2026-11-16。

