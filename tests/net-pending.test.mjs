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

const KEY = a => 'foxslot-pending-cocos-' + a;
const pend = (a = 'A') => JSON.parse(mem.get(KEY(a)) || 'null');
const tick = ms => new Promise(r => setTimeout(r, ms));

function world(t) {
  mem.clear(); mem.set('foxslot-token', 'A'); mem.set('foxslot-ws', 'ws://fake/ws');
  const w = { bal: { A: 1000, B: 1000 }, rounds: new Map(), log: [], mode: 'ok', net: null, events: [] };
  let n = 0;
  globalThis.fetch = async () => ({ json: async () => ({ spki: 'x' }) });
  globalThis.FoxWSClient = {
    newBetId: () => `bet-${++n}`,
    FoxWS: class {
      constructor(o) { this.o = o; this.token = o.token; this.state = 'idle'; w.net = this; }
      async connect() { if (this.state !== 'ready') this.up(); }
      up() { this.state = 'ready'; this.player = { id: this.token, balance: w.bal[this.token] }; this.o.onState('ready', { player: this.player }); }
      down() { this.state = 'closed'; this.o.onState('closed', { willRetry: true }); }
      async request(op, d) {
        const tk = this.token, fail = code => { throw Object.assign(new Error(code), { code, data: {} }); };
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
  const open = async () => { const a = new GameApi(); a.onPending = e => w.events.push(e); const p = await a.session(); t.after(() => clearTimeout(a.timer)); return { a, p }; };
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
  w.mode = 'ok'; await tick(2300);
  assert.equal(a.owed, false); assert.equal(w.rounds.size, 1); assert.equal(w.events.at(-1).balance, w.bal.A);
});

test('Cocos：重連後自動補單；補完前不能轉、不覆蓋舊注單', async t => {
  const { w, open } = world(t); const { a } = await open();
  w.mode = 'timeout'; await assert.rejects(a.spin('cascading', 10)); const id = pend().betId;
  w.net.down(); w.mode = 'ok'; w.net.up();
  await assert.rejects(a.spin('cascading', 10), e => e.code === 'pending'); assert.equal(pend().betId, id);
  await tick(50); assert.ok(w.rounds.has('A:' + id)); assert.equal(a.owed, false);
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
