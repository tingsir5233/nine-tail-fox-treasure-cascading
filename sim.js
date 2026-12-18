// 命令列 RTP 模擬：node sim.js <局數> <種子> '<設定JSON>'
// 設定 JSON 會覆寫 engine.js 的 DEFAULT，例如 '{"wildW":4.2}'
const E = require('./assets/scripts/engine.js');

const n = +process.argv[2] || 2000000;
const seed = +process.argv[3] || 12345;
const cfg = Object.assign({}, E.DEFAULT, JSON.parse(process.argv[4] || '{}'));

const rng = E.makeRng(seed);
const st = E.createStats();
for (let i = 0; i < n; i++) E.addStats(st, E.playRound(rng, cfg, false));

const s = E.summarize(st);
const r2 = x => +x.toFixed(2);
console.log(JSON.stringify({
  spins: s.spins, RTP: r2(s.RTP), baseRTP: r2(s.baseRTP), freeRTP: r2(s.freeRTP),
  hitFreq: r2(s.hitFreq), bonusFreq: '1 in ' + (isFinite(s.bonusEvery) ? s.bonusEvery : '∞'),
  maxWin: +s.maxWin.toFixed(1), caps: s.caps, stdev: r2(s.stdev), blessFreq: r2(s.blessFreq),
  stderrRTP_pct: r2(s.stderrRTP), dist: s.dist,
}, null, 1));
