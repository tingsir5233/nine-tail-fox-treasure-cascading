/* 九尾狐寶藏 WebSocket 加密連線（客戶端）。瀏覽器與 Node 22+ 共用同一份（只用 WebCrypto 與 WebSocket）。
 *
 * 協定 FOXWS1（細節見 gateway/PROTOCOL.md）：
 *   1. 握手（明文）：hello{cpk, cn} → welcome{spk, sn, sid, kid, sig}
 *      sig = 伺服器長期 ECDSA P-256 金鑰對握手內容的簽章；客戶端用內建（pin）的公鑰驗證，擋中間人。
 *   2. 雙方以 ECDH P-256 + HKDF-SHA256 導出兩把 AES-256-GCM 金鑰（客→伺、伺→客各一把）。
 *   3. 之後每個訊息：{t:'e', q:序號, d:密文}；IV 由方向＋序號組成（不重複），AAD 綁定 sid／方向／序號。
 *      序號必須剛好 +1，重送、亂序、竄改都會讓連線被關閉。
 *   4. 請求／回應用 id 對應；spin 帶 betId（每注唯一），斷線重連後用同一個 betId 重送，伺服器只扣一次款。
 *
 * 用法：
 *   const c = new FoxWS({ url: 'wss://example.com/ws', serverKey: '<SPKI base64>', token, onState });  // guest:false＝沒權杖時不開訪客
 *   await c.connect();            // 握手＋（有 token 時）驗證
 *   const r = await c.request('spin', { game: 'line', bet: 10, betId });
 */
