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

第一次 gate：動效模式 wechat-layout:282（複製到公眾號）失敗一次，與這張無關；單獨動效連跑 wechat-layout 加新 spec
×4 共 20/20。合入 origin/main（897bcbc 之後）後的最終 gate：

見下。

## 設計參考庫

只修入口行為，不改介面；已查，無適用。
