# QC-203 交付：適配狀態列拿掉各平台摘要

## Plan

1. 拿掉適配狀態列左側的各平台摘要與相關死碼、字串、樣式。
2. 右側的原稿 rN 和儲存狀態（重試、對照）、發布狀態列、頂部平台分頁不動。
3. DESIGN.md 跟著改；既有斷言改掉（改成斷言「沒有」，不放寬）；補 e2e。
4. 前後並排圖（淺、深）；輕量驗證。

## 做了什麼

- `StatusBar`（`WorkFrameV2.tsx`）的 `adapt` 分支整段拿掉，連同只服務它的 `adaptNow()`、其他平台清單、`fieldName`／`PlatformReport` 的 import；`work-frame-v2.css` 的 `.v2-status__pf(s)`、`adapt-v2.css` 的 `.v2-status__dot` 一併刪除；`.v2-status__now` 發布還在用，留著並改註解。
- i18n 刪掉只有它用的三個字串 `workV2.adaptState`、`adaptMissing`、`adaptOver`（三個語系）。`adaptFilled` 分頁與同步對話框還在用，留著。
- **解讀（請總監確認）**：使用者圈起來的是整行「公眾號：全部已填 · 小紅書 超出上限 · …」，包含「現在這個平台」那一段（原本帶「缺封面 · 摘要超出建議」）。決定記錄寫「狀態列只留右側」，所以我把整個左側都拿掉，適配狀態列左邊是空的。缺哪欄、哪欄超出建議，看分頁（「n/4 已填」、超出的圖示）與欄位本身。如果只想拿掉「其他三個平台」、保留「現在這個」那一段，改回是一個小 commit。
- 沒動：右側（原稿 rN、儲存狀態、重試、對照）、發布狀態列（目前平台一條）、頂部平台分頁的圖標與狀態、`PlatformReport` 的 `missing`／`overFields` 欄位（現在沒有讀它的地方，留給之後決定，沒有順手清）。
- DESIGN.md：適配狀態列那一條改成「左邊沒有東西」並寫明原因；「平台圖標」的出現位置改成「發布的狀態列（目前平台一條；適配的狀態列沒有平台摘要）」。

## 測試

- `adapt-v2.spec.ts` E1：原本斷言狀態列含「公眾號：n/4 已填…缺摘要」，改成：左側文字是空的、整條狀態列沒有平台圖標、不含四個平台名，右側有「原稿 rN」與「已儲存」。
- `work-v2.spec.ts`：原本斷言狀態列含「小紅書」，改成不含，且沒有平台圖標（小紅書超出上限由分頁上的圖示說，原有斷言照舊）。
- `platform-icons.spec.ts`：適配的狀態列那一步改成沒有圖標、右側有原稿版本與儲存狀態，並確認四個分頁各有自己的圖標；發布狀態列的圖標斷言不變。
- 沒有放寬斷言、加長逾時或加重試。

## 驗證（輕量級，2026-12-05 規則）

- `pnpm typecheck`、`pnpm lint`（根目錄 `eslint .`）、`pnpm format:check`：通過。
- 單元：`@qiu-creator/i18n` 31 passed；`@qiu-creator/mac` 82 個檔案、709 passed，0 failed。
- e2e（`--mode all`，worktree 內）：`adapt-v2`、`platform-icons`、`publish-v2`、`work-v2`、`data-protection`、`wechat-draft`、`library-draft-chip`
  - normal：23 passed / 0 failed；motion：23 passed / 0 failed；v1 lane：11 passed / 0 failed（其餘 v2Only 不在 v1 跑）。
  - 負載：開跑約 4.5–8.4，結束 6.0（< 15）。
  - 第一次跑時 `work-v2` 的舊斷言（狀態列含「小紅書」）失敗，已改成上面的新斷言後通過。
- 未跑整套 `pnpm gate`（輕量級不要求）。

## 前後對照

`docs/evidence/qc203-shots/{light,dark}-{adapt,publish}.webp`：左 before（main 5e263987）、右 after。適配的狀態列左邊清空、右邊「原稿 r1 · 已儲存」不變；發布的狀態列沒有變化。

## 設計參考庫

已查：關鍵字「狀態列」「状态栏」「status bar」「statusbar」、標籤 `feedback`、`content-editing`；參考庫 commit `6e474ab`。命中的卡片都是手機作業系統的狀態列或行動網頁的配色，與桌面編輯器底部資訊列無關，已查，無適用。這次是減資訊，沒有新的視覺。

## NOT_VERIFIED

- 上面的解讀（整個左側拿掉）還沒有使用者看過。
- 打包版 App。
