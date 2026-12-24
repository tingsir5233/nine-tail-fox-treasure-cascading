'use strict';
/* FOXWS1 伺服器端加解密（測試用副本，正本在後台 repo 的 gateway/src/crypto.js）。 */
const crypto = require('crypto');

const TAG = 'FOXWS1';
const DIR_C2S = 1, DIR_S2C = 2;

function ivFor(dir, seq) {
  const iv = Buffer.alloc(12);
  iv[0] = dir;
  iv.writeBigUInt64BE(BigInt(seq), 4);
  return iv;
}
const aadFor = (sid, dir, seq) => Buffer.from(`${TAG}|${sid}|${dir}|${seq}`);
const transcript = (cpk, cn, spk, sn, sid) => Buffer.from([TAG, cpk, cn, spk, sn, sid].join('|'));

/** 載入長期簽章金鑰（PEM 私鑰）；回傳 { privateKey, publicSpkiB64, kid } */
function loadSigningKey(pem) {
  const privateKey = crypto.createPrivateKey(pem);
  if (privateKey.asymmetricKeyType !== 'ec' || privateKey.asymmetricKeyDetails.namedCurve !== 'prime256v1') {
    throw new Error('簽章金鑰必須是 EC P-256（prime256v1）');
  }
  const spki = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  const kid = crypto.createHash('sha256').update(spki).digest('hex').slice(0, 16);
  return { privateKey, publicSpkiB64: spki.toString('base64'), kid };
}

function generateSigningKeyPem() {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return privateKey.export({ type: 'pkcs8', format: 'pem' });
}

/** 由用戶端 hello 建立一個加密工作階段（伺服器端） */
function serverHandshake(hello, signing) {
  const cpkRaw = Buffer.from(String(hello.cpk || ''), 'base64');
  const cnRaw = Buffer.from(String(hello.cn || ''), 'base64');
  if (cpkRaw.length !== 65 || cpkRaw[0] !== 4 || cnRaw.length !== 16) throw new Error('bad_hello');
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const spkRaw = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(cpkRaw);   // 公鑰不在曲線上會丟錯
  const snRaw = crypto.randomBytes(16);
  const sid = crypto.randomBytes(16).toString('hex');
  const cpk = cpkRaw.toString('base64'), cn = cnRaw.toString('base64'), spk = spkRaw.toString('base64'), sn = snRaw.toString('base64');
  const keys = Buffer.from(crypto.hkdfSync('sha256', shared, Buffer.concat([cnRaw, snRaw]), Buffer.from(`${TAG} keys ${sid}`), 64));
  const sig = crypto.sign('sha256', transcript(cpk, cn, spk, sn, sid), { key: signing.privateKey, dsaEncoding: 'ieee-p1363' });
  return {
    welcome: { t: 'welcome', v: 1, spk, sn, sid, kid: signing.kid, sig: sig.toString('base64') },
    session: new Channel(sid, keys.subarray(0, 32), keys.subarray(32), 'server'),
  };
}

/** 一條已建立金鑰的加密通道。role=server：用 c2s 解密、s2c 加密；role=client 反之（測試用）。 */
class Channel {
  constructor(sid, kc2s, ks2c, role) {
    this.sid = sid;
    this.role = role;
    this.sendKey = role === 'server' ? ks2c : kc2s;
    this.recvKey = role === 'server' ? kc2s : ks2c;
    this.sendDir = role === 'server' ? DIR_S2C : DIR_C2S;
    this.recvDir = role === 'server' ? DIR_C2S : DIR_S2C;
    this.sendSeq = 0;
    this.recvSeq = 0;
  }

  seal(obj) {
    const seq = ++this.sendSeq;
    const c = crypto.createCipheriv('aes-256-gcm', this.sendKey, ivFor(this.sendDir, seq));
    c.setAAD(aadFor(this.sid, this.sendDir, seq));
    const ct = Buffer.concat([c.update(Buffer.from(JSON.stringify(obj))), c.final(), c.getAuthTag()]);
    return JSON.stringify({ t: 'e', q: seq, d: ct.toString('base64') });
  }

  /** 解開一個訊息框；序號不對丟 'sequence'，竄改丟 'decrypt'，格式錯丟 'protocol' */
  open(frame) {
    let f;
    try { f = JSON.parse(frame); } catch (e) { throw codeErr('protocol'); }
    if (!f || f.t !== 'e' || typeof f.d !== 'string' || !Number.isSafeInteger(f.q)) throw codeErr('protocol');
    if (f.q !== this.recvSeq + 1) throw codeErr('sequence');
    const buf = Buffer.from(f.d, 'base64');
    if (buf.length < 17) throw codeErr('decrypt');
    let pt;
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', this.recvKey, ivFor(this.recvDir, f.q));
      d.setAAD(aadFor(this.sid, this.recvDir, f.q));
      d.setAuthTag(buf.subarray(buf.length - 16));
      pt = Buffer.concat([d.update(buf.subarray(0, buf.length - 16)), d.final()]);
    } catch (e) { throw codeErr('decrypt'); }
    this.recvSeq = f.q;
    try { return JSON.parse(pt.toString('utf8')); } catch (e) { throw codeErr('protocol'); }
  }
}

function codeErr(code) { const e = new Error(code); e.code = code; return e; }

/** 測試用：Node 端模擬用戶端握手，回傳 hello 與完成握手的函式 */
function clientHandshake(serverPublicSpkiB64) {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const cpk = ecdh.getPublicKey().toString('base64');
  const cnRaw = crypto.randomBytes(16);
  const cn = cnRaw.toString('base64');
  return {
    hello: { t: 'hello', v: 1, cpk, cn },
    finish(w) {
      if (serverPublicSpkiB64) {
        const pub = crypto.createPublicKey({ key: Buffer.from(serverPublicSpkiB64, 'base64'), format: 'der', type: 'spki' });
        const ok = crypto.verify('sha256', transcript(cpk, cn, w.spk, w.sn, w.sid), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(w.sig, 'base64'));
        if (!ok) throw new Error('bad_server_key');
      }
      const shared = ecdh.computeSecret(Buffer.from(w.spk, 'base64'));
      const keys = Buffer.from(crypto.hkdfSync('sha256', shared, Buffer.concat([cnRaw, Buffer.from(w.sn, 'base64')]), Buffer.from(`${TAG} keys ${w.sid}`), 64));
      return new Channel(w.sid, keys.subarray(0, 32), keys.subarray(32), 'client');
    },
  };
}

module.exports = { loadSigningKey, generateSigningKeyPem, serverHandshake, clientHandshake, Channel, ivFor, aadFor, transcript };
