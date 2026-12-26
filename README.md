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
| `assets/scripts/net.ts` | 三款共用：連線伺服器（WebSocket 閘道，加密協定 FOXWS1）：取得帳號、旋轉、重設餘額；斷線重送不重複扣款 |
| `assets/scripts/foxws.js` | 加密 WebSocket 客戶端（插件腳本，掛到 `globalThis.FoxWSClient`），網頁版也共用；正本在後台 repo 的 `gateway/client/foxws.js` |
| `assets/scenes/main.scene` | 起始場景：只有一個掛 `Main` 的節點，Canvas 與攝影機由程式建立 |

## 伺服器模式（後台）

連線、驗證、投注全部走[九尾狐寶藏後台](https://github.com/tingsir5233/nine-tail-fox-treasure-backend)的 **WebSocket 閘道**（WSS＋FOXWS1 加密：ECDH＋簽章握手、AES-256-GCM、序號防重放），每局結果、扣款派彩與餘額都由伺服器決定；素材（HTML／JS）仍走一般 HTTP。

- 每注帶唯一 `betId`：旋轉中斷線或重整，重連後以同一個 betId 重送，伺服器只扣一次款，並補回那一局的結果。
- 待補注單（`foxslot-pending-*`）每個帳號、每款遊戲各存一筆，含下注時間：換帳號不會重送別人的注單；結果不明（逾時、斷線、`backend_unavailable`）時保留並自動重試，補完才開放旋轉；超過 10 分鐘不再重送，只重新同步餘額。有效時間是 `app.js` 與 `net.ts` 的 `PEND_TTL_MS`，要一起改。
- Cocos 版：網頁版預設連同一個網址的 `/ws`；網址加 `?ws=wss://你的閘道/ws` 改連其他閘道，`?ws=` 留空則離線（只有本機開發會記住，正式網站只對這次開啟有效）；正式上線時必須把閘道公鑰填進 `net.ts` 的 `SERVER_KEY`。
- 網頁版：`ws-config.js` 填 `url`（閘道 wss 網址）與 `serverKey`（閘道公鑰）就進入伺服器模式；留空是離線示範模式。開發時可在網址加 `?ws=ws://127.0.0.1:8090/ws`。
- 沒填公鑰時，只有網頁和閘道都在本機才會連線，其他情況一律拒絕並提示，避免惡意 `?ws=` 連結冒充閘道取走玩家權杖。用手機連區網測試時要填公鑰，網頁還必須用 HTTPS 開啟（閘道用 wss）：瀏覽器在非本機的 http 網頁不提供加密功能（WebCrypto），只填公鑰仍連不上。
- 登入失效時會提示重新整理並停用旋轉；斷線重連失敗會關掉那條連線、越等越久（最多約 15 秒）再試。
- 遊戲中帳號被停用時會顯示原因，每 30 秒自動再試，解除停用後回到原帳號繼續玩。網頁版重新整理後也一樣；Cocos 版一開啟就已停用時，同樣顯示原因、停用旋轉並每 30 秒再試。
- 連不到伺服器時：網頁版和 Cocos 版都停用旋轉並自動重連，餘額顯示「—」直到拿到伺服器餘額，不會改用本機點數（2026-12-26 產品決定）。只有沒設定閘道（`?ws=` 留空、`ws-config.js` 留空）時才是離線示範模式。
- 平台範圍（2026-12-26 產品決定）：這版上線網頁版與 Cocos 網頁建置（Web Mobile／Web Desktop）。iOS／Android 原生版固定是離線示範模式，之後要上架需加 WebCrypto 外掛、正式連線網址與原生音效。
- 重設餘額：只有餘額低於目前允許的最低投注時才能按，不限次數（2026-12-26 產品決定）；伺服器也會檢查，餘額還夠時回 `reset_not_needed`。

## 網頁版

- 線上玩：https://tingsir5233.github.io/nine-tail-fox-treasure-cascading/
- 本機：雙擊 `index.html`（`index.html` / `style.css` / `app.js` / `ws-config.js`），與 Cocos 版共用 `assets/scripts/engine.js`、`assets/scripts/foxws.js`
- 介面：上方標題列、中間「倍率石板｜盤面｜九尾狐」、下方操作台（餘額／投注／贏分／旋轉）；手機直式改單欄、手機橫式改成「資訊｜盤面｜操作」三欄，盤面以高度放到最大。所有元素 id 與舊版相同。
- 體驗（對照 Wolf Gold、Big Bass、Mahjong Ways 2、Buffalo、Gates of Olympus、Sweet Bonanza 的共通做法）：
  - 中獎說明結算後留在盤面，下一次旋轉才清掉；Line 逐條輪播「第幾線・符號・幾連・贏分」，Way 輪播「符號・幾軸・幾路・倍率・贏分」，Cascading 留「連鎖次數・最高倍率・贏分」
  - 大獎分三級（50／200／500 倍投注）在橫幅內逐步跳分；免費旋轉進度條顯示累計贏分，結束時有總結
  - 已出現 2 個 BONUS 時，後面的軸放慢並發光（Line、Way）
  - 贏回不到投注時照實顯示金額，但不放慶祝音效和發光
  - 播放中點盤面或按空白鍵：本局剩下的動畫加速（結果早已決定）
  - 自動旋轉可設停損、單次贏分上限、中免費旋轉時停止；點投注金額可一次選好投注
  - 賠付表直接顯示目前投注下的金額；操作區最下面顯示時間、已玩多久、本次輸贏；餘額不足時提示
  - 離線示範模式：歷史紀錄跟著存檔；播放中重整，下次開啟補發那局贏分並補記紀錄
  - 上架英國等禁止快速旋轉的市場時，需關掉快速模式與加速功能

## 文件

| 文件 | 內容 |
| --- | --- |
| [`產品規格書.md`](產品規格書.md) | PM 產品規格：目標、玩法、數學指標、介面與體驗、連線模式、驗收標準、上線條件 |
| [`遊戲規格書.md`](遊戲規格書.md) | 數學與實作細節：機率表、可調參數、模擬結果、維護指南 |
| [`docs/ui/BENCHMARK.md`](docs/ui/BENCHMARK.md) | 對照市面熱門作的 22 項體驗清單 |
| [`docs/ui/極端條件測試.md`](docs/ui/極端條件測試.md) | 平板、摺疊機、分割畫面、放大、斷線等極端條件的測試紀錄與修正 |

## 測試

| 指令（在 `tests/`） | 內容 |
| --- | --- |
| `npm test` | 加密客戶端協定測試（伺服器身分、竄改、重放、斷線重送）＋數學健檢（固定種子可重現、RTP 約 96%）＋Cocos 版 `net.ts` 待補注單（需 Node 22.15 以上） |
| `npm run ui` | 介面煙霧測試：桌機、手機直式／橫式、平板、小手機各開一次，檢查沒有錯誤、元件都在畫面內不重疊、旋轉扣注與派彩正確、播放中重整會補發贏分 |
| `npm run pending` | 網頁版待補注單：用假伺服器檢查換帳號、後台逾時、重連、重整、過期、拒絕、登入失效、存檔寫不進去、查餘額失敗、舊連線較晚關閉、連線反覆中斷、帳號停用 |
| `npm run tabs` | 離線示範開多個分頁時的派彩與紀錄，以及沒填公鑰時惡意 `?ws=` 連結拿不到權杖 |

GitHub Actions（`.github/workflows/ci.yml`）每次 push 會跑這四項。

## 工具

| 檔案 | 用途 |
| --- | --- |
| `sim.js` | 命令列 RTP 模擬：`node sim.js <局數> <種子> '<設定JSON>'`，例：`node sim.js 1000000 2026 '{}'` |
| `遊戲規格書.md` | 完整規則、數學模型、模擬結果、維護指南 |

QA 備註：種子只影響模擬抽樣（xoshiro128**），RTP 由 engine.js 的權重與賠付表決定。
