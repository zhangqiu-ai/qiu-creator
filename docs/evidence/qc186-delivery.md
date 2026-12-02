# QC-186 交付：v2 貼圖／視頻的平台字數膠囊點了沒反應

## Plan

1. 確認兩個編輯器的膠囊在 v2 做了什麼。
2. v2 照 `PublishGlance`：先 `askPlatform`，再 `setMode('adapt')`；v1 不變。
3. 加 e2e（貼圖與視頻各一，v1、v2 都跑）；`pnpm gate`。

## 根因

`ImagePostEditor.tsx` 與 `VideoWorkEditor.tsx` 的 `openPreview(platform)`（貼圖的張數膠囊 `LimitChip`、視頻的 `CountChip`，
例如「視頻號 10/9」「視頻號 18/16」）只做了 v1 的 `setPreviewAsk` 加 `side.show('preview')`。v2 沒有預覽分頁
（`EditorSide.tsx`：`offered` 濾掉 `preview`），所以點了沒有任何反應。

## 修正

兩個檔案各一個 `openPreview`，v2 時：

```ts
const frame = workFrame();
frame.askPlatform(work.id, platform);   // 預覽（舞台）答一次 seq，選中那個平台
frame.setMode(work.id, 'adapt');        // 進到適配
return;
```

和 `PublishGlance` 的 `toAdapt` 同一種做法；v1 的分支不動。每個檔案多 7 行。

## 測試

新增 `e2e/specs/count-chip-platform.spec.ts`（貼圖、視頻各一條，兩個殼都跑；測試依 `QC_SHELL` 選 v1 的預覽分頁或 v2 的適配平台列）：

- 貼圖：10 張不同顏色的圖，按「視頻號 10/9」→ v1：預覽的視頻號分頁被選中；v2：模式是 `adapt`，平台列的視頻號被選中。
- 視頻：標題 18 字，按「視頻號 18/16」→ 同上。
- 修前（還原兩個編輯器）：v2 兩條都紅（模式停在 `create`），v1 兩條過；修後 v1、v2 都過。
- 這兩個編輯頁的既有 spec（`image-post`、`video-work`）本來就有 v2 的膠囊步驟，但它們在 v2 lane 的 known 還等
  QC-185（v2 新建選單），所以不是靠它們驗；known 沒動，測試專員在 QC-185 後再看。

## gate 結果

合入 origin/main（897bcbc）之後：

```
gate:   ok   typecheck    120 s
gate:   ok   lint         194 s
gate:   ok   format        72 s
gate:   ok   e2e build      0 s
gate:   ok   unit          40 s  1842 passed / 0 failed / 1842 total, 12 packages
gate:   ok   e2e         1193 s
        normal: 233 passed, 0 failed, 0 flaky, 10 skipped, 243 total
        v2:     111 passed, 0 failed, 0 flaky, 29 skipped, 140 total（known 32）
        motion: 234 passed, 0 failed, 0 flaky,  9 skipped, 243 total
gate:   2533 s in all
```

前兩次 gate 的失敗不是這張的改動：

- 第一次：動效模式 wechat-layout:282 失敗一次；合併後單獨動效連跑 ×4 共 20/20。
- 第二次：v2 lane 的 `overlay-contrast-v2`（QC-184 我的測試）toast 深色失敗一次。原因是我那條測試開兩個作品、內文一樣，
  「等內文出現」被還在前面的第一個作品滿足，還沒切到第二個就按 ⌘W，關閉提示來得太早。第二個作品給專屬內文並等它出現，
  連跑 20/20。這個修正在 `e2e/specs/overlay-contrast-v2.spec.ts`（QC-184 已合併的檔案），一併提交。

## 設計參考庫

只修入口行為，不改介面；已查，無適用。
