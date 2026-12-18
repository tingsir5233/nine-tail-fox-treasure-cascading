# 九尾狐寶藏 Cascading

原創 5×5 連鎖消除 Slot 示範（虛擬點數，無真實金錢）。前端為 **Cocos Creator 3.8**（TypeScript），另保留原本的純網頁版。

## Cocos Creator 版（主要前端）

1. 用 Cocos Dashboard 的「新增 / 匯入專案」選這個資料夾（需安裝 Cocos Creator 3.8.x）。
2. 開啟 `assets/scenes/main.scene`，按上方「預覽」即可在瀏覽器遊玩。
3. 發布：選單「專案 → 構建發布」，平台可選 Web Mobile / Web Desktop / iOS / Android 等，起始場景選 `main`。

畫面全部由程式即時繪製（Graphics + Label），沒有圖片或音檔資源；橫向 1280×720、直向 720×1280 會依螢幕方向自動切換。

| 檔案 | 用途 |
| --- | --- |
| `assets/scripts/engine.js` | 遊戲引擎（數學唯一來源）：符號表、參數 `DEFAULT`、判定、免費旋轉、統計。在 Cocos 中為**插件腳本**（掛到 `globalThis.SlotEngine`），網頁版與 Node 也共用這一份 |
| `assets/scripts/Main.ts` | 本款專屬：盤面動畫（依引擎 steps 播放）、倍率石板、遊戲說明文字 |
| `assets/scripts/SlotBase.ts` | 三款共用：盤面、按鈕、自動旋轉、離開/首頁、設定面板（設定 / 說明 / 歷史 / RTP 模擬）、存檔 |
| `assets/scripts/art.ts` | 三款共用：符號、背景、九尾狐的向量繪圖 |
| `assets/scripts/audio.ts` | 三款共用：WebAudio 即時合成音效與音樂（原生平台無 WebAudio 時靜音） |
| `assets/scripts/ui.ts` | 三款共用：建節點、文字、按鈕、滑桿、捲動區等小工具 |
| `assets/scripts/net.ts` | 三款共用：連線後台 API（取得帳號、旋轉、重設餘額） |
| `assets/scenes/main.scene` | 起始場景：只有一個掛 `Main` 的節點，Canvas 與攝影機由程式建立 |

## 伺服器模式（後台）

Cocos 版預設連 [九尾狐寶藏後台](https://github.com/tingsir5233/nine-tail-fox-treasure-backend)（PHP + MySQL，網址 `http://127.0.0.1:8080`）：每局結果、扣款派彩與餘額都由伺服器決定，並記錄在後台可查。

- 網址加 `?api=https://你的後台` 改連其他後台（會記住）；`?api=` 留空則固定離線。
- 連不到後台時自動改為「離線示範模式」：用本機 engine.js 與本機點數，不會寫進後台。
- 設定 → 餘額 下方的說明會顯示目前是哪一種模式。

## 舊網頁版

- 線上玩：https://tingsir5233.github.io/nine-tail-fox-treasure-cascading/
- 本機：雙擊 `index.html`（`index.html` / `style.css` / `app.js`），與 Cocos 版共用 `assets/scripts/engine.js`

## 工具

| 檔案 | 用途 |
| --- | --- |
| `sim.js` | 命令列 RTP 模擬：`node sim.js <局數> <種子> '<設定JSON>'`，例：`node sim.js 1000000 2026 '{}'` |
| `遊戲規格書.md` | 完整規則、數學模型、模擬結果、維護指南 |

QA 備註：種子只影響模擬抽樣（xoshiro128**），RTP 由 engine.js 的權重與賠付表決定。
