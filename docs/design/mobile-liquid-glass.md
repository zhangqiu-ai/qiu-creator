# qiu-creator 移動端（iPhone／iPad）Liquid Glass 視覺與工程規範

> **權威定位**：本文件是 `apps/mobile`（iPhone 與 iPad 共用 Expo SDK 58／React Native 0.88 工程）的視覺、材質、幾何、元件與工程落地完整規範，與全倉庫總綱 [DESIGN.md](../../DESIGN.md) 配套使用。Mac 桌面端維持既有 `DESIGN.md` v1／v2 規則不變；移動端實作前必讀本文件。
>
> **規範來源**：完整提煉並收斂自開源規範 [`Duoasa/Liquid-Glass-Design-Spec`](https://github.com/Duoasa/Liquid-Glass-Design-Spec)（`tokens.json`、`tokens.md`、`liquid-glass.md`、`components.md`、`surfaces.md`），並針對 iOS／iPadOS 觸控互動、Expo SDK 58 原生能力，以及 `qiu-creator` Mac v2 內容畫布色板（`#F7F7F8`／`#FFFFFF`／`#242429` 與深色對應色）完成跨端對齊。

---

## 1. 核心哲學與光學分層（Core Philosophy & Optical Layering）

Liquid Glass **絕不是**「把所有卡片和清單都套上半透明模糊」，而是一套嚴格區分**前景浮動控制折射層（Functional Chrome Layer）**與**背景純淨高可讀內容層（Clean Content Layer）**的光學系統。

移動端延續 `qiu-creator` 北極星——**內容優先、原稿神聖、狀態誠實**：玻璃只服務於「懸浮在內容之上的導航與操作控制項」，而承載使用者作品封面、Markdown 長文原稿、四平台模擬預覽與 AI 差異對照的內容卡片，必須保持純淨、銳利、零重影的單層表面。

### 1.1 四層光學堆疊架構

由上而下嚴格分為四層，禁止跨層混用材質：

```text
Layer 4 · 浮動液態玻璃控制層（Functional Liquid Glass Chrome）
          底部浮動膠囊 Tab Bar、頂部返回／動作圓鈕、ConnectionPill、
          iPad 浮動側欄、AI Bot 浮動輸入列與上下文膠囊、Sheet 頂部關閉鈕、語義微徽章
          → 原生 UIGlassEffect (regular / clear, interactive) 或封裝 BlurView + 鏡面受光邊 + 浮動投影
          → 並排玻璃控制項必須包入同一光學編組容器（GlassContainer, spacing: 8–10pt）

Layer 3 · 單層高可讀內容容器（Single-Layer Content & Reading Cards）
          作品卡、原稿閱讀與編輯區、四平台模擬預覽、AI 對話訊息與修改結果卡、設置頁分組卡
          → 嚴禁使用模糊玻璃！統一使用單層純淨表面（淺色 #FFFFFF、深色 #202024 或暗色內嵌 rgba(0,0,0,0.22)）
          → 外部與內部一律使用 0.5pt 髮絲分隔線（StyleSheet.hairlineWidth），禁止雙層線框

Layer 2 · 折射源與捲動邊緣羽化層（Refraction Source & Scroll-Edge Feather）
          延伸捲動至浮動玻璃列下方的作品封面、素材縮圖，以及空態／連線配對舞台的低飽和微極光
          → 提供豐富的低頻色彩折射源，搭配可調參數化頂／底羽化漸層，不疊死黑壓暗蒙版

Layer 1 · 應用畫布底座（App Canvas Base）
          與 Mac v2 完全對齊的中性底幕（淺色 bgApp #F7F7F8、深色 bgApp #1C1C20）
          → 確保正文、圖片與平台模擬預覽具備穩定色彩基準與 WCAG AA 對比度（≥ 4.5:1）
```

### 1.2 三大視覺黃金法則

1. **玻璃必須「有內容可折射」（Scroll-Under Refraction）**
   - 在純死黑或被切斷的空白灰塊上，液態玻璃會退化成廉價塑膠灰條。
   - 所有頂層列表、作品網格、素材瀑布流與對話訊息流，**必須全出血延伸至螢幕頂部與底部邊緣**（搭配對應的 `contentContainerStyle` 安全內距），讓封面色彩與卡片在捲動時自然流過浮動玻璃導航列與頂欄下方，產生真實邊緣折射。
   - 深色連線配對／首次引導舞台或媒體檢視器下方可鋪設低飽和暗色微極光（`auroraPresets`）或未加死黑蒙版的原圖縮圖，切勿在原圖上直接蓋一層 `rgba(0,0,0,0.42)` 死黑遮罩扼殺折射層次。
2. **嚴禁玻璃疊玻璃（No Glass-on-Glass）**
   - 任何浮動玻璃容器（例如 iPad 浮動側欄、底部 Sheet 或浮動面板）內部的資訊卡片、列表分組、輸入框或長文區，**必須使用單層非玻璃內嵌表面**（淺色 `bgSurface`／`bgHover`，深色 `darkSurface.insetCard` `rgba(0,0,0,0.22)`），杜絕雙重模糊造成文字發灰、邊緣混濁與 GPU 掉幀。
3. **常規玻璃（`regular`）與清透玻璃（`clear`）分工明確**
   - **`regular`（常規適應玻璃）**：移動端預設主力材質。用於底部浮動膠囊 Tab Bar、頂部導航浮動按鈕、`ConnectionPill`、iPad `PadSplitShell` 浮動側欄、AI Bot 浮動輸入列與上下文膠囊。自帶適應性微底染，在淺色與深色畫布、複雜圖文捲動背景下皆能穩定維持文字與圖示對比度。
   - **`clear`（高折射清透玻璃）**：僅限於全螢幕媒體檢視器（`ImageLightboxModal`、`VideoPlayerModal` 浮動控制列）、深色微極光配對舞台上的主／次玻璃按鈕，以及帶語義染色的小型發光微徽章（Micro-Badge）。**嚴禁在大段正文或亮白作品卡上方單獨使用無底染的 `clear` 玻璃**。

---

## 2. 收斂設計 Token 體系（Converged Design Tokens）

所有元件只引用語義 Token 名稱，嚴禁在業務畫面中硬寫裸色值、任意圓角或非標高度。

### 2.1 內容層色板（對齊 Mac v2 `v2Palettes`，淺／深雙主題）

內容層與 `@qiu-creator/design-tokens` 的 `v2Palettes` 保持 100% 跨端一致，讓作品與原稿在 Mac、iPhone、iPad 上呈現相同的安靜質感：

| 語義 Token | 用途 | 淺色（Light） | 深色（Dark） | 對比度門檻 |
| --- | --- | --- | --- | --- |
| `bgApp` | 全頁畫布底座、Inset-Grouped 列表背景 | `#F7F7F8` | `#1C1C20` | — |
| `bgSurface` | 單層作品卡、設置分組卡、AI 結果卡、表單底 | `#FFFFFF` | `#202024` | — |
| `bgPanel` | 次級面板、分段軌道、內嵌區塊底 | `#F5F5F6` | `#242429` | — |
| `bgHover` | 列表列按壓態、靜態搜尋框底色 | `#F0F0F2` | `#2D2D34` | — |
| `bgSelected` | 選中晶片、標籤膠囊、項目選中底 | `#E9E9ED` | `#34343B` | — |
| `borderSubtle` | `0.5pt` 單層卡片外框與內部髮絲分隔線 | `#E5E5E9` | `#35353C` | 裝飾分隔 |
| `borderControl` | 輸入框邊界、降低透明度模式下的控制項實線邊 | `#8C8C97` | `#6F6F7A` | ≥ 3:1 vs `bgSurface` |
| `textPrimary` | 標題、正文、選中導航文字與主圖示 | `#242429` | `#F0F0F3` | ≥ 4.5:1 |
| `textSecondary` | 摘要、副標題、欄位說明、未選中次級文字 | `#64646F` | `#B4B4BF` | ≥ 4.5:1 |
| `textMuted` | 時間戳、字數計數、未選中 Tab 圖示與輔助字 | `#686873` | `#A0A0AC` | ≥ 4.5:1 |
| `actionPrimary` | 內容層唯一主操作實心鈕、使用者對話氣泡（淺色） | `#242429` | `#ECECF0` | — |
| `onActionPrimary` | `actionPrimary` 上的反白／反深文字與圖示 | `#FFFFFF` | `#202024` | ≥ 4.5:1 |
| `accentAi` | **僅限 AI 語義**（AI Bot 標記、AI 寫入徽章、發光點綴） | `#6C58A8` | `#B5A4ED` | ≥ 4.5:1 |
| `statusSuccess` | 已連線、已同步、檢查通過、新增差異文字 | `#1A6E4F` | `#64C89B` | ≥ 4.5:1 |
| `statusWarning` | 重連中、待同步草稿、超出建議上限、Agent 修改 | `#85580F` | `#E5B66D` | ≥ 4.5:1 |
| `statusError` | 離線、409 衝突、同步失敗、刪除動作與差異刪除線 | `#B42323` | `#F08A88` | ≥ 4.5:1 |
| `statusSuccessSubtle` | 成功／新增差異柔和底色 | `#E3F1E8` | `#183223` | 配 `statusSuccess` |
| `statusWarningSubtle` | 警告／待處理柔和底色 | `#FBEFD9` | `#3A2B12` | 配 `statusWarning` |
| `statusErrorSubtle` | 錯誤／刪除差異柔和底色 | `#FBE7E4` | `#3D1C18` | 配 `statusError` |
| `hit` / `onHit` | 全文與拼音搜尋命中高亮標記 | `#FFE03D` / `#1C1B19` | `#F2C94C` / `#161615` | ≥ 4.74:1 |
| `focusRing` | 外接鍵盤與輸入框聚焦外環（`2pt`） | `#526AC8` | `#9BAEFF` | ≥ 3:1 |

### 2.2 液態玻璃材質、染色與光學描邊 Token（Liquid Glass Optical Recipes）

整合 `Duoasa/Liquid-Glass-Design-Spec` `tokens.json` 光學參數，並補齊淺色主題（Light Mode）與深色主題（Dark Mode）在 iOS 原生玻璃與 `expo-blur` 回退下的精確數值：

| 光學 Token | 淺色（Light） | 深色（Dark） | 降低透明度回退（Reduce Transparency） | 用途 |
| --- | --- | --- | --- | --- |
| `glass.regular.blurTint` | `systemChromeMaterialLight`（`intensity: 72`） | `systemChromeMaterialDark`（`intensity: 64`） | 停用 `BlurView` | 浮動 Tab Bar、頂欄膠囊、iPad 側欄、AI 輸入列 |
| `glass.regular.fill` | `rgba(255, 255, 255, 0.72)` | `rgba(32, 32, 38, 0.68)` | `#FFFFFF`（淺）／`#242429`（深） | `regular` 玻璃疊加底染（深色先鋪暗底防發渾） |
| `glass.clear.blurTint` | `systemUltraThinMaterialLight`（`intensity: 48`） | `systemUltraThinMaterialDark`（`intensity: 44`） | 停用 `BlurView` | 媒體檢視器浮動控制、深色舞台、微徽章 |
| `glass.clear.fill` | `rgba(255, 255, 255, 0.36)` | `rgba(16, 16, 20, 0.34)` | `#F5F5F6`（淺）／`#202024`（深） | `clear` 清透玻璃輕染色 |
| `glass.pillActive.fill` | `rgba(255, 255, 255, 0.96)` | `rgba(255, 255, 255, 0.14)` | `#E9E9ED`（淺）／`#34343B`（深） | 浮動膠囊 Tab Bar 與玻璃分段內選中滑塊 |
| `glass.rimTopLit` | 縱向 `rgba(255,255,255,0.92)` → `rgba(255,255,255,0.45)` + 外緣 `0.5pt rgba(36,36,41,0.09)` | 縱向 `rgba(255,255,255,0.24)` → `rgba(255,255,255,0.08)` → `rgba(255,255,255,0.04)`（`0.5–0.75pt`） | `1pt #8C8C97`（淺）／`1pt #6F6F7A`（深） | 鏡面受光高光邊（Specular Rim）；高對比度時深色提升至 `0.44 → 0.20 → 0.04`，淺色提升至 `rgba(36,36,41,0.28)` |
| `glass.shadowFloating` | `color: '#1C1C20'`, `opacity: 0.08`, `radius: 20`, `offset: (0, 8)` | `color: '#000000'`, `opacity: 0.38`, `radius: 24`, `offset: (0, 10)` | `opacity: 0.05`（淺）／`0.24`（深） | 底部浮動 Tab Bar、AI 浮動輸入列、iPad 浮動側欄 |
| `glass.shadowPill` | `color: '#1C1C20'`, `opacity: 0.06`, `radius: 10`, `offset: (0, 3)` | `color: '#000000'`, `opacity: 0.28`, `radius: 12`, `offset: (0, 4)` | 無額外擴散陰影 | 頂部浮動圓鈕、`ConnectionPill`、上下文膠囊 |
| `glass.textShadow` | `rgba(255, 255, 255, 0.45)`（`radius: 2, y: 0.5`） | `rgba(0, 0, 0, 0.32)`（`radius: 2, y: 0.5`） | `transparent`（自動歸零） | 直接漂浮於 `clear` 玻璃上的無底文字與圖示可讀性保護 |

#### 暗色舞台與媒體表面專屬 Token（源自 `Duoasa/Liquid-Glass-Design-Spec` `tokens.json`）

在全螢幕影片／大圖檢視器、深色連線配對卡或暗色玻璃浮層上，禁止使用高飽和刺眼純色，統一採用高明度柔和語義色（Luminous Pastels）與單層暗色內嵌表面：

- **Luminous Pastels（暗色表面語義強調色）**：
  - `accent.blue`：`#5C94FA`（資訊、連線路由點、預設光暈）
  - `accent.emerald`：`#4CDB90`（連線正常發光點、同步完成；玻璃微徽章染色 `accent.emeraldGlassTint` = `rgba(46, 219, 122, 0.40)`，實心回退 `#29B86B`）
  - `accent.amber`：`#FABE52`（重連中、待同步、超限提醒）
  - `accent.violet`：`#AD8FFF`（AI 語義深色舞台光暈，與 `accentAi` `#B5A4ED` 協調）
  - `accent.cyan`：`#52D1EB`（輔助提示、冰青微光）
  - `accent.coral`：`#FF7A75`（斷線錯誤、危險操作、移除確認）
- **暗色內嵌表面與玻璃按鈕染色階層**：
  - `darkSurface.insetCard`：`rgba(0, 0, 0, 0.22)`（降低透明度回退 `rgba(0, 0, 0, 0.40)`），外框 `0.5pt rgba(255, 255, 255, 0.07)`
  - `darkSurface.statusPill`：`rgba(0, 0, 0, 0.24)`（降低透明度回退 `rgba(0, 0, 0, 0.40)`）
  - `darkSurface.segmentTrack`：`rgba(0, 0, 0, 0.28)`（降低透明度回退 `rgba(0, 0, 0, 0.44)`）
  - `darkSurface.inputField`：`rgba(0, 0, 0, 0.36)`（降低透明度回退 `rgba(0, 0, 0, 0.50)`），聚焦描邊 `1pt rgba(255, 255, 255, 0.38)`
  - `glass.primaryButtonWhiteTint`（深色舞台主玻璃按鈕白染）：`rest: 0.92`、`hover: 0.98`、`pressed: 0.80`、`disabled: 0.38`；前景字色 `#0F0F0F`（停用 `#424242`）
  - `glass.secondaryButtonTint`（次要／圓形圖示玻璃按鈕）：深色白染 `rest: 0.06`、`hover: 0.12`、`pressed: 0.18`、`disabled: 0.03`；淺色墨染 `rgba(36, 36, 41, 0.05 / 0.09 / 0.14 / 0.02)`
- **低飽和微極光預設（`auroraPresets.*`）**：僅用於未配對連線引導首屏或 AI Bot 空態背景微光（`radialOpacity: 0.12–0.15`），絕不進入文章編輯器與作品閱讀區：
  - `brandBlue`：`stop0 (0.15, 0.39, 0.92)`、`stop1 (0.22, 0.74, 0.97)`、`stop2 (0.31, 0.27, 0.90)`
  - `substageIndigo`（AI 舞台）：`stop0 (0.26, 0.22, 0.79)`、`stop1 (0.51, 0.55, 0.97)`、`stop2 (0.43, 0.16, 0.85)`
  - `activeEmerald`（配對成功）：`stop0 (0.02, 0.59, 0.41)`、`stop1 (0.20, 0.83, 0.60)`、`stop2 (0.01, 0.52, 0.78)`
  - `warningAmber`（連線異常）：`stop0 (0.76, 0.25, 0.05)`、`stop1 (0.98, 0.57, 0.24)`、`stop2 (0.75, 0.09, 0.36)`

#### 捲動邊緣羽化梯度（Scroll-Edge Feather Gradient）

當頂部透明導航列或底部浮動膠囊列需要柔化後方捲動內容的硬切邊線時，可在浮動控制層下方疊加一條 `pointerEvents="none"` 的單向羽化漸層遮罩。依 `liquid-glass.md` §2.4 參數化生成，**禁止把單一範例數值寫死成不可調常數**：

- 可調參數：起始不透明度 `startOpacity`（`0..1`，淺色取 `bgApp` `#F7F7F8 @ 0.88`、深色取 `#1C1C20 @ 0.90`；媒體頂欄取純黑 `1.0`）、末端底染 `floorOpacity`（捲動邊緣歸 `0`，封閉頂殼取 `0.18`）、錨定比例 `anchorRatio`（預設約 `0.15–0.36`）、羽化過渡比例 `featherRatio`（預設約 `0.48–0.65`）、衰減指數 `curveExponent`（Hermite `smoothstep` 搭配 `1.4–2.0` 冪次衰減）。
- 約束：`anchorRatio + featherRatio <= 1.0`；過渡必須平滑無色帶斷層，且不能用死灰磨砂塊取代玻璃本體。

---

## 3. 幾何、連續曲率與同心圓標尺（Geometry & Concentric Radii）

### 3.1 連續曲率與原生解析形狀鐵律

1. **強制連續曲率（Apple Squircle）**：React Native 中所有帶 `borderRadius`（非正圓）的 `View`、`Pressable` 與 `BlurView`，**必須顯式設定 `borderCurve: 'continuous'`**（對應 SwiftUI `style: .continuous`）。
2. **只傳原生解析形狀給玻璃層**：液態玻璃元件只接受三種幾何形狀：
   - 連續圓角矩形（`borderRadius: radius.*`, `borderCurve: 'continuous'`）
   - 膠囊形（`borderRadius: 9999`, `borderCurve: 'continuous'`）
   - 正圓形（`width === height`, `borderRadius: width / 2`）
   - **NEVER** 對玻璃視圖套用多段自訂貝茲曲線 SVG Mask 或複雜挖孔路徑（原生 WindowServer／CoreAnimation 遇到非解析形狀會退回低解析度距離場，產生底角過曝亮點與鋸齒毛邊）。

### 3.2 同心圓角公式（Concentric Corner Formula）

任何發生內外嵌套的容器與子控制項，其內層圓角 $R_{\text{inner}}$、外層圓角 $R_{\text{outer}}$ 與中間內距 $\text{padding}$（$\text{inset}$）**必須嚴格滿足同心幾何公式**：

$$R_{\text{inner}} = \max(0,\ R_{\text{outer}} - \text{padding}) \quad \Longleftrightarrow \quad R_{\text{outer}} = R_{\text{inner}} + \text{padding}$$

| 移動端實際嵌套場景 | 外層圓角 $R_{\text{outer}}$ | 內距 $\text{padding}$ | 內層圓角 $R_{\text{inner}}$ | 幾何校驗 |
| --- | --- | --- | --- | --- |
| **浮動膠囊底部 Tab Bar → 選中膠囊滑塊** | 半高 `30pt`（高 `60pt`，`full: 9999`） | `4pt` | 半高 `26pt`（高 `52pt`，`full: 9999`） | $30 - 4 = 26$，兩端半圓圓心完全重合 |
| **AI Bot 浮動輸入列 → 左右 `36×36` 圓鈕** | `24pt`（`radius.3xl`，最小高 `48pt`） | `6pt` | `18pt`（`36×36pt` 正圓） | $18 + 6 = 24$，完美同心 |
| **iPad `PadSplitShell` 浮動側欄 → 選中導航列** | `24pt`（`radius.3xl`） | `12pt` | `12pt`（`radius.md`） | $24 - 12 = 12$ |
| **iPad `PadSplitShell` 浮動側欄 → 底部連線狀態卡** | `24pt`（`radius.3xl`） | `10pt` | `14pt`（`radius.lg`） | $24 - 10 = 14$ |
| **底部 Sheet（`24pt`）→ 底部主操作按鈕／分組卡** | `24pt`（`radius.3xl`） | `10pt`（緊湊）／`16pt`（標準） | `14pt`（`radius.lg`）／`12pt`（`radius.md`） | 緊湊同心 $24 - 10 = 14$ |
| **作品卡（`16pt`）→ 內縮封面縮圖** | `16pt`（`radius.xl`） | `6pt` | `10pt`（`radius.sm`） | $16 - 6 = 10$（若全出血貼頂則頂角跟外卡裁切） |
| **外觀三聯選擇磚選中框 → 內部縮略圖** | `10pt`（`radius.sm`） | `2pt` | `8pt`（`radius.xs`） | $10 - 2 = 8$ |

### 3.3 收斂圓角、高度、間距與安全區標尺

- **圓角標尺（9 檔收斂，源自 `tokens.json`）**：
  - `radius.xs` = `8pt`（縮略圖內層、緊湊選中塊、程式碼塊）
  - `radius.sm` = `10pt`（緊湊膠囊、分段滑塊、縮略圖選中框）
  - `radius.md` = `12pt`（設置分組卡、搜尋框、分段軌道、iPad 側欄導航列）
  - `radius.lg` = `14pt`（單層內嵌資訊卡、Sheet 標準 `44pt` 主／次按鈕、iPad 側欄底部卡）
  - `radius.xl` = `16pt`（作品卡、素材詳情卡、AI 結果與差異卡）
  - `radius.2xl` = `22pt`（浮動連線／引導面板、預覽外框）
  - `radius.3xl` = `24pt`（iPad 浮動側欄、AI 浮動多行輸入列、自訂 Sheet 頂角）
  - `radius.4xl` = `26pt`（展開態浮動島／大浮層外輪廓）
  - `radius.full` = `9999pt`（浮動底部膠囊 Tab Bar、圓形玻璃圖示鈕、`ConnectionPill`、篩選晶片、微徽章）
- **控制項視覺高度（4 檔嚴格收斂）與 `>= 44pt` 觸控鐵律**：
  - `size.control.xs` = **`20pt`**（唯讀語義微徽章，如「AI 填入」「首要」；不可單獨作為按鈕）
  - `size.control.sm` = **`28pt`**（`ConnectionPill`、緊湊狀態膠囊、Sheet 內 `28×28pt` 關閉圓鈕 —— **必須設 `hitSlop={8}` 使實際觸控熱區達 `44×44pt`**）
  - `size.control.md` = **`36pt`**（分段控制、篩選晶片、AI 輸入列內嵌發送圓鈕、次級工具鈕 —— **必須設 `hitSlop={4}` 使觸控熱區達 `44×44pt`**）
  - `size.control.lg` = **`44pt`**（主／次 CTA 按鈕、標準單行輸入框、頂欄獨立浮動返回／動作圓鈕 `40–44pt`）
- **間距階梯（`space.*`）**：
  - 只使用 `4 / 8 / 10 / 12 / 16 / 20 / 24 / 32 pt` 八檔（並排玻璃按鈕群標準間距 `glass.groupSpacing = 10pt`，緊湊頂欄 `8pt`）。
- **安全區浮動邊距（Safe-Area Floating Margins）**：
  - iPhone 頁面內容水平內距：`16pt`。
  - iPhone 浮動底部膠囊 Tab Bar：水平距螢幕邊 `20pt`（最大寬度 `420pt` 置中）；底部距螢幕底 `bottomOffset = Math.max(insets.bottom - 8, 12)`（Face ID 機型 `insets.bottom = 34pt` 時為 `26pt`，恰好浮於 Home Indicator 上方；Touch ID 機型為 `12pt`）。
  - iPad 浮動側欄：距左、上、下安全區各 `12pt`；右側主內容畫布水平內距 `24–32pt`。

### 3.4 字體排印與多語言防溢出

- **字型族**：UI 正文與控制項使用系統預設 SF Pro + PingFang TC／PingFang SC 級聯（不額外打包網頁字型）；等寬路徑、權杖、埠號與 Markdown 源碼使用 `SF Mono`／`Menlo`。
- **等寬數字鐵律**：所有延遲毫秒（`14ms`）、字數（`1,820 字`）、平台字數上限（`58 / 120`）、版本號（`r8`）、時間與百分比，**一律設定 `fontVariant: ['tabular-nums']`**。
- **移動端收斂字階**：
  - `micro`：`10pt`、`600`（微徽章、角標）
  - `caption`：`11pt`、`500`–`600`（浮動 Tab 標籤、`ConnectionPill`、輔助時間與版本）
  - `bodySm`：`13pt`、`400`、`lineHeight: 18`（卡片摘要、欄位說明、設置副標）
  - `body`：`15pt`、`400`–`500`、`lineHeight: 22`（設置列標題、AI 對話氣泡、表單輸入；緊湊作品卡標題 `15pt / 600`）
  - `cta`：`15pt`、`600`（`44pt` 主／次按鈕；緊湊按鈕 `14pt / 600`）
  - `navTitle`：`17pt`、`600`（導航頂欄標題、Sheet 標題）
  - `titleSm`：`20pt`、`600`（空態主標、分區大標）
  - `titleHero`：`26–28pt`、`700`、`letterSpacing: -0.35`（大標題頁首、原稿 H1；原稿正文 `16.5pt / lineHeight: 29` 與 Mac v2 對齊）
- **三語防溢出（繁體中文、簡體中文、English）**：
  - 英文標籤（如 `Settings`、`Assets`、`Reconnect`）比中文長 40%–80%：浮動 Tab 標籤固定單行 `numberOfLines={1}` + `allowFontScaling={false}`（或限制最大動態字級倍率 `maxFontSizeMultiplier={1.2}`），主內容區全面支援 Dynamic Type。
  - 單行狀態膠囊禁止把關鍵狀態詞硬截斷成無意義殘字；主／次操作按鈕允許 `numberOfLines={2}` 居中或 `adjustsFontSizeToFit`（`minimumFontScale={0.88}`）。

---

## 4. `qiu-creator` 移動端七大核心元件規範

### 4.1 浮動膠囊底部導航列（Floating Capsule Bottom Tab Bar）

iPhone 端（及 iPad `< 768pt` 窄視窗）頂層導航保留三個分頁。右側獨立的 AI 圓鈕進入全螢幕 `/ai-bot`，返回時保留原分頁。

| 順序 | 分頁名稱（中／英） | 路由標識 | SF Symbol（未選中／選中） | 核心職責 |
| --- | --- | --- | --- | --- |
| 1 | `作品` / `Works` | `works`（`index`） | `doc.text` / `doc.text.fill` | 全部作品與項目篩選、搜尋、進入三階段作品詳情與四平台預覽 |
| 2 | `素材` / `Assets` | `assets` | `photo.on.rectangle.angled` / `photo.fill.on.rectangle.fill` | 素材網格瀏覽、相簿／相機上傳、URL 匯入任務與素材資訊 |
| 3 | `設置` / `Settings` | `settings`（原 `connect` 升級） | `gearshape` / `gearshape.fill` | Mac 區網／遠端連線配對、預設 AI 模型與語言偏好、介面語言與外觀、關於 |

#### 幾何、材質與互動規格

- **雙模式落地架構**：
  1. **原生模式（iOS 26+ 系統級首選）**：Expo Router 58 提供 `NativeTabs`（`expo-router/native-tabs`），在 iOS 26+ 直接由 `UITabBarController` 渲染系統原生 Liquid Glass 浮動膠囊、流體折射滑塊與捲動自動微縮（`minimizeBehavior="automatic"`），iOS 18 自動回退 `blurEffect="systemChromeMaterial"`。
  2. **跨版本自訂浮動膠囊（`<LiquidGlassTabBar />`，用於跨 iOS 17–26 統一精確視覺控制或雙端一致膠囊外殼）**：
     - **外殼**：`position: 'absolute'`，高 `60pt`，左右距螢幕邊 `20pt`（最大寬 `420pt` 水平置中），底距 `bottomOffset = Math.max(insets.bottom - 8, 12)`，`borderRadius: 9999`，`borderCurve: 'continuous'`，內距 `padding: 4pt`，材質 `glass.regular` + `glass.rimTopLit` + `glass.shadowFloating`。
     - **選中滑塊（Active Sliding Pill）**：高 `52pt`（同心 $30 - 4 = 26$ 半高），寬度等於單一 Tab 槽位寬度，`borderRadius: 9999`，底色 `glass.pillActive.fill`（淺色 `#FFFFFF @ 0.96` 帶 `0 2px 6px rgba(0,0,0,0.06)` 微陰影；深色 `rgba(255,255,255,0.14)`）。切換分頁時以 Reanimated `withSpring` 連續滑動到位，並觸發 `hapticSelection()`。
     - **圖示與文字**：垂直置中 `gap: 2pt`，SF Symbol `21pt`，標籤 `11pt`（選中 `600`、未選中 `500`）。選中色為 `textPrimary`（`#242429`／`#F0F0F3`），未選中色為 `textMuted`（`#686873`／`#A0A0AC`）。
- **捲動穿透與底部安全內距（必守）**：
  - 導出常數或 Hook `useFloatingTabBarInset()` 回傳 `tabBarClearance = 60 + bottomOffset + 20`（約 `106pt`）。
  - 三個分頁的主 `FlatList`／`ScrollView` 一律設 `contentContainerStyle={{ paddingBottom: tabBarClearance }}` 與 `scrollIndicatorInsets={{ bottom: 60 + bottomOffset }}`，嚴禁在浮動 Tab Bar 上方切斷列表高度。
  - 進入二級全屏頁面（如 `work/[id]` 作品詳情與編輯器）或系統鍵盤彈出時，浮動 Tab Bar 自動隱藏，把空間完整還給閱讀與打字。

### 4.2 頂部導航與浮動控制群（Navigation Headers & Floating Action Controls）

- **透明捲動邊緣頂欄**：
  - 捨棄不透明白／黑塊頂欄與常駐 `1pt` 底部分隔線。
  - 首頁標題列隨內容自然排布或採透明捲動頂欄；頂部常駐浮動控制項（返回圓鈕、`ConnectionPill`、新建 `＋`、更多 `⋯`）以浮動液態玻璃膠囊呈現，距離安全區頂部 `insets.top + 6pt`、左右 `16pt`。
- **並排玻璃控制項編組（`LiquidGlassGroup`）**：
  - 頂欄右側若有 2 顆以上浮動玻璃按鈕（例如 `ConnectionPill` + 新建 `＋` 圓鈕，或詳情頁的「歷史」+「更多 `⋯`」），必須放入同一 `<LiquidGlassGroup spacing={8}>`（標準浮層 `spacing={10}`），統一對齊高度與光學間距。
- **`ConnectionPill`（Mac 連線狀態浮動膠囊）**：
  - 視覺高度 `28pt`（`size.control.sm`）或與頂欄 `36pt` 控制項同高配齊，觸控區透過 `hitSlop` 保證 `>= 44×44pt`，`borderRadius: 9999`，水平內距 `10pt`，材質 `glass.regular` + `glass.shadowPill`。
  - 內部由 `6×6pt` 語義狀態圓點 + `11.5pt / 600` `tabular-nums` 狀態字組成：
    - 已連線：`statusSuccess`（深色玻璃上用 `#4CDB90` 帶 `radius: 3` 微光）+ `區網 · 12ms` 或 `遠端 · 38ms`
    - 重連中：`statusWarning`（深色 `#FABE52`）+ `連線中`
    - 離線：`statusError`（深色 `#FF7A75`）+ `離線`（離線時膠囊可帶 `statusErrorSubtle` 極淡底染提醒，草稿保留本機）
    - 未配對：`textMuted` + `未連線`
  - 點擊觸發 `hapticLight()` 並立即重新探測端點或跳轉至連線設置。
- **搜尋框與篩選晶片列**：
  - 搜尋框高 `38pt`（觸控 `44pt`），圓角 `radius.md`（`12pt`, `borderCurve: 'continuous'`）；嵌於頁面頂部流內時採用與 Mac v2 對齊的安靜表面（`bgHover` 底 + `0.5pt borderSubtle`，聚焦時切 `bgSurface` + `1pt borderControl`），若在捲動吸頂浮動態則轉為 `glass.regular`。中文輸入法組字期間不發送遠端請求、不抖動結果列表。
  - 類型與項目篩選晶片列：高 `32pt`（`hitSlop={6}`），`borderRadius: 9999`；未選中為單層 `bgSurface` + `0.5pt borderSubtle`，選中為實心 `actionPrimary`（`#242429` 白字／深色 `#ECECF0` 深字），**不把篩選晶片也做成模糊玻璃**，避免與頂欄玻璃重疊。

### 4.3 iPad 雙欄浮動外殼（`PadSplitShell`）

- **響應式斷點**：視窗寬度 `width >= 768pt` 時啟用 `PadSplitShell` 雙欄外殼；當使用者在 iPad Split View 或 Slide Over 將視窗拉窄至 `< 768pt` 時，自動無縫切換回單欄版面與底部浮動膠囊 Tab Bar，不丟失當前開啟的作品、AI 對話或未存草稿。
- **左欄：浮動液態玻璃側欄（Floating Liquid Glass Sidebar）**：
  - 寬度 `248pt`（緊湊大屏 `240–260pt`），**不貼死螢幕邊緣**——四週留出安全浮動邊距（左 `12pt`、上 `max(insets.top, 12)`、下 `max(insets.bottom, 12)`），外圓角 `radius.3xl`（`24pt`, `borderCurve: 'continuous'`），材質 `glass.regular` + `glass.rimTopLit` + `glass.shadowFloating`。
  - 側欄內部結構（由上而下）：
    1. 品牌標題列與快速新建作品鈕（`36×36pt` 同心圓鈕）；
    2. 頂層四大導航項：`AI Bot`、`全部作品`、`素材庫`、`設置`（每列高 `42pt`，內距 `horizontal: 12pt`，選中態圓角嚴格同心 $24 - 12 = 12\text{pt}$ `radius.md`，底色 `glass.pillActive.fill`）；
    3. `0.5pt` `HairlineDivider`（左右內縮 `12pt`）下方的「項目」清單（帶 8 色圓點，點擊篩選右側作品庫）；
    4. 底部錨定單層連線狀態卡：距側欄底與左右各 `10pt`，同心圓角 $24 - 10 = 14\text{pt}$（`radius.lg`），採用單層非玻璃內嵌表面（淺色 `rgba(36,36,41,0.04)`、深色 `darkSurface.insetCard` `rgba(0,0,0,0.22)` + `0.5pt` 細邊），顯示 Mac 連線路由、延遲與同步狀態。
- **右欄：純淨內容畫布（Clean Content Canvas）**：
  - 背景固定為 `bgApp`（`#F7F7F8`／`#1C1C20`），不加任何背景模糊。
  - 在「作品」分區打開某件作品時，右欄直接呈現完整的三階段工作區（創作／適配／發布）或主從列表＋詳情，長文閱讀欄最大寬度 `720pt` 水平置中。

### 4.4 AI 創作助手（QC-251）

- 未選作品時，問候與長文計數在本機和配對的 Mac 之間處理。其他輸入保留原文，明確點選起草再建稿。模型只回話而正文仍空白時提供「繼續起草」，只重送同篇對話。已選作品時仍優先識別問候和篇數問題。統計取自有效長文各狀態的合計，包含空稿，排除回收站。無法辨認指定專案時提示澄清。
- 「繼續上次」先驗證作品可讀，再以 ID 恢復對話。僅將最近作品 ID 寫入 iOS 偏好設定，啟動後再驗證。配對變更清除此 ID。同一工作階段按作品保留輸入、閱讀位置和最近一次本機回覆。新對話保留 Mac 上的歷史。
- 訊息距底部不超過 48 pt 時，內容或鍵盤高度變化後跟到末行。向上閱讀時保留位置，提供「回到最新」。
- 「＋」明示插入原稿末尾，僅適用於託管長文。預覽確認後才插入。版本衝突保留選圖，載入新版後再次確認。移至回收站只提交作者確認的版本，衝突即停。
- 作品庫與素材分頁。手動刷新顯示結果，閱讀中有新作品可點提示回頂。視覺模式收合同名首個 H1，源碼保留。素材列按作品記住展開狀態。設置顯示原生版本，複製診斷只含版本與線路種類。

#### 設計參考

本機 qiuge-design `8332cb4`。查詢「長回答、鍵盤、聊天輸入、訊息氣泡、下拉刷新、回到頂部、最近刪除、素材庫、相簿、選圖、圖片選取、feedback、data-display」。下列做法為移植建議，不代表來源案例已驗證本 App。

- [llm_wiki](/Users/feature/code/qiuge-design/cases/llm-wiki-file-skill-chat-context/case.md) 的引用對象在手機改以可切換的作品與作用範圍呈現。
- [浮望](/Users/feature/code/qiuge-design/cases/fuwang-chat-growing-response-scroll/case.md) 的長回答閱讀區配合原生鍵盤高度與手動返回最新訊息。
- [枯白 017](/Users/feature/code/qiuge-design/cases/kubai-999-017-waiting-states/case.md) 的局部回饋用於列表更新與縮圖失敗。
- [Ramka](/Users/feature/code/qiuge-design/cases/ramka-lightbox-image-context/case.md) 的圖片預覽保留選取位置與目標作品。
- [Captae](/Users/feature/code/qiuge-design/cases/captae-download-queue-stage-inspector/case.md) 的分階段重試用於上傳成功後的插入衝突，避免重傳。

#### 對話介面

- **頂部上下文與模型浮動膠囊（Context-Switcher Glass Pill）**：
  - 懸浮於對話畫布頂部居中或左對齊（`top: insets.top + 8pt`），高 `34pt`（觸控 `44pt`），`borderRadius: 9999`，材質 `glass.regular` + `glass.shadowPill`。
  - 顯示查詢與創作、起草或當前作品與作用範圍；點擊打開底部 Sheet 切換綁定作品、輸出語言（跟隨原文／繁／簡／英）與可用模型。
- **對話訊息流與內容動作卡（Content Layer — 嚴禁模糊玻璃）**：
  - 畫布底色 `bgApp`，上下預留頂部膠囊與底部浮動輸入列 的穿透內距。
  - **使用者氣泡**：靠右對齊，最大寬 `82%`，實心 `actionPrimary`（淺色 `#242429` 白字；深色改用 `#34343B` `#F0F0F3` 字避免大面積刺眼亮白），圓角 `18pt`（右下角 `6pt`，`borderCurve: 'continuous'`）。
  - **AI 回覆與直接寫入結果卡**：靠左單層卡片，`bgSurface`（`#FFFFFF`／`#202024`）+ `0.5pt borderSubtle`，圓角 `radius.xl`（`16pt`）。
  - **原稿神聖與可撤銷呈現**：當 AI 對綁定作品執行改寫、縮寫或填入四平台變體時，結果卡必須標明：
    - `AI 已寫入正文 · r11 → r12`（附 `accentAi` `sparkles` 圖示與模型名、「寫入前已留快照」）；
    - 差異預覽區（刪除文字用 `statusErrorSubtle` 底 + `statusError` 刪除線；新增文字用 `statusSuccessSubtle` 底 + `statusSuccess` 底線）；
    - 底部同心動作列（`0.5pt` 髮絲線分隔）：「打開作品」與「一鍵撤銷」（呼叫版本恢復或 `variants/undo`）；若發生 `409` 版本衝突，卡片明確顯示衝突狀態與「查看對照」，絕不靜默覆蓋。
- **快捷指令晶片列（Quick-Command Chips）**：
  - 懸浮或排布於輸入列上方 `8pt` 的橫向單行捲動列（左右邊緣漸隱，隱藏捲軸）：如 `潤色全文`、`提煉公眾號摘要`、`生成小紅書標題`、`檢查發布清單`。晶片高 `32pt`（觸控 `44pt`），`borderRadius: 9999`，單層 `bgSurface` + `0.5pt borderSubtle`，左帶 `12pt` `accentAi` 圖示。
- **底部浮動液態玻璃輸入列（Floating Glass Composer Bar）**：
  - 全螢幕頁面不顯示底部 Tab Bar。平常避開底部安全區，當鍵盤彈出時，輸入列平滑跟隨停在鍵盤頂部上方 `8pt`。
  - 外殼幾何：左右外邊距 `16pt`，最小高 `48pt`（隨多行文字自動增高至最多 5 行約 `132pt`，之後內部捲動），外圓角 `radius.3xl`（`24pt`, `borderCurve: 'continuous'`），內距 `padding: 6pt`，材質 `glass.regular` + `glass.rimTopLit` + `glass.shadowFloating`。
  - 內部同心佈局：左側「`＋` 附加作品／素材」圓鈕 `36×36pt`（同心 $R = 18 = 24 - 6$，`glass.secondaryButtonTint`）；中間 `15pt` 多行 `TextInput`（**中文組字期間禁止外殼執行彈性縮放動畫**）；右側發送鈕 `36×36pt` 正圓（有文字時實心 `actionPrimary`，空值時停用淡化；明確起草時改用「建立並起草」，送出中停用並顯示轉圈）。

### 4.5 抽屜面板、模態框與彈出選單（Sheets, Modals & Popovers）

- **原生 Sheet 與把手規格**：
  - 表單、模型選擇、歷史版本（`RevisionHistorySheet`）、作品屬性（`WorkMetaSheet`）、封面挑選（`CoverPickerSheet`）與素材詳情（`AssetDetailSheet`）統一使用底部 Sheet 呈現。
  - 原生 Stack modal 優先開啟 `presentation: 'formSheet'`／`'pageSheet'`，`sheetAllowedDetents: [0.55, 0.92]`，`sheetGrabberVisible: true`；自訂 Modal Sheet 頂角為 `radius.3xl`（`24pt`, `borderCurve: 'continuous'`），頂部居中放置 `36 × 5 pt` 把手膠囊（`borderRadius: 9999`，`textMuted @ 0.32`），背景遮罩 `scrim`（淺色 `rgba(28, 27, 25, 0.36)`、深色 `rgba(0, 0, 0, 0.58)`）。
- **材質邊界（Glass Chrome vs Readable Sheet Body）**：
  - Sheet 主體畫布一律使用實心 `bgApp` 或 `bgSurface`，內部資訊區使用單層分組卡與 `0.5pt` 髮絲線，**禁止讓整張 Sheet 變成高透玻璃透出底下雜亂的正文行**。
  - Sheet 頂欄（高 `52pt`）：標題 `17pt / 600` 居中或左置，右上角關閉鈕採用 `28×28pt` 圓形玻璃圖示鈕（`hitSlop={8}` 補足 `44×44pt` 觸控區，`xmark` `12pt semibold`）。
  - Sheet 底部固定操作列：若需常駐主／次雙按鈕（如「取消」+「確認匯入」），按鈕高 `44pt`（`size.control.lg`），圓角同心 `radius.lg`（`14pt`），並排間距 `10pt` 包入 `<LiquidGlassGroup spacing={10}>`。

### 4.6 內容卡片與設置頁內嵌分組列表（Content Cards & Settings Inset-Grouped Lists）

- **作品卡與素材卡（Single-Layer Content Cards）**：
  - 底色 `bgSurface`（淺 `#FFFFFF`、深 `#202024`），外圓角 `radius.xl`（`16pt`, `borderCurve: 'continuous'`），外框 `0.5pt borderSubtle`（`#E5E5E9`／`#35353C`）。
  - 內部嚴守「單層容器」原則：標題（`15pt / 600` `textPrimary`，最多 2 行）、內文命中或摘要（`13pt` `textSecondary`，最多 2 行）、底部後設資料列（項目色點＋名稱、平台品牌圓角方塊圖標、同步狀態標籤、相對時間 `tabular-nums`）直接排布，**不在卡片裡面再畫帶邊框的子卡片**。
  - 有封面圖時：若貼齊卡片邊緣則隨外卡 `overflow: 'hidden'` 裁切；若為內縮縮圖（內距 `6pt`或 `12pt`），縮圖圓角按同心公式取 `10pt`（`radius.sm`）或 `8pt`（`radius.xs`）。
- **設置頁（`Settings`）Inset-Grouped List 規範**：
  - 頁面底色 `bgApp`（`#F7F7F8`／`#1C1C20`）。
  - 每個設置分組（Mac 連線與端點、離線同步佇列、AI 預設模型與語言、外觀與介面語言、關於）為單層 `bgSurface` 容器：水平外邊距 `16pt`，圓角 `radius.lg`（`14pt`, `borderCurve: 'continuous'`），外框 `0.5pt borderSubtle`。
  - 分組內部列高 `>= 48pt`，左右內距 `16pt`；列間統一使用 **`0.5pt` `HairlineDivider`（`borderSubtle`，左內縮 `16pt` 對齊標題起點）**，禁止使用 `1pt` 粗線。
  - 等寬配對碼／權杖／URL 輸入框（源自 `components.md` §6）：高 `44pt`（`size.control.lg`），圓角 `radius.md`（`12pt`），水平內距 `14pt`，字體 `SF Mono 14pt medium`，聚焦描邊 `1.5pt focusRing`；下方 `8pt` 緊接單行語義回饋（連線成功 `statusSuccess`／驗證中 `statusWarning`／失敗原因 `statusError`）。
  - 外觀三聯選擇磚（淺色／深色／跟隨系統，源自 `components.md` §7）：三欄等寬並排（間距 `10pt`），每磚上方為 `52pt` 高的介面微縮剪影（內圓角 `8pt` + `2pt` 間距 + 選中態外框 `1.5pt actionPrimary` 同心圓角 `10pt`；「跟隨系統」以左淺右深 50/50 斜切或直切拼合加 `0.5pt` 中線），下方 `12pt / 500` 標籤。

### 4.7 動效、觸覺回饋與四態無障礙降級（Motion, Haptics & Accessibility）

#### 動效參數表（Reanimated 4 統一封裝）

| 動效 Token | 曲線／彈簧參數 | 時長／縮放 | 適用場景 |
| --- | --- | --- | --- |
| `motion.press` | `Easing.out(Easing.quad)` | `90ms`，`scale: 0.985` | 標準玻璃按鈕、作品卡、列表列按壓 |
| `motion.iconPress` | `Easing.out(Easing.quad)` | `80ms`，`scale: 0.96` | 圓形玻璃圖示鈕、發送圓鈕按壓 |
| `motion.pillSpring` | `withSpring({ stiffness: 380, damping: 32, mass: 0.9 })` | `visualDuration ≈ 220ms`，無回彈 | 底部浮動 Tab Bar 選中滑塊、分段控制滑塊 |
| `motion.disclosure` | `Easing.bezier(0.22, 1, 0.36, 1)` | `240ms` | 檢查清單折疊、箭頭 180° 旋轉、輸入列高度伸展 |
| `motion.stageTransition` | `Easing.bezier(0.22, 1, 0.36, 1)` | `320ms`（退場 `180ms`） | Sheet／浮層進退場、作品三階段內容交叉切換 |
| `motion.numericSpring` | `response: 0.28s, dampingFraction: 0.84` | 約 `280ms` | 延遲毫秒、字數統計更新 |

- **三階段形態過渡原則**：當浮動膠囊發生大幅尺寸或內容切換（如頂部狀態膠囊展開詳情、輸入列切換多態模式）時，先以 `80–100ms` 淡出舊文字 → 外殼彈簧變形 → 落位後新文字以 `±3pt` 微移加淡入呈現，絕不讓文字在變形中途擠壓斷行。
- **無感搜尋與等待訊號**：等待狀態同一區域只出一個轉圈（Spinner），不疊骨架閃光加虛線框；載入超過 `300ms` 才顯示同尺寸靜態／淡脈衝骨架。

#### 四態渲染與無障礙降級矩陣（必守，嚴禁只寫單一分支）

每個液態玻璃封裝元件（`<LiquidGlassView>`、`<LiquidGlassTabBar>`、`<ConnectionPill>`）都必須自動響應系統環境，按以下四級優先序渲染：

| 優先級 | 觸發條件 | 背景材質渲染 | 邊框與文字陰影策略 |
| --- | --- | --- | --- |
| **1. 原生液態玻璃** | `iOS 26+` 原生宿主元件（如 `NativeTabs`、原生導航列；或已授權原生 `UIGlassEffect` 視圖）∧ `!reduceTransparency` | 系統原生折射玻璃（`regular`／`clear`，互動控制項開啟 `interactive`） | 由系統折射高光描繪邊緣；若系統開啟「增加對比度（Increase Contrast）」則補 `0.75pt` 高對比描邊 |
| **2. 系統材質回退** | `iOS 17–25` 或自訂 RN 浮動容器 ∧ `!reduceTransparency` | `expo-blur` `<BlurView>`（`systemChromeMaterial*` 或 `systemUltraThinMaterial*`）+ `glass.*.fill` 半透明底染 | 頂部受光漸層描邊 `glass.rimTopLit`（`0.5pt`）+ 浮動投影；`clear` 玻璃無底文字加 `glass.textShadow` |
| **3. 降低透明度（實心模式）** | `AccessibilityInfo.isReduceTransparencyEnabled() === true` | **完全停用 `BlurView` 與半透明疊色**，改為 100% 不透明實心填色（淺 `#FFFFFF`／`#F5F5F6`，深 `#242429`／`#202024`；選中滑塊 `#E9E9ED`／`#34343B`） | 明確 `1pt borderControl`（`#8C8C97`／`#6F6F7A`）實線邊框，`glass.textShadow` 歸零，確保對比度 ≥ 4.5:1 |
| **4. 減少動態效果** | `AccessibilityInfo.isReduceMotionEnabled() === true`（或 `useReducedMotion()`） | 維持當前第 1／2／3 級的視覺材質不變 | 所有按壓 `scale` 鎖定 `1.0`，滑塊位移與彈簧改為 `120ms` 原地透明度切換或直接到位；進行中 Spinner 保留 |

---

## 5. React Native／Expo SDK 58 工程實作配方（Engineering Recipes）

### 5.1 現有依賴直接落地（零未授權新增依賴）

`apps/mobile/package.json` 已內建完整所需能力：

- `expo-blur`（`~58.0.6`）：提供 iOS 原生 `UIVisualEffectView` 全系材質（`systemChromeMaterialLight/Dark`、`systemUltraThinMaterialLight/Dark`）。
- `expo-router`（`~58.0.34`）：提供 `expo-router/native-tabs`（`NativeTabs`，iOS 26+ 原生 `UITabBarController` 液態玻璃分頁列）與 `Stack` 原生 Sheet／Header 配置。
- `react-native-reanimated`（`4.7.1`）：驅動 UI 執行緒 120Hz ProMotion 膠囊滑塊彈簧、按壓縮放與鍵盤跟隨動畫，並提供 `useReducedMotion()`。
- `expo-symbols`（`~58.0.5`）：渲染原生 SF Symbols 圖示（回退向量圖示）。
- `expo-haptics`（`~58.0.8`）：提供 `selectionAsync`、`impactAsync`、`notificationAsync`。
- `react-native-safe-area-context`（`~5.11.1`）：計算浮動膠囊與 `PadSplitShell` 安全區偏移。

> **依賴邊界提醒**：若後續任務擬引入額外原生 `UIGlassEffect` 封裝套件（如 `expo-glass-effect`），必須依 `AGENTS.md` 先在 `docs/dependencies.md` 記錄版本、MIT 授權與替代方案並經授權；業務元件一律只呼叫 `apps/mobile/src/components/glass/`（或 `theme/`）下的統一封裝 `<LiquidGlassView>` 與 `<LiquidGlassGroup>`，不得在各畫面直接散落裸 `<BlurView>`。

### 5.2 iOS 浮動玻璃容器的「外陰影、內裁切」雙層結構（必守避坑）

在 React Native（iOS CoreAnimation）中，若在同一層 `View` 同時設定 `overflow: 'hidden'`（為了把 `BlurView` 裁成膠囊或圓角）與 `shadow*`，**iOS 會把外陰影直接裁切掉**！因此所有浮動液態玻璃元件 `<LiquidGlassView>` 必須採用雙層包裝：

```tsx
// Architectural pattern for <LiquidGlassView> in apps/mobile
// Outer View: positioning + floating elevation shadow + hitSlop (NO overflow: 'hidden')
// Inner View: borderRadius + borderCurve: 'continuous' + overflow: 'hidden' + BlurView + tint + 0.5pt rim border
<Animated.View
  style={[
    {
      borderRadius: resolvedRadius,
      borderCurve: 'continuous',
    },
    !reduceTransparency && elevationShadowStyle,
    outerStyle,
  ]}
>
  <View
    style={{
      borderRadius: resolvedRadius,
      borderCurve: 'continuous',
      overflow: 'hidden',
      backgroundColor: reduceTransparency ? solidFallbackColor : translucentTintColor,
      borderWidth: reduceTransparency ? 1 : StyleSheet.hairlineWidth,
      borderColor: reduceTransparency ? colors.borderControl : colors.glassRimBorder,
    }}
  >
    {!reduceTransparency && (
      <BlurView
        tint={resolvedBlurTint}
        intensity={resolvedIntensity}
        style={StyleSheet.absoluteFill}
      />
    )}
    {/* Top specular highlight hairline (1px top inner sheen in glass mode) */}
    {!reduceTransparency && (
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: 0,
          left: resolvedRadius * 0.35,
          right: resolvedRadius * 0.35,
          height: StyleSheet.hairlineWidth,
          backgroundColor: isDark ? 'rgba(255,255,255,0.26)' : 'rgba(255,255,255,0.88)',
        }}
      />
    )}
    {children}
  </View>
</Animated.View>
```

### 5.3 並排玻璃編組容器 `<LiquidGlassGroup>`

對應 `Duoasa/Liquid-Glass-Design-Spec` 的 `GlassEffectContainer(spacing: 10)`：凡是有 2 個以上浮動玻璃按鈕或膠囊並排（如頂欄右側、Sheet 底部雙按鈕），一律包入 `<LiquidGlassGroup spacing={10}>`（頂欄緊湊處 `spacing={8}`），統一共享無障礙狀態、對齊軸線，並在未來切換原生 `UIGlassContainerEffect` 時無縫獲得液態光學融合。

---

## 6. 反模式紅線（NEVER 清單）與交付自檢

### 6.1 十條絕對禁止的反模式（NEVER）

1. **NEVER 玻璃疊玻璃（Glass-on-Glass）**：禁止在浮動玻璃側欄、浮動輸入列或模糊面板裡面再放第二層 `<BlurView>`／`<LiquidGlassView>`。內部卡片與輸入區一律用單層實心或暗色微透內嵌卡。
2. **NEVER 把內容閱讀卡做成模糊玻璃**：作品卡、Markdown 編輯器、四平台模擬預覽、AI 對話氣泡與設置頁列表必須使用純淨 Mac v2 對齊色板（`#FFFFFF`／`#202024` on `#F7F7F8`／`#1C1C20`），絕不模糊化。
3. **NEVER 切斷捲動區底部導致玻璃下方空無一物**：列表必須延伸到浮動膠囊 Tab Bar 下方並配置 `paddingBottom: tabBarClearance`，禁止把列表停在 Tab Bar 上緣留出一塊死灰底。
4. **NEVER 在原圖或微極光折射源上蓋死黑 `rgba(0,0,0,0.42)` 壓暗蒙版**：會直接扼殺玻璃邊緣的色彩折射與通透感。
5. **NEVER 對玻璃視圖套用非解析自訂 SVG 路徑遮罩**：只允許 `borderCurve: 'continuous'` 的圓角矩形、膠囊（`9999`）與正圓。
6. **NEVER 違反同心圓角公式**：禁止外框圓角 `24pt`、內距 `10pt` 卻在裡面放一個 `24pt` 或 `6pt` 的不協調圓角（應為 `14pt`）。
7. **NEVER 在單層卡片內套第二層邊框或使用 `1pt+` 粗灰分隔線**：一組資訊只用一層容器，內部只用 `0.5pt`（`StyleSheet.hairlineWidth`）髮絲線。
8. **NEVER 在同一層 `View` 混寫 `overflow: 'hidden'` 與 `shadow*`**：必分外層陰影層與內層裁切層，否則 iOS 浮動陰影會被裁切消失。
9. **NEVER 出現小於 `44 × 44 pt` 的觸控目標**：視覺 `28pt`／`36pt` 的膠囊與圓鈕必須加 `hitSlop` 補足至 `>= 44×44pt`。
10. **NEVER 漏寫淺／深雙主題或漏寫 Reduce Transparency／Reduce Motion 降級**：禁止在元件裡寫死單一深色或單一淺色 `rgba`，也禁止在開啟「降低透明度」時仍渲染半透明模糊。

### 6.2 移動端 UI 交付自檢清單

- [ ] **雙層分離**：玻璃僅限浮動導航、頂欄膠囊、iPad 浮動側欄、AI 浮動輸入列與微徽章；作品卡、對話氣泡、編輯器與設置列表均為純淨單層表面，無玻璃疊玻璃。
- [ ] **Mac v2 色板對齊**：淺色（`#F7F7F8`／`#FFFFFF`／`#242429`）與深色（`#1C1C20`／`#202024`／`#F0F0F3`）均已實作，無硬寫裸色值，文字對比度 ≥ 4.5:1。
- [ ] **幾何與同心圓**：所有圓角帶 `borderCurve: 'continuous'`，只用 9 檔標準 `radius.*`，嵌套處滿足 $R_{\text{inner}} = \max(0, R_{\text{outer}} - \text{padding})$。
- [ ] **高度與熱區**：控制項視覺高度只用 `20 / 28 / 36 / 44 pt` 四檔；所有可點擊元件觸控區 ≥ `44×44pt`。
- [ ] **捲動穿透與鍵盤避讓**：三個分頁（`作品`、`素材`、`設置`）列表均可流暢捲過浮動 Tab Bar 下方且最後一項不被遮擋；鍵盤彈出與中文輸入法組字時 AI 輸入列跟隨平順、候選字不錯位。
- [ ] **iPad 雙欄與窄視窗退回**：`>= 768pt` 顯示浮動玻璃側欄 `PadSplitShell`，`< 768pt`（Split View／Slide Over）無縫退回單欄浮動 Tab Bar。
- [ ] **四態無障礙與多語言**：開啟 Reduce Transparency 變實心清晰框、開啟 Reduce Motion 鎖定縮放與彈簧；繁中、簡中、英文三語無按鈕截斷，數字全帶 `tabular-nums`。
