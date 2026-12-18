/* 九尾狐寶藏 — 音訊：WebAudio 即時合成，不需任何音檔（與網頁版相同的音色與旋律）。
 * 只在有 WebAudio 的平台（網頁 / 小遊戲 WebView）發聲；原生平台沒有 AudioContext 時自動靜音。 */
import { sys } from 'cc';

const STORE = 'foxaudio';
const PENT = [261.6, 293.7, 329.6, 392, 440, 523.3, 587.3, 659.3, 784]; // 五聲音階
const CHORDS = [[0, 2, 4], [3, 5, 7], [1, 4, 6], [0, 3, 5]];

export type SfxKind = 'spin' | 'win' | 'pop' | 'wild' | 'bonus' | 'bless' | 'big';

export class SynthAudio {
  music = true; sfxOn = true; mv = 0.45; sv = 0.7;
  private ctx: any = null; private mG: any = null; private sG: any = null;
  private step = 0; private timer: any = null;

  constructor() {
    try {
      const a = JSON.parse(sys.localStorage.getItem(STORE) || 'null');
      if (a) {
        this.music = a.music !== false;
        this.sfxOn = a.sfx !== false;
        if (typeof a.mv === 'number') this.mv = a.mv;
        if (typeof a.sv === 'number') this.sv = a.sv;
      }
    } catch (e) { /* 忽略壞掉的存檔 */ }
  }
  save() {
    try { sys.localStorage.setItem(STORE, JSON.stringify({ music: this.music, sfx: this.sfxOn, mv: this.mv, sv: this.sv })); } catch (e) { /* 忽略 */ }
  }

  /** 取得（必要時建立/喚醒）AudioContext；瀏覽器需使用者操作後才能發聲 */
  ensure(): any {
    try {
      if (!this.ctx) {
        const G: any = globalThis as any, Ctor = G.AudioContext || G.webkitAudioContext;
        if (!Ctor) return null;
        this.ctx = new Ctor();
        this.mG = this.ctx.createGain(); this.sG = this.ctx.createGain();
        this.mG.connect(this.ctx.destination); this.sG.connect(this.ctx.destination);
        this.applyVol();
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return this.ctx;
    } catch (e) { return null; }
  }
  applyVol() {
    if (!this.ctx) return;
    this.mG.gain.value = this.music ? this.mv * 0.22 : 0;
    this.sG.gain.value = this.sfxOn ? this.sv * 0.6 : 0;
  }

  private tone(dest: any, f: number, t0: number, dur: number, type = 'sine', vol = 0.3, slideTo?: number) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(dest);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }

  sfx(kind: SfxKind, n = 1) {
    if (!this.sfxOn || !this.ensure()) return;
    const d = this.sG, t = this.ctx.currentTime + 0.01, T = this.tone.bind(this);
    switch (kind) {
      case 'spin': T(d, 180, t, 0.18, 'triangle', 0.25, 420); break;
      case 'win': { const k = Math.min(4, Math.max(1, n)); for (let i = 0; i < k; i++) T(d, PENT[Math.min(8, 2 + i * 2)], t + i * 0.07, 0.28, 'triangle', 0.28); break; }
      case 'pop': T(d, 520, t, 0.12, 'square', 0.12, 180); break;
      case 'wild': for (let j = 0; j < 4; j++) T(d, PENT[4 + j] * 1.5, t + j * 0.05, 0.22, 'sine', 0.22); break;
      case 'bonus': [0, 2, 4, 5, 7].forEach((x, i) => T(d, PENT[x], t + i * 0.12, 0.4, 'triangle', 0.3)); break;
      case 'bless': T(d, 330, t, 0.6, 'sine', 0.3, 990); break;
      case 'big': [0, 2, 4, 6, 8, 6, 8].forEach((x, i) => { T(d, PENT[x], t + i * 0.1, 0.45, 'triangle', 0.3); T(d, PENT[x] / 2, t + i * 0.1, 0.45, 'sine', 0.2); }); break;
    }
  }

  private tick() {
    if (!this.music || !this.ctx) return;
    const t = this.ctx.currentTime + 0.05, st = this.step++, ch = CHORDS[((st / 8) | 0) % 4];
    this.tone(this.mG, PENT[ch[(st * 2 + ((st / 4) | 0)) % 3]], t, 0.9, 'triangle', 0.5);
    if (st % 8 === 0) { // 每小節一個低音和弦
      this.tone(this.mG, PENT[ch[0]] / 2, t, 3.2, 'sine', 0.6);
      this.tone(this.mG, PENT[ch[2]] / 2, t, 3.2, 'sine', 0.35);
    }
  }
  startMusic() { if (this.timer || !this.music || !this.ensure()) return; this.timer = setInterval(() => this.tick(), 420); this.tick(); }
  stopMusic() { if (this.timer) { clearInterval(this.timer); this.timer = null; } }
  sync() { this.applyVol(); if (this.music) this.startMusic(); else this.stopMusic(); }
}
