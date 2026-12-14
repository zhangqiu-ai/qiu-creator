# mobile-bot-parity 交付：iPhone 首頁與 Bot 頁對齊 ChatGPT App 的手感

2026-12-14，前端設計會話。依據 [規格](../../design/mobile/bot-parity/spec.md)，參考圖在 `ref/`（含使用者回饋圖 12～16）。分支 `mobile-bot-parity`，從 `origin/main` 7a89643e 切出。

## 最終狀態

### 1. 頁首（首頁與 Bot 頁共用同一套）

改動在 `AiBotScreen.tsx`、`GlassHeaderMenu.tsx`、`lib/headerMenu.ts`。

- **左右兩顆鈕拿掉。** 中央是 72pt 的 B 短絨水滴頭像，名稱膠囊壓住頭像下緣 1/4。
  - Bot 頁名稱是「Bot」，首頁是「創作助手」。
  - 首頁原本頂部的「创作助手 ×」膠囊拿掉，換成同一套頁首。
- **選單只從名稱膠囊打開。** 膠囊是按鈕，讀屏念「Bot，打開選單」，並帶展開狀態。
  - 選單是液態玻璃彈出層：iOS 26 用系統玻璃 `GlassView`，從膠囊位置以扁形展開成面板。
  - 點外面、VoiceOver 的跳出手勢或選一項都會關閉。選了項目，等選單關完才開對應的頁面。
  - 選單內容：
    - Bot 頁：選擇作品、模型與記憶。
    - 首頁：對話設定（綁了作品時顯示作品名稱）、模型與記憶。
    - 首頁卡片牆展開時，最上面多一項「收起建議」。這就是原本膠囊上的「×」，它的功能是收起卡片牆，不是關閉某種模式；往下拉的手勢也照舊能收。
- **頭像只用來互動，點了不出選單。**
  - 點一下：擠壓回彈加開心眨眼，一次 light 觸覺。
  - 撫摸（從頭像上開始、移動 8pt 以上的拖動）：眼睛瞇成開心的弧形，頭跟著手指微傾（最多 7°），每移動 48pt 給一次輕觸覺。
    - 姿勢每次都由手指位移直接算，不累加；放開後彈回待機。
    - 長時間撫摸不會卡住或累積變形，有單元測試（500 次來回）。
  - 減少動態效果：只切換開心表情，不傾斜、不擠壓。
  - 讀屏：頭像標成「Bot 頭像」，並提供「摸摸 Bot」動作。
  - 手勢只認頭像範圍內開始的，不影響列表捲動。
  - 「絨毛被順過的光澤」沒做：貼圖是預算好的，做光澤要另外一層動態高光，這次先不加。`NOT_VERIFIED`

### 2. 頁首層級與漸進模糊

對照圖 16 的問題修正，改動在 `ProgressiveBlurOverlay.tsx`：
- 頁首（頭像、膠囊、模糊）在訊息列表之上。
- 頂部模糊加變淡一直全強度蓋到名稱膠囊下緣，再往下延伸 50pt 淡出，所以頭像和膠囊周圍沒有清晰文字。
- 模糊用三層 BlurView 加漸層遮罩，沒有硬邊；被蓋住的彩色氣泡變成柔和的色霧。
- 第一則訊息的頂部內距加大，沒捲動時會完整出現在頁首下方。

### 3. 訊息

- 色值從 ref 逐像素量出來，放在 `theme/chatPalette.ts`：

  | 項目 | 淺色 | 深色 |
  | --- | --- | --- |
  | 頁面 | 純白 | 純黑 |
  | 助手氣泡 | #F4F4F4 | #212121 |
  | 作者氣泡 | #02A8FF | #02A6FC |

- 字級 19pt、圓角 28、最大寬度 80%，時間分隔 15pt。
- 拿掉「已讀」。
- 回到最新：40pt 玻璃鈕，在輸入框上方 12pt，200ms 淡入並從 0.9 放大到 1。
- Markdown 清單氣泡高度量錯的 bug 已修。

### 4. 輸入框（兩頁同一個實作）

