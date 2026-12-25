'use strict';
/* 網頁版連線用戶端（assets/scripts/foxws.js）的協定測試：用一個最小的 FOXWS1 伺服器驗證
 * 握手與伺服器身分、加密往返、伺服器回傳被竄改或重放時用戶端會斷線、斷線後以同一個 betId 重送。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { WebSocketServer } = require('ws');
const { loadSigningKey, generateSigningKeyPem, serverHandshake } = require('./foxws-crypto');
const { FoxWS, newBetId } = require(path.join(__dirname, '..', 'assets', 'scripts', 'foxws.js'));

const key = loadSigningKey(generateSigningKeyPem());
const other = loadSigningKey(generateSigningKeyPem());

/** 最小伺服器：auth 給權杖、spin 依 betId 記帳（同一個 betId 只算一次）。tamper/replay 用來模擬攻擊者改封包。 */
function server(t, opts = {}) {
  const wss = new WebSocketServer({ port: 0 });
  const st = { bets: new Map(), balance: 1000, conns: [] };
  wss.on('connection', ws => {
    let ch = null, last = null;
    st.conns.push(ws);
    ws.on('message', async raw => {
      if (!ch) { const h = serverHandshake(JSON.parse(raw), opts.signing || key); ch = h.session; ws.send(JSON.stringify(h.welcome)); return; }
      const m = ch.open(raw.toString());
      if (opts.delayMs) await new Promise(r => setTimeout(r, opts.delayMs));
      let out;
      if (m.op === 'auth') out = { op: 'auth', id: m.id, token: 'b'.repeat(64), player: { id: 1, balance: st.balance } };
      else if (m.op === 'spin') {
        if (!st.bets.has(m.betId)) { st.balance += -m.bet + m.bet * 3; st.bets.set(m.betId, { roundId: st.bets.size + 1, win: m.bet * 3, balance: st.balance, round: { win: 3, steps: [] } }); }
        out = { op: 'spin', id: m.id, ...st.bets.get(m.betId) };
      } else out = { op: 'error', id: m.id, error: 'bad_request', message: 'x' };
      let frame = ch.seal(out);
      if (opts.tamper && m.op === 'spin') { const f = JSON.parse(frame); const b = Buffer.from(f.d, 'base64'); b[0] ^= 1; frame = JSON.stringify({ ...f, d: b.toString('base64') }); }
      if (ws.readyState === 1) ws.send(frame);
      if (opts.replay && m.op === 'spin' && last) ws.send(last);
      last = frame;
    });
  });
  t.after(() => new Promise(r => { for (const c of st.conns) c.terminate(); wss.close(r); }));
  return new Promise(r => wss.on('listening', () => r({ url: `ws://127.0.0.1:${wss.address().port}`, st })));
}

test('握手驗證伺服器身分，加密往返正常', async t => {
  const { url } = await server(t);
  const c = new FoxWS({ url, serverKey: key.publicSpkiB64, reconnect: false });
  const p = await c.connect();
  assert.equal(p.id, 1);
  const r = await c.request('spin', { game: 'line', bet: 10, betId: newBetId() }, { resend: true });
  assert.equal(r.win, 30);
  c.close();
});

test('伺服器公鑰不符：拒絕連線（防中間人）', async t => {
  const { url } = await server(t, { signing: other });
  const c = new FoxWS({ url, serverKey: key.publicSpkiB64, reconnect: false });
  await assert.rejects(c.connect(), e => e.code === 'bad_server_key');
});

test('伺服器回應被竄改：用戶端斷線，不採用該結果', async t => {
  const { url } = await server(t, { tamper: true });
  const c = new FoxWS({ url, serverKey: key.publicSpkiB64, reconnect: false });
  await c.connect();
  await assert.rejects(c.request('spin', { game: 'line', bet: 10, betId: newBetId() }), e => e.code === 'disconnected');
});

test('伺服器回應被重放：用戶端斷線', async t => {
  const { url } = await server(t, { replay: true });
  const closed = [];
  const c = new FoxWS({ url, serverKey: key.publicSpkiB64, reconnect: false, onState: s => closed.push(s) });
  await c.connect();
  await c.request('spin', { game: 'line', bet: 10, betId: newBetId() });
  await assert.rejects(c.request('spin', { game: 'line', bet: 10, betId: newBetId() }), e => e.code === 'disconnected');
  assert.ok(closed.includes('closed'));
});

