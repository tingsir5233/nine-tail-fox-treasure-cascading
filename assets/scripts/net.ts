/* 九尾狐寶藏 — 後台 API 連線（三款共用）。
 * 伺服器模式：每局結果、餘額都由後台（PHP + MySQL）決定，前端只負責播放。
 * 連不到後台時 SlotBase 會改用離線示範模式（本機 engine.js、本機點數）。
 *
 * 後台網址：預設 DEFAULT_API；網址加 ?api=<網址> 可改用其他後台（會記住），?api= 留空則固定離線。 */
import { sys } from 'cc';

export const DEFAULT_API = 'http://127.0.0.1:8080';
const API_KEY = 'foxslot-api';
const TOKEN_KEY = 'foxslot-token';

export class ApiError extends Error {
  constructor(message: string, public status: number, public code: string, public data: any = {}) { super(message); }
}

export interface SpinResult { roundId: number; bet: number; win: number; balance: number; round: any }
export interface PlayerInfo { id: number; name: string; balance: number; status: string }

export class GameApi {
  base: string;
  private token: string | null;

  constructor() {
    try {
      const loc = (globalThis as any).location;
      const m = loc && /[?&]api=([^&]*)/.exec(loc.search || '');
      if (m) sys.localStorage.setItem(API_KEY, decodeURIComponent(m[1]));
    } catch (e) { /* 原生平台沒有 location */ }
    const saved = sys.localStorage.getItem(API_KEY);
    this.base = (saved !== null && saved !== undefined ? saved : DEFAULT_API).replace(/\/+$/, '');
    this.token = sys.localStorage.getItem(TOKEN_KEY) || null;
  }

  get enabled() { return !!this.base; }

  /** 取得（或第一次建立）訪客帳號 */
  async session(): Promise<PlayerInfo> {
    const r = await this.request('POST', '/api/session', undefined, 4000);
    if (r.token) { this.token = r.token; sys.localStorage.setItem(TOKEN_KEY, r.token); }
    return r.player;
  }
  spin(game: string, bet: number): Promise<SpinResult> { return this.request('POST', '/api/spin', { game, bet }, 15000); }
  config(): Promise<{ games: { id: string; enabled: boolean; message: string; minBet: number; maxBet: number }[] }> {
    return this.request('GET', '/api/config', undefined, 4000);
  }
  reset(): Promise<{ balance: number }> { return this.request('POST', '/api/reset', undefined, 8000); }

  private request(method: string, path: string, body?: any, timeoutMs = 8000): Promise<any> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(method, this.base + path, true);
      xhr.timeout = timeoutMs;
      xhr.setRequestHeader('Content-Type', 'application/json');
      if (this.token) xhr.setRequestHeader('Authorization', 'Bearer ' + this.token);
      xhr.onload = () => {
        let data: any = null;
        try { data = JSON.parse(xhr.responseText); } catch (e) { /* 非 JSON */ }
        if (xhr.status >= 200 && xhr.status < 300 && data) resolve(data);
        else reject(new ApiError((data && data.message) || `伺服器錯誤（${xhr.status}）`, xhr.status, (data && data.error) || 'http', data || {}));
      };
      xhr.onerror = () => reject(new ApiError('無法連線到伺服器', 0, 'network'));
      xhr.ontimeout = () => reject(new ApiError('伺服器回應逾時', 0, 'timeout'));
      xhr.send(body === undefined ? null : JSON.stringify(body));
    });
  }
}
