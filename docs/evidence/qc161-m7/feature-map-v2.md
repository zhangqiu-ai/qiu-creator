# QC-161 M7：M0 功能映射全表在 v2 的位置（逐項打勾）

- 依據：[M0 功能映射表](../../qc161/m0/feature-map.md)（65 列）。
- 這份表只回答三件事：v2 在哪裡、功能是否齊全（不比 v1 少）、有哪個自動測試在 v2 驗過。
- 分支 `qc161-m7`（合入 origin/main 8d67e02，v2 lane 的 `known` 是 0）。由 M6 的表（[../qc161-m6/feature-map-v2.md](../qc161-m6/feature-map-v2.md)）更新。

## 怎麼讀

- **狀態**：
  - ✅：v2 有，且行為和 v1 相同或依決策改過。
  - M6 標 ✅＊ 的 14 列（v1 spec 當時還在 `known`），M7 時都改成 ✅：`known` 已清空，表中原本標「v1」或「known」的 spec 現在都在 v2 lane 跑，而且在 M7 的 gate 裡通過。這些 spec 也都不在 `v1Only` 裡。
- **測試欄**：列出在 v2 跑的 spec。v1 spec 只在沒有 v2 spec 時才列，並標「v1」。
- 這份表的根據是程式碼與 spec；沒有逐列手動重點。手動走過的部分見各批 m*.md。

## A. 左側導航

| # | 項目 | v2 位置 | 狀態 | v2 測試 |
|---|---|---|---|---|
| A1 | 全部作品（計數、Agent 工作中） | 側欄「作品 › 全部作品」，計數中性，Agent 工作中有點 | ✅ | shell-v2、layout-matrix-v2 |
| A2 | 未分類 | 側欄「作品 › 未分類」 | ✅ | shell-v2 |
| A3 | Agent 提案（徽章） | 側欄「作品 › Agent 提案」，徽章照舊；提案頁 v2 外形（M6 第二批） | ✅ | shell-v2、pages-v2、layout-matrix-v2（M6 第三批加入） |
| A4 | 項目區（折疊、新增、F2、⌥↑↓、拖曳、拖作品＝加入、右鍵、封存群組） | 側欄「項目 ＋」，元件沿用 | ✅ | shell-v2、shell-v2-sidebar-width；v1：library-projects、projects-motion（v2 lane） |
| A5 | 項目分組、系列 | 項目頁內 | ✅ | layout-matrix-v2（project 頁）；project-groups 在測試專員 b116924 移出 known，合併後是 ✅ |
| A6 | 素材庫 | 側欄「工具 › 素材庫」 | ✅ | shell-v2、assets-v2、pages-v2 |
| A7 | 匯入任務 | 素材庫頁首入口；素材檢查器底部「匯入任務」（M6） | ✅ | shell-v2、assets-v2、layout-matrix-v2 |
| A8 | AI 工作台 | 側欄「工具 › AI 工作台」 | ✅ | shell-v2、layout-matrix-v2 |
| A9 | Prompt | AI 工作台頁首「Prompt 庫」 | ✅ | shell-v2、pages-v2、layout-matrix-v2 |
| A10 | 回收站 | 側欄底部工作區選單 | ✅ | shell-v2、pages-v2、layout-matrix-v2 |
| A11 | 設定（⌘,） | 側欄底部工作區選單；⌘, 照舊 | ✅ | shell-v2、layout-matrix-v2（9 個分頁） |
| A12 | 本機服務狀態 | 側欄底部，正常時弱化 | ✅ | shell-v2 |
| A13 | 側欄收起、寬度 | 208（180–320），⌃⌘S，小於 900 是圖示列 | ✅ | shell-v2-sidebar-width、shell-v2 |
| A14 | 搜尋作品 ⌘K、新建作品 ⌘N | 側欄頂部；⌘K、⌘N 全域 | ✅ | shell-v2、states-v2、shortcuts-v2 |

## B. 頂部視窗列與作品分頁

| # | 項目 | v2 位置 | 狀態 | v2 測試 |
|---|---|---|---|---|
| B1 | 側欄切換、‹ ›、⌘[ ⌘]、歷史清單 | 頂列左側 | ✅ | shell-v2；v1：window-chrome（v2 lane） |
| B2 | 作品分頁（閃一下、背景開、拖曳、改名、⌘1–9、⇧⌘[ ]） | 頂列分頁 | ✅ | work-v2；v1：editor-tabs（v2 lane） |
| B3 | 全部分頁選單 | 頂列分頁右側 | ✅ | v1：editor-tabs（v2 lane） |
| B4 | 關閉分頁的資料保護 | 同 v1 | ✅ | tab-restore、data-protection（alreadyV2） |
| B5 | 全螢幕 | 同 v1 | ✅ | v1：window-chrome（v2 lane） |
| B6 | 全域保存狀態 | 頂列右側，常駐顯示「已儲存」（不照 QC-071 的「已存不顯示、存完閃 2 秒」，依[決策 2026-12-02 · v2 儲存狀態常駐顯示](../../decisions.md)；v1 照舊）；失敗寫「儲存失敗」（M6） | ✅ | work-v2、states-v2、save-chip、ai-save-motion |

