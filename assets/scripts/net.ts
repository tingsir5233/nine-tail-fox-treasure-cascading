/* 九尾狐寶藏 — 伺服器連線（三款共用，Cocos 版）。
 * 所有連線、驗證、投注都走 WebSocket 閘道（FOXWS1 加密協定，實作在插件腳本 foxws.js → globalThis.FoxWSClient）；
 * 素材仍由一般 HTTP 載入。每局結果、餘額都由後台決定，前端只負責播放。
 * 連不到伺服器時停用旋轉並自動重連（與網頁版相同，2026-12-26 產品決定），不會改用本機點數。
 * 只有沒設定閘道（?ws= 留空）或原生平台時才是離線示範模式（本機 engine.js、本機點數）。
 *
 * 伺服器：網頁版預設連同一個網址的 /ws（本機開發與原生平台用 DEFAULT_WS）；網址加 ?ws=<wss 網址> 可改用其他閘道（會記住），?ws= 留空則固定離線。
 * SERVER_KEY 正式上線時必填。
 * SERVER_KEY 是閘道的簽章公鑰（後台 gateway 執行 npm run keygen 取得），用來確認連到的是真的伺服器。
 * 原生平台（iOS／Android）需要 WebCrypto：JSB 沒有內建。這版只上網頁建置（Web Mobile／Web Desktop），原生平台固定是離線示範模式。 */
import { sys } from 'cc';

export const DEFAULT_WS = 'ws://127.0.0.1:8090/ws';
export const SERVER_KEY = '';   // 正式環境必填（SPKI base64）
const WS_KEY = 'foxslot-ws';
const TOKEN_KEY = 'foxslot-token';
const PEND_KEY = 'foxslot-pending-cocos';
/** 瀏覽器停用儲存空間時，讀、寫、刪都可能丟例外：當成沒有存檔，不影響連線與遊戲 */
const storage = {
  getItem(k: string): string | null { try { return sys.localStorage.getItem(k); } catch (e) { return null; } },
  setItem(k: string, v: string) { try { sys.localStorage.setItem(k, v); } catch (e) { /* 忽略 */ } },
  removeItem(k: string) { try { sys.localStorage.removeItem(k); } catch (e) { /* 忽略 */ } },
};
/** 待補注單有效時間；超過就不再重送。網頁版在 app.js 有同名設定，要一起改 */
export const PEND_TTL_MS = 10 * 60 * 1000;
/** 每個帳號、每款遊戲各存一筆：換帳號時不會用別人的錢重送，三款之間也不會互相覆蓋或補到別款的局 */
const pendKey = (acct: any, game: string) => `${PEND_KEY}-${acct}-${game}`;
// 伺服器查過 betId 之後才會回的拒絕：這注確定沒有成立。其他錯誤（逾時、斷線、backend_unavailable、server_error…）都可能已經結算
const REJECTED = ['insufficient', 'bet_limit', 'game_disabled', 'frozen', 'bet_id_conflict', 'bad_bet', 'bad_game', 'bad_bet_id'];
// 查 betId 之前就擋下的拒絕：只有這注從沒送出過時，才能確定沒有成立
const REFUSED = ['rate_limited', 'unauthorized'];

export class ApiError extends Error {
  constructor(message: string, public status: number, public code: string, public data: any = {}) { super(message); }
}

export interface SpinResult { roundId: number; bet: number; win: number; balance: number; round: any; replayed?: boolean }
interface Pending { game: string; bet: number; betId: string; at: number }
/** 待補注單處理完的通知 */
export interface PendingEvent { kind: 'settled' | 'rejected' | 'expired' | 'signedOut' | 'frozen' | 'synced'; bet: number; win?: number; balance?: number; message?: string }
export interface PlayerInfo { id: number; name: string; balance: number; status: string }

function client(): any {
  const C = (globalThis as any).FoxWSClient;
  if (!C) throw new ApiError('找不到 FoxWSClient：請確認 assets/scripts/foxws.js 已設為插件腳本', 0, 'no_client');
  return C;
}

/** 把 FoxWS 的錯誤轉成 SlotBase 認得的 ApiError（status 0 = 連線問題） */
function toApiError(e: any): ApiError {
  const net = ['network', 'timeout', 'closed', 'disconnected', 'protocol', 'no_crypto', 'no_client', 'backend_unavailable'];
  const status = e && e.data && typeof e.data.status === 'number' ? e.data.status : (e && net.includes(e.code) ? 0 : (e && e.code === 'unauthorized' ? 401 : 400));
  return new ApiError((e && e.message) || '連線錯誤', status, (e && e.code) || 'network', (e && e.data) || {});
}

