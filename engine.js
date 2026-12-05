/* 九尾狐寶藏 — 原創 slot 引擎（5x5 相連消除）。同一份程式碼供網頁與 Node 模擬使用。 */
(function (root) {
  'use strict';
  const ROWS = 5, COLS = 5, N = 25;
  const WILD = 8, BONUS = 9, EMPTY = -1;
  const NAMES = ['玉珠', '藍寶', '翡翠', '紫晶', '貓頭鷹', '金虎', '赤龍', '九尾狐'];

  // 賠付表：相連 5,6,7,8,9,10,11,12+ 個，單位為「總投注倍數」，已含 payScale 前的基礎值
  const BASE_PAY = [
    [0.10, 0.20, 0.35, 0.60, 1.00, 2.00, 3.50, 5],
    [0.12, 0.25, 0.45, 0.75, 1.20, 2.40, 4.00, 6],
    [0.15, 0.30, 0.55, 0.90, 1.50, 3.00, 5.00, 8],
    [0.20, 0.40, 0.70, 1.10, 2.00, 4.00, 7.00, 10],
    [0.25, 0.50, 0.90, 1.50, 2.50, 5.00, 9.00, 14],
    [0.30, 0.60, 1.10, 1.80, 3.00, 6.00, 11.0, 18],
    [0.40, 0.80, 1.40, 2.40, 4.00, 8.00, 15.0, 25],
    [0.50, 1.00, 1.80, 3.00, 5.00, 10.0, 20.0, 40],
  ];

  const DEFAULT = {
    weights: [26, 22, 18, 14, 10, 8, 6, 4], // 8 種符號的出現權重
    wildW: 4.0,        // 初始盤面 Wild 權重
    bonusW: 1.6,       // 初始盤面（主遊戲）Bonus 權重
    payScale: 2.16,    // 全域賠付縮放，用 Node 模擬校正到目標 RTP
    maxMult: 1024,     // 倍率上限
    cap: 50000,        // 單回合最高贏分（投注倍數）
    blessP: 1 / 50,    // 狐仙祝福：回合開始時隨機提升倍率階段的機率
    fsSpins: { 3: 8, 4: 10, 5: 12 },
    minCluster: 5,
  };

  function makeRng(seed) { // mulberry32，供模擬重現
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function cryptoRng() {
    const buf = new Uint32Array(1);
    return function () {
      (root.crypto || root.msCrypto).getRandomValues(buf);
      return buf[0] / 4294967296;
    };
  }

  function drawSymbol(rng, cfg, allowWild, allowBonus) {
    let total = 0;
    for (const w of cfg.weights) total += w;
    if (allowWild) total += cfg.wildW;
    if (allowBonus) total += cfg.bonusW;
    let r = rng() * total;
    for (let i = 0; i < 8; i++) { r -= cfg.weights[i]; if (r < 0) return i; }
    if (allowWild) { r -= cfg.wildW; if (r < 0) return WILD; }
    if (allowBonus) { return BONUS; }
    return 7;
  }

  function fillGrid(rng, cfg, allowBonus) {
    const g = new Array(N);
    for (let i = 0; i < N; i++) g[i] = drawSymbol(rng, cfg, true, allowBonus);
    return g;
  }

  function neighbors(i) {
    const r = (i / COLS) | 0, c = i % COLS, out = [];
    if (r > 0) out.push(i - COLS);
    if (r < ROWS - 1) out.push(i + COLS);
    if (c > 0) out.push(i - 1);
    if (c < COLS - 1) out.push(i + 1);
    return out;
  }

  function payFor(sym, size, cfg) {
    const idx = Math.min(size, 12) - 5;
    return BASE_PAY[sym][idx] * cfg.payScale;
  }

  function findClusters(grid, cfg) {
    const res = [];
    for (let s = 0; s < 8; s++) {
      const seen = new Array(N).fill(false);
      for (let i = 0; i < N; i++) {
        if (grid[i] !== s || seen[i]) continue;
        const cells = [], q = [i];
        seen[i] = true;
        while (q.length) {
          const cur = q.pop();
          cells.push(cur);
          for (const n of neighbors(cur)) {
            if (!seen[n] && (grid[n] === s || grid[n] === WILD)) { seen[n] = true; q.push(n); }
          }
        }
        if (cells.length >= cfg.minCluster) {
          res.push({ sym: s, cells: cells.sort((a, b) => a - b), size: cells.length, pay: payFor(s, cells.length, cfg) });
        }
      }
    }
    return res;
  }

  // 消除後：指定一格生成 Wild，其餘下落補位。回傳新盤面與每格下落格數（供動畫）
  function collapse(grid, removed, wildAt, rng, cfg) {
    const g = grid.slice();
    for (const i of removed) g[i] = EMPTY;
    if (wildAt >= 0) g[wildAt] = WILD;
    const out = new Array(N), fall = new Array(N).fill(0), fresh = new Array(N).fill(false);
    let wildNew = -1;
    for (let c = 0; c < COLS; c++) {
      const col = [];
      for (let r = ROWS - 1; r >= 0; r--) { const v = g[r * COLS + c]; if (v !== EMPTY) col.push({ v, r, w: (r * COLS + c) === wildAt }); }
      let write = ROWS - 1;
      for (const item of col) { out[write * COLS + c] = item.v; fall[write * COLS + c] = write - item.r; if (item.w) wildNew = write * COLS + c; write--; }
      const missing = write + 1;
      for (let r = write; r >= 0; r--) {
        out[r * COLS + c] = drawSymbol(rng, cfg, false, false);
        fall[r * COLS + c] = missing + (write - r) + 0; // 從盤面上方落入
        fresh[r * COLS + c] = true;
      }
    }
    return { grid: out, fall, fresh, wildNew };
  }

  /**
   * 玩一次旋轉（含連鎖）。state.mult 為目前倍率，record 為 true 時回傳完整步驟供動畫。
   * 回傳 { win（倍率前已累加的投注倍數）, steps, bonusCount, mult }
   */
  function cascade(rng, cfg, grid, state, record, steps, capLeft) {
    let win = 0;
    while (true) {
      const clusters = findClusters(grid, cfg);
      if (!clusters.length) break;
      let stepWin = 0;
      for (const c of clusters) stepWin += c.pay;
      stepWin *= state.mult;
      if (win + stepWin >= capLeft) { stepWin = capLeft - win; state.capped = true; }
      win += stepWin;
      const removedSet = new Set();
      for (const c of clusters) for (const i of c.cells) removedSet.add(i);
      const removed = [...removedSet];
      const wildAt = removed[Math.floor(rng() * removed.length)];
      const col = collapse(grid, removed, wildAt, rng, cfg);
      if (record) steps.push({ type: 'win', before: grid.slice(), clusters, mult: state.mult, stepWin, removed, wildAt, wildNew: col.wildNew, after: col.grid, fall: col.fall, fresh: col.fresh });
      grid = col.grid;
      if (state.capped) break;
      state.mult = Math.min(state.mult * 2, cfg.maxMult);
    }
    return { win, grid };
  }

  function playRound(rng, cfg, record) {
    cfg = cfg || DEFAULT;
    const out = { win: 0, base: 0, free: 0, steps: [], bonusCount: 0, freeSpins: 0, blessed: 0, capped: false };
    const state = { mult: 1, capped: false };
    let grid = fillGrid(rng, cfg, true);
    if (rng() < cfg.blessP) {
      const lv = 1 + Math.floor(rng() * 3);
      state.mult = Math.min(Math.pow(2, lv), cfg.maxMult);
      out.blessed = lv;
    }
    if (record) out.steps.push({ type: 'spin', grid: grid.slice(), mult: state.mult, blessed: out.blessed });
    out.bonusCount = grid.filter(x => x === BONUS).length;
    let r = cascade(rng, cfg, grid, state, record, out.steps, cfg.cap);
    out.base = r.win; out.win = r.win;
    if (!state.capped && out.bonusCount >= 3) {
      const n = cfg.fsSpins[Math.min(out.bonusCount, 5)];
      out.freeSpins = n;
      state.mult = 1;
      if (record) out.steps.push({ type: 'freeStart', spins: n, mult: 1 });
      for (let s = 0; s < n && !state.capped; s++) {
        const g = fillGrid(rng, cfg, false);
        if (record) out.steps.push({ type: 'freeSpin', index: s + 1, total: n, grid: g.slice(), mult: state.mult });
        const rr = cascade(rng, cfg, g, state, record, out.steps, cfg.cap - out.win);
        out.free += rr.win; out.win += rr.win;
      }
    }
    out.capped = state.capped;
    return out;
  }

  const api = { ROWS, COLS, N, WILD, BONUS, EMPTY, NAMES, BASE_PAY, DEFAULT, makeRng, cryptoRng, findClusters, collapse, playRound, payFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SlotEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