## C. 編輯器

| # | 項目 | v2 位置 | 狀態 | v2 測試 |
|---|---|---|---|---|
| C1 | 標題 | 正文第一行（800ms 存、組字不存、↩ 進正文；M6 起最多長到 4 行） | ✅ | editor-v2、states-v2 |
| C2 | 版本 r{n}、字數 | 字數在狀態列；r{n} 在屬性檢查器 | ✅ | editor-v2 |
| C3 | 儲存狀態 | 頂列與狀態列常駐（狀態列「已儲存 hh:mm」，打字後離開再回來，字數位置不動；依[決策 2026-12-02 · v2 儲存狀態常駐顯示](../../decisions.md)）；衝突常駐，旁邊有「對照」 | ✅ | editor-v2、states-v2、work-v2、save-chip、ai-save-motion |
| C4 | 狀態下拉 | 屬性檢查器 | ✅ | editor-v2 |
| C5 | 作品標籤 | 屬性檢查器 | ✅ | editor-v2 |
| C6 | 項目歸屬 | 屬性檢查器；模式列路徑 | ✅ | editor-v2 |
| C7 | 視覺／原始碼（⌘/） | 狀態列 | ✅ | editor-v2、shortcuts-v2（M6 第三批） |
| C8 | 格式工具列 | 精簡常駐＋「更多」，依寬度換兩行 | ✅ | editor-v2、layout-matrix-v2 |
| C9 | 插入（素材庫、上傳 ⇧⌘U、⌘V、拖入、`/`） | 工具列「插入」、素材檢查器；空作品「插入素材」 | ✅ | editor-v2-features、assets-v2、states-v2 |
| C10 | 斜線選單 | 同 v1 | ✅ | editor-v2-features |
| C11 | 選取工具列（AI 直接寫入可復原；⌘J；Prompt ⇧⌘K） | 浮動工具列＋「問 AI」 | ✅ | editor-v2、editor-v2-features |
| C12 | 配圖 | 「問 AI › 配圖」 | ✅ | editor-v2-features、ai-image-editor（已在 v2 lane，171a46a 起） |
| C13 | 409、外部修改、唯讀、Agent 工作中 | 同 v1；v2 儲存失敗不放橫幅（M6） | ✅ | data-protection、states-v2、editor-v2 |
| C14 | 貼圖編輯器 | 創作模式；空白狀態只有上傳與插入（決策） | ✅ | shortcuts-v2（⇧⌘U）、layout-matrix-v2；v1：image-post（v2 lane） |
| C15 | 視頻編輯器 | 創作模式 | ✅ | video-v2 |

## D. 右側邊欄 → v2 檢查器與模式

| # | 項目 | v2 位置 | 狀態 | v2 測試 |
|---|---|---|---|---|
| D1 | 側邊欄外框（⌥⌘0、⇧⌘P、⇧⌘I） | 檢查器（創作停靠，適配與發布是抽屜）；⇧⌘P 到發布 | ✅ | work-v2、editor-v2 |
| D2 | 預覽分頁 | 拆到適配（發布資料）與發布（刷到時、正文、交付） | ✅ | adapt-v2、publish-v2、mode-early-v2 |
| D3 | AI 分頁 | AI 檢查器（作用範圍、結果卡、建議清單）；失敗寫「原稿沒有被改動」（M6） | ✅ | editor-v2、states-v2 |
| D4 | 提案分頁 | 檢查器「提案」（有待處理時顯示徽章） | ✅ | editor-v2、agent-proposals（不在 known，v2 lane 會跑） |
| D5 | 歷史分頁 | 檢查器「歷史」 | ✅ | editor-v2 |
| D6 | 素材分頁 | 檢查器「素材」（篩選膠囊、匯入、匯入任務、插入；M6） | ✅ | assets-v2、editor-v2 |
| D7 | 屬性檢查器（新） | 檢查器「屬性」 | ✅ | editor-v2 |

## E. 平台

