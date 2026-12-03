# QC-193 交付：作品庫卡片上的草稿箱標記不再把版面擠歪

## Plan
重現（假服務傳草稿箱、成功與失敗各一）→ 找出擠歪的原因 → 卡片中間固定成兩行、標記精簡化 → 格狀與列表都檢查 → 持久 e2e → 修改前後截圖 → gate。

## 根因
`DraftChip` 是一個長膠囊「草稿箱 · 1 次 · 剛剛 成功」（失敗版「草稿箱 · 失敗」），已修改時下面還有一行「已修改，未重傳」。它和狀態、類型、項目標籤、日期同在 `.wcard__meta`（`flex-wrap: wrap`）一行裡，一寬就換行，日期被擠到下一行、整張卡變高；有項目標籤時窄卡又靠容器查詢把項目標籤另起一行，各卡的行數不一。另外標題的最小高度寫死 36px（13px 字的兩行），v2 的標題是 14px，一行標題和兩行標題的卡片，下面的行差 3px。

## 修正
- `LibraryPage.tsx`：卡片的 meta 固定兩行，每張卡都有。第一行 `.wcard__line`：狀態、類型、（外部資料夾）、日期；單行不換行，日期靠右，類型先被截斷。第二行 `.wcard__sub`：項目標籤、草稿箱標記；標記靠右，項目標籤先被截斷（極窄卡看得到「2026 秋冬穿搭…」）。
- `draft/DraftChip.tsx`：標記精簡成「已送草稿」（綠）、「草稿失敗」（紅＋警示圖示，一眼看得出來）、傳送中「傳送中 3/9」；完整資訊（次數、時間、結果、「已修改，未重傳」）在 tooltip（App 的 `Tip`），`aria-label` 同文；已修改的標記多一個警示色小圓點，不再多一行。不換行、`flex: none`。
- `styles.css`：`.wcard__meta--rows` 的規則（蓋掉 QC 之前的換行與窄卡另起一行），標題最小高度改 `2.8em`（兩行用標題自己的字級），同一列的卡各行對齊；列表檢視沿用同一標記，標題欄不被撐開、列高不變。
- i18n 三套語言新增 `chipMark`、`chipMarkFailed`、`chipTipFailed`。

## 測試
- `e2e/specs/library-draft-chip.spec.ts`（假 Cloudflare／公眾號服務，成功、失敗、已修改三種標記，淺色寬、深色寬、淺色窄、最窄卡片四組）斷言：
  - 每張卡第一行是一行（各部件垂直中心相同、高 ≤ 24），日期在行的右緣、不換行；第二行一行，標記在卡內；
  - 同一列各卡的卡高、第一行 y、第二行 y 相同；有標記的卡和沒標記的卡一樣高；
  - 標記文字、tooltip（`data-tip`）有完整資訊，失敗有 `aria-label`，真的 hover 出現 tooltip；已修改有 `data-modified`；
  - 列表：六列列高一致，標記不超出標題欄。
- `wechat-draft.spec.ts` 的作品列表一步改成斷言短標記與 tooltip。
- 修改前這支 spec 四組全失敗（舊 DOM 沒有兩行結構）。

## 修改前後截圖
`docs/evidence/qc193-shots/`：格狀（淺色寬、深色寬、淺色窄、最窄卡片）與列表（淺色寬、深色寬、淺色窄）並排圖，上 BEFORE 下 AFTER；BEFORE 格狀含失敗與成功並已修改的卡；列表的 BEFORE 用較早的資料，沒有「已修改」那筆。

## Gate（`pnpm gate`，開跑負載 4.0）
typecheck、lint、format ok；單元 1846 passed / 0 failed / 1846 total（12 套件）；e2e normal 230 passed / 0 failed / 11 skipped / 241；v1 169 / 0 / 10 / 179；motion 230 / 0 / 11 / 241。

## NOT_VERIFIED
外部資料夾圖示、Agent 審閱提案／重試鈕與標記同時出現的卡片（第一行沿用原樣，未另做截圖）。

## 設計參考庫（qiuge-design，e60c1a6）
關鍵字：data-display、card、badge、status、tooltip。引用 `cases/dashi-taskboard-agent-status-columns`（卡片上用小型狀態標記，詳細的留在別處）；其餘命中案例是儀表板、元件展示等，與這裡「卡片格上一個短標記」無關。已查，其他無適用。
