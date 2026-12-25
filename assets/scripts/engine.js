/* 九尾狐寶藏 Cascading — 原創 slot 引擎（5x5 相連消除）。同一份程式碼供網頁（app.js）與 Node 模擬（sim.js）使用。
 * 這裡只放遊戲邏輯與數學，不碰任何 DOM；畫面相關設定在 app.js 的 SYMBOL_VIEW。 */
(function (root) {
  'use strict';

  /* ---------- 盤面 ---------- */
  const ROWS = 5, COLS = 5, N = ROWS * COLS;
  const EMPTY = -1;

  /* ---------- 符號表（唯一資料來源） ----------
   * id = 陣列索引。weight：出現權重；pay：相連 PAY_MIN..PAY_MAX(+) 個的賠付（投注倍數，畫面直接顯示這些數字）。
   * 要新增/調整一般符號，只改這張表；記得在 app.js 的 SYMBOL_VIEW 補上外觀。 */
  const PAY_MIN = 5, PAY_MAX = 12; // pay 欄位對應 5,6,…,11,12+
  const SYMBOLS = [
    { name: '玉珠',   weight: 26, pay: [0.2, 0.4, 0.8, 1.2, 2,  4,  7.5, 10] },
    { name: '藍寶',   weight: 22, pay: [0.25, 0.5, 1, 1.5, 2.5, 5, 8,  12] },
    { name: '翡翠',   weight: 18, pay: [0.3, 0.6, 1.2, 2,   3,  6,  10, 15] },
    { name: '紫晶',   weight: 14, pay: [0.4, 0.8, 1.5, 2.5, 4,  8,  15, 20] },
    { name: '貓頭鷹', weight: 10, pay: [0.5, 1,   2,   3,   5,  10, 20, 30] },
    { name: '金虎',   weight: 8,  pay: [0.6, 1.2, 2.5, 4,   6,  12, 25, 40] },
    { name: '赤龍',   weight: 6,  pay: [0.8, 1.5, 3,   5,   8,  15, 30, 50] },
    { name: '九尾狐', weight: 4,  pay: [1,   2,   4,   6,   10, 20, 40, 80] },
  ];
  const SYM_COUNT = SYMBOLS.length;
  const WILD = SYM_COUNT, BONUS = SYM_COUNT + 1; // 特殊符號排在一般符號之後

  /* ---------- 可調參數（sim.js 可用 JSON 覆寫任一欄位） ---------- */
  const DEFAULT = {
    weights: SYMBOLS.map(s => s.weight), // 一般符號權重（預設取自 SYMBOLS）
    wildW: 4.30,                // 初始盤面 Wild 權重（用來把 RTP 校正到 96%；2026-12-25 由 4.28 上調，2 億局驗證）
    bonusW: 1.6,                // 初始盤面（主遊戲）Bonus 權重
    maxMult: 1024,              // 連鎖倍率上限
    cap: 50000,                 // 單回合最高贏分（投注倍數）
    blessP: 1 / 50,             // 狐仙祝福：回合開始時提升倍率的機率
    blessMaxLv: 3,              // 狐仙祝福最多提升幾階（1..blessMaxLv，每階 ×2）
    fsSpins: { 3: 8, 4: 10, 5: 12 }, // BONUS 數 → 免費旋轉次數；最小的 key 為觸發門檻，最大的 key 以上同值
    minCluster: PAY_MIN,        // 最少相連數（不可小於 PAY_MIN）
  };

  /* ---------- 亂數 ---------- */
  // 模擬用、可重現的亂數：xoshiro128**（週期 2^128−1）。
  // 種子先經 splitmix32 展開成 128 位元狀態，不同種子的序列彼此獨立、不會重疊。
  // （舊版用 mulberry32：所有種子共用同一個 2^32 循環，大量模擬時不同種子會用到同一段亂數。）
  function makeRng(seed) {
    let x = seed >>> 0;
    const splitmix32 = () => {
      x = (x + 0x9E3779B9) >>> 0;
      let z = x;
      z = Math.imul(z ^ (z >>> 16), 0x85EBCA6B);
      z = Math.imul(z ^ (z >>> 13), 0xC2B2AE35);
      return (z ^ (z >>> 16)) >>> 0;
    };
    let a = splitmix32(), b = splitmix32(), c = splitmix32(), d = splitmix32();
    const rotl = (v, k) => (v << k) | (v >>> (32 - k));
    return function () {
      const r = Math.imul(rotl(Math.imul(b, 5), 7), 9) >>> 0;
      const t = b << 9;
      c ^= a; d ^= b; b ^= c; a ^= d; c ^= t; d = rotl(d, 11);
      return r / 4294967296;
    };
  }
  function cryptoRng() { // 實際遊玩用
    const buf = new Uint32Array(1);
    return function () {
      root.crypto.getRandomValues(buf);
      return buf[0] / 4294967296;
    };
  }

  /* ---------- 盤面工具 ---------- */
  // 每格的上下左右鄰格，只算一次
  const NEIGHBORS = Array.from({ length: N }, (_, i) => {
    const r = (i / COLS) | 0, c = i % COLS, out = [];
    if (r > 0) out.push(i - COLS);
    if (r < ROWS - 1) out.push(i + COLS);
    if (c > 0) out.push(i - 1);
    if (c < COLS - 1) out.push(i + 1);
    return out;
  });

  function drawSymbol(rng, cfg, allowWild, allowBonus) {
    const w = cfg.weights;
    let total = 0;
    for (const x of w) total += x;
    if (allowWild) total += cfg.wildW;
    if (allowBonus) total += cfg.bonusW;
    let r = rng() * total;
    for (let i = 0; i < w.length; i++) { r -= w[i]; if (r < 0) return i; }
    if (allowWild) { r -= cfg.wildW; if (r < 0) return WILD; }
    if (allowBonus) return BONUS;
    return w.length - 1; // 浮點誤差保底
  }

  function fillGrid(rng, cfg, allowBonus) {
    const g = new Array(N);
    for (let i = 0; i < N; i++) g[i] = drawSymbol(rng, cfg, true, allowBonus);
    return g;
  }

  function payFor(sym, size, cfg) {
    return SYMBOLS[sym].pay[Math.min(size, PAY_MAX) - PAY_MIN];
  }

  function freeSpinsFor(bonusCount, cfg) {
    const keys = Object.keys(cfg.fsSpins).map(Number);
    if (bonusCount < Math.min(...keys)) return 0;
    return cfg.fsSpins[Math.min(bonusCount, Math.max(...keys))];
  }

  // 找出所有 ≥ minCluster 的相連群組（Wild 可替代任一一般符號）。回傳 [{ sym, cells(遞增), pay }]
  function findClusters(grid, cfg) {
    const res = [];
    for (let s = 0; s < SYM_COUNT; s++) {
      const seen = new Array(N).fill(false);
      for (let i = 0; i < N; i++) {
        if (grid[i] !== s || seen[i]) continue;
        const cells = [], q = [i];
        seen[i] = true;
        while (q.length) {
          const cur = q.pop();
          cells.push(cur);
          for (const n of NEIGHBORS[cur]) {
            if (!seen[n] && (grid[n] === s || grid[n] === WILD)) { seen[n] = true; q.push(n); }
          }
        }
        if (cells.length >= cfg.minCluster) {
          res.push({ sym: s, cells: cells.sort((a, b) => a - b), pay: payFor(s, cells.length, cfg) });
        }
      }
    }
    return res;
  }

  // 消除 removed，並把 wildAt 那格變成 Wild，其餘下落、上方補新符號。
  // 回傳 { grid, fall(每格下落幾列，供動畫), wildNew(Wild 落定後的位置) }
  function collapse(grid, removed, wildAt, rng, cfg) {
    const g = grid.slice();
    for (const i of removed) g[i] = EMPTY;
    if (wildAt >= 0) g[wildAt] = WILD;
    const out = new Array(N), fall = new Array(N).fill(0);
    let wildNew = -1;
    for (let c = 0; c < COLS; c++) {
      let write = ROWS - 1;
      for (let r = ROWS - 1; r >= 0; r--) { // 由下往上，把留下的符號往下壓
        const from = r * COLS + c;
        if (g[from] === EMPTY) continue;
        const to = write * COLS + c;
        out[to] = g[from];
        fall[to] = write - r;
        if (from === wildAt) wildNew = to;
        write--;
      }
      const missing = write + 1;
      for (let r = write; r >= 0; r--) { // 空出來的格子從盤面上方落入
        out[r * COLS + c] = drawSymbol(rng, cfg, false, false);
        fall[r * COLS + c] = missing + (write - r);
      }
    }
    return { grid: out, fall, wildNew };
  }

  // 一段連鎖：反覆找群組→計分→消除補位，直到沒有獲勝或達上限。會修改 state.mult / state.capped。
  // record 為 true 時把每一步推進 steps 供動畫。回傳 { win（投注倍數） }
  function cascade(rng, cfg, grid, state, record, steps, capLeft) {
    let win = 0;
    for (;;) {
      const clusters = findClusters(grid, cfg);
      if (!clusters.length) break;
      let stepWin = 0;
      for (const c of clusters) stepWin += c.pay;
      stepWin *= state.mult;
      if (win + stepWin >= capLeft) { stepWin = capLeft - win; state.capped = true; }
      win += stepWin;
      const removed = [...new Set(clusters.flatMap(c => c.cells))];
      const wildAt = removed[Math.floor(rng() * removed.length)];
      const col = collapse(grid, removed, wildAt, rng, cfg);
      if (record) steps.push({ type: 'win', clusters, mult: state.mult, stepWin, removed, after: col.grid, fall: col.fall, wildNew: col.wildNew });
      grid = col.grid;
      if (state.capped) break;
      state.mult = Math.min(state.mult * 2, cfg.maxMult);
    }
    return { win };
  }

  /**
   * 玩一回合（主遊戲 + 可能的免費旋轉）。金額單位皆為「投注倍數」。
   * 回傳 { win, base, free, bonusCount, freeSpins, blessed(提升階數), capped, steps }
   * steps（record 為 true 才有內容）：
   *   { type:'spin',      grid, mult, blessed }
   *   { type:'freeStart', spins }
   *   { type:'freeSpin',  index, total, grid, mult }
   *   { type:'win',       clusters, mult, stepWin, removed, after, fall, wildNew }
   */
  function playRound(rng, cfg, record) {
    cfg = cfg || DEFAULT;
    const out = { win: 0, base: 0, free: 0, bonusCount: 0, freeSpins: 0, blessed: 0, capped: false, steps: [] };
    const state = { mult: 1, capped: false };
    const grid = fillGrid(rng, cfg, true);
    if (rng() < cfg.blessP) {
      const lv = 1 + Math.floor(rng() * cfg.blessMaxLv);
      state.mult = Math.min(2 ** lv, cfg.maxMult);
      out.blessed = lv;
    }
    if (record) out.steps.push({ type: 'spin', grid: grid.slice(), mult: state.mult, blessed: out.blessed });
    out.bonusCount = grid.filter(x => x === BONUS).length;
    out.base = out.win = cascade(rng, cfg, grid, state, record, out.steps, cfg.cap).win;

    const n = state.capped ? 0 : freeSpinsFor(out.bonusCount, cfg);
    if (n) {
      out.freeSpins = n;
      state.mult = 1; // 免費旋轉從 ×1 起算，期間不重置
      if (record) out.steps.push({ type: 'freeStart', spins: n });
      for (let s = 0; s < n && !state.capped; s++) {
        const g = fillGrid(rng, cfg, false);
        if (record) out.steps.push({ type: 'freeSpin', index: s + 1, total: n, grid: g.slice(), mult: state.mult });
        const w = cascade(rng, cfg, g, state, record, out.steps, cfg.cap - out.win).win;
        out.free += w; out.win += w;
      }
    }
    out.capped = state.capped;
    return out;
  }

  /* ---------- 模擬統計（網頁與 sim.js 共用） ---------- */
  const WIN_BINS = [[1, '0-1'], [5, '1-5'], [20, '5-20'], [100, '20-100'], [1000, '100-1000'], [Infinity, '1000+']];

  function createStats() {
    const dist = { '0': 0 };
    for (const [, label] of WIN_BINS) dist[label] = 0;
    return { spins: 0, tot: 0, base: 0, free: 0, sq: 0, hit: 0, bonus: 0, caps: 0, bless: 0, max: 0, dist };
  }

  function addStats(st, r) {
    const w = r.win;
    st.spins++; st.tot += w; st.base += r.base; st.free += r.free; st.sq += w * w;
    if (w > 0) st.hit++;
    if (r.freeSpins) st.bonus++;
    if (r.capped) st.caps++;
    if (r.blessed) st.bless++;
    if (w > st.max) st.max = w;
    st.dist[w === 0 ? '0' : WIN_BINS.find(([hi]) => w < hi)[1]]++;
  }

  // 百分比欄位單位為 %；stderrRTP 為 1 個標準誤（%）
  function summarize(st) {
    const n = st.spins, mean = st.tot / n, sd = Math.sqrt(Math.max(0, st.sq / n - mean * mean));
    return {
      spins: n, RTP: mean * 100, baseRTP: st.base / n * 100, freeRTP: st.free / n * 100,
      hitFreq: st.hit / n * 100, bonusEvery: st.bonus ? Math.round(n / st.bonus) : Infinity,
      maxWin: st.max, caps: st.caps, stdev: sd, blessFreq: st.bless / n * 100,
      stderrRTP: sd / Math.sqrt(n) * 100, dist: st.dist,
    };
  }

  const api = {
    ROWS, COLS, N, WILD, BONUS, SYMBOLS, PAY_MIN, PAY_MAX, DEFAULT,
    makeRng, cryptoRng, playRound, payFor, freeSpinsFor, findClusters,
    createStats, addStats, summarize,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SlotEngine = api; // 網頁、Cocos 插件腳本（含原生平台）都從 globalThis.SlotEngine 取用
})(typeof globalThis !== 'undefined' ? globalThis : this);
