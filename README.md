# 九尾狐寶藏 Demo

原創 5×5 連鎖消除 Slot 示範（虛擬點數，無真實金錢）。

- index.html：完整遊戲，雙擊用瀏覽器開啟即可（設定 ⚙ 內有「模擬」分頁可跑 RTP 與種子）
- engine.js：遊戲引擎（機率表、賠付表、連鎖與免費旋轉邏輯）
- sim.js：命令列 RTP 模擬  `node sim.js <局數> <種子> '<設定JSON>'`
  例：`node sim.js 500000 2026 '{}'`

QA 備註：種子只影響模擬抽樣（mulberry32），RTP 由 engine.js 的權重與賠付表決定。
