# QC-143 語意模型實測（SigLIP 2 B/16-256 int8）

- **日期：** 2026-11-29。
- **同意範圍：** 使用者「同意下載實測」，由開發總監轉達。只下載 `onnxruntime-node` 和預設模型的三個檔，只用測試圖片，不讀使用者的素材庫。
- **機器：** Mac，Apple Silicon，只用 CPU，負載約 5–9。onnxruntime-node 1.31.1，Node 24.14。
- **腳本：** `services/mac-server/scripts/eval-semantic-model.ts`，資料放在臨時的 `EVAL_HOME`。
- **模型：** `onnx-community/siglip2-base-patch16-256-ONNX`，版本 `d1114256…`。三個檔共 412,538,967 B，都通過 sha256。模型放在 scratch 目錄，**沒有提交，用完已刪除**。

## 下載（產品本身的流程）

- **一般網路連不到：** 這台機器直連 huggingface.co 時，TLS 會被重設（`ECONNRESET`），要經過本機代理（`HTTPS_PROXY` 加 `NODE_USE_ENV_PROXY=1`）才下載得到。launchd 服務沒有代理設定，在中國大陸這類網路，使用者也可能完全連不到 HF。
  - **待決定：** 是否讓服務讀系統代理，或提供鏡像設定（例如 hf-mirror.com，已可用 `CREATORHUB_SEMANTIC_MODEL_URL`）。
- **連線常斷：** 經過代理時，下載中途斷了 3 次（`fetch failed`），每次都從 `.part` 用 Range 續傳，最後通過 sha256，狀態變成 `ready`。
  - 期間手動暫停一次（約 42 MB 時）再續傳，也正常。
  - 因為斷線很常見，**已加上自動重試**：失敗後分別等 2、10、30 秒，從磁碟上已有的部分繼續。測試「retries a dropped download from where it stopped」涵蓋這個情況。
  - 走代理時總共約 5 分鐘。

## 速度與記憶體（CPU）

| 項目 | 結果 |
| --- | --- |
| 向量維度 | 768（與 manifest 相符） |
| 冷啟動：兩個編碼器加 tokenizer 一起載入 | 593 ms |
| 冷啟動：改成延遲載入後，只載圖片編碼器 | 116 ms；第一次文字查詢再載文字編碼器 ≈ 550–660 ms |
| 單張圖片建向量 | p50 45–50 ms，p95 72–78 ms |
| 文字查詢建向量 | p50 12–14 ms，p95 16 ms |
| 透過產品建 29 張圖的索引（上傳 → 向量） | 2.0 s（約 70 ms 一張） |
| 記憶體：服務啟動 | 約 250 MB |
| 記憶體：只載圖片編碼器（背景建索引時） | 約 555 MB |
| 記憶體：兩個編碼器都載入（搜尋時） | 約 1.3–1.5 GB 峰值 |
| 記憶體：閒置釋放後 | 約 810 MB（釋放約 500 MB；配置器不會全部還給系統） |

- 文字編碼器本身約 600 MB（256k 字詞表），tokenizer.json 約 34 MB，解析後也佔不少。
- **已改成延遲載入：** 兩個編碼器各自在第一次使用時才載入，閒置 5 分鐘後釋放。背景建索引只會留著圖片編碼器。
- ONNX Runtime 的 `enableCpuMemArena` 和 `enableMemPattern` 對記憶體沒有影響，這次實測過。

## 準確度

- **測試圖片：** 共 29 張。
  - 風景：5 張，macOS 桌面圖。
  - 物件：6 張，加動物 2 張，取自 macOS 帳號圖片。
  - 食物：2 張 macOS 帳號圖片，3 張用 emoji 繪成。
  - 人物：4 張，用 emoji 繪成（卡通，不是真實照片）。
  - 介面截圖：4 張，取自本 repo 的 `docs/evidence`。
  - 中文文字海報：3 張，自己合成。