首頁和 Bot 頁原本就是同一個元件 `AiBotScreen` 裡的同一段輸入框，只依模式換 placeholder 和起草流程的文字鈕，沒有兩份。

- **系統液態玻璃**（`GlassView` regular）：
  - 不再疊白底或色調，後面的訊息會折射透進來（對照 ref 13、14）；
  - 不設成互動玻璃，打字不會觸發重繪；
  - iOS 26 以下改用 BlurView 加半透明白和細邊；減少透明度時是實心底。
- **青色光暈拿掉了。** 原因是底部的模糊把藍色氣泡糊成一團光。現在底部的模糊只作用在輸入框以下，輸入框後面交給玻璃自己折射，輸入框以下是乾淨的頁面色。
- **右側按鈕**：空白時是麥克風（按下打開鍵盤聽寫），有字時是黑色圓形送出鈕，兩者縮放淡入切換。
  - 修了一個 bug：Reanimated 的離場版面動畫會把離開的麥克風留在最上層，擋住送出鈕。改成兩層都常駐、只有顯示中的那層能點。
- placeholder：沒焦點時置中，聚焦時靠左。
- 輸入框跟著鍵盤在 UI 執行緒移動；鍵盤打開時分頁列藏起來。

### 5. 分頁列

改動在 `LiquidGlassTabBar.tsx`、`lib/tabLens.ts`、`TabBarIcons.tsx`。

- **液態玻璃鏡片**：
  - 按下或拖動時放大 1.15 倍，有色散彩邊，經過的圖示會放大；
  - 用彈簧移到目標項（damping 18、stiffness 220），會吸附，經過每一項都有 selection 觸覺；
  - 全部用 Reanimated 加 Gesture Handler 在 UI 執行緒跑。
- **Bot 分頁圖示**：換成頁首同一隻 B 的小版本，24pt 規則下用平滑輪廓。
  - 完全不動：不呼吸、不眨眼、不看向。
  - 選中 100%；未選中降到 55%，和其他分頁的灰色圖示一致。這是我的方案，兩種狀態見 `sbs/tab-bot-icon-states.png`。
- **launch-safety 守衛**：照你同意的方案 A，改成兩條：不得 render NativeTabs、不得在模組頂層執行 worklet。原因寫在測試裡，並註明 63de976e 的真正崩潰原因是 Hermes Intl 和 i18n。TabBarIcons 的守衛沒動。

### 6. 深色模式

照 spec 第 7 節：純黑底、深色玻璃、作者氣泡亮藍、模糊沒有硬邊。

### 7. 首頁卡片：只有方案，沒施工

`proposal/home-cards-proposal.png`，左邊是現況，右邊是方案。

- 現況：每張卡下方的按鈕重複了卡片標題。
- 方案：整張卡可點，拿掉重複的按鈕，標題列右側加「›」。版面和順序不變，四張卡一屏放得下。
- 讀屏：整張卡是一個按鈕，標籤是標題，說明是副標。

### 8. 深色模式回饋（ref 17、18）：待機放慢、兩顆鈕改玻璃、頁首壓縮

這一輪改了下面三項。和上面第 1、2 節衝突時，以本節為準。

#### 待機動作放慢

參數集中在 `lib/botMascotMotion.ts`：

| 項目 | 之前 | 之後 |
| --- | --- | --- |
| 眨眼 | 每 2.4–5.6 秒 | 每 5–9 秒 |
| 雙眨機率 | 22% | 8% |
| 看左看右 | 每 1.8–4.2 秒 | 每 15–25 秒 |
| 呼吸幅度 | 2.8% | 1% |
| 沒人互動時的小跳、點頭 | 有 | 關閉（`IDLE_PLAYFUL_ENABLED = false`） |

- 忙碌時的間隔是平常的一半：眨眼 2.5–4.5 秒，看向 7.5–12.5 秒。
- 點一下和撫摸的反應不變。
- 單元測試驗證所有間隔範圍，也驗證忙碌時不會比平常快超過一倍。

#### 名稱膠囊和「回到最新」改成系統液態玻璃

- 兩者都和輸入框一樣用 `GlassView`，上面不疊色調和底色，有折射和高光邊。
- iOS 26 以下改用 BlurView 加半透明底和細邊；減少透明度時是實心底。

