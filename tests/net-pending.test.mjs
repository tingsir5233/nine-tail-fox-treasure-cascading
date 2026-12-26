/* Cocos 版 net.ts 的待補注單測試：直接載入 net.ts（Node 轉掉型別），cc 與 FoxWSClient 用假的。畫面（SlotBase.ts）不在這裡測。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const mem = new Map();
globalThis.__ccSys = { localStorage: { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) } };
registerHooks({
  resolve: (s, c, next) => (s === 'cc' ? { url: 'data:text/javascript,export const sys = globalThis.__ccSys;', shortCircuit: true } : next(s, c)),
});
const { GameApi, PEND_TTL_MS } = await import('../assets/scripts/net.ts');

const KEY = (a, g = 'cascading') => `foxslot-pending-cocos-${a}-${g}`;
const pend = (a = 'A') => JSON.parse(mem.get(KEY(a)) || 'null');
const tick = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 10000) => { for (const end = Date.now() + ms; Date.now() < end; await tick(10)) if (fn()) return true; return false; };

function world(t) {
  mem.clear(); mem.set('foxslot-token', 'A'); mem.set('foxslot-ws', 'ws://fake/ws');
  const w = { bal: { A: 1000, B: 1000 }, rounds: new Map(), log: [], mode: 'ok', net: null, events: [], expired: false, guests: 0, authFail: 0, wiped: false };
  let n = 0;
  globalThis.fetch = async () => ({ json: async () => ({ spki: 'x' }) });
  globalThis.FoxWSClient = {
    newBetId: () => `bet-${++n}`,
    isLocalDev: u => /^ws:\/\/(fake|127\.0\.0\.1)/.test(u),
    FoxWS: class {
      constructor(o) { this.o = o; this.token = o.token; this.state = 'idle'; w.net = this; this.ws = { close: () => { this.down(); setTimeout(() => this.up(), 20); } }; }   // 真的 foxws.js：連線關掉後會自動重連
      async connect() { w.connects = (w.connects || 0) + 1; if (w.frozen) { this.stop('frozen'); throw Object.assign(new Error('frozen'), { code: 'frozen', data: {} }); } if (w.authError) throw Object.assign(new Error(w.authError), { code: w.authError, data: {} }); if (this.state !== 'ready') this.up(); }
      close() { w.closed = true; this.state = 'closed'; }
      up() { w.wiped = false; this.state = 'ready'; this.player = { id: this.token, balance: w.bal[this.token] }; this.o.onState('ready', { player: this.player }); }
      stop(code) { this.state = 'closed'; this.o.onState('closed', { willRetry: false, error: Object.assign(new Error('帳號已停用，請洽客服'), { code }) }); }   // 重連驗證被拒：foxws.js 停止重連
      down() { this.state = 'closed'; this.o.onState('closed', { willRetry: true }); }
      async request(op, d) {
        const tk = this.token, fail = code => { throw Object.assign(new Error(code), { code, data: {} }); };
        if (op === 'auth' && w.authFail > 0) { w.authFail--; w.wiped = true; fail('backend_unavailable'); }   // 閘道：auth 失敗時會清掉這條連線的權杖
        if (w.wiped && op !== 'auth') fail('unauthorized');
        if (op === 'auth' && w.expired) { w.guests++; return { player: { id: 'G' + w.guests, balance: 100000 } }; }   // 後台：訪客權杖過期會開新訪客
        if (w.expired) fail('unauthorized');
        if (op === 'history') return { rounds: [] };
        if (op === 'reset') { w.lastReset = d; return { balance: 100000 }; }
        if (op === 'auth') return { player: { id: tk, balance: w.bal[tk] } };
        w.log.push({ tk, betId: d.betId });
        await tick(5);
        if (w.mode === 'timeout') fail('timeout');
        const k = tk + ':' + d.betId;
        if (w.rounds.has(k)) return w.mode === 'ok' ? { ...w.rounds.get(k), replayed: true } : fail(w.mode);
        if (w.mode !== 'ok' && w.mode !== 'backend_unavailable') fail(w.mode);
        w.bal[tk] += 5; w.rounds.set(k, { win: d.bet + 5, balance: w.bal[tk], round: {} });
        return w.mode === 'ok' ? w.rounds.get(k) : fail(w.mode);
      }
    },
  };
  const open = async (game = 'cascading') => { const a = new GameApi(); a.game = game; a.onPending = e => w.events.push(e); const p = await a.session(); t.after(() => clearTimeout(a.timer)); return { a, p }; };
  return { w, open };
}

test('Cocos：同帳號重開會以同一個 betId 補單，餘額更新', async t => {
  const { w, open } = world(t); const { a } = await open();
  w.mode = 'timeout'; await assert.rejects(a.spin('cascading', 10)); assert.ok(a.owed); const id = pend().betId;
  w.mode = 'ok'; const { a: b, p } = await open();
  assert.ok(w.rounds.has('A:' + id)); assert.equal(pend(), null); assert.equal(b.owed, false); assert.equal(p.balance, w.bal.A);
  assert.equal(w.events.at(-1).kind, 'settled');
});

test('Cocos：換帳號不重送，原帳號的注單保留', async t => {
  const { w, open } = world(t); const { a } = await open();
  w.mode = 'timeout'; await assert.rejects(a.spin('cascading', 10));
  w.mode = 'ok'; mem.set('foxslot-token', 'B'); const { a: b } = await open(); await b.spin('cascading', 10);
  assert.equal(w.log.filter(x => x.tk === 'B').length, 1); assert.ok(pend('A'));
});

test('Cocos：backend_unavailable 保留注單並定時補回，不重複下注', async t => {
  const { w, open } = world(t); const { a } = await open();
  w.mode = 'backend_unavailable'; await assert.rejects(a.spin('cascading', 10)); await a.session(); assert.ok(a.owed && pend());
  w.mode = 'ok'; assert.ok(await until(() => !a.owed), '沒有自動補回');
  assert.equal(a.owed, false); assert.equal(w.rounds.size, 1); assert.equal(w.events.at(-1).balance, w.bal.A);
});

test('Cocos：重連後自動補單；補完前不能轉、不覆蓋舊注單', async t => {
  const { w, open } = world(t); const { a } = await open();
  w.mode = 'timeout'; await assert.rejects(a.spin('cascading', 10)); const id = pend().betId;
  w.net.down(); w.mode = 'ok'; w.net.up();
  await assert.rejects(a.spin('cascading', 10), e => e.code === 'pending'); assert.equal(pend().betId, id);
  assert.ok(await until(() => !a.owed)); assert.ok(w.rounds.has('A:' + id)); assert.equal(a.owed, false);
  await a.spin('cascading', 10); assert.equal(w.rounds.size, 2);
});

test('Cocos：過期不重送，並重新同步餘額', async t => {
  const { w, open } = world(t); const { a } = await open();
  w.mode = 'timeout'; await assert.rejects(a.spin('cascading', 10)); const n = w.log.length;
  mem.set(KEY('A'), JSON.stringify({ ...pend(), at: Date.now() - PEND_TTL_MS - 1000 }));
  w.mode = 'ok'; w.bal.A = 555; const { p } = await open();
  assert.equal(w.log.length, n); assert.equal(pend(), null); assert.equal(p.balance, 555); assert.equal(w.events.at(-1).kind, 'expired');
});

test('Cocos：伺服器明確拒絕時刪除注單', async t => {
  const { w, open } = world(t); const { a } = await open();
  w.mode = 'insufficient'; await assert.rejects(a.spin('cascading', 10)); assert.equal(pend(), null); assert.equal(a.owed, false);
});

test('Cocos：每款遊戲各存一筆，開別款不會補到這一款的局', async t => {
  const { w, open } = world(t); const { a } = await open('cascading');
  w.mode = 'timeout'; await assert.rejects(a.spin('cascading', 10)); const n = w.log.length;
  w.mode = 'ok'; const { a: b } = await open('way');
  assert.equal(w.log.length, n); assert.equal(b.owed, false); await b.spin('way', 10); assert.ok(pend());
});

test('Cocos：過期又登入失效時提示重新登入，不重試、不多開訪客', async t => {
  const { w, open } = world(t); const { a } = await open();
  w.mode = 'timeout'; await assert.rejects(a.spin('cascading', 10)); w.net.down();
  mem.set(KEY('A'), JSON.stringify({ ...pend(), at: 0 }));
  w.mode = 'ok'; w.expired = true; w.net.up();
  assert.ok(await until(() => w.events.length, 3000), '沒有通知'); assert.equal(w.events.at(-1).kind, 'signedOut');
  await tick(2500); assert.equal(w.guests, 0); assert.ok(a.owed);
});

test('Cocos：存檔寫不進去時，同一頁仍會補回', async t => {
  const { w, open } = world(t); const { a } = await open();
  const ls = globalThis.__ccSys.localStorage, set = ls.setItem; t.after(() => { ls.setItem = set; });
  ls.setItem = () => { throw new Error('QuotaExceededError'); };
  w.mode = 'backend_unavailable'; await assert.rejects(a.spin('cascading', 10), e => e.code === 'backend_unavailable');
  w.mode = 'ok'; await a.session(); assert.equal(a.owed, false); assert.equal(w.rounds.size, 1); assert.equal(w.events.at(-1).kind, 'settled');
});

for (const expired of [false, true]) test(`Cocos：${expired ? '過期' : '補回'}後查餘額剛好失敗，自動恢復且不當成登入失效`, async t => {
  const { w, open } = world(t); const { a } = await open();
  w.mode = 'backend_unavailable'; await assert.rejects(a.spin('cascading', 10)); w.net.down();
  if (expired) mem.set(KEY('A'), JSON.stringify({ ...pend(), at: 0 }));
  w.bal.A = 555; w.mode = 'ok'; w.authFail = 1; w.net.up();
  assert.ok(await until(() => !a.owed), '沒有恢復'); assert.equal(w.authFail, 0);
  assert.ok(!w.events.some(e => e.kind === 'signedOut')); assert.equal(w.events.at(-1).balance, 555); assert.equal(mem.get('foxslot-token'), 'A');
  await a.spin('cascading', 10); assert.equal(w.rounds.size, 2);
});

test('Cocos：瀏覽器停用儲存空間（讀、寫、刪都丟例外）仍能連線與旋轉', async t => {
  const { open } = world(t);
  const sys = globalThis.__ccSys, ls = sys.localStorage, no = () => { throw new Error('SecurityError'); };
  t.after(() => { sys.localStorage = ls; }); sys.localStorage = { getItem: no, setItem: no, removeItem: no };
  const { a } = await open(); await a.spin('cascading', 10); assert.equal(a.owed, false);
});

test('Cocos：旋轉時登入失效，通知一次、丟掉權杖、關掉連線，之後不再送出', async t => {
  const { w, open } = world(t); const { a } = await open();
  w.mode = 'unauthorized'; await assert.rejects(a.spin('cascading', 10)); await assert.rejects(a.spin('cascading', 10), e => e.code === 'unauthorized'); await assert.rejects(a.session());
  assert.ok(a.signedOut && w.closed); assert.equal(w.events.filter(e => e.kind === 'signedOut').length, 1);
  assert.equal(mem.get('foxslot-token'), undefined); assert.equal(w.log.length, 1);
});

test('Cocos：重開時權杖已失效，會通知而不是默默離線', async t => {
  const { w, open } = world(t); w.authError = 'unauthorized';
  const a = new GameApi(); a.onPending = e => w.events.push(e);
  await assert.rejects(a.session()); assert.ok(a.signedOut); assert.equal(w.events.length, 1); assert.equal(mem.get('foxslot-token'), undefined);
});

test('Cocos：連線反覆中斷時，補單遵守重試間隔，不會每次重連都重送', async t => {
  const { w, open } = world(t); const { a } = await open();
  w.mode = 'backend_unavailable'; await assert.rejects(a.spin('cascading', 10)); const n = w.log.length;
  for (let i = 0; i < 15; i++) { w.net.down(); w.net.up(); await tick(50); }
  assert.ok(w.log.length - n <= 2, `重連 15 次重送了 ${w.log.length - n} 次`); assert.ok(a.owed);
  w.mode = 'ok'; assert.ok(await until(() => !a.owed), '恢復後沒有補回'); assert.equal(w.rounds.size, 1);
});

test('Cocos：重連時帳號被停用，提示一次原因、保留權杖與注單，解除後自動恢復', async t => {
  const { w, open } = world(t); const { a } = await open();
  const real = globalThis.setTimeout; t.after(() => { globalThis.setTimeout = real; clearTimeout(a.reconnect); });
  globalThis.setTimeout = (f, ms, ...x) => real(f, ms === 30000 ? 30 : ms, ...x);   // 30 秒重試縮短
  w.mode = 'timeout'; await assert.rejects(a.spin('cascading', 10)); const { betId } = pend();
  w.frozen = true; w.net.down(); w.net.stop('frozen'); await tick(200);
  assert.ok(w.connects > 3, '沒有定時重試');
  assert.deepEqual(w.events.map(e => [e.kind, e.message]), [['frozen', '帳號已停用，請洽客服']]);
  assert.equal(mem.get('foxslot-token'), 'A'); assert.equal(pend().betId, betId);
  w.mode = 'ok'; w.frozen = false;
  assert.ok(await until(() => !a.owed), '解除停用後沒有恢復'); assert.ok(w.rounds.has('A:' + betId)); await a.spin('cascading', 10);
});

test('Cocos：旋轉中斷線、重連才發現帳號停用，注單可能已結算，要保留', async t => {
  const { w, open } = world(t); const { a } = await open();
  t.after(() => clearTimeout(a.reconnect));
  w.net.request = async () => { w.net.down(); w.net.stop('frozen'); throw Object.assign(new Error('x'), { code: 'frozen', data: {} }); };
  await assert.rejects(a.spin('cascading', 10), e => e.code === 'frozen'); assert.ok(a.owed && pend());
});

test('Cocos：同一瀏覽器已換帳號，舊分頁登入失效時不刪、不蓋掉新帳號的權杖', async t => {
  const { w, open } = world(t); const { a } = await open();
  w.net.o.onToken('A2'); assert.equal(mem.get('foxslot-token'), 'A2');   // 沒人換帳號時照常更新
  mem.set('foxslot-token', 'B');
  w.net.o.onToken('G'); assert.equal(mem.get('foxslot-token'), 'B');
  w.mode = 'unauthorized'; await assert.rejects(a.spin('cascading', 10)); assert.ok(a.signedOut); assert.equal(mem.get('foxslot-token'), 'B');
});

for (const fail of [0, 1]) test(`Cocos：注單已在另一個分頁補完，這一頁同步餘額並通知畫面解鎖${fail ? '（查餘額先失敗一次）' : ''}`, async t => {
  const { w, open } = world(t); const { a } = await open();
  w.mode = 'timeout'; await assert.rejects(a.spin('cascading', 10));
  mem.clear(); a.held = null; w.bal.A = 555; w.mode = 'ok'; w.authFail = fail; const n = w.log.length;   // 另一個分頁：補完並刪掉注單
  a.resumePending();
  assert.ok(await until(() => w.events.length), '沒有通知畫面'); assert.equal(w.events[0].kind, 'synced'); assert.equal(w.events[0].balance, 555);
  assert.equal(a.owed, false); assert.equal(w.log.length, n); await a.spin('cascading', 10);
});

test('Cocos：正式網站不記住 ?ws=，也清掉以前記住的；本機開發才會記住', t => {
  world(t); t.after(() => { delete globalThis.location; });
  const at = (host, search) => { globalThis.location = { protocol: 'https:', hostname: host, host, search }; return new GameApi().base; };
  assert.equal(at('game.test', '?ws=wss://evil.test/ws'), 'wss://evil.test/ws');   // 這次仍會用，但沒有公鑰或簽章不符都連不上
  assert.equal(mem.get('foxslot-ws'), undefined); assert.equal(at('game.test', ''), 'wss://game.test/ws');
  assert.equal(at('localhost', '?ws=ws://127.0.0.1:9/ws'), 'ws://127.0.0.1:9/ws'); assert.equal(at('localhost', ''), 'ws://127.0.0.1:9/ws');
});

test('Cocos：連線狀態 connecting → ready，斷線為 down、重連回 ready，並通知畫面', async t => {
  const { w } = world(t);
  const a = new GameApi(); a.game = 'line'; t.after(() => clearTimeout(a.timer));
  const seen = [];
  a.onLink = p => seen.push([a.link, p && p.balance]);
  assert.equal(a.link, 'idle');
  await a.session();
  assert.equal(a.link, 'ready');
  assert.deepEqual(seen.at(-1), ['ready', 1000]);
  w.net.down();
  assert.equal(a.link, 'down');
  w.net.up();
  assert.equal(a.link, 'ready');
});

test('Cocos：第一次就連不上時 link 為 down（畫面停用旋轉、不改用本機點數）', async t => {
  const { w } = world(t);
  w.authError = 'network';
  const a = new GameApi(); a.game = 'line';
  await assert.rejects(a.session(), e => e.status === 0);
  assert.equal(a.link, 'down');
  w.authError = null;
  await a.session();
  assert.equal(a.link, 'ready');
});

test('Cocos：重設餘額會帶這款遊戲代號（伺服器用這款的最低投注判斷）', async t => {
  const { w, open } = world(t); const { a } = await open('way');
  await a.reset();
  assert.deepEqual(w.lastReset, { game: 'way' });
});