test('旋轉中斷線：重連後同一個 betId 重送，只記一次帳', async t => {
  const { url, st } = await server(t, { delayMs: 300 });
  const c = new FoxWS({ url, serverKey: key.publicSpkiB64 });
  await c.connect();
  const p = c.request('spin', { game: 'line', bet: 10, betId: newBetId() }, { resend: true });
  await new Promise(r => setTimeout(r, 50));
  for (const ws of st.conns) ws.terminate();
  const r = await p;
  assert.equal(r.roundId, 1);
  assert.equal(st.bets.size, 1);
  assert.equal(st.balance, 1000 - 10 + 30);
  c.close();
});

/** 後台停擺的閘道：握手成功，但 auth 回錯誤（down 時）。記錄同時開著的連線數 */
function flaky(t) {
  const wss = new WebSocketServer({ port: 0 });
  const st = { down: false, code: 'backend_unavailable', auths: 0, conns: [], open: 0, max: 0 };
  wss.on('connection', ws => {
    let ch = null; st.conns.push(ws); st.max = Math.max(st.max, ++st.open); ws.on('close', () => st.open--);
    ws.on('message', raw => {
      if (!ch) { const h = serverHandshake(JSON.parse(raw), key); ch = h.session; ws.send(JSON.stringify(h.welcome)); return; }
      const m = ch.open(raw.toString());
      if (m.op === 'auth') st.auths++;
      ws.send(ch.seal(st.down ? { op: 'error', id: m.id, error: st.code, message: 'x' } : { op: m.op, id: m.id, player: { id: 1, balance: 1 } }));
    });
  });
  t.after(() => new Promise(r => { for (const c of st.conns) c.terminate(); wss.close(r); }));
  return new Promise(r => wss.on('listening', () => r({ url: `ws://127.0.0.1:${wss.address().port}`, st })));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (fn()) return true; return false; };

test('已連線後斷線、後台停擺：每次重連失敗都關掉連線、越等越久，恢復後自動連上', async t => {
  const { url, st } = await flaky(t);
  const c = new FoxWS({ url, serverKey: key.publicSpkiB64 }); t.after(() => c.close());
  await c.connect(); st.down = true; st.conns[0].terminate();
  await sleep(6000);
  assert.ok(st.auths >= 3 && st.auths <= 6, `6 秒內驗證 ${st.auths} 次`);   // 固定 0.5 秒重連會超過 10 次
  assert.ok(st.max <= 2 && st.open <= 1, `同時開著 ${st.max} 條`);
  st.down = false; assert.ok(await until(() => c.state === 'ready'), '沒有恢復');
});

test('斷線時送出其他請求（例如重設餘額）失敗，仍會繼續自動重連', async t => {
  const { url, st } = await flaky(t);
  const c = new FoxWS({ url, serverKey: key.publicSpkiB64 }); t.after(() => c.close());
  await c.connect(); st.down = true; st.conns[0].terminate(); await until(() => c.state === 'closed');
  await assert.rejects(c.request('reset', {})); st.down = false;
  assert.ok(await until(() => c.state === 'ready'), '沒有再重連');
});

test('重連時登入已失效：停止重連並回報原因', async t => {
  const { url, st } = await flaky(t); const seen = [];
  const c = new FoxWS({ url, serverKey: key.publicSpkiB64, onState: (s, i) => seen.push([s, i]) }); t.after(() => c.close());
  await c.connect(); st.down = true; st.code = 'unauthorized'; st.conns[0].terminate();
  assert.ok(await until(() => seen.some(([s, i]) => s === 'closed' && i.error && i.error.code === 'unauthorized' && !i.willRetry)));
  const n = st.auths; await sleep(1500); assert.equal(st.auths, n);
});

test('沒有伺服器公鑰：只有網頁和閘道都在本機才連線', async t => {
  const { url, st } = await flaky(t);
  await assert.rejects(new FoxWS({ url: 'wss://evil.test/ws' }).connect(), e => e.code === 'no_server_key');
  globalThis.location = { protocol: 'https:', hostname: 'game.test' }; t.after(() => { delete globalThis.location; });
  await assert.rejects(new FoxWS({ url, token: 'a'.repeat(64) }).connect(), e => e.code === 'no_server_key');
  assert.equal(st.conns.length, 0);
  globalThis.location = { protocol: 'http:', hostname: 'localhost' };
  const c = new FoxWS({ url }); await c.connect(); c.close();
});
