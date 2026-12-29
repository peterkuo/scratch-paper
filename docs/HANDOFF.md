# scratch-paper 專案交接

## v001 · 草稿紙無限畫布（定案追溯）

只補定案依據與驗收索引，未變更產品。見 [知識庫第一層](KNOWLEDGE.md) 的 `keep-scratch-paper` 與 [驗收範圍](../tools/test-profile.json)。相關修改先對照原例、邊界和恢復步驟。裝置能力另驗，索引不代表實機通過。


## 目標與使用情境
- **中文名**：草稿紙｜**英文名**：Scratch Paper（`scratch-paper`）
- **一句話定位**：打開即畫的無限可伸縮純線稿草稿紙，所有藍／黑／紅線條採統一非縮放線寬（`≥ 100%` 固定 1.0 mm、`< 100%` 同步變細至 1 實體像素下限），配長按調寬橡皮擦（1–30 mm）、20 步 Undo/Redo 與獨立 Auto Fit 最佳滿版截圖。
- **起源**：2026-12-28 依使用者決議自 `note-paper`（便條紙）拆出獨立成款，讓「便條紙」維持極簡一頁、「草稿紙」專注大圖線稿，雙平台（iOS／Android）皆可獨立安裝、獨立圖示與獨立儲存。

## 當前狀態（v001 · 本機已 commit，待 GH 發布員單線建倉上架）
- **硬防線全綠**：
  - `node --test tools/verify.mjs`：20/20 通過
  - `node ../webapp-kit/tools/stability-lint.mjs . --strict`：0 error, 0 warn
  - `node ../webapp-kit/tools/stability-smoke.mjs .`：8/8 gates 通過
- **獨立評審團 2.1 驗收**：實看桌機 `1280×800` 與手機 `390×844` 截圖得分 **93 / 100**（R105 / R110 / R098 / R053 / R042 五項底線全綠，零 P0/P1），並已順手完成 3 項 P2 拋光（`#trash` 與 `#undo` 拉開 10px 安全距離、`#dockEraserSize` 角標放大調距、`#version .byline` 對比度達 WCAG AA）後重跑硬防線全綠。
- **發布狀態**：本機 `main` 乾淨提交（`v001`），尚未建遠端倉，交由常駐「GH 發布員」單線建倉、啟用 Pages 並上架公開清單。

## 本機預覽、測試與建置指令
```sh
node tools/icons.mjs
node tools/offline.mjs
node --test tools/verify.mjs
node ../webapp-kit/tools/stability-lint.mjs . --strict
node ../webapp-kit/tools/stability-smoke.mjs .
node tools/preview.mjs 4325
```

## 公開清單一句話介紹草稿（繁中／英文）
- 繁中：打開即畫的無限可伸縮純線稿草稿紙，提供藍黑紅三色筆、長按調寬橡皮擦、20 步復原重做與一鍵全覽截圖。
- 英文：An infinite zoomable line-art scratch paper with blue, black, and red pens, hold-to-resize eraser, 20-step undo/redo, and one-tap fit view.

## 待實機確認與下一步
- 待手機實機確認雙指縮放平移手感、長按橡皮擦寬度選擇列與全覽截圖清晰度。
- 後續可選進階方向：停住 0.5 秒自動拉直直線、全覽純淨截圖態。

## GitHub 發布紀錄（GH 發布員）
- **發布時間**：2026-12-28T03:37:35.625Z
- **GitHub 儲存庫**：https://github.com/peterkuo/scratch-paper（Public，分支 `main`）
- **Pages 來源**：`main` 根目錄（`/`）
- **正式網址**：https://peterkuo.github.io/scratch-paper/
- **發布版號**：v001
- **公關佇列**：已透過 `publish-app.mjs scratch-paper --sync --queue` 投遞至 `webApps` 待合批收錄。
