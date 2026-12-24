/* 九尾狐寶藏 — 伺服器連線設定（網頁版）。
 * url 留空：離線示範模式（本機引擎、本機點數，不連任何伺服器）。
 * 正式上線：url 填閘道的 wss 網址，serverKey 填閘道公鑰（在後台 gateway 執行 npm run keygen 取得）。
 *   serverKey 是「釘選」的伺服器身分；填了之後，就算有人把玩家導到假伺服器也無法通過握手。
 * 開發時也可以在網址加 ?ws=ws://127.0.0.1:8090/ws（serverKey 留空時會向同一台閘道取公鑰，只適合開發）。 */
window.FOX_WS = {
  url: '',
  serverKey: '',
};
