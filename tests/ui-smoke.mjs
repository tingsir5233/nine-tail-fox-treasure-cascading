/* 介面煙霧測試（離線示範模式）：桌機、手機直式、手機橫式、平板直式各開一次，檢查
 *   1. 沒有 JS 錯誤   2. 盤面、旋轉鈕、餘額、投注都在畫面內、沒有水平捲軸   3. 主要按鈕不重疊、夠大好按
 *   4. 按旋轉：立刻扣注、按鈕鎖定、結束後餘額 = 起始 − 投注 + 贏分
 * 失敗時把截圖存到 tests/screens/。用法：node ui-smoke.mjs（PW_EXECUTABLE 可指定瀏覽器） */
import { chromium } from 'playwright';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const srv = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => srv.on('listening', r));
const base = `http://127.0.0.1:${srv.address().port}/`;

const VIEWS = [['desktop', 1280, 800, false], ['phone-portrait', 390, 844, true], ['phone-landscape', 844, 390, true], ['tablet-portrait', 820, 1180, true], ['small-phone', 360, 640, true]];
const browser = await chromium.launch(process.env.PW_EXECUTABLE ? { executablePath: process.env.PW_EXECUTABLE, args: ['--no-sandbox'] } : {});
const fails = [];
for (const [name, w, h, mobile] of VIEWS) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile, locale: 'zh-TW' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => localStorage.clear());
  await page.goto(base, { waitUntil: 'load' });
  await page.waitForTimeout(400);
  const fail = msg => fails.push(`[${name}] ${msg}`);
  const box = async sel => page.locator(sel).boundingBox();
  for (const sel of ['#board', '#spin', '#bal', '#betTxt', '#roundWin', '#autoBtn', '#turbo', '#menuBtn', '#backBtn']) {
    const b = await box(sel);
    if (!b) { fail(`${sel} 沒有顯示`); continue; }
    if (b.x < -1 || b.y < -1 || b.x + b.width > w + 1 || b.y + b.height > h + 1) fail(`${sel} 超出畫面 ${JSON.stringify(b)}`);
    if (sel !== '#board' && sel !== '#bal' && sel !== '#betTxt' && sel !== '#roundWin' && (b.width < 40 || b.height < 40)) fail(`${sel} 太小不好按（${Math.round(b.width)}×${Math.round(b.height)}）`);
  }
  const overlap = (a, b) => a && b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  const spin = await box('#spin');
  for (const sel of ['#autoBtn', '#turbo', '#board', '#betPlus', '#betMinus']) if (overlap(spin, await box(sel))) fail(`#spin 與 ${sel} 重疊`);
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  if (sw > w + 1) fail(`出現水平捲軸（${sw} > ${w}）`);
  const board = await box('#board');
  if (board && board.width < Math.min(w, h) * 0.55) fail(`盤面太小（寬 ${Math.round(board.width)}）`);
  // 旋轉一局
  const num = s => Number(s.replace(/,/g, ''));
  const bal0 = num(await page.textContent('#bal')), bet = num(await page.textContent('#betTxt'));
  await page.click('#turbo');
  await page.click('#spin');
  if (!(await page.isDisabled('#spin'))) fail('旋轉中按鈕沒有鎖定');
  if (num(await page.textContent('#bal')) !== bal0 - bet) fail('按下旋轉沒有立刻扣注');
  await page.waitForFunction(() => !document.getElementById('spin').disabled, null, { timeout: 30000 });
  const win = num(await page.textContent('#roundWin')), bal1 = num(await page.textContent('#bal'));
  if (Math.abs(bal1 - (bal0 - bet + win)) > 0.001) fail(`餘額不對：${bal0} − ${bet} + ${win} ≠ ${bal1}`);
  if (errors.length) fail('JS 錯誤：' + errors.join(' | '));
  if (fails.some(f => f.startsWith(`[${name}]`))) {
    fs.mkdirSync(path.join(ROOT, 'tests', 'screens'), { recursive: true });
    await page.screenshot({ path: path.join(ROOT, 'tests', 'screens', `${name}.png`) });
  }
  console.log(`${name.padEnd(16)} ${fails.some(f => f.startsWith(`[${name}]`)) ? '失敗' : '通過'}`);
  await ctx.close();
}
await browser.close();
srv.close();
if (fails.length) { console.error(fails.join('\n')); process.exit(1); }