export class GameApi {
  base: string;
  /** 這一款的後台遊戲代號；連線前由 SlotBase 設定 */
  game = '';
  /** 有一注還沒確認結果：補完才能再轉 */
  owed = false;
  /** 登入已失效：要重新整理才能再玩 */
  signedOut = false;
  /** 待補注單處理完、登入失效或帳號停用時呼叫（可能在背景重連後發生） */
  onPending: (ev: PendingEvent) => void = () => { /* 由 SlotBase 設定 */ };
  /** 連線狀態：ready 才能旋轉。connecting＝第一次連線中；down＝斷線或連不上（背景重連中） */
  link: 'idle' | 'connecting' | 'ready' | 'down' = 'idle';
  /** 連線狀態改變時呼叫；ready 時帶伺服器上的帳號（含餘額） */
  onLink: (player?: PlayerInfo) => void = () => { /* 由 SlotBase 設定 */ };
  private ws: any = null;
  private acct: any = null;        // 目前連線的帳號編號（伺服器給的 player.id）
  private spinning = false;        // 有一注正在等回應：由 spin() 處理，不另外補
  private cut = false;             // 這注等待期間斷過線（可能重送過）
  private resuming: Promise<void> | null = null;
  private timer: any = null;
  private tries = 0;
  private retryAt = 0;             // 最早什麼時候可以再補（重連也要遵守）
  private myToken: string | null = null;   // 這條連線自己的權杖
  private frozen = false;          // 帳號停用中（已提示過）
  private reconnect: any = null;   // 停用後定時重連
  private held: (Pending & { acct: any }) | null = null;   // 同一筆也留在記憶體：存檔寫不進去時，沒關掉前仍然補得回來

  constructor() {
    let param: string | null = null, page = '';
    try {
      const loc = (globalThis as any).location;
      const m = loc && /[?&]ws=([^&]*)/.exec(loc.search || '');
      if (m) param = decodeURIComponent(m[1]);
      page = loc && /^https?:$/.test(loc.protocol) ? loc.hostname : '';
    } catch (e) { /* 原生平台沒有 location */ }
    // ?ws= 只有本機開發會記住。正式網站若也記住，玩家點一次惡意連結，之後每次都會連到（或連不上）那個網址
    const dev = !page || /^(localhost|127\.0\.0\.1)$/.test(page);
    if (!dev) storage.removeItem(WS_KEY);
    else if (param !== null) storage.setItem(WS_KEY, param);
    const saved = param !== null ? param : storage.getItem(WS_KEY);
    storage.removeItem(PEND_KEY);   // 舊版的待補注單沒記帳號，無法確認是誰的，不能重送
    this.base = (saved !== null && saved !== undefined ? saved : GameApi.defaultUrl()).trim();
  }

  get enabled() { return !!this.base; }

  /** 網頁版放在後台網址底下（/games/<遊戲>/）時，連同一個網址的 /ws；原生平台或本機開檔用 DEFAULT_WS */
  static defaultUrl(): string {
    try {
      const loc = (globalThis as any).location;
      if (loc && /^https?:$/.test(loc.protocol) && !/^(localhost|127\.0\.0\.1)$/.test(loc.hostname)) {
        return (loc.protocol === 'https:' ? 'wss://' : 'ws://') + loc.host + '/ws';
      }
    } catch (e) { /* 原生平台 */ }
    return DEFAULT_WS;
  }

  private async conn(): Promise<any> {
    if (this.signedOut) throw new ApiError('登入已失效', 401, 'unauthorized');
    if (!this.ws) {
      const { FoxWS } = client(), serverKey = SERVER_KEY || await this.devKey();
      this.myToken = storage.getItem(TOKEN_KEY) || null;
      this.ws = new FoxWS({
        url: this.base, serverKey, token: this.myToken,
        onToken: (t: string | null) => this.setToken(t),
        onState: (st: string, info: any) => {
          if (st === 'ready') { this.frozen = false; this.acct = info.player && info.player.id != null ? info.player.id : null; this.resumePending(); this.setLink('ready', info.player); }   // 先補單（會同步設好 owed），畫面才知道要不要等
          else if (st === 'closed') { this.cut = true; this.setLink('down'); if (info.error) { this.checkAccount(info.error); this.stopped(info); } }
          else if (st === 'connecting' && this.link !== 'ready') this.setLink(this.link === 'down' ? 'down' : 'connecting');
        },
      });
    }
    try { await this.ws.connect(); } catch (e) { this.setLink('down'); this.checkAccount(e); throw toApiError(e); }
    return this.ws;
  }

  private setLink(st: 'idle' | 'connecting' | 'ready' | 'down', player?: PlayerInfo) {
    if (st === this.link && st !== 'ready') return;
    this.link = st;
    try { this.onLink(player); } catch (e) { /* 畫面錯誤不影響連線 */ }
  }

