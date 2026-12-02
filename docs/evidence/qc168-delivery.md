# QC-168 交付：選單 group-label key 重複，UI SDK 警告

## Plan

1. 全專案找 MenuGroup／MenuGroupLabel（v1、v2 都在 `apps/mac/src/renderer`）。
2. 用 `QC_E2E_UI_SDK_DEV=on`（測試專員 578c4e7，只 cherry-pick 到本機，沒有提交）量警告，修好後歸零。
3. `pnpm gate`。

## 根因

警告：`two "group-label" parts share the key "_r_xx_"`。UI SDK 的 `MenuGroupLabel` 以「它所屬的群組」為 key，
而群組取的是 `radioGroup ?? plainGroup`：標題在 `MenuRadioGroup` 裡面時，不論中間夾幾層 `MenuGroup`，
都算外層 radio group 的標題。我們把多個 `MenuGroup` 放進同一個 `MenuRadioGroup`，各自帶標題，
標題全都落在同一個 key。給標題加 `id` 沒用（試過，警告原封不動：`id` 只是元素 id，key 來自群組）。

## 修正

照 SDK 的契約，標題命名「它自己的 radio group」：每個有標題的區塊各是一個 `MenuRadioGroup`，
共用同一個 value 與 `onValueChange`（選一項、跨區塊單選不變）。

- `preview/WechatLayout.tsx`（排版主題選單）：每組主題一個 `MenuRadioGroup`，原 `wx-tmenu__group` class 移到它上面。
- `AssetFilters.tsx`（素材庫 AI 篩選）：任何／全部一組，生成模型、用途、平台各一組。
- 其他用法：`AssetFilters` 的「引用」本來就是 `MenuGroup` 裡放自己的 `MenuRadioGroup`；`PublishData.tsx`
  的兩個 `MenuGroup` 不在 radio group 裡。兩處都沒有警告，不動。v2 沒有另外的用法。

## 驗證

- 基線（無修正，dev 旗標）：menu-open-keys:57、wechat-layout:153、ai-images-library:42 三支失敗，共 10 則 `[ui-sdk]` 警告。
- 修正後同三支：5 passed、0 則警告。
- 全套 gate 的 `[ui-sdk]` 警告計數：0。

## gate 結果（dev 旗標在，未提交）

```
gate:   ok   typecheck     21 s
gate:   ok   lint          50 s
gate:   ok   e2e build      4 s
gate:   ok   unit          58 s  1820 passed / 0 failed / 1820 total, 12 packages
gate:   FAIL e2e         1085 s
        normal: 187 passed, 0 failed, 0 flaky, 10 skipped, 197 total
        v2:      41 passed, 0 failed, 0 flaky, 29 skipped, 70 total
        motion: 187 passed, 1 failed, 0 flaky,  9 skipped, 197 total
```

動效模式唯一失敗：`editor-v2.spec.ts:66`（QC-161 M3）「素材：三欄，方向鍵照著欄走」，
第 296 行 `top(1)` 與 `top(0)` 不同（226 對 609，素材磁磚位置）。與選單無關，且是既有問題：

- 還原我的兩個檔案、同一個建置，動效模式 `--repeat-each=6 --workers=3` 同樣 3/6 失敗；有修正也是 3/6。
- 不在這張範圍，沒有修；需要另開一張（QC-161 M3 的素材欄在動效模式下磁磚尚在進場時就量位置，疑似測試與進場動畫的時序）。

## 設計參考庫

只改選單的 UI SDK 結構，視覺不變；已查，無適用。
