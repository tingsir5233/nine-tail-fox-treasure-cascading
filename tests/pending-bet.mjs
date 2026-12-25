/* 網頁版「待補注單」測試：用假伺服器（取代 foxws.js 的 FoxWS）跑真的 app.js，檢查
 *   對照 同帳號重整會補單   1 換帳號不重送   2 後台逾時保留注單，恢復後自動補回   3 重連後自動補單，補完才能轉
 *   4 重整後不能搶在補單前轉   5 過期不重送   6 確定沒成立的注單會刪除   7 補回時用最新餘額   8 登入失效不無限重試
 *   9 過期又登入失效   10 存檔寫不進去時同一頁仍會補
 *   11／12 查餘額時後台剛好失敗，不能丟掉登入權杖
 *   14 連線反覆中斷時補單遵守重試間隔   15 帳號停用時顯示原因，解除後自動恢復   16 斷線後才發現停用，注單保留
 *   17 同瀏覽器換帳號後，舊分頁不刪新帳號的登入   18 注單已在另一個分頁補完，這一頁同步後解鎖
 *   13 被取代的舊連線較晚關閉，不影響目前的連線
 * 需要「補單進行中」的檢查用 hold() 擋住伺服器回應，不靠固定毫秒。
 * 用法：node pending-bet.mjs（PW_EXECUTABLE 可指定瀏覽器） */
import { createRequire } from 'module';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
createRequire(import.meta.url)(path.join(ROOT, 'assets/scripts/engine.js'));
const E = globalThis.SlotEngine;

// 假的 FoxWS：帳號編號＝權杖（正式伺服器一定會在 player.id 回傳帳號編號）
const FAKE = `window.FoxWSClient={newBetId:()=>'bet-'+Math.random().toString(36).slice(2,10),
 FoxWS:class{constructor(o){this.o=o;this.token=o.token;(window.__nets=window.__nets||[]).push(this);window.__net=this;
   this.ws={close:()=>{this.o.onState('closed',{willRetry:true});setTimeout(()=>this.connect(),100)}}}   // 真的 foxws.js：連線關掉後會自動重連並重新驗證
  async connect(){if(window.__nets.length===1&&localStorage.getItem('first-fails')){const e=new Error('x');e.code='network';throw e}
   const r=await __srv('hello',{},this.token);if(r.err){const e=new Error(r.message||r.err);e.code=r.err;throw e}this.o.onState('ready',r)}
  async request(op,d){const r=await __srv(op,d,this.token);if(r&&r.err){const e=new Error(r.err);e.code=r.err;e.data={};throw e}return r}}};`;