- **查詢：** 每類 2–3 句，簡中、繁中、英文各一。
- **注意：** 查詢會先轉成簡體，所以繁簡用字相同的查詢，結果也相同。

| 語言 | top-1 | top-3 |
| --- | --- | --- |
| 簡中 | 15/17（88%） | 17/17（100%） |
| 繁中 | 16/17（94%） | 17/17（100%） |
| 英文 | 16/17（94%） | 16/17（94%） |

- **漏掉的：**
  - 「音樂節海報」三種語言都沒排第一，英文連前三都沒有。海報上是文字，不是音樂節的畫面，模型認不出「音樂節」。
  - 簡中「牵着手的情侣」排第二。
- **結論：** 對這組圖片，SigLIP 2 的中文表現足夠，**不建議換模型**。
  - 卡通人物和合成海報都不是真實照片；真實照片上的表現 NOT_VERIFIED。
  - 從文字找海報，靠的是畫面而不是上面的字；查海報上的文字要靠 QC-142 的圖中文字（OCR）。

| 類別 | 語言 | 查詢 | top-1 | top-3 | 前三名（score） |
| --- | --- | --- | --- | --- | --- |
| 人物 | zh-Hans | 一个厨师 | ✓ | ✓ | person-chef 0.126，poster-coffee 0.073，screenshot-1 0.052 |
| 人物 | zh-Hant | 一位廚師 | ✓ | ✓ | person-chef 0.126，poster-coffee 0.090，poster-sale 0.070 |
| 人物 | en | a chef | ✓ | ✓ | person-chef 0.131，food-ramen 0.054，food-gingerbread 0.047 |
| 人物 | zh-Hans | 正在跑步的人 | ✓ | ✓ | person-runner 0.129，poster-coffee 0.087，screenshot-1 0.078 |
| 人物 | zh-Hant | 正在慢跑的人 | ✓ | ✓ | person-runner 0.113，screenshot-1 0.109，poster-coffee 0.107 |
| 人物 | en | a person running | ✓ | ✓ | person-runner 0.143，landscape-mountains 0.051，person-laptop 0.050 |
| 人物 | zh-Hans | 牵着手的情侣 | ✗ | ✓ | poster-coffee 0.111，person-couple 0.100，screenshot-3 0.095 |
| 人物 | zh-Hant | 牽著手的情侶 | ✓ | ✓ | person-couple 0.112，poster-coffee 0.097，poster-sale 0.084 |
| 人物 | en | a couple holding hands | ✓ | ✓ | person-couple 0.126，landscape-mountains 0.039，landscape-coast 0.033 |
| 介面截圖 | zh-Hans | 软件界面截图 | ✓ | ✓ | screenshot-2 0.143，screenshot-1 0.139，screenshot-3 0.137 |
| 介面截圖 | zh-Hant | 軟體介面截圖 | ✓ | ✓ | screenshot-3 0.144，screenshot-2 0.139，screenshot-4 0.138 |
| 介面截圖 | en | a screenshot of a software app | ✓ | ✓ | screenshot-4 0.137，screenshot-3 0.132，screenshot-1 0.126 |
| 介面截圖 | zh-Hans | 电脑程序的设置窗口 | ✓ | ✓ | screenshot-1 0.123，screenshot-2 0.123，screenshot-3 0.117 |
| 介面截圖 | zh-Hant | 電腦程式的設定視窗 | ✓ | ✓ | screenshot-3 0.126，screenshot-2 0.124，screenshot-1 0.123 |
| 介面截圖 | en | a settings window on a computer | ✓ | ✓ | screenshot-1 0.091，screenshot-2 0.085，screenshot-4 0.081 |
| 食物 | zh-Hans | 一碗拉面 | ✓ | ✓ | food-ramen 0.136，poster-coffee 0.080，poster-sale 0.064 |
| 食物 | zh-Hant | 一碗拉麵 | ✓ | ✓ | food-ramen 0.136，poster-coffee 0.080，poster-sale 0.064 |
| 食物 | en | a bowl of ramen noodles | ✓ | ✓ | food-ramen 0.146，food-fortune-cookie 0.037，food-sushi 0.020 |
| 食物 | zh-Hans | 寿司 | ✓ | ✓ | food-sushi 0.136，poster-coffee 0.062，poster-sale 0.053 |
| 食物 | zh-Hant | 壽司 | ✓ | ✓ | food-sushi 0.136，poster-coffee 0.062，poster-sale 0.053 |
| 食物 | en | sushi | ✓ | ✓ | food-sushi 0.131，food-ramen 0.069，food-pizza 0.044 |
| 食物 | zh-Hans | 一片披萨 | ✓ | ✓ | food-pizza 0.139，screenshot-1 0.064，poster-coffee 0.058 |
| 食物 | zh-Hant | 一片披薩 | ✓ | ✓ | food-pizza 0.139，screenshot-1 0.064，poster-coffee 0.058 |
| 食物 | en | a slice of pizza | ✓ | ✓ | food-pizza 0.141，food-gingerbread 0.053，person-chef 0.051 |
| 物件 | zh-Hans | 一把吉他 | ✓ | ✓ | object-guitar 0.115，poster-coffee 0.083，poster-sale 0.079 |
| 物件 | zh-Hant | 一把吉他 | ✓ | ✓ | object-guitar 0.115，poster-coffee 0.083，poster-sale 0.079 |
| 物件 | en | a guitar | ✓ | ✓ | object-guitar 0.125，object-piano 0.077，food-pizza 0.040 |
| 物件 | zh-Hans | 向日葵 | ✓ | ✓ | object-sunflower 0.125，poster-music 0.073，poster-coffee 0.068 |
| 物件 | zh-Hant | 向日葵 | ✓ | ✓ | object-sunflower 0.125，poster-music 0.073，poster-coffee 0.068 |
| 物件 | en | a sunflower | ✓ | ✓ | object-sunflower 0.144，object-rose 0.046，person-chef 0.041 |
| 物件 | zh-Hans | 钢琴 | ✓ | ✓ | object-piano 0.130，poster-coffee 0.071，poster-sale 0.066 |
| 物件 | zh-Hant | 鋼琴 | ✓ | ✓ | object-piano 0.130，poster-coffee 0.071，poster-sale 0.066 |
| 物件 | en | a piano | ✓ | ✓ | object-piano 0.144，object-guitar 0.055，landscape-beach 0.042 |
| 風景 | zh-Hans | 海边的日落 | ✓ | ✓ | landscape-beach 0.106，landscape-sunset 0.092，poster-music 0.076 |
| 風景 | zh-Hant | 海邊的夕陽 | ✓ | ✓ | landscape-beach 0.101，landscape-sunset 0.095，landscape-tree 0.071 |
| 風景 | en | sunset by the sea | ✓ | ✓ | landscape-beach 0.116，landscape-sunset 0.099，landscape-coast 0.076 |
| 風景 | zh-Hans | 岩石和一棵树 | ✓ | ✓ | landscape-tree 0.086，landscape-beach 0.052，poster-coffee 0.046 |
| 風景 | zh-Hant | 岩石與一棵樹 | ✓ | ✓ | landscape-tree 0.086，landscape-beach 0.058，poster-coffee 0.049 |
| 風景 | en | rocks and a lone tree | ✓ | ✓ | landscape-tree 0.083，landscape-coast 0.079，landscape-beach 0.068 |
| 風景 | zh-Hans | 海岸线 | ✓ | ✓ | landscape-beach 0.118，landscape-coast 0.112，landscape-sunset 0.090 |
| 風景 | zh-Hant | 海岸線 | ✓ | ✓ | landscape-beach 0.118，landscape-coast 0.112，landscape-sunset 0.090 |
| 風景 | en | a coastline | ✓ | ✓ | landscape-coast 0.131，landscape-beach 0.123，landscape-sunset 0.109 |
| 文字海報 | zh-Hans | 音乐节海报 | ✗ | ✓ | poster-sale 0.067，poster-coffee 0.061，poster-music 0.057 |
| 文字海報 | zh-Hant | 音樂節海報 | ✗ | ✓ | poster-sale 0.067，poster-coffee 0.061，poster-music 0.057 |
| 文字海報 | en | a music festival poster | ✗ | ✗ | landscape-beach 0.065，object-guitar 0.042，object-sunflower 0.034 |
| 文字海報 | zh-Hans | 咖啡买一送一 | ✓ | ✓ | poster-coffee 0.124，poster-sale 0.100，screenshot-3 0.089 |
| 文字海報 | zh-Hant | 咖啡買一送一 | ✓ | ✓ | poster-coffee 0.124，poster-sale 0.100，screenshot-3 0.089 |
| 文字海報 | en | buy one get one free coffee | ✓ | ✓ | poster-coffee 0.085，poster-sale 0.074，food-ramen 0.060 |
| 文字海報 | zh-Hans | 打折促销海报 | ✓ | ✓ | poster-sale 0.138，poster-coffee 0.078，poster-music 0.065 |
| 文字海報 | zh-Hant | 打折促銷海報 | ✓ | ✓ | poster-sale 0.138，poster-coffee 0.078，poster-music 0.065 |
| 文字海報 | en | a sale poster with discounts | ✓ | ✓ | poster-sale 0.105，poster-music 0.049，poster-coffee 0.048 |

