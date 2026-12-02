# QC-170 交付：v2 按 End 之後打字，字被插在點擊的位置

## Plan

1. 在 `QC_SHELL=v2` 重現 raw-syntax.spec.ts，記錄點擊、End、打字前後的焦點與選取。
2. 分清是產品還是測試；修根因，不放寬斷言。
3. 從 `e2e/v2-lane.json` 的 known 拿掉；`pnpm gate`。

## 根因（測試的假設不成立，產品沒有錯）

重現 3/3。逐事件記錄（capture 階段）：

```
 31 ms focusin  編輯區
 50 ms selchange 尾段。@1            ← 點擊落在「尾」「段」之間
365 ms keydown End prevented=false 尾段。@1
368 ms keyup End 尾段。@1            ← End 沒有任何 selectionchange
682 ms beforeinput insertText 新 尾段。@1
```

`End` 沒被任何處理器攔截（`defaultPrevented=false`），焦點一直在編輯區，但 macOS 上 `End` 是「捲到文件尾」，
不會移動游標（原生文字框也一樣）。所以游標停在點擊處。測試的意圖是「游標在段尾」，卻是靠兩件事：
`getByText('尾段。').click()` 點元素中心，再按 End。

- v1：段落元素撐滿整欄寬，中心落在文字右側的空白，游標本來就落在行尾，End 做不做都一樣，測試因此「通過」。
- v2：段落貼著文字寬，中心落在文字中間，游標停在「尾」之後。

所以不是 v2 編輯器的問題，也不是最小重現抓不到的時序：最小重現抓不到，是因為它們點的位置不同。

## 修正

`e2e/specs/raw-syntax.spec.ts`：到行尾改按 `Meta+ArrowRight`（macOS 的「到行尾」，
Playwright 對應 `moveToEndOfLine`）。斷言完全不動（仍要求寫入 `尾段。新增` 且各 raw 片段原樣）。
並把這支從 `e2e/v2-lane.json` 的 known 拿掉。

## 驗證

- 修前：`QC_SHELL=v2` 3/3 失敗，預期「尾段。新增」、實際「尾新增段。」。
- 修後：v2 `--repeat-each=6` 6/6 通過；v1 `--repeat-each=3` 3/3 通過。

## 範圍外（沒有改）

其他 spec 也用「點元素中心再按 `End`」定位游標：`adapt-v2`:158、`agent-live`:306、`data-protection`:95、
`editor-preview`:191、`editor-tabs`:448、`editor-v2-features`:186、`image-lightbox`:113。它們現在通過，
是靠點擊正好落在行尾之後；版面一變就會像這支一樣偏掉。建議之後統一用 `Meta+ArrowRight`（NOT_VERIFIED：沒有逐一量測這些）。

## gate 結果

```
gate:   ok   typecheck    123 s
gate:   ok   lint         195 s
gate:   ok   format        64 s
gate:   ok   e2e build      4 s
gate:   ok   unit          83 s  1829 passed / 0 failed / 1829 total, 12 packages
gate:   ok   e2e         1071 s
        normal: 192 passed, 0 failed, 0 flaky, 10 skipped, 202 total
        v2:      57 passed, 0 failed, 0 flaky, 29 skipped,  86 total (known 70)
        motion: 193 passed, 0 failed, 0 flaky,  9 skipped, 202 total
gate:   2173 s in all
```

## 設計參考庫

只改測試，無介面變更；不適用。
