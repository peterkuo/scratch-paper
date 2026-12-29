# scratch-paper 專案規則

此為獨立的 GitHub Pages Web App（草稿紙 / Scratch Paper），自 `note-paper` 拆出，專注於「打開即畫的無限可伸縮純線稿畫布」。開工前請先讀相鄰 `../webapp-kit/NEW-APP-PLAYBOOK.md`、`docs/HANDOFF.md` 與 `docs/KNOWLEDGE.md`。

- 修改後必跑：`node tools/offline.mjs`、`node --test tools/verify.mjs`、`node ../webapp-kit/tools/stability-lint.mjs . --strict` 與 `node ../webapp-kit/tools/stability-smoke.mjs .`。
- **核心定位不可變**：一打開即為無限可伸縮純線稿畫布（不設模式開關），提供藍／黑／紅三色固定螢幕 `1.0 CSS mm` 實色筆（不提供粗細與深淺滑桿）、底部膠囊橡皮擦切換鈕（長按 400ms 或右鍵展開 2/5/10/20/30 mm 快速寬度列）、一鍵全覽 ↔ 100%、左上角 20 步 Undo/Redo 與 3 秒整張還原、縮小時墨跡下限 1 實體像素與格線淡出以便截圖。
- 儲存鍵使用 `scratchPaper.*`（與 `note-paper` 完全隔離），絕不上傳筆跡或打包進離線下載檔。


維護「草稿紙無限畫布」前、送驗與交付前，先讀 [知識庫第一層](docs/KNOWLEDGE.md) 的 `keep-scratch-paper` 及原決議。依 [驗收索引](tools/test-profile.json) 與前版獨立封存比對。缺件、衝突或改變真人取捨時，暫停相關自動改寫及放行，保留原始證據。 執行 `node --test tests/constitution.test.mjs`。指紋異動須核對前一份獨立封存與取代授權，不得為使測試通過而重建。