| # | 項目 | v2 位置 | 狀態 | v2 測試 |
|---|---|---|---|---|
| E1 | 平台分頁與標記 | 適配、發布的平台列（橫跨工作區） | ✅ | adapt-v2、publish-v2 |
| E2 | 跟隨 | 發布 › 正文畫面列 | ✅ | publish-v2 |
| E3 | 標題（跟隨、字數、優化標題） | 適配欄位組；AI 候選改成「優化標題」直接寫入（決策 M4-5） | ✅ | adapt-v2 |
| E4 | 摘要／描述 | 適配欄位組 | ✅ | adapt-v2、publish-v2（超長擋草稿箱） |
| E5 | 平台標籤 | 適配欄位組 | ✅ | adapt-v2 |
| E6 | 封面 | 適配欄位組 | ✅ | adapt-v2；publish-data 在測試專員 b116924 移出 known（對照表在 v2-spec-parity.md），合併後是 ✅ |
| E7 | AI 從正文提取（⌥⌘E） | 模式列「AI 智能完善」；一欄都沒寫入時就地重試（M6） | ✅ | adapt-v2、states-v2、shortcuts-v2 |
| E8 | 套用到其他平台 | 模式列「同步到其他平台」（多欄位） | ✅ | adapt-v2 |
| E9 | 刷到時 | 發布 › 刷到時 | ✅ | publish-v2 |
| E10 | 正文（縮放、截斷線、AI 縮寫） | 發布 › 正文 | ✅ | publish-v2；v1：editor-preview（v2 lane） |
| E11 | 公眾號排版 | 發布 › 正文畫面列「排版」 | ✅ | publish-v2；wechat-layout 在測試專員 b116924 移出 known（QC-175 的 helper 修好），合併後是 ✅ |
| E12 | 複製到公眾號（⇧⌘C）等 | 模式列「⋯ 更多交付動作」 | ✅ | publish-v2；wechat-layout 在測試專員 b116924 移出 known，合併後是 ✅ |
| E13 | 傳到草稿箱（⇧⌘D） | 模式列主按鈕（v2 主按鈕樣式，M6） | ✅ | publish-v2 |
| E14 | 409、舊正文覆蓋橫幅 | 同 v1，在發布資料 | ✅ | adapt-v2；publish-data 在測試專員 b116924 移出 known，合併後是 ✅ |

## F. 其他頁面與服務

| # | 項目 | v2 位置 | 狀態 | v2 測試 |
|---|---|---|---|---|
| F1 | AI 工作台 | v2 外形（M6 第二批） | ✅ | layout-matrix-v2、ai-workbench（不在 known，v2 lane 會跑） |
| F2 | Prompt 頁 | v2 外形；截斷提示 | ✅ | pages-v2、layout-matrix-v2、prompts-page 的 4 則（v2 lane）；known 只剩 prompts-page 的英文側欄那一則 |
| F3 | 素材庫 | v2 外形；截斷提示 | ✅ | pages-v2、layout-matrix-v2、assets、asset-search（不在 known，v2 lane 會跑） |
| F4 | 匯入任務 | v2 外形 | ✅ | layout-matrix-v2、assets-v2 |
| F5 | 回收站 | v2 外形；截斷提示 | ✅ | pages-v2、layout-matrix-v2 |
| F6 | 作品庫頁 | v2 外形；截斷提示；⌘N 全域 | ✅ | pages-v2、layout-matrix-v2、zoom-v2；v1：library-*（v2 lane） |
| F7 | 設定（含關於的設計樣本；M7 加回退開關） | 工作區選單 › 設定；欄位 36 高（M6） | ✅ | layout-matrix-v2（9 個分頁）、shell-switch |
| F8 | Agent 提案、直接寫入、即時狀態 | 提案頁、檢查器、卡片狀態 | ✅ | pages-v2、editor-v2、agent-proposals、agent-live（不在 known，v2 lane 會跑） |
| F9 | 快捷鍵 | 見 DESIGN.md「快捷鍵對照表（v2）」 | ✅ | shortcuts-v2 與表中各 spec |

## 結論

- 65 列在 v2 都有對應，沒有比 v1 少的功能。
- **65 列都是 ✅**，沒有 ✅＊。M6 的 14 列 ✅＊ 靠的 v1 spec，已由測試專員搬到 v2 lane（known 0，origin/main 8d67e02），在 M7 gate 的 v2 lane 全部通過（見 [m7.md](m7.md)）。
- 測試欄裡寫「v1：…」的 spec 現在也在 v2 lane 跑；之後 gate 方向翻轉（v2 成為主 lane）由測試專員另外交付。
