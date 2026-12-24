/* 九尾狐寶藏 — 伺服器連線（三款共用，Cocos 版）。
 * 所有連線、驗證、投注都走 WebSocket 閘道（FOXWS1 加密協定，實作在插件腳本 foxws.js → globalThis.FoxWSClient）；
 * 素材仍由一般 HTTP 載入。每局結果、餘額都由後台決定，前端只負責播放。
 * 連不到伺服器時 SlotBase 會改用離線示範模式（本機 engine.js、本機點數）。
 *
 * 伺服器：網頁版預設連同一個網址的 /ws（本機開發與原生平台用 DEFAULT_WS）；網址加 ?ws=<wss 網址> 可改用其他閘道（會記住），?ws= 留空則固定離線。
 * SERVER_KEY 正式上線時必填。
 * SERVER_KEY 是閘道的簽章公鑰（後台 gateway 執行 npm run keygen 取得），用來確認連到的是真的伺服器。
 * 原生平台（iOS／Android）需要 WebCrypto：JSB 沒有內建，連不上時會自動留在離線示範模式。 */
import { sys } from 'cc';

export const DEFAULT_WS = 'ws://127.0.0.1:8090/ws';
export const SERVER_KEY = '';   // 正式環境必填（SPKI base64）
const WS_KEY = 'foxslot-ws';
const TOKEN_KEY = 'foxslot-token';
const PEND_KEY = 'foxslot-pending-cocos';

export class ApiError extends Error {
  constructor(message: string, public status: number, public code: string, public data: any = {}) { super(message); }
}

export interface SpinResult { roundId: number; bet: number; win: number; balance: number; round: any; replayed?: boolean }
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
  private ws: any = null;

  constructor() {
    try {
      const loc = (globalThis as any).location;
      const m = loc && /[?&]ws=([^&]*)/.exec(loc.search || '');
      if (m) sys.localStorage.setItem(WS_KEY, decodeURIComponent(m[1]));
    } catch (e) { /* 原生平台沒有 location */ }
    const saved = sys.localStorage.getItem(WS_KEY);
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
    if (!this.ws) {
      const { FoxWS } = client();
      this.ws = new FoxWS({
        url: this.base, serverKey: SERVER_KEY || await this.devKey(), token: sys.localStorage.getItem(TOKEN_KEY) || null,
        onToken: (t: string | null) => { if (t) sys.localStorage.setItem(TOKEN_KEY, t); else sys.localStorage.removeItem(TOKEN_KEY); },
      });
    }
    try { await this.ws.connect(); } catch (e) { throw toApiError(e); }
    return this.ws;
  }

  /** 開發用：沒有釘選公鑰時向同一台閘道取（正式環境請填 SERVER_KEY） */
  private async devKey(): Promise<string> {
    try {
      const url = this.base.replace(/^ws/, 'http').replace(/\/ws\/?$/, '/ws-key');
      const r = await fetch(url);
      return (await r.json()).spki || '';
    } catch (e) { return ''; }
  }

  private async call(op: string, body: any = {}, opts?: any): Promise<any> {
    const c = await this.conn();
    try { return await c.request(op, body, opts); } catch (e) { throw toApiError(e); }
  }

  /** 取得（或第一次建立）訪客帳號；也會補回上次中斷的那一注 */
  async session(): Promise<PlayerInfo> {
    const c = await this.conn();
    await this.resumePending();
    return c.player;
  }
  /** 每注帶唯一 betId；斷線時等重連後以同一個 betId 重送，伺服器只扣一次款 */
  async spin(game: string, bet: number): Promise<SpinResult> {
    const betId = client().newBetId();
    sys.localStorage.setItem(PEND_KEY, JSON.stringify({ game, bet, betId }));
    try {
      const r = await this.call('spin', { game, bet, betId }, { resend: true });
      sys.localStorage.removeItem(PEND_KEY);
      return r;
    } catch (e) {
      if ((e as ApiError).status !== 0) sys.localStorage.removeItem(PEND_KEY);
      throw e;
    }
  }
  config(): Promise<{ games: { id: string; enabled: boolean; message: string; minBet: number; maxBet: number }[] }> { return this.call('config'); }
  reset(): Promise<{ balance: number }> { return this.call('reset'); }

  private async resumePending() {
    let p: any = null;
    try { p = JSON.parse(sys.localStorage.getItem(PEND_KEY) || 'null'); } catch (e) { /* ignore */ }
    if (!p || !p.betId) return;
    try { await this.ws.request('spin', { game: p.game, bet: p.bet, betId: p.betId }, { resend: true }); } catch (e) { /* 伺服器拒絕：這注沒有成立 */ }
    sys.localStorage.removeItem(PEND_KEY);
    try { this.ws.player = (await this.ws.request('auth', { token: this.ws.token })).player; } catch (e) { /* 餘額稍後同步 */ }
  }
}
