/* 離線示範多分頁記帳，以及沒有伺服器公鑰時的連線安全（真的 app.js、foxws.js）：
 *   1 播放中再開分頁：贏分只派一次   2 播放中另一個分頁存檔，再重整：贏分不遺失   3 兩個分頁同時播放：總帳正確
 *   4 存檔寫不進去：照這一頁的帳派彩   5 正式網站沒填公鑰時，惡意 ?ws= 連結拿不到權杖
 * 用法：node offline-tabs.mjs（PW_EXECUTABLE 可指定瀏覽器） */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8' };
const SITE = 'https://game.test/';   // 不是本機的 https 網址，由下面的 route 提供檔案
const browser = await chromium.launch(process.env.PW_EXECUTABLE ? { executablePath: process.env.PW_EXECUTABLE, args: ['--no-sandbox'] } : {});
const fails = [], START = 100000, BET = 10;

async function world() {
  const ctx = await browser.newContext();
  await ctx.route(SITE + '**', r => {
    const f = path.join(ROOT, new URL(r.request().url()).pathname.replace(/\/$/, '/index.html'));
    return fs.existsSync(f) ? r.fulfill({ body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] || 'application/octet-stream' }) : r.fulfill({ status: 404 });
  });
  const open = async (q = '') => { const p = await ctx.newPage(); p.on('pageerror', e => fails.push('頁面錯誤：' + e.message)); await p.goto(SITE + q); return p; };
  const save = p => p.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('foxslot')).map(k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }).find(v => v && typeof v.bal === 'number') || null);
  const done = p => p.waitForFunction(() => !document.getElementById('spin').classList.contains('busy'), null, { timeout: 60000 });
  const bal = async p => Number((await p.textContent('#bal')).replace(/,/g, ''));
  /** 轉到有贏分的一局，停在播放中；回傳 { win, before } */
  const spinWin = async p => {
    for (let i = 0; i < 60; i++) {
      const before = (await save(p))?.bal ?? START;
      await p.click('#spin'); const { pend } = await save(p);
      if (pend.win > 0) return { win: pend.win, before };
      await done(p);
    }
    throw new Error('60 局都沒有贏分');
  };
  return { ctx, open, save, done, bal, spinWin };
}
const r2 = x => Math.round(x * 100) / 100;

const CASES = {
  async '1 播放中再開分頁，贏分只派一次'(h, ok) {
    const a = await h.open(); await a.click('#turbo'); const { win, before } = await h.spinWin(a);
    const b = await h.open(); await h.done(a); const want = r2(before - BET + win), s = await h.save(a);
    ok(s.bal === want, `存檔應為 ${want}，實際 ${s.bal}`); ok(await h.bal(a) === want && await h.bal(b) === want, '畫面餘額不對');
    ok(!s.pend, '待派彩沒有清掉');
  },
  async '2 播放中另一個分頁改投注，再重整，贏分與紀錄不遺失'(h, ok) {
    const b = await h.open(), a = await h.open(); await a.click('#turbo'); let win, want, now;
    for (let i = 0; i < 5; i++) {
      const r = await h.spinWin(a); win = r.win; want = r2(r.before - BET + win);
      await b.click('#betPlus'); now = await h.save(a);
      if (now.pend || now.bal !== want) break;
      await h.done(a);   // 電腦太忙，按下去之前這局已播完並正確派彩：沒測到播放中，換一局再試
    }
    ok(now.pend, '待派彩的一局被蓋掉');
    await a.reload(); const s = await h.save(a);
    ok(s.bal === want && await h.bal(a) === want, `應為 ${want}，實際 ${s.bal}`); ok(s.hist[0].win === win, '紀錄遺失');
  },
  async '3 兩個分頁同時播放，總帳正確'(h, ok) {
    const a = await h.open(), b = await h.open();
    for (let i = 0; i < 4; i++) { await a.click('#spin'); await b.click('#spin'); await Promise.all([h.done(a), h.done(b)]); }
    const s = await h.save(a), want = r2(START + s.hist.reduce((n, r) => n + r.win - r.bet, 0));
    ok(s.hist.length === 8, `紀錄應有 8 局，實際 ${s.hist.length}`); ok(s.bal === want, `應為 ${want}，實際 ${s.bal}`);
    ok(await h.bal(a) === want && await h.bal(b) === want, '畫面餘額不對');
  },
  async '4 存檔寫不進去時，照這一頁的帳派彩'(h, ok) {
    const a = await h.open(); await a.click('#turbo'); await a.click('#spin'); await h.done(a);
    await a.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('QuotaExceededError'); }; });
    for (let i = 0; i < 5; i++) {
      const b0 = await h.bal(a); await a.click('#spin'); await h.done(a);
      const win = Number((await a.textContent('#roundWin')).replace(/,/g, '')), b1 = await h.bal(a);
      ok(b1 === r2(b0 - BET + win), `${b0} − ${BET} + ${win} ≠ ${b1}`);
    }
  },
  async '5 正式網站沒填公鑰：惡意 ?ws= 拿不到權杖'(h, ok) {
    let hits = 0;
    await h.ctx.routeWebSocket(/evil\.test/, () => { hits++; });
    await h.ctx.route('https://evil.test/**', r => { hits++; return r.fulfill({ json: { spki: 'x' }, headers: { 'Access-Control-Allow-Origin': '*' } }); });
    const p = await h.open(); await p.evaluate(() => localStorage.setItem('foxslot-token', 'a'.repeat(64)));
    await p.goto(SITE + '?ws=wss://evil.test/ws');
    await p.waitForFunction(() => /公鑰/.test(document.getElementById('net').textContent), null, { timeout: 10000 }).catch(() => ok(false, '沒有提示'));
    ok(hits === 0, `對外連了 ${hits} 次`); ok(await p.isDisabled('#spin'), '沒有停用旋轉');
  },
};

await Promise.all(Object.entries(CASES).map(async ([name, fn]) => {
  const bad = []; let h = null;
  try { h = await world(); await fn(h, (v, msg) => { if (!v) bad.push(msg); }); } catch (e) { bad.push(e.message); }
  if (h) await h.ctx.close();
  console.log(`${bad.length ? '失敗' : '通過'}｜${name}${bad.length ? '｜' + bad.join('；') : ''}`);
  fails.push(...bad.map(m => `[${name}] ${m}`));
}));
await browser.close();
if (fails.length) { console.error(fails.join('\n')); process.exit(1); }