## 相似度門檻

- 每個查詢中，**正確答案的最高分**：最低 0.030，中位數 0.126，最高 0.146。
- 每個查詢中，**錯誤答案的最高分**：最低 0.037，中位數 0.073，最高 0.111。
- 原本的 0.05 太低：拉麵的查詢會把咖啡海報（0.080）、截圖（0.060）、幸運餅乾（0.059）都放進「語意相近」。
- **已改成：** 絕對下限 **0.08**，並且只留與該查詢最高分相差 **0.04** 以內的結果（`textThreshold: 0.08`、`textMargin: 0.04`）。改了之後，透過產品查到的「語意相近」：

| 產品查詢 | 語意相近（score） |
| --- | --- |
| 海边的日落 | landscape-beach 0.106，landscape-sunset 0.092 |
| 一碗拉麵 | food-ramen 0.136 |
| a guitar | object-guitar 0.125 |
| 软件界面截图 | 四張截圖（0.134–0.143） |
| 音樂節海報 | （沒有；最高分只有 0.067） |
| 牵着手的情侣 | 咖啡海報 0.111 排第一，情侶 0.100 第二，後面還有 6 張接近的。這是弱查詢，這組會比較雜。 |

- 這組數字只在 29 張測試圖上量過。使用者的素材庫到幾千張時，分數分布可能不同，建議實際使用一陣子後再調整。

## 找相似（抽樣）

| 找相似：參考圖 | 前三名（score） |
| --- | --- |
| object-guitar | object-piano 0.669，food-gingerbread 0.610，object-basketball 0.606 |
| landscape-coast | landscape-sunset 0.760，landscape-mountains 0.752，landscape-beach 0.706 |
| food-ramen | food-sushi 0.752，food-pizza 0.739，person-chef 0.670 |
| screenshot-1 | screenshot-3 0.930，screenshot-2 0.930，screenshot-4 0.908 |
| person-chef | person-laptop 0.811，person-couple 0.781，person-runner 0.722 |
| poster-music | poster-coffee 0.747，poster-sale 0.612，screenshot-2 0.585 |

- 同類的圖都排在前面：截圖找截圖、海岸找海景、拉麵找其他食物、廚師找其他人物。
- 找相似的分數尺度和文字查詢不同（約 0.6–0.93），所以不設門檻，只用來排序。
