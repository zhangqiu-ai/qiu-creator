# QC-150 實網下載實測

- 日期：2026-11-29（使用者同日同意「下載實測」，由總監轉達）
- 程式：`main` ea2d02f（含 QC-150 e1a9a61），開發版 `src/main.ts`，未打包
- 資料目錄：scratchpad 下的臨時 `CREATORHUB_HOME`，臨時埠，隨機權杖；沒有碰 `~/CreatorHub`
- 只連 hf-mirror.com 與 huggingface.co（以及它們轉向的 Hugging Face CDN），只下載清單裡的 SigLIP 2 三個檔（共 412,538,967 bytes）
- 沒有上傳任何使用者內容，沒有呼叫其他第三方服務
- 機器：Apple M5，10 核心；這次實測和另一個任務的 e2e 同時在跑，下載速度主要受網路限制

## 1. HEAD：重定向鏈與最終主機

每個來源、每個檔都送了 HEAD，手動跟隨重定向，每一跳都用正式的 `hostAllowed` 檢查。檢查經過系統代理，代理位址沒有寫進輸出。

| 來源 | 檔案 | 重定向鏈 | 最終回應 |
| --- | --- | --- | --- |
| mirror | `onnx/vision_model_int8.onnx` | hf-mirror.com 308 → huggingface.co 302 → us.aws.cdn.hf.co 200 | octet-stream，94,737,653（相符） |
| mirror | `onnx/text_model_int8.onnx` | hf-mirror.com 308 → huggingface.co 302 → us.aws.cdn.hf.co 200 | octet-stream，283,438,275（相符） |
| mirror | `tokenizer.json` | hf-mirror.com 308 → huggingface.co 302 → us.aws.cdn.hf.co 200 | application/json，34,363,039（相符） |
| official | `onnx/vision_model_int8.onnx` | huggingface.co 302 → us.aws.cdn.hf.co 200 | octet-stream，94,737,653（相符） |
| official | `onnx/text_model_int8.onnx` | huggingface.co 302 → us.aws.cdn.hf.co 200 | octet-stream，283,438,275（相符） |
| official | `tokenizer.json` | huggingface.co 302 → us.aws.cdn.hf.co 200 | application/json，34,363,039（相符） |

所有主機都在允許清單裡：`us.aws.cdn.hf.co` 屬於 `*.hf.co`。沒有出現清單以外的主機。

**發現（事實）**：這次 hf-mirror.com 沒有自己提供檔案。它回 308，把請求轉到 huggingface.co，最後還是從 Hugging Face 的 CDN 下載。所以「鏡像」這個來源實際上和官方走同一條路。

**推論**：在這台機器、這個網路下，鏡像優先沒有帶來速度上的好處，只多了一跳。鏡像在別的網路下會不會自己出檔，這次沒有驗證。要不要調整來源，交給總監判斷，這次沒有改程式。

## 2. 從鏡像完整下載，中途暫停再續傳

走正式 API：先 `POST /api/v1/assets/semantic-model/download`；下載超過 120 MB 時 `POST …/pause`，等 3 秒，再 `POST …/download`，然後輪詢 `GET` 直到狀態變成 `ready`。服務的環境沒有代理變數，所以它讀的是 macOS 系統代理（`scutil`）。

| 項目 | 結果 |
| --- | --- |
| 下載前 | `not_downloaded`，proxy `{"mode":"system","unsupported":null}` |
| 暫停前 | 447.1 秒下載 120.3 MB，來源 `mirror` |
| 暫停 | 狀態 `paused`，磁碟上保留 120.3 MB（第一個檔已完成，第二個檔下載到一半） |
| 續傳 | 1032.2 秒下載剩下的 273.2 MB，只補沒下載的部分，已下載的沒有重抓 |
| 結果 | `ready`，來源 `mirror`，`attempts: []`（沒有換來源），`error: null` |
| 總計 | 393.4 MiB（412.5 MB），實際下載 1479.3 秒，平均約 0.3 MB/s |

服務在每個檔下載完成後都會核對 sha256，三個檔全部通過後狀態才會變成 `ready`，所以狀態變成 `ready` 就代表三個檔的 sha256 都對了。

**經過系統代理下載：已驗證**（`mode: system`）。代理位址沒有出現在狀態或日誌裡。

## 3. 鏡像不可用：改從官方來源下載

先停掉服務，刪掉 `tokenizer.json` 和 `ready.json`。接著在本機開一個測試用的 CONNECT 代理：連 `hf-mirror.com`（含子網域）一律回 403，其他連線照原樣轉給系統代理。最後重啟服務，並設 `HTTPS_PROXY` 指向這個測試代理。

| 項目 | 結果 |
| --- | --- |
| 結果 | 118.4 秒後 `ready`，來源 `official` |
| proxy | `{"mode":"environment","unsupported":null}` |
| attempts | `[{"source":"mirror","file":"tokenizer.json","code":"unreachable","message":"fetch failed"}]` |
| 服務經測試代理開過的主機 | hf-mirror.com（被擋）、huggingface.co、us.aws.cdn.hf.co |

官方來源補下載了 `tokenizer.json`（34.4 MB）並通過 sha256 驗證，另外兩個檔沿用。從 attempts 可以看到換來源的原因；從主機清單可以看到服務只開過允許清單裡的主機。

`HTTPS_PROXY` 的環境變數分支也一併驗證了。

## 4. 清理

- 臨時 `CREATORHUB_HOME` 和下載的模型都已刪除（腳本最後確認資料夾已不存在）。
- 服務和測試代理都已關閉，事後 `pgrep` 查不到殘留的程序。
- 測試腳本只在這次實測時用，沒有提交，用完就刪了。

## 未驗證

- PAC 和只有 SOCKS 的代理：這台機器沒有這種設定，標 `NOT_VERIFIED`。單元測試已涵蓋回報 `unsupported` 的情況。
- hf-mirror.com 自己出檔的情況：這次它只轉回官方，所以沒有遇到，標 `NOT_VERIFIED`。
