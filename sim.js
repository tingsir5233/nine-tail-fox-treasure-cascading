const E = require('./engine.js');
const n = +process.argv[2] || 2000000;
const seed = +process.argv[3] || 12345;
const cfg = Object.assign({}, E.DEFAULT, JSON.parse(process.argv[4] || '{}'));
const rng = E.makeRng(seed);
let tot = 0, base = 0, free = 0, hit = 0, bonus = 0, caps = 0, max = 0, sq = 0, big = 0, bless = 0;
const bins = { '0': 0, '0-1': 0, '1-5': 0, '5-20': 0, '20-100': 0, '100-1000': 0, '1000+': 0 };
for (let i = 0; i < n; i++) {
  const r = E.playRound(rng, cfg, false);
  tot += r.win; base += r.base; free += r.free; sq += r.win * r.win;
  if (r.win > 0) hit++;
  if (r.freeSpins) bonus++;
  if (r.capped) caps++;
  if (r.blessed) bless++;
  if (r.win > max) max = r.win;
  const w = r.win;
  bins[w === 0 ? '0' : w < 1 ? '0-1' : w < 5 ? '1-5' : w < 20 ? '5-20' : w < 100 ? '20-100' : w < 1000 ? '100-1000' : '1000+']++;
}
const mean = tot / n, sd = Math.sqrt(sq / n - mean * mean);
console.log(JSON.stringify({
  spins: n, RTP: +(mean * 100).toFixed(2), baseRTP: +(base / n * 100).toFixed(2), freeRTP: +(free / n * 100).toFixed(2),
  hitFreq: +(hit / n * 100).toFixed(2), bonusFreq: '1 in ' + (bonus ? Math.round(n / bonus) : '∞'),
  maxWin: +max.toFixed(1), caps, stdev: +sd.toFixed(2), blessFreq: +(bless / n * 100).toFixed(2),
  stderrRTP_pct: +(sd / Math.sqrt(n) * 100).toFixed(2), dist: bins,
}, null, 1));