const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8' };
const srv = http.createServer((q, s) => {
  const u = new URL(q.url, 'http://x').pathname.replace(/\/$/, '/index.html');
  const js = t => { s.writeHead(200, { 'Content-Type': 'text/javascript' }); s.end(t); };
  if (u.endsWith('ws-config.js')) return js("window.FOX_WS={url:'ws://fake/ws',serverKey:'x'};");
  if (u.endsWith('foxws.js')) return js(FAKE);
  const f = path.join(ROOT, u);
  if (!f.startsWith(ROOT + path.sep) || !fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(s);
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}/`;
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(20)) if (await fn()) return true; return false; };
const round2 = x => Math.round(x * 100) / 100;

const browser = await chromium.launch(process.env.PW_EXECUTABLE ? { executablePath: process.env.PW_EXECUTABLE, args: ['--no-sandbox'] } : {});
const fails = [];

/** mode：ok／not-received（沒送到）／backend_unavailable（已結算但沒收到結果）／其他字串（查 betId 後拒絕，回該錯誤碼） */
async function world() {
  const w = { bal: { A: 1000, B: 1000 }, rounds: new Map(), log: [], mode: 'ok', gate: null, cfgGate: null, expired: false, guests: 0, authFail: 0, wiped: false };
  const ctx = await browser.newContext();
  await ctx.exposeFunction('__srv', async (op, d, tk) => {
    if (op === 'hello' && w.frozen) { w.tries = (w.tries || 0) + 1; return { err: 'frozen', message: '帳號已停用，請洽客服' }; }
    if (op === 'hello') { w.wiped = false; op = 'auth'; }
    else if (op === 'auth' && w.authFail > 0) { w.authFail--; w.wiped = true; return { err: 'backend_unavailable' }; }   // 閘道：auth 失敗時會清掉這條連線的權杖
    else if (w.wiped && (op === 'spin' || op === 'history')) return { err: 'unauthorized' };
    if (op === 'auth' && w.expired) { w.guests++; return { player: { id: 'G' + w.guests, balance: 100000 }, token: 'G' + w.guests }; }   // 後台：訪客權杖過期會開新訪客
    if (w.expired && (op === 'spin' || op === 'history')) return { err: 'unauthorized' };
    if (op === 'auth') return { player: { id: tk, balance: w.bal[tk] ?? 1000 } };
    if (op === 'config') { await w.cfgGate; return { games: [] }; }
    if (op === 'history') return { rounds: [] };
    if (op !== 'spin') return {};
    w.log.push({ tk, betId: d.betId });
    const mode = w.mode;
    await w.gate;
    if (mode === 'not-received') return { err: 'timeout' };
    const key = tk + ':' + d.betId;
    if (w.rounds.has(key)) return mode === 'backend_unavailable' ? { err: mode } : { ...w.rounds.get(key), replayed: true };
    if (mode !== 'ok' && mode !== 'backend_unavailable') return { err: mode };
    const round = E.playRound(E.cryptoRng(), E.DEFAULT, true), win = round2(round.win * d.bet);
    w.bal[tk] = round2(w.bal[tk] - d.bet + win);
    w.rounds.set(key, { round, win, balance: w.bal[tk] });
    return mode === 'backend_unavailable' ? { err: mode } : w.rounds.get(key);
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => fails.push('頁面錯誤：' + e.message));
  await page.goto(base);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('foxslot-token', 'A'); });
  const h = {
    w, page, ctx,
    pend: (acct = 'A') => page.evaluate(a => JSON.parse(localStorage.getItem('foxslot-pending-cascading-' + a) || 'null'), acct),
    bal: async () => Number((await page.textContent('#bal')).replace(/,/g, '')),
    notice: () => page.textContent('#net'),
    locked: () => page.isDisabled('#spin'),
    load: async () => { await page.reload(); await page.click('#turbo'); },
    // 等「這局結束」（busy 樣式消失），不是等按鈕可按：待補注單沒補完前按鈕本來就該鎖住
    spin: async () => { await page.click('#spin'); await wait(100); await page.waitForFunction(() => !document.getElementById('spin').classList.contains('busy'), null, { timeout: 90000 }); },
    unlocked: () => page.waitForFunction(() => !document.getElementById('spin').disabled, null, { timeout: 40000 }).then(() => true, () => false),
    drop: () => page.evaluate(() => __net.o.onState('closed', { willRetry: true })),
    // 重連驗證時帳號已停用：foxws.js 停止重連並回報原因
    freeze: () => { w.frozen = true; return page.evaluate(() => __net.o.onState('closed', { willRetry: false, error: Object.assign(new Error('帳號已停用，請洽客服'), { code: 'frozen' }) })); },
    // 把 30 秒的重試縮短，測試不必真的等
    fast: () => page.evaluate(() => { const st = window.setTimeout; window.setTimeout = (f, ms, ...a) => st(f, ms === 30000 ? 100 : ms, ...a); }),
    reconnect: () => page.evaluate(b => __net.o.onState('ready', { player: { id: __net.token, balance: b } }), w.bal.A),
    /** 擋住某類回應直到呼叫回傳的函式 */
    hold: k => { let go; w[k] = new Promise(r => { go = r; }); return () => { w[k] = null; go(); }; },
    sent: id => w.log.filter(x => x.betId === id).length,
  };
  await h.load(); await h.unlocked();
  return h;
}

/** 下一注但沒收到結果，回傳那筆待補注單的 betId */
async function lose(h, mode) { h.w.mode = mode; await h.spin(); return (await h.pend())?.betId; }

const CASES = {
  async '對照組 同帳號重整會補單'(h, ok) {
    const id = await lose(h, 'not-received'); h.w.mode = 'ok';
    ok(id, '沒有存下待補注單');
    await h.load(); ok(await h.unlocked(), '補完後沒有開放旋轉');
    ok(h.sent(id) > 1 && h.w.rounds.has('A:' + id), '沒有以同一個 betId 重送');
    ok(!(await h.pend()), '補完沒有清掉'); ok(await h.bal() === h.w.bal.A, '餘額與伺服器不同');
  },
  async '1 換帳號不重送舊注單'(h, ok) {
    const id = await lose(h, 'not-received'); h.w.mode = 'ok';
    await h.page.evaluate(() => localStorage.setItem('foxslot-token', 'B'));
    await h.load(); ok(await h.unlocked(), 'B 被 A 的注單鎖住'); await wait(500);
    ok(!h.w.log.some(x => x.tk === 'B') && h.w.bal.B === 1000, 'B 沒按旋轉就被下注');
    await h.spin(); ok((await h.pend('A'))?.betId === id, 'B 旋轉後 A 的注單不見了');
    await h.page.evaluate(() => localStorage.setItem('foxslot-token', 'A'));
    await h.load(); await h.unlocked(); ok(h.w.rounds.has('A:' + id), 'A 回來後沒有補單');
  },
  async '2 後台逾時保留注單，恢復後自動補回'(h, ok) {
    const id = await lose(h, 'backend_unavailable');
    ok(id, '注單被刪'); ok(await h.locked(), '結果不明時沒有鎖住旋轉');
    h.w.mode = 'ok'; ok(await h.unlocked(), '恢復後沒有自動補回');
    ok(!(await h.pend()) && h.w.rounds.size === 1, '重複下注或沒清掉'); ok(await h.bal() === h.w.bal.A, '餘額與伺服器不同');
  },
  async '3 重連後自動補單，補完才能轉'(h, ok) {
    const id = await lose(h, 'not-received'); await h.drop(); const n = h.sent(id);
    h.w.mode = 'ok'; const go = h.hold('gate'); await h.reconnect();
    ok(await until(() => h.sent(id) === n + 1), '重連後沒有重送'); ok(await h.locked(), '補完前可以旋轉'); go();
    ok(await h.unlocked(), '補完沒有開放'); ok(h.w.rounds.has('A:' + id), '舊注單沒有成立');
    await h.spin(); ok(h.w.rounds.size === 2, '（3b）再轉一局後注單數不對');
  },
  async '4 重整後不能搶在補單前轉'(h, ok) {
    const id = await lose(h, 'not-received'); h.w.mode = 'ok'; const n = h.sent(id), goCfg = h.hold('cfgGate'), go = h.hold('gate');
    await h.load(); ok(await until(() => h.sent(id) === n + 1), '設定還沒回來時沒有先補單');
    ok(await h.locked(), '補完前可以旋轉'); go(); goCfg();
    ok(await h.unlocked(), '補完沒有開放'); ok(h.sent(id) === n + 1 && h.w.rounds.has('A:' + id), '舊注單沒有重送');
  },
  async '5 過期（超過 10 分鐘）不重送'(h, ok) {
    const id = await lose(h, 'not-received'); h.w.mode = 'ok';
    const age = min => h.page.evaluate(m => { const k = 'foxslot-pending-cascading-A', p = JSON.parse(localStorage.getItem(k)); p.at = Date.now() - m * 60000; localStorage.setItem(k, JSON.stringify(p)); }, min);
    await h.drop(); const n = h.sent(id); await age(10.1); await h.reconnect();
    ok(await h.unlocked(), '過期後沒有開放旋轉'); ok(h.sent(id) === n && !h.w.rounds.size, '過期仍重送');
    ok(!(await h.pend()), '過期沒有清掉'); ok(/不再重送/.test(await h.notice()), '沒有提示玩家');
    const id2 = await lose(h, 'not-received'); h.w.mode = 'ok'; await h.drop(); await age(9.8); await h.reconnect();
    ok(await h.unlocked() && h.w.rounds.has('A:' + id2), '未滿 10 分鐘應該重送');
  },
  async '6 確定沒成立的注單會刪除'(h, ok) {
    h.w.mode = 'insufficient'; await h.spin(); ok(!(await h.pend()) && !(await h.locked()), '直接被拒絕時應刪除並可再轉');
    const id = await lose(h, 'not-received'); h.w.mode = 'insufficient'; await h.drop(); await h.reconnect();
    ok(id && await h.unlocked() && !(await h.pend()), '補單被拒絕時應刪除並開放');
  },
  async '7 補回時用最新餘額'(h, ok) {
    await lose(h, 'backend_unavailable'); await h.drop(); h.w.bal.A = 555; h.w.mode = 'ok'; await h.reconnect();
    ok(await h.unlocked() && await h.bal() === 555, `餘額應為 555，實際 ${await h.bal()}`);
  },
  async '8 登入失效時保留注單、不無限重試'(h, ok) {
    const id = await lose(h, 'not-received'); await h.drop(); h.w.mode = 'unauthorized'; await h.reconnect();
    ok(await until(async () => /重新整理/.test(await h.notice())), '沒有提示玩家'); const n = h.sent(id); await wait(5000);
    ok(h.sent(id) === n, '仍在重試'); ok(await h.pend(), '注單被刪'); ok(await h.locked(), '沒有鎖住');
  },
  async '9 過期又登入失效：提示重新登入、不重試、不多開訪客'(h, ok) {
    const id = await lose(h, 'not-received'); h.w.mode = 'ok'; await h.drop(); const n = h.sent(id);
    await h.page.evaluate(() => { const k = 'foxslot-pending-cascading-A', p = JSON.parse(localStorage.getItem(k)); p.at = 0; localStorage.setItem(k, JSON.stringify(p)); });
    h.w.expired = true; await h.reconnect();
    ok(await until(async () => /重新整理/.test(await h.notice()), 8000), '沒有提示重新登入'); await wait(5000);
    ok(h.w.guests === 0, `多開了 ${h.w.guests} 個訪客`); ok(h.sent(id) === n, '過期仍重送'); ok(await h.locked(), '沒有鎖住');
  },
  async '10 存檔寫不進去時，同一頁仍會補回'(h, ok) {
    await h.page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('QuotaExceededError'); }; });
    await lose(h, 'backend_unavailable'); ok(await h.locked(), '結果不明時沒有鎖住');
    h.w.mode = 'ok'; ok(await h.unlocked(), '沒有補回');
    ok(h.w.rounds.size === 1 && h.w.log.length > 1, '沒有以同一個 betId 重送'); ok(await h.bal() === h.w.bal.A, '餘額與伺服器不同');
  },
  async '11 補回後查餘額剛好失敗：不丟登入權杖，自動恢復'(h, ok) { await authHiccup(h, ok, false); },
  async '13 舊連線較晚關閉，不會把已連上的頁面鎖成離線'(h, ok) {
    await h.page.evaluate(() => localStorage.setItem('first-fails', '1')); await h.load();
    ok(await h.unlocked(), '重試後沒有連上');
    await h.page.evaluate(() => __nets[0].o.onState('closed', { willRetry: false }));
    ok(!(await h.locked()) && !/已離線/.test(await h.notice()), '被舊連線鎖成離線');
  },
  async '14 連線反覆中斷時，補單遵守重試間隔'(h, ok) {
    const id = await lose(h, 'backend_unavailable'), n = h.sent(id);
    for (let i = 0; i < 15; i++) { await h.drop(); await h.reconnect(); await wait(50); }
    ok(h.sent(id) - n <= 2, `重連 15 次重送了 ${h.sent(id) - n} 次`); ok(await h.locked(), '補完前可以旋轉');
    h.w.mode = 'ok'; ok(await h.unlocked(), '恢復後沒有補回'); ok(h.w.rounds.size === 1, '重複下注');
  },
  async '15 帳號停用時顯示原因、保留權杖，解除後自動恢復'(h, ok) {
    const token = () => h.page.evaluate(() => localStorage.getItem('foxslot-token'));
    await h.fast(); await h.freeze();
    ok(/帳號已停用/.test(await h.notice()), '重連時沒有顯示停用原因'); ok(await until(() => h.w.tries > 2), '沒有定時重試');
    ok(/帳號已停用/.test(await h.notice()) && await h.locked() && await token() === 'A', '重試時原因、鎖定或權杖不見了');
    h.w.frozen = false; ok(await h.unlocked(), '解除停用後沒有恢復'); ok(!/停用/.test(await h.notice()), '恢復後仍顯示停用');
    h.w.frozen = true; await h.page.reload();
    ok(await until(async () => /帳號已停用/.test(await h.notice())), '重新整理後沒有顯示停用原因'); ok(await token() === 'A', '重新整理後權杖被刪');
  },
  async '16 旋轉中斷線、重連才發現停用：注單保留，解除後補回'(h, ok) {
    await h.fast();
    await h.page.evaluate(() => { __net.request = async () => { const e = Object.assign(new Error('帳號已停用，請洽客服'), { code: 'frozen' }); __net.o.onState('closed', { willRetry: true }); __net.o.onState('closed', { willRetry: false, error: e }); throw e; }; });
    h.w.frozen = true; await h.spin(); const p = await h.pend();
    ok(p, '注單被刪'); ok(/帳號已停用/.test(await h.notice()), '沒有顯示停用原因');
    h.w.frozen = false; ok(await h.unlocked(), '解除後沒有補回'); ok(p && h.w.rounds.has('A:' + p.betId) && h.w.rounds.size === 1, '沒有以同一個 betId 補回');
  },
  async '17 同瀏覽器換帳號後，舊分頁登入失效不刪新帳號的權杖'(h, ok) {
    const token = v => h.page.evaluate(x => { if (x) localStorage.setItem('foxslot-token', x); return localStorage.getItem('foxslot-token'); }, v);
    await token('B'); h.w.mode = 'unauthorized'; await h.spin();
    ok(await until(async () => /重新整理/.test(await h.notice())), '沒有提示'); ok(await token() === 'B', '旋轉時 B 的權杖被刪');
    await token('A'); h.w.mode = 'ok'; await h.load(); await h.unlocked(); await token('B');
    await h.page.evaluate(() => { __net.o.onToken('G'); __net.o.onState('closed', { willRetry: false, error: Object.assign(new Error('x'), { code: 'unauthorized' }) }); });
    ok(await token() === 'B', '重連時 B 的權杖被蓋掉或刪掉');
    await h.load(); ok(await h.unlocked(), 'B 不能玩'); await h.spin(); ok(h.w.log.at(-1).tk === 'B', '重新整理後不是 B');
  },
  async '18 注單已在另一個分頁補完，這一頁同步餘額並解鎖'(h, ok) {
    const id = await lose(h, 'backend_unavailable');
    const b = await h.ctx.newPage(); h.w.mode = 'ok'; await b.goto(base);
    ok(await h.unlocked(), '沒有解鎖'); ok(id && !(await h.pend()) && h.w.rounds.size === 1, '注單沒清掉或重複下注');
    ok(await h.bal() === h.w.bal.A, '餘額與伺服器不同'); ok(!/正在確認/.test(await h.notice()), '提示沒有消失'); await b.close();
  },
  async '12 過期後查餘額剛好失敗：不丟登入權杖，自動恢復'(h, ok) { await authHiccup(h, ok, true); },
};
async function authHiccup(h, ok, expired) {
  await lose(h, 'backend_unavailable'); await h.drop();
  if (expired) await h.page.evaluate(() => { const k = 'foxslot-pending-cascading-A', p = JSON.parse(localStorage.getItem(k)); p.at = 0; localStorage.setItem(k, JSON.stringify(p)); });
  h.w.bal.A = 555; h.w.mode = 'ok'; h.w.authFail = 1; await h.reconnect();
  ok(await h.unlocked(), '沒有恢復'); ok(h.w.authFail === 0, '沒有走到查餘額');
  ok(await h.page.evaluate(() => localStorage.getItem('foxslot-token')) === 'A', '登入權杖被刪');
  ok(await h.bal() === 555 && !(await h.pend()) && h.w.rounds.size === 1, '餘額或注單不對');
  h.w.mode = 'ok'; await h.spin(); ok(h.w.rounds.size === 2, '恢復後不能旋轉');
}

await Promise.all(Object.entries(CASES).map(async ([name, fn]) => {
  const bad = [];
  let h = null;
  try { h = await world(); await fn(h, (v, msg) => { if (!v) bad.push(msg); }); } catch (e) { bad.push(e.message); }
  if (h) await h.ctx.close();
  console.log(`${bad.length ? '失敗' : '通過'}｜${name}${bad.length ? '｜' + bad.join('；') : ''}`);
  fails.push(...bad.map(m => `[${name}] ${m}`));
}));
await browser.close();
srv.close();
if (fails.length) { console.error(fails.join('\n')); process.exit(1); }