#### 頁首壓縮

改動：
- 頭像 72pt 縮到 56pt。
- 名稱膠囊照比例縮小：高 30pt 縮到 24pt，字 17pt 縮到 14pt。
- 頭像頂端距安全區 4pt（之前 8pt）。
- 模糊區只到膠囊下方 12pt（之前 60pt），在這 12pt 內漸進變淡。
- 頁首內的頁面色遮罩加深到 0.92–0.99，深色模式頭像背後那片青色光暈拿掉了。
  - 那片光暈其實是捲到頁首下面的藍色作者氣泡被糊開的結果，頭像本身沒有光暈。
  - 現在最多剩氣泡邊緣通過那 12pt 時的一條很淡的細線。
- 首頁走同一段程式，一起變了。

量測（pt，iPhone 17 Pro，安全區頂端 62pt；從截圖逐像素量，與版面常數一致）：

| 量測 | 之前 | 之後 | 減少 |
| --- | --- | --- | --- |
| 安全區頂端到模糊區下緣（ref 18 的紅線） | 152 | 82 | **46%** |
| 安全區頂端到膠囊下緣 | 92 | 70 | 24% |
| 第一則訊息的頂部內距（從安全區算） | 142 | 86 | 39% |

證據：

| 檔案 | 內容 |
| --- | --- |
| `sbs/sbs-header-compact-before-after-dark.png`、`-light.png` | Bot 頁和首頁的前後對照。綠線是膠囊下緣，紅線是模糊區下緣 |
| `sim/compact-bot-{dark,light}-mid.png`、`sim/compact-home-{dark,light}.png` | 改後截圖 |
| `sim/mascot-idle-calm-30s.mp4` | 31.8 秒待機錄影 |

待機錄影逐幀分析（20fps，追蹤眼白像素）：
- 眨眼出現在 5.1、11.4、18.9、26.0 秒，間隔 6.3、7.5、7.1 秒。
- 眼神換方向出現在 13.1、30.9 秒，間隔 17.8 秒。
- 錄影期間沒有小跳或點頭。
- 呼吸 1% 用肉眼幾乎看不出來，沒有另外量。

## 新增依賴（要重建 dev client）

`expo-linear-gradient ~58.0.4`、`@react-native-masked-view/masked-view 0.3.2`，都是 MIT，已記錄在 `docs/dependencies.md`。

兩個都是原生模組，dev client 要重建：`npx expo run:ios`。

## 驗證

### 環境

- Simulator：iPhone 17 Pro（iOS 26.5），是我自己建的。
- 服務：臨時 `CREATORHUB_HOME` 加假 AI，預先寫入 5 輪 Bot 對話。
- 沒有碰 `~/CreatorHub`，沒有打真實 AI。

### Release 冷啟動（Reanimated 分頁列）

命令：

```
npx expo run:ios --configuration Release --device <UDID> --no-bundler
```

建置 19 分 26 秒。之後冷啟動三次，每次都是 terminate、launch、等 8 秒：

- 三次程序都在，畫面正常（`sim/release-cold-start-x3.png`）；
- `~/Library/Logs/DiagnosticReports` 沒有新增崩潰報告；
- 沒跑 eas，也沒上 TestFlight。

真機和 TestFlight 留給下次發版：`NOT_VERIFIED`。

### 並排圖

在 `sbs/`：

| 檔案 | 內容 |
| --- | --- |
| `sbs-header-mid-light.png`、`sbs-header-mid-dark.png` | 捲到中段時的頁首，對 ChatGPT ref 01、05 |
| `sbs-composer-glass.png`、`sbs-composer-tabbar.png` | 玻璃輸入框和分頁列，對 ref 13、14 |
| `sbs-home-vs-bot-light.png`、`sbs-home-vs-bot-dark.png` | 首頁對 Bot 頁：頁首、輸入框、分頁列同一套 |
| `tab-bot-icon-states.png` | Bot 分頁圖示的未選中和選中 |
| `sbs-01`、`02`、`04`、`05`、`06` | 回饋前拍的（頁首還有左右鈕）。訊息、輸入框聚焦、鏡片、深色的對照仍然有效，頁首以上面幾張為準 |