(function (root) {
  'use strict';

  const V = 1;
  const TAG = 'FOXWS1';
  const subtle = () => (root.crypto && root.crypto.subtle) || null;
  const enc = new TextEncoder(), dec = new TextDecoder();

  const b64 = buf => {
    const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const concat = (...arrs) => { const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0)); let o = 0; for (const a of arrs) { out.set(a, o); o += a.length; } return out; };

  /** IV = [方向 1 byte][0,0,0][序號 8 bytes big-endian] */
  function ivFor(dir, seq) {
    const iv = new Uint8Array(12);
    iv[0] = dir;
    new DataView(iv.buffer).setBigUint64(4, BigInt(seq));
    return iv;
  }
  const aadFor = (sid, dir, seq) => enc.encode(`${TAG}|${sid}|${dir}|${seq}`);
  const transcript = (cpk, cn, spk, sn, sid) => enc.encode([TAG, cpk, cn, spk, sn, sid].join('|'));

  /** 每注唯一編號（重連重送時沿用同一個，伺服器據此避免重複扣款） */
  function newBetId() {
    if (root.crypto && root.crypto.randomUUID) return root.crypto.randomUUID();
    const r = root.crypto.getRandomValues(new Uint8Array(16));
    return Array.from(r, x => x.toString(16).padStart(2, '0')).join('');
  }

  const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/;
  /** 本機開發：網頁和閘道都在本機。只有這種情況可以不填伺服器公鑰（否則任何人用一個網址就能冒充閘道、取走玩家權杖） */
  function isLocalDev(url) {
    try {
      const loc = root.location;   // Node、原生平台沒有 location
      const page = !loc || !loc.protocol || loc.protocol === 'file:' || LOOPBACK.test(loc.hostname);
      return page && LOOPBACK.test(new URL(url).hostname);
    } catch (e) { return false; }
  }

  // 重試也不會好的錯誤：停止自動重連
  const FATAL = ['unauthorized', 'frozen', 'bad_server_key', 'no_server_key', 'no_crypto'];

  class FoxWSError extends Error {
    constructor(message, code, data) { super(message); this.code = code || 'error'; this.data = data || {}; }
  }

  const STATE = { IDLE: 'idle', CONNECTING: 'connecting', READY: 'ready', CLOSED: 'closed' };

  class FoxWS {
    constructor(opts) {
      this.url = opts.url;
      this.serverKey = opts.serverKey || '';          // SPKI base64；空白＝不驗證（只有本機開發可以，其他情況拒絕連線）
      this.token = opts.token || null;
      this.guest = opts.guest !== false;               // 沒有權杖時是否建立訪客帳號（大廳要登入會員時設 false）
      this.onState = opts.onState || (() => {});
      this.onToken = opts.onToken || (() => {});
      this.timeoutMs = opts.timeoutMs || 15000;
      this.reconnect = opts.reconnect !== false;
      this.WS = opts.WebSocket || root.WebSocket;
      this.state = STATE.IDLE;
      this.pending = new Map();      // id → {resolve, reject, timer, op, body}
      this.nextId = 1;
      this.retry = 0;
      this.closedByUser = false;
      this.wasReady = false;         // 曾經連上過：之後任何一次連線失敗都要繼續自動重連
      this.ready = null;
      this.player = null;
    }

    _set(state, info) { this.state = state; try { this.onState(state, info || {}); } catch (e) { /* 呼叫端錯誤不影響連線 */ } }

    /** 建立連線並完成握手與驗證；失敗時（若允許）自動重試 */
    connect() {
      if (this.ready) return this.ready;
      this.closedByUser = false;
      this.ready = this._open().catch(err => {
        this.ready = null;
        if (this.wasReady && !this.closedByUser) this._retryOrStop(err);
        throw err;
      });
      return this.ready;
    }

    async _open() {
      if (!subtle()) throw new FoxWSError('這個環境沒有 WebCrypto（需要 HTTPS 或 localhost）', 'no_crypto');
      if (!this.serverKey && !isLocalDev(this.url)) throw new FoxWSError('尚未設定伺服器公鑰，為了保護帳號不會連線', 'no_server_key');
      this._set(STATE.CONNECTING, { attempt: this.retry });
      const S = subtle();
      const eph = await S.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
      const cpk = b64(await S.exportKey('raw', eph.publicKey));
      const cn = b64(root.crypto.getRandomValues(new Uint8Array(16)));
      const ws = new this.WS(this.url);
      this.ws = ws;
      const welcome = await new Promise((resolve, reject) => {
        const t = setTimeout(() => { reject(new FoxWSError('連線逾時', 'timeout')); try { ws.close(); } catch (e) { /* 已關閉 */ } }, this.timeoutMs);
        ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', v: V, cpk, cn }));
        ws.onerror = () => { clearTimeout(t); reject(new FoxWSError('無法連線到伺服器', 'network')); };
        ws.onclose = ev => { clearTimeout(t); reject(new FoxWSError(`連線被關閉（${ev.code}）`, 'closed', { code: ev.code })); };
        ws.onmessage = ev => {
          clearTimeout(t);
          let m; try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : dec.decode(ev.data)); } catch (e) { reject(new FoxWSError('握手格式錯誤', 'protocol')); return; }
          if (m.t !== 'welcome' || m.v !== V) { reject(new FoxWSError('握手格式錯誤', 'protocol')); return; }
          resolve(m);
        };
      });
      // 驗證伺服器簽章（防中間人）
      const tr = transcript(cpk, cn, welcome.spk, welcome.sn, welcome.sid);
      if (this.serverKey) {
        const pub = await S.importKey('spki', unb64(this.serverKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
        const ok = await S.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, unb64(welcome.sig), tr);
        if (!ok) { try { ws.close(4010); } catch (e) { /* ignore */ } throw new FoxWSError('伺服器身分驗證失敗', 'bad_server_key'); }
      } else if (root.console) {
        root.console.warn('[FoxWS] 未設定伺服器公鑰，未驗證伺服器身分（只能用在開發環境）');
      }
      // 導出金鑰
      const spkKey = await S.importKey('raw', unb64(welcome.spk), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
      const shared = await S.deriveBits({ name: 'ECDH', public: spkKey }, eph.privateKey, 256);
      const ikm = await S.importKey('raw', shared, 'HKDF', false, ['deriveBits']);
      const bits = new Uint8Array(await S.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: concat(unb64(cn), unb64(welcome.sn)), info: enc.encode(`${TAG} keys ${welcome.sid}`) }, ikm, 512));
      this.kc2s = await S.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt']);
      this.ks2c = await S.importKey('raw', bits.slice(32), 'AES-GCM', false, ['decrypt']);
      this.sid = welcome.sid;
      this.sendSeq = 0;
      this.recvSeq = 0;
      this.chain = Promise.resolve();   // 依序解密
      ws.onmessage = ev => { this.chain = this.chain.then(() => (this.ws === ws ? this._onFrame(ev.data) : null)).catch(() => {}); };
      ws.onerror = () => {};
      // 驗證身分。沒通過就關掉這條連線：留著不關，重連幾次就會占滿閘道對同一 IP 的連線上限
      let auth, gone;
      const lost = new Promise((_, reject) => { gone = reject; });
      const id = this.nextId;
      ws.onclose = ev => gone(new FoxWSError('連線中斷', 'disconnected', { code: ev && ev.code }));
      const call = this._call('auth', this.token ? { token: this.token } : (this.guest ? {} : { guest: false }));
      call.catch(() => {});
      if (ws.readyState > 1) gone(new FoxWSError('連線中斷', 'disconnected'));   // 握手剛完成就被關掉
      try {
        auth = await Promise.race([call, lost]);
        if (this.closedByUser) throw new FoxWSError('連線已關閉', 'closed');
      } catch (e) {
        ws.onclose = ws.onmessage = null;
        const p = this.pending.get(id); if (p) { clearTimeout(p.timer); this.pending.delete(id); }
        try { ws.close(); } catch (x) { /* 已關閉 */ }
        throw e;
      }
      ws.onclose = ev => { if (this.ws === ws) this._onClose(ev); };
      this.retry = 0;                // 驗證成功才重設等待時間，後台停擺時才會越等越久
      this.wasReady = true;
      if (auth.token && auth.token !== this.token) { this.token = auth.token; this.onToken(auth.token); }
      this.player = auth.player;
      this._set(STATE.READY, { player: auth.player });
      // 重送斷線前還沒有回應的請求（spin 帶同一個 betId，伺服器只扣一次款）
      for (const [id, p] of this.pending) if (p.resend) this._send({ op: p.op, id, ...p.body }).catch(() => {});
      return auth.player;
    }

    async _send(obj) {
      const seq = ++this.sendSeq;
      const ct = await subtle().encrypt({ name: 'AES-GCM', iv: ivFor(1, seq), additionalData: aadFor(this.sid, 1, seq) }, this.kc2s, enc.encode(JSON.stringify(obj)));
      this.ws.send(JSON.stringify({ t: 'e', q: seq, d: b64(ct) }));
    }

    async _onFrame(data) {
      let f; try { f = JSON.parse(typeof data === 'string' ? data : dec.decode(data)); } catch (e) { return this._fatal('protocol'); }
      if (f.t !== 'e' || f.q !== this.recvSeq + 1 || typeof f.d !== 'string') return this._fatal('sequence');
      let msg;
      try {
        const pt = await subtle().decrypt({ name: 'AES-GCM', iv: ivFor(2, f.q), additionalData: aadFor(this.sid, 2, f.q) }, this.ks2c, unb64(f.d));
        msg = JSON.parse(dec.decode(pt));
      } catch (e) { return this._fatal('decrypt'); }
      this.recvSeq = f.q;
      const p = this.pending.get(msg.id);
      if (!p) return;                    // 已逾時或已處理
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.op === 'error') p.reject(new FoxWSError(msg.message || '伺服器錯誤', msg.error, msg));
      else p.resolve(msg);
    }

    _fatal(why) { try { this.ws.close(4003, why); } catch (e) { /* ignore */ } }

    _onClose(ev) {
      this.ready = null;
      const keep = [];
      for (const [id, p] of this.pending) {
        if (p.resend && !this.closedByUser) keep.push(id);  // 等重連後重送
        else { clearTimeout(p.timer); p.reject(new FoxWSError('連線中斷', 'disconnected')); this.pending.delete(id); }
      }
      this._set(STATE.CLOSED, { code: ev && ev.code, willRetry: this.reconnect && !this.closedByUser });
      if (this.reconnect && !this.closedByUser) this._scheduleReconnect();
    }

    /** 斷線後自動重連（指數退避＋隨機抖動，最多 15 秒一次）；身分失效或伺服器身分不符時停止 */
    _scheduleReconnect() {
      if (this.reconnectTimer) return;
      const wait = Math.min(15000, 500 * Math.pow(2, this.retry++)) * (0.75 + Math.random() * 0.5);
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        if (this.closedByUser || this.ready) return;
        this.connect().catch(e => { if (!this.wasReady) this._retryOrStop(e); });   // 連上過的由 connect() 處理
      }, wait);
    }

    /** 重連失敗：重試也不會好的錯誤就停止，其他的排下一次 */
    _retryOrStop(e) {
      if (this.closedByUser) return;
      const stop = FATAL.includes(e.code) || !this.reconnect;
      if (stop) for (const [id, p] of this.pending) { clearTimeout(p.timer); p.reject(e); this.pending.delete(id); }
      this._set(STATE.CLOSED, { error: e, willRetry: !stop });
      if (!stop) this._scheduleReconnect();
    }

    /** 握手後、驗證前的內部呼叫 */
    _call(op, body) {
      return new Promise((resolve, reject) => {
        const id = this.nextId++;
        const timer = setTimeout(() => { this.pending.delete(id); reject(new FoxWSError('伺服器回應逾時', 'timeout')); }, this.timeoutMs);
        this.pending.set(id, { resolve, reject, timer, op, body, resend: false });
        this._send({ op, id, ...body }).catch(e => { clearTimeout(timer); this.pending.delete(id); reject(e); });
      });
    }

    /** 送出請求並等回應。resend=true 的請求在斷線時不會失敗，而是重連後自動重送（spin 用）。 */
    async request(op, body, opts) {
      const r = await this._request(op, body, opts);
      // 登入／登出後更新權杖，重連時用新的
      if (op === 'login' && r.token) { this.token = r.token; this.player = r.player; this.onToken(r.token); }
      if (op === 'logout') { this.token = null; this.player = null; this.onToken(null); }
      return r;
    }

    async _request(op, body, opts) {
      const resend = !!(opts && opts.resend);
      const timeoutMs = (opts && opts.timeoutMs) || (resend ? 120000 : this.timeoutMs);
      if (this.state !== STATE.READY) {
        if (!resend) await this.connect();
      }
      return new Promise((resolve, reject) => {
        const id = this.nextId++;
        const timer = setTimeout(() => { this.pending.delete(id); reject(new FoxWSError('伺服器回應逾時', 'timeout')); }, timeoutMs);
        this.pending.set(id, { resolve, reject, timer, op, body, resend });
        if (this.state === STATE.READY) this._send({ op, id, ...body }).catch(() => {});
        else if (resend) this.connect().catch(e => { if (!this.wasReady) this._retryOrStop(e); });   // 連上後 _open 會重送
      });
    }

    close() {
      this.closedByUser = true;
      clearTimeout(this.reconnectTimer); this.reconnectTimer = null;
      for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new FoxWSError('連線已關閉', 'closed')); }
      this.pending.clear();
      try { this.ws && this.ws.close(1000); } catch (e) { /* ignore */ }
    }
  }

  const api = { FoxWS, FoxWSError, newBetId, isLocalDev, STATE, _internal: { ivFor, aadFor, transcript, b64, unb64 } };
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.FoxWSClient = api;   // 網頁、Cocos 插件腳本都從 globalThis.FoxWSClient 取用
})(typeof globalThis !== 'undefined' ? globalThis : this);