  /** 開發用：沒有釘選公鑰時向同一台閘道取（正式環境請填 SERVER_KEY） */
  private async devKey(): Promise<string> {
    if (!client().isLocalDev(this.base)) return '';   // 只有本機開發可以；其他情況沒有公鑰就不連線（foxws.js 會拒絕）
    try {
      const url = this.base.replace(/^ws/, 'http').replace(/\/ws\/?$/, '/ws-key');
      const r = await fetch(url);
      return (await r.json()).spki || '';
    } catch (e) { return ''; }
  }

  private async call(op: string, body: any = {}, opts?: any): Promise<any> {
    const c = await this.conn();
    try { return await c.request(op, body, opts); } catch (e) { this.checkAccount(e); throw toApiError(e); }
  }

  /** 取得（或第一次建立）訪客帳號；也會補回上次中斷的那一注（補不回時 owed 維持 true，之後自動再試） */
  async session(): Promise<PlayerInfo> {
    const c = await this.conn();
    await this.resumePending();
    return c.player;
  }
  /** 存下或刪除（t＝null）權杖。別的分頁可能已經換了帳號，所以只有存檔裡還是這條連線自己的權杖時才動它 */
  private setToken(t: string | null) {
    const now = storage.getItem(TOKEN_KEY) || null, mine = now === this.myToken || (t && !now);
    this.myToken = t;
    if (!mine) return;
    if (t) storage.setItem(TOKEN_KEY, t); else storage.removeItem(TOKEN_KEY);
  }
  /** 登入失效：丟掉權杖、關掉連線並通知畫面（只通知一次）；重新整理後才能再玩 */
  private checkAccount(e: any) {
    if (!e || e.code !== 'unauthorized' || this.signedOut) return;
    this.signedOut = true;
    this.setToken(null);
    clearTimeout(this.timer);
    try { this.ws.close(); } catch (x) { /* 已關閉 */ }
    this.onPending({ kind: 'signedOut', bet: 0 });
  }
  /** 重連遇到帳號停用等錯誤時 foxws.js 會停止：提示原因（只提示一次），並每 30 秒再試，後台解除停用後自動恢復 */
  private stopped(info: any) {
    if (info.willRetry || this.signedOut || info.error.code === 'no_server_key') return;
    clearTimeout(this.reconnect);
    this.reconnect = setTimeout(() => { this.ws.connect().catch(() => { /* 失敗會再進到這裡 */ }); }, 30000);
    if (info.error.code !== 'frozen' || this.frozen) return;
    this.frozen = true;
    this.onPending({ kind: 'frozen', bet: 0, message: info.error.message });
  }
  /** 每注帶唯一 betId；斷線時等重連後以同一個 betId 重送，伺服器只扣一次款 */
  async spin(game: string, bet: number): Promise<SpinResult> {
    const c = await this.conn();
    if (this.owed || this.readPend()) {   // 舊注單還沒確認：先補完，不覆蓋
      this.owed = true;
      throw new ApiError('上一局結果還沒確認，請稍候', 0, 'pending');
    }
    const betId = client().newBetId(), acct = this.acct;
    this.held = { acct, game, bet, betId, at: Date.now() };
    if (acct != null) storage.setItem(pendKey(acct, game), JSON.stringify(this.held));   // 寫不進去時靠 held
    this.spinning = true; this.cut = false;
    try {
      const r = await c.request('spin', { game, bet, betId }, { resend: true });
      this.clearPend(acct, betId);
      return r;
    } catch (e) {
      const unsure = e.code === 'frozen' && this.cut;   // 重連驗證時才發現帳號停用：斷線前那注可能已經結算
      if ((REJECTED.includes(e.code) && !unsure) || (REFUSED.includes(e.code) && !this.cut)) this.clearPend(acct, betId);
      else this.owed = true;
      this.checkAccount(e);
      throw toApiError(e);
    } finally { this.spinning = false; }
  }
  config(): Promise<{ games: { id: string; enabled: boolean; message: string; minBet: number; maxBet: number }[] }> { return this.call('config'); }
  /** 餘額低於這款的最低投注時才能重設（2026-12-26 產品決定）；不然伺服器回 reset_not_needed */
  reset(): Promise<{ balance: number }> { return this.call('reset', this.game ? { game: this.game } : {}); }

  /* ---------- 待補注單（規則與網頁版 app.js 相同） ---------- */
  private readPend(): Pending | null {
    let p: any = null;
    if (this.acct != null) { try { p = JSON.parse(storage.getItem(pendKey(this.acct, this.game)) || 'null'); } catch (e) { /* ignore */ } }
    return p && p.betId ? p : this.held && this.held.acct === this.acct ? this.held : null;
  }
  /** 只刪自己那一筆（另一個分頁可能已經存了新的） */
  private clearPend(acct: any, betId: string) {
    if (this.held && this.held.betId === betId) this.held = null;
    try { const k = pendKey(acct, this.game), p = JSON.parse(storage.getItem(k) || 'null'); if (p && p.betId === betId) storage.removeItem(k); } catch (e) { /* ignore */ }
  }