### Simulator 截圖

在 `sim/`：

| 檔案 | 內容 |
| --- | --- |
| `home-light.png`、`home-dark.png`、`home-dark-focus.png` | 首頁淺色、深色、輸入框聚焦 |
| `bot-light-mid.png`、`bot-dark-mid.png` | Bot 頁捲到中段 |
| `pill-menus-home-bot.png` | 兩頁的選單 |
| `mascot-72-32-24-*.png` | 頭像三種尺寸 |

### 錄影

在 `sim/`：

| 檔案 | 內容 | 量測 |
| --- | --- | --- |
| `avatar-pet-and-tap.mp4` | 撫摸頭像（開心眼加傾斜，放開回待機），再點一下（擠壓加眨眼） | — |
| `pill-opens-menu-home-and-bot.mp4` | 點膠囊開選單再關閉，首頁和 Bot 頁 | — |
| `composer-glass-chinese-typing-send.mp4` | 玻璃輸入框打拼音、選字「你好」、送出（服務端有收到） | 中位數 16.7ms，最長 93ms，出現在按鍵之間沒有畫面變化的時候 |
| `tab-lens-switch-drag.mp4` | 鏡片切換和拖動 | 鏡片本身 60fps；換頁那一刻有 93ms 和 152ms 的停頓（見範圍外發現） |
| `keyboard-and-return-to-latest.mp4` | 鍵盤升起和收起，加回到最新 | 輸入框逐幀貼著鍵盤 |
| `mascot-idle-sim.mp4` | 頭像待機 | 中位數 16.7ms，最長 26.7ms |

### 檢查與測試

mobile 的 typecheck、`eslint .`、prettier 都通過；單元測試 187／187。

新增和修改的測試：

| 測試檔 | 內容 |
| --- | --- |
| `header-menu.test.ts` | 點膠囊開選單、點頭像不開；選單開關；首頁「收起建議」；讀屏動作；分頁圖示靜止 |
| `bot-parity.test.ts` | 撫摸結束回到原狀、長時間撫摸不累加、減少動態效果只換表情、觸覺節奏；頭像在減少動態效果下的行為；貼圖尺寸；鏡片吸附 |
| `composer-trailing.test.ts` | 麥克風和送出鈕的切換 |
| `launch-safety`、`chat-viewport`、`shared-bot-conversation`、`bot-mascot-motion` | 舊合約改成新規格 |

## 範圍外發現（沒有修）

- **送出後沒捲到最新。** 送出後，或按「回到最新」時，`scrollToEnd` 會停在最後一則上方約 150pt，最新那輪被壓在輸入框下面；手動往下拖可以看到。原因應該在 `SharedBotConversation` 的閱讀位置邏輯（`maintainVisibleContentPosition` 加 `viewport.reset`），要另開任務查。
- **換頁卡頓。** 切到首頁或 Bot 時，UI 執行緒卡 90–150ms（debug 版），是對話頁整頁重新渲染造成的。我把換頁延後 120ms，讓鏡片先彈到位。
- **既有警告。** `AiBotScreen` 的 `useAnimatedStyle` 帶了相依陣列，會發警告；開發版每次啟動都有黃色 LogBox 提示。

## 設計參考庫

`qiuge-design` commit f8f3a58。查過的關鍵字：ai-chat、navigation、visual、feedback、Liquid Glass、漸進模糊、mascot、composer。

採用的卡片：
- `cases/awe-progressive-blur-navigation-boundary`：模糊不遮關鍵狀態，要有無模糊的退路。
- `cases/kubai-999-010-liquid-glass`：提供不透明的降級。
- `cases/liquid-gooey-detached-control-motion`：動畫過程中命中範圍要穩定，要有減少動態效果的版本。
- `cases/kubai-mascot-icon-composition`：先看小尺寸。
- `cases/kubai-999-012-message-bubble`：保留純色版作基準。
- `patterns/motion-spatial-continuity.md`：選單從膠囊展開，鏡片從按下的位置出發。

頭像三稿和選定的 B，見 [`mascot/README.md`](mascot/README.md)。
