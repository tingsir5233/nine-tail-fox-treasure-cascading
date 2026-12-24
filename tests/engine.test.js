'use strict';
/* 數學健檢：固定種子模擬，RTP 落在規格書的範圍；同一個種子結果完全相同（引擎沒有被介面改動影響）。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const E = require(path.join(__dirname, '..', 'assets', 'scripts', 'engine.js'));

function run(n, seed) {
  const rng = E.makeRng(seed), st = E.createStats();
  for (let i = 0; i < n; i++) E.addStats(st, E.playRound(rng, E.DEFAULT, false));
  return E.summarize(st);
}

test('固定種子可重現', () => {
  const a = run(20000, 7), b = run(20000, 7);
  assert.equal(a.RTP, b.RTP);
  assert.equal(a.maxWin, b.maxWin);
});

test('RTP 在 96% 附近（30 萬局，容許統計誤差）', () => {
  const s = run(300000, 2026);
  const tol = Math.max(2.5, 4 * s.stderrRTP);
  assert.ok(Math.abs(s.RTP - 96) < tol, `RTP ${s.RTP.toFixed(2)}% 超出 96 ± ${tol.toFixed(2)}`);
});