  /** 用同一個 betId 向伺服器要結果。第一次連上、每次重連、以及失敗後定時都會呼叫；同時只跑一個 */
  private resumePending(): Promise<void> {
    if (this.resuming) return this.resuming;
    clearTimeout(this.timer);
    if (this.spinning || !this.ws || this.ws.state !== 'ready') return Promise.resolve();
    const p = this.readPend();
    this.owed = !!p || this.owed;   // 沒有注單但還鎖著：別的分頁已經處理掉，只要同步餘額就能解鎖
    if (!this.owed) { this.tries = this.retryAt = 0; return Promise.resolve(); }
    const left = Math.min(30000, this.retryAt - Date.now());
    if (left > 0) { this.timer = setTimeout(() => this.resumePending(), left); return Promise.resolve(); }   // 剛失敗過：重連也要等，連線反覆中斷時才不會一直重送
    this.resuming = this.settle(p, this.acct).catch((e): null => { this.checkAccount(e); return null; })   // 登入失效：注單留著，同一個帳號重新登入後再處理
      .then(ev => {
      this.resuming = null;
      if (ev) { this.tries = this.retryAt = 0; this.onPending(ev); }
      else if (!this.signedOut) {   // 2 秒起、最多 30 秒一次
        const wait = Math.min(30000, 2000 * Math.pow(2, this.tries++));
        this.retryAt = Date.now() + wait;
        this.timer = setTimeout(() => this.resumePending(), wait);
      }
    });
    return this.resuming;
  }

  /** 處理一筆待補注單（p＝null：別的分頁已處理，只同步餘額）；回傳 null＝還不能確定，稍後再試；登入失效時丟出 unauthorized */
  private async settle(p: Pending | null, acct: any): Promise<PendingEvent | null> {
    let r: any = null, err: any = null, balance: number | null = null;
    const expired = !!p && !(Math.abs(Date.now() - p.at) < PEND_TTL_MS);
    if (!p || expired) {   // 過期不重送；若當時已結算，伺服器的餘額已經包含它，所以只要重新同步
      balance = await this.freshBalance();
      if (balance === null) return null;
    } else {
      // 不用 resend：斷線時直接失敗，重連後會再進來並重新核對帳號
      try { r = await this.ws.request('spin', { game: p.game, bet: p.bet, betId: p.betId }); } catch (e) { err = e; }
      if (acct !== this.acct) return null;
      if (err && err.code === 'unauthorized') throw err;
      if (err && !REJECTED.includes(err.code)) return null;
      // 重送拿到的 balance 是那一局當時的餘額，之後可能又玩過別的遊戲，所以重新查一次
      if (r && !r.replayed) balance = r.balance;
      else if (err && err.data && typeof err.data.balance === 'number') balance = err.data.balance;
      else balance = await this.freshBalance();
      if (balance === null) return null;
    }
    if (acct !== this.acct) return null;
    if (p) this.clearPend(acct, p.betId);
    if (this.ws.player) this.ws.player.balance = balance;
    this.owed = false;
    if (!p) return { kind: 'synced', bet: 0, balance };
    const base = { bet: p.bet, balance };
    if (expired) return { kind: 'expired', ...base };
    return r ? { kind: 'settled', win: r.win, ...base } : { kind: 'rejected', message: err.message, ...base };
  }

  /** 向伺服器查目前帳號的最新餘額；查不到回 null，登入失效丟出 unauthorized。
   *  先查 history：訪客權杖過期時，直接 auth 會讓後台開一個新訪客，history 則只會被拒絕。
   *  auth 沒成功時閘道會清掉這條連線的權杖，之後的請求都會被當成未登入；所以關掉連線，讓它用原權杖重連（重連後會再補一次） */
  private async freshBalance(): Promise<number | null> {
    const acct = this.acct, socket = this.ws.ws;
    let asked = false;
    try {
      await this.ws.request('history', { game: this.game, limit: 1 });
      asked = true;
      const { player } = await this.ws.request('auth', { token: this.ws.token });
      if (!player || acct !== this.acct) return null;
      if ((player.id ?? null) !== acct) throw Object.assign(new Error('登入已失效'), { code: 'unauthorized' });
      return player.balance;
    } catch (e) {
      if (e.code === 'unauthorized') throw e;
      if (asked) { try { socket.close(); } catch (x) { /* 已關閉 */ } }
      return null;
    }
  }
}
