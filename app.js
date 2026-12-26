/* 九尾狐寶藏 Cascading — 網頁介面。遊戲數學全在 engine.js（window.SlotEngine），這裡只負責畫面、音訊與存檔。 */
(function () {
  'use strict';

  const E = window.SlotEngine;
  const CFG = E.DEFAULT;
  const { N, ROWS, COLS, WILD, BONUS } = E;
  const $ = id => document.getElementById(id);

  /* ================= 設定（介面層） ================= */
  const BETS = [1, 2, 3, 5, 10, 20, 50, 100, 200, 500];
  const DEFAULT_BET_INDEX = 4;    // 預設投注 10
  const START_BALANCE = 100000;
  const HIST_MAX = 20;            // 歷史紀錄保留局數
  const BIG_WIN = 50, MEGA_WIN = 200, EPIC_WIN = 500; // 大獎 / 超級大獎 / 史詩大獎門檻（投注倍數）
  const TURBO_SPEED = 0.3;        // 快速模式下等待時間倍率
  // 連線設定：ws-config.js（正式上線）或網址 ?ws=（開發）；兩者都沒有＝離線示範模式
  const GAME = document.querySelector('.scene').dataset.game;
  const NETCFG = Object.assign({ url: '', serverKey: '' }, window.FOX_WS || {});
  { const m = /[?&]ws=([^&]*)/.exec(location.search); if (m) NETCFG.url = decodeURIComponent(m[1]); }
  const ONLINE = !!NETCFG.url && !!window.FoxWSClient;
  const STORE_KEY = { game: 'foxslot', audio: 'foxaudio' };

  // 符號外觀，索引對應 engine.js 的符號 id：svg 指向 index.html 裡的 <symbol>，emoji 用漸層底色
  const SYMBOL_VIEW = {
    0: { svg: 's0' }, 1: { svg: 's1' }, 2: { svg: 's2' }, 3: { svg: 's3' },
    4: { svg: 's4' }, 5: { svg: 's5' }, 6: { svg: 's6' }, 7: { svg: 's7' }, // 高賠符號：金框圓章（index.html 的 <symbol>）
    [WILD]: { svg: 'sW' },
    [BONUS]: { svg: 'sB' },
  };
  E.SYMBOLS.forEach((s, id) => { if (!SYMBOL_VIEW[id]) console.warn('SYMBOL_VIEW 缺少符號外觀：', id, s.name); });

  /* ================= 狀態 / 存檔 ================= */
  const S = {
    bal: START_BALANCE, bi: DEFAULT_BET_INDEX,
    busy: false,      // 正在播放一局
    autoOn: false,    // 自動旋轉進行中
    auto: 0,          // 剩餘自動次數（Infinity = 無限）
    stop: false,      // 要求停止自動旋轉
    leave: false,     // 這局結束後離開
    turbo: false, hist: [], rng: E.cryptoRng(),
    net: 'off',       // 連線模式：connecting / ready / down
    gameOff: false,   // 後台關閉這款遊戲
    acct: null,       // 目前連線的帳號編號（伺服器給的 player.id）
    owed: false,      // 這個帳號有一注還沒確認結果：補完才能再轉
  };

  function load(key) { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; } }
  function store(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch (e) { return false; /* 無痕模式等情況忽略 */ } }

  // 一筆遊戲紀錄的格式；存檔裡格式不對的紀錄直接略過，避免畫面壞掉
  function okRow(r) {
    return !!r && typeof r === 'object' && typeof r.t === 'string' && /^[0-9: ]{0,12}$/.test(r.t) && typeof r.bet === 'number' && r.bet > 0 &&
      typeof r.win === 'number' && isFinite(r.win) && r.win >= 0 && typeof r.note === 'string' && !/[<>&"]/.test(r.note);
  }
  if (ONLINE) STORE_KEY.game += '-online';
  /* 離線存檔 { bal, bi, hist, pend }。可能同時開好幾個分頁，所以每次都先讀最新的再改。
   * pend 是已扣注、還沒派彩的一局，帶 id：誰先派就把它移除，之後別的分頁看到不在了就不再派，每局剛好派一次。 */
  const okBal = v => !!v && typeof v.bal === 'number' && isFinite(v.bal) && v.bal >= 0 && v.bal < 1e12;   // 存檔被改壞（負數、超大數）就當沒有存檔
  const cents = n => Math.round(n * 100) / 100;
  function readSave() {
    const v = load(STORE_KEY.game);
    if (!okBal(v)) return null;
    const p = v.pend, ok = p && typeof p.win === 'number' && isFinite(p.win) && p.win >= 0 && okRow(p.row);
    return { bal: cents(v.bal), bi: v.bi, hist: Array.isArray(v.hist) ? v.hist.filter(okRow).slice(0, HIST_MAX) : [], pend: ok ? p : null };
  }
  /** 把存檔裡待派彩的那局派掉（只改傳入的物件）；note 用來覆寫紀錄的說明 */
  function payPend(v, note) {
    const p = v.pend;
    if (!p) return null;
    v.bal = cents(v.bal + p.win);
    v.hist = [note ? { ...p.row, note } : p.row, ...v.hist].slice(0, HIST_MAX);
    v.pend = null;
    return p;
  }
  const saved = load(STORE_KEY.game);
  if (ONLINE && saved) S.bi = Math.min(BETS.length - 1, Math.max(0, saved.bi | 0));
  else if (okBal(saved)) {
    const v = readSave();
    S.bi = Math.min(BETS.length - 1, Math.max(0, v.bi | 0));
    S.resumed = payPend(v);   // 上次在播放中關掉或重整：扣注已存檔，這裡補發該局贏分並補記一筆紀錄
    S.bal = v.bal; S.hist = v.hist;
    if (S.resumed) store(STORE_KEY.game, { ...v, bi: S.bi });
  }
  // 同一個瀏覽器開了兩個分頁：另一個分頁存檔後，這邊跟著更新餘額與紀錄，避免舊資料蓋掉新結果
  if (!ONLINE) window.addEventListener('storage', e => {
    if (e.key !== STORE_KEY.game || !e.newValue) return;
    const v = readSave();
    if (!v || S.busy) return;   // 播放中不動畫面上的餘額，派彩時會再讀最新存檔
    S.bal = v.bal; S.hist = v.hist;
    ui(); renderHist();
  });
  let noStore = false;   // 存檔寫不進去：只照這一頁自己的帳
  const cur = () => (noStore ? null : readSave()) || { bal: S.bal, hist: S.hist, pend: null };
  function put(v) {
    S.bal = v.bal; S.hist = v.hist;
    noStore = !store(STORE_KEY.game, { bal: v.bal, bi: S.bi, hist: v.hist, pend: v.pend });
  }
  /** 存投注選擇；離線模式的餘額與紀錄以最新存檔為準，不蓋掉別的分頁 */
  function save() {
    if (ONLINE) store(STORE_KEY.game, { bi: S.bi });
    else if (S.busy) store(STORE_KEY.game, { ...cur(), pend: S.pend && noStore ? S.pend : cur().pend, bi: S.bi });
    else put(cur());
  }
  /** 離線下注：扣注和本局結果一起存，播放中重整也不會少發贏分。餘額已被別的分頁用掉時回傳 false */
  function saveBet(B, win, row) {
    const v = cur();
    payPend(v, '另一個分頁');   // 別的分頁正在播放的一局先派掉，才空得出位置；那個分頁結束時不會再派
    const ok = v.bal >= B;
    if (ok) {
      v.bal = cents(v.bal - B);
      v.pend = S.pend = { id: Math.random().toString(36).slice(2) + Date.now().toString(36), win, row };
    }
    put(v);
    return ok;
  }
  /** 離線派彩：更新餘額與紀錄並存檔；這局已由別的分頁派過就只同步 */
  function savePay(win, row) {
    const mine = { ...S.pend, win, row }, v = cur(), saved = !noStore && !!readSave();
    S.pend = null;
    if (saved && (!v.pend || v.pend.id !== mine.id)) { S.bal = v.bal; S.hist = v.hist; return; }
    v.pend = mine;
    payPend(v);
    put(v);
  }

  const fmt = n => n.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 0 });
  const round2 = n => Math.round(n * 100) / 100;
  // 快速模式，或玩家點盤面要求加速（S.hurry，只到本局結束）時，等待時間縮短
  const sleep = ms => new Promise(r => setTimeout(r, S.turbo || S.hurry ? ms * TURBO_SPEED : ms));
  const bet = () => BETS[S.bi];

  /* ================= 盤面 ================= */
  // 九條尾巴
  $('tails').innerHTML = Array.from({ length: 9 }, (_, i) =>
    `<ellipse cx="110" cy="132" rx="15" ry="86" transform="rotate(${-72 + i * 18} 110 232)" fill="url(#gTail)" stroke="#fff0da" stroke-width="1.5"/>`).join('');

  function symHtml(s) {
    const v = SYMBOL_VIEW[s];
    return v.svg ? `<svg viewBox="0 0 100 100"><use href="#${v.svg}"/></svg>` : v.emoji;
  }
  function setTile(cell, s) {
    const t = cell.firstChild, v = SYMBOL_VIEW[s];
    t.className = 'tile' + (v.emoji ? ' emo' : '');
    if (v.emoji) { t.style.setProperty('--c1', v.c1); t.style.setProperty('--c2', v.c2); }
    else { t.style.removeProperty('--c1'); t.style.removeProperty('--c2'); }
    t.innerHTML = symHtml(s);
  }

  const cells = [];
  for (let i = 0; i < N; i++) {
    const c = document.createElement('div');
    c.className = 'cell';
    c.innerHTML = '<div class="tile"></div>';
    $('grid').appendChild(c);
    cells.push(c);
    // 開場展示盤面：8 種符號斜向錯開，上下左右相鄰一定不同，不會出現 5 連群組（看起來像中獎但沒派彩）
    setTile(c, [0, 4, 1, 5, 2, 6, 3, 7][(((i / COLS) | 0) * 2 + i % COLS) % 8]);
  }

  const DROP_ALL = new Array(N).fill(ROWS); // 整盤從上方落下
  function drop(el, rows, delay) {
    el.style.transition = 'none';
    el.style.transform = `translateY(${-rows * 105}%)`;
    el.style.opacity = '0';
    void el.offsetWidth; // 強制 reflow，讓下面的 transition 生效
    el.style.transition = `transform ${S.turbo ? 0.12 : 0.38}s cubic-bezier(.3,1.2,.5,1) ${delay}s,opacity .15s ${delay}s`;
    el.style.transform = 'translateY(0)';
    el.style.opacity = '1';
  }
  function renderGrid(g, fall, wildNew) {
    for (let i = 0; i < N; i++) {
      const el = cells[i];
      el.className = 'cell';
      setTile(el, g[i]);
      if (fall[i] > 0) drop(el, fall[i], (i % COLS) * 0.02);
      else { el.style.transition = 'none'; el.style.transform = ''; el.style.opacity = '1'; }
    }
    if (wildNew >= 0) cells[wildNew].classList.add('spawn');
  }

  // 倍率石板：由上到下顯示「再兩階、下一階、目前」；到頂時改顯示前兩階
  const tabletRows = $('tablet').querySelectorAll('div');
  function setMult(m) {
    const mx = CFG.maxMult;
    const list = m >= mx ? [mx / 4, mx / 2, mx] : [Math.min(m * 4, mx), Math.min(m * 2, mx), m];
    list.forEach((v, i) => { tabletRows[i].textContent = '×' + v; });
  }
  setMult(1);

  /* ================= 介面更新 ================= */
  const PAY_UNIT = 1;   // 賠付表倍數 × 投注 × PAY_UNIT = 實際贏分
  function payAtBet() {
    document.querySelectorAll('#payTbl td[data-pay]').forEach(td => { const m = +td.dataset.pay * PAY_UNIT; td.innerHTML = `${fmt(round2(m * bet()))}<small class="px">${fmt(round2(m * 100) / 100)}×</small>`; });
    const n = $('payBetNote'); if (n) n.textContent = `下表是目前投注 ${fmt(bet())} 時的贏分金額，小字是總投注的倍數`;
  }
  const T0 = Date.now();
  function sessLine() {
    const now = new Date(), min = Math.floor((Date.now() - T0) / 60000), pl = S.sessPL || 0;
    $('clock').textContent = `${now.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })}・已玩 ${min} 分・本次 ${pl > 0 ? '+' : ''}${fmt(pl)}`;
  }
  setInterval(sessLine, 15000);
  function ui() {
    sessLine(); payAtBet();
    const broke = S.bal < BETS[0];   // 連最低投注都不夠
    $('poor').hidden = !(!S.busy && S.bal < bet() && canPlay());
    $('poor').textContent = broke ? (ONLINE ? '餘額不足，無法下注' : '點數用完了，可到設定重設') : '餘額不足，請降低投注';
    $('bal').textContent = fmt(S.bal);
    $('betTxt').textContent = fmt(bet());
    $('betMinus').disabled = S.busy || S.bi === 0;
    $('betPlus').disabled = S.busy || S.bi === BETS.length - 1;
    $('spin').disabled = S.busy || S.bal < bet() || !canPlay();
    $('spin').classList.toggle('busy', S.busy);
    const ab = $('autoBtn'), running = S.autoOn && !S.stop;
    const left = S.auto === Infinity ? '∞' : S.auto + (S.busy ? 1 : 0);
    ab.classList.toggle('on', running);
    ab.innerHTML = 'Auto' + (running ? `<small>${left}</small>` : '');
    ab.disabled = S.autoOn ? false : (S.busy || S.bal < bet() || !canPlay());
    $('turbo').classList.toggle('on', S.turbo);
    $('resetBal').disabled = S.busy || S.bal >= BETS[0];
  }

  function renderHist() {
    $('hist').innerHTML = S.hist.map(r =>
      `<tr><td>${r.t}</td><td>${fmt(r.bet)}</td><td class="${r.win > 0 ? 'w' : ''}">${fmt(r.win)}</td><td>${(r.win / r.bet).toFixed(2)}×</td><td>${r.note}</td></tr>`).join('');
    $('histEmpty').style.display = S.hist.length ? 'none' : 'block';
  }

  // 橫幅：標題（<small> 前）套金色字，<small> 是說明；big = 大獎樣式＋金幣
  function banner(html, ms, big) {
    const b = $('banner'), i = html.indexOf('<small>');
    b.innerHTML = i < 0 ? `<span class="bt">${html}</span>` : `<span><span class="bt">${html.slice(0, i)}</span>${html.slice(i)}</span>`;
    b.classList.toggle('big', !!big);
    b.classList.add('show');
    if (big) coinBurst();
    return sleep(ms).then(() => { b.classList.remove('show', 'big'); });
  }
  /* 大獎：橫幅內從 0 跳到最終贏分，跨過「超級」「史詩」門檻時換字、再響一次；點盤面可直接跳到結果 */
  const TIERS = [[EPIC_WIN, '史詩大獎'], [MEGA_WIN, '超級大獎'], [BIG_WIN, '大獎']];
  async function bigWin(win, B) {
    const b = $('banner');
    b.innerHTML = '<span><span class="bt"></span><small></small></span>';
    const bt = b.querySelector('.bt'), sm = b.querySelector('small');
    b.classList.add('show', 'big');
    const dur = S.turbo ? 700 : Math.min(4200, 1600 + 600 * TIERS.filter(t => win >= B * t[0]).length), t0 = performance.now();
    let last = '';
    await new Promise(done => {
      const tick = now => {
        const k = S.hurry ? 1 : Math.min(1, (now - t0) / dur);
        const v = k >= 1 ? win : round2(win * (1 - Math.pow(1 - k, 2)));
        const name = (TIERS.find(t => v >= B * t[0]) || TIERS[TIERS.length - 1])[1];
        if (name !== last) { last = name; bt.textContent = name; sfx('big'); coinBurst(); b.classList.remove('pulse'); void b.offsetWidth; b.classList.add('pulse'); }
        sm.textContent = `+${fmt(v)}（${(v / B).toFixed(1)}×）`;
        if (k < 1) requestAnimationFrame(tick); else done();
      };
      requestAnimationFrame(tick);
    });
    await sleep(1100);
    b.classList.remove('show', 'big', 'pulse');
  }
  function coinBurst() {
    const box = $('coins');
    box.innerHTML = Array.from({ length: 36 }, () =>
      `<i style="left:${(Math.random() * 100).toFixed(1)}%;animation-duration:${(1.1 + Math.random() * 1.2).toFixed(2)}s;animation-delay:${(Math.random() * .5).toFixed(2)}s;transform:scale(${(.6 + Math.random() * .7).toFixed(2)})"></i>`).join('');
    setTimeout(() => { box.innerHTML = ''; }, 2600);
  }

  /* 贏分顯示：播放中逐步跑分，回合結束一定以 fmt(最終贏分) 收尾 */
  let winAnim = 0, winShown = 0;
  function showWin(v, animate) {
    const el = $('roundWin'), box = $('winBox');
    cancelAnimationFrame(winAnim);
    const from = winShown; winShown = v;
    box.classList.toggle('hot', v > 0);
    if (!animate || v <= from || S.turbo || S.hurry) { el.textContent = fmt(v); return; }
    const t0 = performance.now(), dur = Math.min(900, 300 + (v - from) * 4);
    const tick = now => {
      const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      el.textContent = fmt(k < 1 ? round2(from + (v - from) * e) : v);
      if (k < 1) winAnim = requestAnimationFrame(tick);
    };
    winAnim = requestAnimationFrame(tick);
  }
  function resetWin() { cancelAnimationFrame(winAnim); winShown = 0; $('roundWin').textContent = '0'; $('winBox').classList.remove('hot'); }
  function flashBal() { const b = $('balBox'); b.classList.remove('up'); void b.offsetWidth; b.classList.add('up'); }

  function floatText(idx, txt) {
    const b = $('board'), r = cells[idx].getBoundingClientRect(), br = b.getBoundingClientRect();
    const f = document.createElement('div');
    f.className = 'float';
    f.textContent = txt;
    f.style.left = (r.left - br.left + r.width / 2) + 'px';
    f.style.top = (r.top - br.top + r.height / 2) + 'px';
    b.appendChild(f);
    setTimeout(() => f.remove(), 1200);
  }

  /* ================= 播放一局 ================= */
  // 引擎一次算完整局，這裡依 steps 逐步播放動畫
  /* 中獎說明放哪裡：手機橫式盤面上下沒空間，改放進「贏分」框；其他畫面放在盤面邊緣 */
  const LANDSCAPE = matchMedia('(max-height:520px) and (orientation:landscape), (max-height:520px) and (max-width:599px)');
  function tagHost() { return LANDSCAPE.matches ? $('winBox') : $('board'); }
  LANDSCAPE.addEventListener('change', () => { const t = $('wintag'); if (t) tagHost().appendChild(t); });
  function clearTag() { const t = $('wintag'); if (t) t.remove(); }
  function keepSummary(ctx, B) {
    clearTag();
    if (!ctx.chains) return;
    const tag = document.createElement('div');
    tag.id = 'wintag'; tag.className = 'wintag'; tag.setAttribute('role', 'status');
    tag.textContent = `${ctx.fs ? `免費 ${ctx.fs[1]} 轉・` : ''}連鎖 ${ctx.chains} 次${ctx.top > 1 ? `・最高 ×${ctx.top}` : ''} +${fmt(round2(ctx.shown * B))}`;
    tagHost().appendChild(tag);
  }
  function fsTxt(ctx) {   // 免費旋轉進度：第幾轉 / 共幾轉・本局累計贏分
    const w = round2(ctx.shown * ctx.bet);
    $('fsbar').textContent = `免費旋轉 ${ctx.fs[0]} / ${ctx.fs[1]}${w > 0 ? `・累計 +${fmt(w)}` : ''}`;
    $('fsbar').classList.add('on');
  }
  const STEP_PLAYERS = {
    async spin(st) {
      setMult(st.mult);
      renderGrid(st.grid, DROP_ALL, -1);
      if (st.blessed) { sfx('bless'); await banner(`狐仙祝福！<small>倍率提升至 ×${st.mult}</small>`, 1100); }
      await sleep(450);
    },
    async freeStart(st) {
      sfx('bonus');
      await banner(`免費旋轉 ×${st.spins}<small>倍率不重置，從 ×1 開始</small>`, 1500);
      setMult(1);
      $('fsbar').textContent = `免費旋轉 0 / ${st.spins}`;
      $('fsbar').classList.add('on');
    },
    async freeSpin(st, ctx) {
      ctx.fs = [st.index, st.total]; fsTxt(ctx);
      setMult(st.mult);
      renderGrid(st.grid, DROP_ALL, -1);
      sfx('spin');
      await sleep(450);
    },
    async win(st, ctx) {
      if (!ctx.low) $('board').closest('.scene').classList.add('winning');
      setMult(st.mult);
      ctx.chains = (ctx.chains || 0) + 1; ctx.top = Math.max(ctx.top || 1, st.mult);
      st.clusters.forEach(cl => {
        cl.cells.forEach(i => cells[i].classList.add('win'));
        floatText(cl.cells[Math.floor(cl.cells.length / 2)], '+' + fmt(round2(cl.pay * st.mult * ctx.bet)));
      });
      sfx(ctx.low ? 'pop' : 'win', Math.min(4, 1 + Math.floor(Math.log2(st.mult))));
      ctx.shown += st.stepWin;
      if (ctx.fs) fsTxt(ctx);
      showWin(round2(ctx.shown * ctx.bet), true);
      await sleep(650);
      st.removed.forEach(i => { cells[i].classList.remove('win'); cells[i].classList.add('pop'); });
      sfx('pop');
      await sleep(300);
      renderGrid(st.after, st.fall, st.wildNew);
      sfx('wild');
      await sleep(520);
    },
  };

  async function play() {
    if (S.busy || S.bal < bet() || !canPlay()) return;
    S.busy = true;
    const B = bet();
    let res = null;
    if (ONLINE) {
      S.bal = round2(S.bal - B);
      save(); ui();
      actx();
      res = await onlineSpin(B);   // 伺服器決定結果與餘額
      if (!res) { S.busy = false; ui(); if (S.owed) retryResume(); return; }
    }

    const round = res ? res.round : E.playRound(S.rng, CFG, true);
    if (!res) {   // 單機模式：先記下本局結果，播放中重整也不會少發贏分
      const w0 = round2(round.win * B);
      const ok = saveBet(B, w0, { t: new Date().toLocaleTimeString('zh-TW', { hour12: false }), bet: B, win: w0, note: '重整後補發' });
      if (!ok) S.busy = false;
      ui();
      if (!ok) { S.stop = true; S.auto = 0; renderHist(); netNotice('餘額已在另一個分頁用掉，請降低投注', null, 3500); return; }
    }
    const ctx = { bet: B, shown: 0 };
    ctx.low = (res ? res.win : round2(round.win * B)) < B;   // 贏回不到投注：照實顯示金額，但不放慶祝效果
    S.hurry = false;
    actx(); sfx('spin');
    clearTag();
    resetWin();
    $('fsbar').classList.remove('on');
    for (const st of round.steps) await STEP_PLAYERS[st.type](st, ctx);

    const win = res ? res.win : round2(round.win * B);
    S.lastWin = win; S.lastFree = !!round.freeSpins; S.sessPL = round2((S.sessPL || 0) + win - B);
    const note = [];
    if (round.blessed) note.push('狐仙祝福');
    if (round.freeSpins) note.push(`免費旋轉 ${round.freeSpins} 次（${round.bonusCount} BONUS）`);
    if (round.capped) note.push(`達上限 ${fmt(CFG.cap)}×`);
    const row = { t: new Date().toLocaleTimeString('zh-TW', { hour12: false }), bet: B, win, note: note.join('、') || '—' };
    if (res) { S.bal = res.balance; S.hist.unshift(row); S.hist.length = Math.min(S.hist.length, HIST_MAX); save(); }
    else savePay(win, row);   // 派彩和紀錄一起存
    renderHist();
    showWin(win, false);
    if (win > 0) flashBal();
    $('fsbar').classList.remove('on');
    setMult(1);
    if (win >= B * BIG_WIN) {
      await bigWin(win, B);
    } else if (round.freeSpins && win > 0) {
      sfx('win', 3);
      await banner(`免費旋轉結束<small>${round.freeSpins} 次共贏 +${fmt(win)}</small>`, 1600);
    }
    $('board').closest('.scene').classList.remove('winning');
    keepSummary(ctx, B);
    document.querySelectorAll('#board .float').forEach(f => f.remove()); // 回合結束時清掉還在淡出的分數
    if (!res) { const v = cur(); S.bal = v.bal; S.hist = v.hist; renderHist(); }   // 播放中別的分頁可能也存過檔
    S.busy = false; ui();
    if (S.leave && !S.autoOn) goHome();
  }

  async function autoLoop() {
    S.autoOn = true; S.stop = false; ui();
    const start = S.bal, loss = +$('apLoss').value, big = +$('apWin').value, onFs = $('apFs').checked;
    while (S.auto > 0 && S.bal >= bet() && !S.stop && canPlay()) {
      // 停損：再轉一局就可能輸超過設定時先停，保證不會超過
      if (loss && start - S.bal + bet() > loss * bet()) { netNotice(`自動旋轉已停止：已輸 ${fmt(round2(start - S.bal))}，再轉一局會超過停損 ${fmt(loss * bet())}`, 'ok', 3500); break; }
      S.auto--; ui();
      await play();
      if (S.leave) break;
      // 自動旋轉停止條件：單次贏分上限、中免費旋轉
      const why = big && S.lastWin >= big * bet() ? `單次贏 ${fmt(S.lastWin)}，超過設定`
        : onFs && S.lastFree ? '這局中了免費旋轉' : '';
      if (why) { netNotice(`自動旋轉已停止：${why}`, 'ok', 3500); break; }
      await sleep(350);
    }
    S.auto = 0; S.stop = false; S.autoOn = false; ui();
    if (S.leave) goHome();
  }

  /* ================= 伺服器連線（WebSocket 閘道） =================
   * 有設定 ws-config.js 的 url（或網址帶 ?ws=）就進入連線模式：餘額、每局結果、投注範圍全部以伺服器為準，
   * 前端只負責播放。每注帶唯一 betId；斷線或重整時以同一個 betId 重送，伺服器只扣一次款。 */
  function netNotice(text, kind, ms) {
    const el = $('net');
    clearTimeout(netNotice.t);
    if (!text) { el.className = 'net'; el.textContent = ''; return; }
    el.textContent = text;
    el.className = 'net show' + (kind === 'ok' ? ' ok' : '');
    if (ms) netNotice.t = setTimeout(() => netNotice(null), ms);
  }
  function canPlay() { return !ONLINE || (S.net === 'ready' && !S.gameOff && !S.owed); }
  const PEND_KEY = 'foxslot-pending-' + GAME;
  const TOKEN_KEY = 'foxslot-token';
  /* 同一個瀏覽器的分頁共用登入權杖。別的分頁可能已經換了帳號，所以只有存檔裡還是這一頁自己的權杖時才改寫或刪除 */
  let myToken = null;
  function readToken() { try { return localStorage.getItem(TOKEN_KEY); } catch (e) { return null; } }
  function setToken(t) {   // t＝null 代表刪除
    const now = readToken(), mine = now === myToken || (t && !now);
    myToken = t;
    if (!mine) return;
    try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch (e) { /* 無痕模式 */ }
  }
  let net = null;
  // 舊版的待補注單沒記帳號，無法確認是誰的，不能重送（若已結算，伺服器的餘額和紀錄本來就包含它）
  if (ONLINE) { try { localStorage.removeItem(PEND_KEY); } catch (e) { /* ignore */ } }

  /* 待補注單：送出前存檔，確定有結果才刪。每個帳號各存一筆，換帳號時不會用別人的錢重送，也不會互相覆蓋。
   * at＝下注時間（毫秒）；超過 PEND_TTL_MS 就不再重送。 */
  const PEND_TTL_MS = 10 * 60 * 1000;   // 待補注單有效時間；Cocos 版在 net.ts 有同名設定，要一起改
  const pendKey = acct => `${PEND_KEY}-${acct}`;
  let held = null;   // 同一筆也留在記憶體：存檔寫不進去時，這一頁沒關掉前仍然補得回來
  function readPend() {
    const p = S.acct == null ? null : load(pendKey(S.acct));
    return p && p.betId ? p : held && held.acct === S.acct ? held : null;
  }
  function clearPend(acct, betId) {   // 只刪自己那一筆（另一個分頁可能已經存了新的）
    if (held && held.betId === betId) held = null;
    const p = load(pendKey(acct));
    if (p && p.betId === betId) { try { localStorage.removeItem(pendKey(acct)); } catch (e) { /* ignore */ } }
  }
  // 伺服器查過 betId 之後才會回的拒絕：這注確定沒有成立。其他錯誤（逾時、斷線、backend_unavailable、server_error…）都可能已經結算
  const REJECTED = ['insufficient', 'bet_limit', 'game_disabled', 'frozen', 'bet_id_conflict', 'bad_bet', 'bad_game', 'bad_bet_id'];
  // 查 betId 之前就擋下的拒絕：只有這注從沒送出過時，才能確定沒有成立
  const REFUSED = ['rate_limited', 'unauthorized'];

  async function serverKeyFor(url) {
    if (NETCFG.serverKey) return NETCFG.serverKey;
    // 只有本機開發可以向同一台閘道取公鑰；其他情況沒有釘選公鑰就不連線（foxws.js 會拒絕），否則惡意 ?ws= 連結能冒充閘道取走權杖
    if (!window.FoxWSClient.isLocalDev(url)) return '';
    const http = url.replace(/^ws/, 'http').replace(/\/ws\/?$/, '/ws-key');
    return (await (await fetch(http)).json()).spki;
  }

  /** 帳號被停用：顯示原因並定時重試，後台解除停用後自動恢復（保留權杖，才回得到原帳號） */
  let onlineTimer = null;
  function onFrozen(e) { S.frozen = true; netNotice(`${e.message}；解除停用後會自動恢復`); }
  function onlineLater(ms) { clearTimeout(onlineTimer); onlineTimer = setTimeout(goOnline, ms); }

  async function goOnline() {
    S.net = 'connecting'; ui();
    clearTimeout(onlineTimer);
    if (!S.frozen) netNotice('連線中…');   // 帳號停用時會定時重試，畫面維持顯示停用原因
    const { FoxWS } = window.FoxWSClient;
    if (net) { try { net.close(); } catch (e) { /* 舊連線已關 */ } }   // 重試前關掉上一條，免得它在背景用舊權杖一直重連
    const serverKey = await serverKeyFor(NETCFG.url).catch(() => '');
    myToken = readToken();
    const conn = new FoxWS({
      url: NETCFG.url, serverKey, token: myToken,
      onToken: t => { if (net === conn) setToken(t); },
      onState: (st, info) => {
        if (net !== conn) return;   // 已被新連線取代：舊連線較晚的事件不能影響畫面
        if (st === 'ready') {
          S.net = 'ready'; S.frozen = false;
          S.acct = info.player && info.player.id != null ? info.player.id : null;
          if (info.player && !S.busy) S.bal = info.player.balance;
          netNotice('已連線', 'ok', 1200);
          resumePending();   // 第一次連上和每次重連都補；同步鎖住旋轉，補完才開放
        } else if (st === 'closed') {
          S.net = 'down'; S.cut = true;
          const code = info.error && info.error.code;
          if (code && !info.willRetry && !['unauthorized', 'no_server_key'].includes(code)) onlineLater(30000);   // foxws.js 已停止重連，改由這裡定時再試
          if (code === 'unauthorized') signedOut();
          else if (code === 'frozen') onFrozen(info.error);
          else netNotice(!info.willRetry ? (info.error && info.error.message) || '已離線' : S.busy ? '連線中斷，重新連線中…這局以伺服器結果為準，不會重複扣款' : '連線中斷，重新連線中…');
        } else if (st === 'connecting' && S.net !== 'ready') {
          S.net = 'connecting';
        }
        ui();
      },
    });
    net = conn;
    try {
      await conn.connect();
    } catch (e) {
      if (e.code === 'bad_request' && net.token && !S.tokReset) {   // 存的權杖壞掉（被改過、截斷）：丟掉它，改用訪客重新連線
        S.tokReset = true;
        setToken(null);
        netNotice('登入資料損壞，改用訪客重新連線…');
        S.net = 'down'; ui();
        onlineLater(800);
        return;
      }
      if (e.code === 'unauthorized') signedOut();
      else if (e.code === 'frozen') onFrozen(e);
      else if (e.code === 'no_server_key') netNotice(e.message);
      else if (['network', 'timeout', 'closed', 'disconnected', 'protocol'].includes(e.code)) netNotice('無法連線到伺服器，正在重試…');
      else netNotice(e.message + '（稍後自動重試）');      // 伺服器明確拒絕，例如建立訪客太頻繁、伺服器身分驗證失敗
      S.net = 'down'; ui();
      if (!['unauthorized', 'no_server_key'].includes(e.code)) onlineLater(['network', 'timeout', 'closed', 'disconnected'].includes(e.code) ? 3000 : 30000);
      return;
    }
    await syncConfig();
    await syncHistory();
    ui();
  }

  /** 遊戲開關、維護訊息、允許的投注（後台「遊戲列表開關」即時套用） */
  async function syncConfig() {
    try {
      const cfg = await net.request('config', {});
      const g = (cfg.games || []).find(x => x.id === GAME);
      if (!g) return;
      S.gameOff = !g.enabled;
      if (S.gameOff) netNotice(g.message || '遊戲維護中，請稍後再來');
      if (Array.isArray(g.bets) && g.bets.length) {
        const cur = bet();
        BETS.splice(0, BETS.length, ...g.bets);
        const i = BETS.indexOf(cur);   // 目前投注不在允許範圍：改成不超過它的最大允許值，沒有就用最小值
        S.bi = i >= 0 ? i : Math.max(0, BETS.reduce((k, b, j) => (b <= cur ? j : k), -1));
      }
    } catch (e) { /* 設定讀不到時沿用預設 */ }
  }

  async function syncHistory() {
    try {
      const h = await net.request('history', { game: GAME, limit: HIST_MAX });
      S.hist = h.rounds.map(r => ({ t: String(r.time).slice(11, 19), bet: r.bet, win: r.win,
        note: [r.freeSpins ? `免費旋轉 ${r.freeSpins} 次` : '', r.capped ? `達上限 ${fmt(CFG.cap)}×` : ''].filter(Boolean).join('、') || '—' }));
      renderHist();
    } catch (e) { /* 歷史讀不到不影響遊戲 */ }
  }

  /** 還沒確認結果的那一注：用同一個 betId 向伺服器要結果（已結算就回同一局，不會重複扣款）。確認前 S.owed 鎖住旋轉。
   *  不用 resend：斷線時直接失敗，重連後會再進來並重新核對帳號。 */
  let resuming = false, resumeTimer = null, resumeTries = 0, resumeAt = 0;   // resumeAt：最早什麼時候可以再試
  async function resumePending() {
    clearTimeout(resumeTimer);
    if (resuming || S.busy || S.net !== 'ready') return;   // busy：這局的請求還在等，由 onlineSpin 處理
    const p = readPend();
    const other = !p && S.owed;   // 這一頁在等的注單，別的分頁已經處理掉：只要同步餘額就能解鎖
    S.owed = !!p || other; ui();
    if (!S.owed) { resumeTries = resumeAt = 0; return; }
    netNotice('正在確認上一局結果，完成後才能旋轉…');
    const left = Math.min(30000, resumeAt - Date.now());
    if (left > 0) { resumeTimer = setTimeout(resumePending, left); return; }   // 剛失敗過：重連也要等，連線反覆中斷時才不會一直重送
    resuming = true;
    let done = false;
    try { done = await settle(p, S.acct); } catch (e) {
      if (e.code === 'unauthorized') { signedOut(); return; }   // 注單留著並維持鎖定，同一個帳號重新登入後再處理
    } finally { resuming = false; }
    if (!done) { retryResume(); return; }
    resumeTries = resumeAt = 0;
  }
  /** 處理一筆待補注單（p＝null：別的分頁已處理，只同步餘額）；回傳 false＝還不能確定，稍後再試；登入失效時丟出 unauthorized */
  async function settle(p, acct) {
    let r = null, err = null, bal = null;
    const expired = !!p && !(Math.abs(Date.now() - p.at) < PEND_TTL_MS);
    if (!p || expired) {   // 過期不重送；若當時已結算，伺服器的餘額和紀錄已經包含它，所以只要重新同步
      bal = await freshBalance();
      if (bal === null) return false;
    } else {
      try { r = await net.request('spin', { game: GAME, bet: p.bet, betId: p.betId }); } catch (e) { err = e; }
      if (acct !== S.acct) return false;
      if (err && err.code === 'unauthorized') throw err;
      if (err && !REJECTED.includes(err.code)) return false;
      // 重送拿到的 balance 是那一局當時的餘額，之後可能又玩過別的遊戲，所以重新查一次
      if (r && !r.replayed) bal = r.balance;
      else if (err && err.data && typeof err.data.balance === 'number') bal = err.data.balance;
      else bal = await freshBalance();
      if (bal === null) return false;
    }
    if (acct !== S.acct) return false;
    if (p) clearPend(acct, p.betId);
    S.bal = bal;
    if (err) await onRejected(err);
    await syncHistory();
    S.owed = false; ui();
    if (!p) netNotice('上一局已在另一個分頁確認，餘額已同步', 'ok', 4000);
    else if (expired) netNotice(`上一局（投注 ${fmt(p.bet)}）超過 ${fmt(PEND_TTL_MS / 60000)} 分鐘未確認，不再重送；餘額與紀錄已同步`, null, 5000);
    else if (r) netNotice(`上一局已結算：投注 ${fmt(p.bet)}，贏分 ${fmt(r.win)}`, 'ok', 4000);
    else netNotice(`上一局沒有成立：${err.message}`, null, 4000);
    return true;
  }
  /** 稍後再試（2 秒起、最多 30 秒一次）；中途重連也遵守同一個間隔 */
  function retryResume() {
    clearTimeout(resumeTimer);
    const wait = Math.min(30000, 2000 * Math.pow(2, resumeTries++));
    resumeAt = Date.now() + wait;
    resumeTimer = setTimeout(resumePending, wait);
  }
  /** 向伺服器查目前帳號的最新餘額；查不到回 null，登入失效丟出 unauthorized。
   *  先查 history：訪客權杖過期時，直接 auth 會讓後台開一個新訪客，history 則只會被拒絕。
   *  auth 沒成功時閘道會清掉這條連線的權杖，之後的請求都會被當成未登入；所以關掉連線，讓它用原權杖重連（重連後會再補一次） */
  async function freshBalance() {
    const acct = S.acct, ws = net.ws;
    let asked = false;
    try {
      await net.request('history', { game: GAME, limit: 1 });
      asked = true;
      const { player } = await net.request('auth', { token: net.token });
      if (!player || acct !== S.acct) return null;
      if ((player.id ?? null) !== acct) throw Object.assign(new Error('登入已失效'), { code: 'unauthorized' });
      return player.balance;
    } catch (e) {
      if (e.code === 'unauthorized') throw e;
      if (asked) { try { ws.close(); } catch (x) { /* 已關閉 */ } }
      return null;
    }
  }
  async function onRejected(e) {
    if (e.code === 'game_disabled') S.gameOff = true;
    if (e.code === 'bet_limit') await syncConfig();
  }
  function signedOut() {
    setToken(null);
    netNotice('登入已失效，請重新整理頁面');
  }

  /** 連線模式的一注：回傳伺服器結果；失敗回 null（餘額還原成伺服器告知的數字）。結果不明時設 S.owed，由 resumePending 補 */
  async function onlineSpin(B) {
    const acct = S.acct;
    const fail = () => { S.stop = true; S.auto = 0; return null; };
    if (readPend()) {   // 另一個分頁有一注還沒確認：先補完，不覆蓋
      S.bal = round2(S.bal + B); S.owed = true;
      return fail();
    }
    const betId = window.FoxWSClient.newBetId();
    held = { acct, betId, bet: B, at: Date.now() };
    if (acct != null) store(pendKey(acct), held);
    S.cut = false;   // 這注等待期間有沒有斷過線（斷過就可能重送過）
    try {
      const r = await net.request('spin', { game: GAME, bet: B, betId }, { resend: true });
      clearPend(acct, betId);
      return r;
    } catch (e) {
      const unsure = e.code === 'frozen' && S.cut;   // 重連驗證時才發現帳號停用：斷線前那注可能已經結算
      const dead = (REJECTED.includes(e.code) && !unsure) || (REFUSED.includes(e.code) && !S.cut);
      S.bal = typeof (e.data && e.data.balance) === 'number' ? e.data.balance : round2(S.bal + B);
      if (dead) {
        clearPend(acct, betId);
        await onRejected(e);
        netNotice(e.message, null, 3500);
      } else {
        S.owed = true;
        if (unsure) onFrozen(e);
        else netNotice('伺服器沒有回應，會自動補回這局結果，完成後才能旋轉');
      }
      if (e.code === 'unauthorized') signedOut();
      return fail();
    }
  }

  /* ================= 主畫面按鈕 ================= */
  const autopop = $('autopop'), mLeave = $('mLeave'), mSet = $('mSet'), home = $('home');

  $('spin').onclick = () => play();
  $('board').addEventListener('click', () => { if (S.busy) S.hurry = true; }); // 播放中點盤面：加速
  const betpop = $('betpop');
  function openBets() {
    if (S.busy || S.autoOn) return;
    betpop.innerHTML = BETS.map((v, i) => `<button data-bi="${i}" class="${i === S.bi ? 'on' : ''}" ${S.bal < v ? 'disabled' : ''}>${fmt(v)}</button>`).join('');
    betpop.classList.toggle('show');
  }
  $('betTxt').onclick = e => { e.stopPropagation(); openBets(); };
  $('betTxt').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openBets(); } };
  betpop.addEventListener('click', e => {
    e.stopPropagation();
    const i = e.target.dataset && e.target.dataset.bi;
    if (i == null) return;
    S.bi = +i; save(); ui(); betpop.classList.remove('show');
  });
  document.addEventListener('click', () => betpop.classList.remove('show'));
  $('betMinus').onclick = () => { if (S.bi > 0) { S.bi--; save(); ui(); } };
  $('betPlus').onclick = () => { if (S.bi < BETS.length - 1) { S.bi++; save(); ui(); } };
  $('turbo').onclick = () => { S.turbo = !S.turbo; ui(); setSw($('swTurbo'), S.turbo); };

  $('autoBtn').onclick = e => {
    e.stopPropagation();
    if (S.autoOn) { S.stop = true; S.auto = 0; ui(); return; }
    if (S.busy || S.bal < bet() || !canPlay()) return;
    autopop.classList.toggle('show');
  };
  autopop.addEventListener('click', e => {
    const n = e.target.dataset && e.target.dataset.n;
    if (n == null) return;
    autopop.classList.remove('show');
    if (S.busy || S.autoOn || S.bal < bet() || !canPlay()) return;
    actx();
    S.auto = +n < 0 ? Infinity : +n;
    autoLoop();
  });
  document.addEventListener('click', e => { if (!autopop.contains(e.target)) autopop.classList.remove('show'); });

  /* 返回 / 離開 */
  $('backBtn').onclick = e => {
    e.stopPropagation();
    autopop.classList.remove('show');
    $('leaveMsg').textContent = (S.busy || S.autoOn) ? '目前這局結算完畢後會自動離開，自動旋轉也會停止。' : '離開後餘額會保留在這個瀏覽器裡。';
    mLeave.classList.add('show');
  };
  $('leaveNo').onclick = () => mLeave.classList.remove('show');
  $('leaveYes').onclick = () => {
    mLeave.classList.remove('show');
    if (S.busy || S.autoOn) { S.leave = true; S.stop = true; S.auto = 0; ui(); return; }
    goHome();
  };
  function goHome() { S.leave = false; stopMusic(); home.classList.add('show'); }
  $('homeBack').onclick = () => { home.classList.remove('show'); actx(); if (AU.music) startMusic(); };

  /* 鍵盤：空白鍵旋轉、Esc 關閉彈窗 */
  const anyOverlay = () => [mSet, mLeave, home].some(el => el.classList.contains('show'));
  document.addEventListener('keydown', e => {
    if (e.code === 'Space' && !/INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName) && !anyOverlay()) {
      e.preventDefault();
      if (!S.busy) play(); else S.hurry = true;   // 播放中再按：本局剩下的動畫加速
    } else if (e.code === 'Escape') {
      $('betpop').classList.remove('show');
      mSet.classList.remove('show'); mLeave.classList.remove('show'); autopop.classList.remove('show');
    }
  });

  /* ================= 音訊（WebAudio 即時合成，不需任何音檔） ================= */
  const AU = { ctx: null, mG: null, sG: null, music: true, sfx: true, mv: 0.45, sv: 0.7, step: 0, timer: null };
  const savedAudio = load(STORE_KEY.audio);
  if (savedAudio) {
    AU.music = savedAudio.music !== false;
    AU.sfx = savedAudio.sfx !== false;
    if (typeof savedAudio.mv === 'number') AU.mv = savedAudio.mv;
    if (typeof savedAudio.sv === 'number') AU.sv = savedAudio.sv;
  }
  const saveAU = () => store(STORE_KEY.audio, { music: AU.music, sfx: AU.sfx, mv: AU.mv, sv: AU.sv });

  // 取得（必要時建立/喚醒）AudioContext；瀏覽器需使用者操作後才能發聲
  function actx() {
    try {
      if (!AU.ctx) {
        const C = window.AudioContext || window.webkitAudioContext;
        if (!C) return null;
        AU.ctx = new C();
        AU.mG = AU.ctx.createGain(); AU.sG = AU.ctx.createGain();
        AU.mG.connect(AU.ctx.destination); AU.sG.connect(AU.ctx.destination);
        applyVol();
      }
      if (AU.ctx.state === 'suspended') AU.ctx.resume();
      return AU.ctx;
    } catch (e) { return null; }
  }
  function applyVol() {
    if (!AU.ctx) return;
    AU.mG.gain.value = AU.music ? AU.mv * 0.22 : 0;
    AU.sG.gain.value = AU.sfx ? AU.sv * 0.6 : 0;
  }
  function tone(dest, f, t0, dur, type, vol, slideTo) {
    const c = AU.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(f, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol || 0.3, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(dest);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }

  const PENT = [261.6, 293.7, 329.6, 392, 440, 523.3, 587.3, 659.3, 784]; // 五聲音階
  const SFX = {
    spin:  (d, t) => tone(d, 180, t, 0.18, 'triangle', 0.25, 420),
    win:   (d, t, n) => { const k = Math.min(4, Math.max(1, n || 1)); for (let i = 0; i < k; i++) tone(d, PENT[Math.min(8, 2 + i * 2)], t + i * 0.07, 0.28, 'triangle', 0.28); },
    pop:   (d, t) => tone(d, 520, t, 0.12, 'square', 0.12, 180),
    wild:  (d, t) => { for (let j = 0; j < 4; j++) tone(d, PENT[4 + j] * 1.5, t + j * 0.05, 0.22, 'sine', 0.22); },
    bonus: (d, t) => [0, 2, 4, 5, 7].forEach((x, i) => tone(d, PENT[x], t + i * 0.12, 0.4, 'triangle', 0.3)),
    big:   (d, t) => [0, 2, 4, 6, 8, 6, 8].forEach((x, i) => { tone(d, PENT[x], t + i * 0.1, 0.45, 'triangle', 0.3); tone(d, PENT[x] / 2, t + i * 0.1, 0.45, 'sine', 0.2); }),
    bless: (d, t) => tone(d, 330, t, 0.6, 'sine', 0.3, 990),
  };
  function sfx(kind, n) {
    if (!AU.sfx || !actx()) return;
    SFX[kind](AU.sG, AU.ctx.currentTime + 0.01, n);
  }

  const CHORDS = [[0, 2, 4], [3, 5, 7], [1, 4, 6], [0, 3, 5]];
  function musicTick() {
    if (!AU.music || !AU.ctx) return;
    const t = AU.ctx.currentTime + 0.05, st = AU.step++, ch = CHORDS[((st / 8) | 0) % 4];
    tone(AU.mG, PENT[ch[(st * 2 + ((st / 4) | 0)) % 3]], t, 0.9, 'triangle', 0.5);
    if (st % 8 === 0) { // 每小節一個低音和弦
      tone(AU.mG, PENT[ch[0]] / 2, t, 3.2, 'sine', 0.6);
      tone(AU.mG, PENT[ch[2]] / 2, t, 3.2, 'sine', 0.35);
    }
  }
  function startMusic() { if (AU.timer || !AU.music || !actx()) return; AU.timer = setInterval(musicTick, 420); musicTick(); }
  function stopMusic() { if (AU.timer) { clearInterval(AU.timer); AU.timer = null; } }
  function syncAudio() { applyVol(); if (AU.music) startMusic(); else stopMusic(); }
  document.addEventListener('pointerdown', () => { if (AU.music) startMusic(); }, { once: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopMusic(); else if (AU.music && AU.ctx) startMusic(); });

  /* ================= 設定面板 ================= */
  function setSw(btn, on) { btn.classList.toggle('on', !!on); btn.setAttribute('aria-checked', on ? 'true' : 'false'); }
  function syncSettings() {
    setSw($('swMusic'), AU.music); setSw($('swSfx'), AU.sfx); setSw($('swTurbo'), S.turbo);
    $('mVol').value = Math.round(AU.mv * 100);
    $('sVol').value = Math.round(AU.sv * 100);
  }
  function showTab(id) {
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === id));
    document.querySelectorAll('.tp').forEach(p => p.classList.toggle('on', p.id === id));
  }
  $('menuBtn').onclick = () => { syncSettings(); renderHist(); showTab('p-set'); mSet.classList.add('show'); };
  $('tabs').addEventListener('click', e => { const t = e.target.dataset && e.target.dataset.tab; if (t) showTab(t); });
  $('swMusic').onclick = () => { AU.music = !AU.music; saveAU(); syncSettings(); actx(); syncAudio(); };
  $('swSfx').onclick = () => { AU.sfx = !AU.sfx; saveAU(); syncSettings(); actx(); applyVol(); sfx('win', 2); };
  $('swTurbo').onclick = () => { S.turbo = !S.turbo; syncSettings(); ui(); };
  $('mVol').oninput = function () { AU.mv = this.value / 100; saveAU(); actx(); applyVol(); if (AU.music) startMusic(); };
  $('sVol').oninput = function () { AU.sv = this.value / 100; saveAU(); actx(); applyVol(); };
  $('sVol').onchange = () => sfx('win', 2);
  // 重設餘額：只有餘額低於最低投注時才能用，不限次數（2026-12-26 產品決定）；伺服器也會檢查
  $('resetBal').onclick = async () => {
    if (S.busy) return;
    if (S.bal >= BETS[0]) { netNotice(`餘額低於 ${fmt(BETS[0])} 時才能重設`, null, 3000); return; }
    if (!ONLINE) { put({ ...cur(), bal: START_BALANCE }); ui(); flashBal(); return; }
    if (S.net !== 'ready') { netNotice('連上伺服器後才能重設', null, 3000); return; }
    try { S.bal = (await net.request('reset', { game: GAME })).balance; ui(); flashBal(); } catch (e) {
      if (e.data && typeof e.data.balance === 'number' && !S.busy) { S.bal = e.data.balance; ui(); }
      netNotice(e.message, null, 3000);
    }
  };
  document.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => b.closest('.modal').classList.remove('show'); });
  [mSet, mLeave].forEach(m => m.addEventListener('click', e => { if (e.target === m) m.classList.remove('show'); }));

  /* ================= 遊戲說明：數字直接取自設定，改參數不必改文案 ================= */
  const fsKeys = Object.keys(CFG.fsSpins);
  const RULE_TEXT = {
    start: fmt(START_BALANCE),
    minCluster: CFG.minCluster,
    maxMult: CFG.maxMult,
    blessP: +(CFG.blessP * 100).toFixed(1) + '%',
    blessMaxLv: CFG.blessMaxLv,
    fsKeys: fsKeys.join(' / '),
    fsVals: fsKeys.map(k => CFG.fsSpins[k]).join(' / '),
    cap: fmt(CFG.cap),
    histMax: HIST_MAX,
  };
  document.querySelectorAll('[data-rule]').forEach(el => { el.textContent = RULE_TEXT[el.dataset.rule]; });

  // 賠付表（高賠符號在上）
  (function renderPayTable() {
    let h = '<tr><th>符號</th>';
    for (let s = E.PAY_MIN; s <= E.PAY_MAX; s++) h += `<th>${s === E.PAY_MAX ? s + '+' : s}</th>`;
    h += '</tr>';
    for (let id = E.SYMBOLS.length - 1; id >= 0; id--) {
      const v = SYMBOL_VIEW[id], sym = E.SYMBOLS[id];
      h += `<tr><td><span class="symi${v.emoji ? ' emo' : ''}">${symHtml(id)}</span>${sym.name}</td>`;
      h += sym.pay.map(p => `<td data-pay="${p}">${fmt(p)}</td>`).join('') + '</tr>';
    }
    $('payTbl').innerHTML = h;
    payAtBet();
  })();

  /* ================= RTP 模擬 ================= */
  $('simRun').onclick = function () {
    const n = +$('simN').value, seed = +$('simSeed').value || 1, rng = E.makeRng(seed);
    const out = $('simOut'), btn = this, st = E.createStats(), t0 = performance.now();
    btn.disabled = true;
    (function chunk() {
      const end = Math.min(n, st.spins + 20000);
      while (st.spins < end) E.addStats(st, E.playRound(rng, CFG, false));
      const s = E.summarize(st), p = x => x.toFixed(2) + '%';
      out.textContent = [
        `進度 ${fmt(s.spins)} / ${fmt(n)}`,
        `RTP：${p(s.RTP)}（主遊戲 ${p(s.baseRTP)} + 免費旋轉 ${p(s.freeRTP)}）`,
        `中獎頻率：${p(s.hitFreq)}`,
        `免費旋轉觸發：${isFinite(s.bonusEvery) ? `約每 ${s.bonusEvery} 局一次` : '尚未觸發'}`,
        `最高贏分：${s.maxWin.toFixed(1)}× 投注`,
        `單局標準差：${s.stdev.toFixed(2)}`,
        `統計誤差（RTP）：±${(1.96 * s.stderrRTP).toFixed(2)}%（95% 信賴區間）`,
        `種子：${seed}　耗時：${((performance.now() - t0) / 1000).toFixed(1)} 秒`,
      ].join('\n');
      if (st.spins < n) setTimeout(chunk, 0); else btn.disabled = false;
    })();
  };

  renderHist();
  if (S.resumed) { save(); netNotice(`上一局已結算：投注 ${fmt(S.resumed.row.bet)}，贏分 ${fmt(S.resumed.win)}`, 'ok', 4000); S.resumed = null; }
  ui();
  if (ONLINE) goOnline();
})();
