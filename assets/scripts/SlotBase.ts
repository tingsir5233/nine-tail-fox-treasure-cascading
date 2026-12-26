/* 九尾狐寶藏 — Cocos 版共用遊戲介面（三款共用）。
 * 遊戲數學全在 engine.js（插件腳本，全域 SlotEngine），這裡只負責畫面、操作、音訊與存檔。
 * 各款差異（盤面動畫、倍率石板、說明文字）由 Main.ts 繼承本類別後覆寫。 */
import {
  _decorator, Component, Node, Canvas, Camera, Layers, view, ResolutionPolicy, screen, sys,
  input, Input, EventKeyboard, KeyCode, Label, Graphics, Vec3, tween, game, Game, Color,
} from 'cc';
import {
  mk, gfx, text, textH, col, C, rr, circle, poly, Btn, P, Slider, ScrollBox, blocker, clip,
  setAlpha, opacity, stopTweens, spawnFx, fmt, round2, clock, MONO, size, ut,
} from './ui';
import { SymbolTile, drawBackground, drawFox } from './art';
import { SynthAudio, SfxKind } from './audio';
import { GameApi, ApiError, PendingEvent, PEND_TTL_MS } from './net';

const { ccclass } = _decorator;

/* ================= 設定（介面層，與網頁版相同） ================= */
export const BETS = [1, 2, 3, 5, 10, 20, 50, 100, 200, 500];
const DEFAULT_BET_INDEX = 4;      // 預設投注 10
export const START_BALANCE = 100000;
export const HIST_MAX = 20;       // 歷史紀錄保留局數
const BIG_WIN = 50, MEGA_WIN = 200; // 大獎 / 超級大獎門檻（投注倍數）
const TURBO_SPEED = 0.3;          // 快速模式下等待時間倍率
const REEL_DELAY = 0.09;          // 每軸依序停下的間隔（秒）
export const REEL_STOP_MS = 800;  // 全部軸停好所需時間

/** engine.js 以插件腳本載入，會在專案腳本之前掛到 globalThis.SlotEngine */
export function engine(): any {
  const E = (globalThis as any).SlotEngine;
  if (!E) throw new Error('找不到 SlotEngine：請確認 assets/scripts/engine.js 已設為插件腳本（Import As Plugin）');
  return E;
}

export interface RoundCtx { bet: number; shown: number }
export type StepPlayer = (st: any, ctx: RoundCtx) => Promise<void>;

export interface GameDef {
  name: string;                         // 副標題，例如 'WayGame'
  gameId: string;                       // 後台遊戲代號：way / line / cascading
  storeKey: string;                     // 存檔 key
  boardInner: { land: number; port: number }; // 盤面內寬（橫向 / 直向設計解析度下）
  tabletTitle: string;
  tabletRows: number;                   // 石板顯示幾個數值（最後一個為目前值）
  payTitle: string;
  rtpNote: string;
  simNote: string;
}

/** 一格：底板 + 發光 + 位移層（落下動畫）+ 符號（脈動、消除動畫） */
export class Cell {
  node: Node; holder: Node; glow: Node; tile: SymbolTile;
  constructor(parent: Node, public w: number, x: number, y: number) {
    this.node = mk('cell', parent, w, w, x, y);
    rr(gfx(this.node), 0, 0, w, w, 10, col('#ffffff', 0.05));
    this.glow = mk('glow', this.node, w, w);
    const g = gfx(this.glow);
    rr(g, 0, 0, w - 2, w - 2, 10, col('#ffe08a', 0.18), col('#ffe08a', 0.9), 3);
    this.glow.active = false;
    this.holder = mk('holder', this.node, w, w);
    this.tile = new SymbolTile(this.holder, w * 0.88);
  }
}

/** 倍率 / 連線數石板 */
class Tablet {
  node: Node; private g: Graphics; private title: Label; vals: Label[] = [];
  constructor(parent: Node, titleStr: string, private rows: number) {
    this.node = mk('tablet', parent, 104, 200);
    this.g = gfx(this.node);
    this.title = text(this.node, titleStr, 12, col('#bfe0cf'));
    for (let i = 0; i < rows; i++) this.vals.push(text(this.node, '', 22, col('#9fc9b6'), 0, 0, { bold: true }));
  }
  layout(vertical: boolean) {
    const n = this.rows, g = this.g;
    g.clear();
    const last = this.vals[n - 1];
    last.color = col('#ffd980'); last.enableOutline = true; last.outlineColor = col('#4a2d00'); last.outlineWidth = 2;
    if (vertical) {
      const h = n === 1 ? 140 : 70 + n * 46;
      size(this.node, 104, h);
      rr(g, 0, 0, 104, h, 40, col('#164234'));
      rr(g, 0, h * 0.18, 92, h * 0.6, 36, col('#2f6b57', 0.8));
      rr(g, 0, 0, 102, h - 2, 40, null, col('#c9a24a'), 3);
      this.title.node.setPosition(0, h / 2 - 26, 0);
      this.title.node.active = true;
      const top = h / 2 - 62;
      this.vals.forEach((l, i) => {
        const isLast = i === n - 1;
        l.fontSize = n === 1 ? 40 : isLast ? 32 : 22; l.lineHeight = l.fontSize + 6;
        setAlpha(l.node, isLast ? 1 : 0.7);
        l.node.setPosition(0, n === 1 ? -14 : top - i * 44 - (isLast ? 6 : 0), 0);
      });
    } else {
      const w = 110 + n * 70;
      size(this.node, w, 50);
      rr(g, 0, 0, w, 50, 14, col('#164234'), col('#c9a24a'), 3);
      this.title.node.setPosition(-w / 2 + 50, 0, 0);
      // 直向：目前值在左，往右是下一階
      this.vals.forEach((l, i) => {
        const isLast = i === n - 1;
        l.fontSize = isLast ? 26 : 18; l.lineHeight = l.fontSize + 6;
        setAlpha(l.node, isLast ? 1 : 0.7);
        l.node.setPosition(-w / 2 + 125 + (n - 1 - i) * 66, 0, 0);
      });
    }
  }
  set(values: string[], animate = false) {
    values.forEach((v, i) => { this.vals[i].string = v; });
    if (animate) spawnFx(this.vals[this.rows - 1].node, 0.45);
  }
}

@ccclass('SlotBase')
export class SlotBase extends Component {
  /* ---------- 子類別提供 ---------- */
  def!: GameDef;
  protected idleSymbol(_i: number): number { return 0; }
  protected players(): Record<string, StepPlayer> { return {}; }
  protected ruleLines(): string[] { return []; }
  protected payHead(n: number): string { return String(n); }
  protected extraInfo(_parent: Node, y: number, _w: number): number { return y; }
  protected roundNotes(round: any): string[] { return round.freeSpins ? [`免費旋轉 ${round.freeSpins} 次`] : []; }
  protected onRoundStart() { this.fsbar(null); }
  protected onRoundEnd() { /* 例如倍率歸零 */ }

  /* ---------- 狀態 ---------- */
  E: any; CFG: any; ROWS = 3; COLS = 5; N = 15;
  S = {
    bal: START_BALANCE, bi: DEFAULT_BET_INDEX,
    busy: false,   // 正在播放一局
    autoOn: false, // 自動旋轉進行中
    auto: 0,       // 剩餘自動次數（Infinity = 無限）
    stop: false,   // 要求停止自動旋轉
    leave: false,  // 這局結束後離開
    turbo: false, hist: [] as { t: string; bet: number; win: number; note: string }[],
  };
  rng!: () => number;
  api = new GameApi();
  online = false;                 // true：伺服器模式（結果與餘額由後台決定）；false：離線示範
  private gotBal = false;           // 伺服器模式下已經拿到伺服器餘額（還沒拿到時餘額顯示「—」）
  private linkTimer: any = null;    // 第一次連不上時的重試計時
  private linkTries = 0;
  private downShown = false;        // 「連不到伺服器」已提示過（重試時不重複跳）
  private localBal = START_BALANCE; // 離線示範用的本機點數（伺服器模式下不動它）
  private betLo = 0;                // 後台允許的投注範圍（BETS 的索引）
  private betHi = BETS.length - 1;
  au = new SynthAudio();
  portrait = false;

  /* ---------- 節點 ---------- */
  root!: Node; bg!: Graphics; board!: Node; grid!: Node; overlay!: Node; floats!: Node;
  cells: Cell[] = []; cellW = 0; innerW = 0; innerH = 0;
  tablet!: Tablet; hero!: Node;
  private bannerNode!: Node; private bannerTitle!: Label; private bannerSub!: Label; private bannerBg!: Graphics;
  private fsNode!: Node; private fsLabel!: Label;
  private backBtn!: Btn; private turboBtn!: Btn; private spinBtn!: Btn; private autoBtn!: Btn; private menuBtn!: Btn;
  private autoBadge!: Node; private autoBadgeLabel!: Label;
  private cluster!: Node; private autopop!: Node; private catcher!: Node;
  private bar!: Node; private balLabel!: Label; private winLabel!: Label; private betLabel!: Label;
  private betMinus!: Btn; private betPlus!: Btn;
  private mLeave!: Node; private mSet!: Node; private home!: Node; private homeBg!: Graphics;
  private homeBox!: Node;

  /* ================= 啟動 ================= */
  onLoad() {
    this.E = engine();
    this.CFG = this.E.DEFAULT;
    this.ROWS = this.E.ROWS; this.COLS = this.E.COLS; this.N = this.E.N;
    const G: any = globalThis as any;
    this.rng = G.crypto && G.crypto.getRandomValues ? this.E.cryptoRng() : Math.random;
    this.loadSave();
    this.setupCanvas();
    this.build();
    this.applyLayout(true);
    this.connect();
    screen.on('window-resize', this.onResize, this);
    screen.on('orientation-change', this.onResize, this);
    input.on(Input.EventType.KEY_DOWN, this.onKey, this);
    input.once(Input.EventType.TOUCH_START, this.firstTouch, this);
    input.once(Input.EventType.MOUSE_DOWN, this.firstTouch, this);
    game.on(Game.EVENT_HIDE, this.onHide, this);
    game.on(Game.EVENT_SHOW, this.onShow, this);
  }
  onDestroy() {
    screen.off('window-resize', this.onResize, this);
    screen.off('orientation-change', this.onResize, this);
    input.off(Input.EventType.KEY_DOWN, this.onKey, this);
    game.off(Game.EVENT_HIDE, this.onHide, this);
    game.off(Game.EVENT_SHOW, this.onShow, this);
    this.au.stopMusic();
  }
  private firstTouch() { if (this.au.music) this.au.startMusic(); }
  private onHide() { this.au.stopMusic(); }
  private onShow() { if (this.au.music && !this.home.active) this.au.startMusic(); }

  private setupCanvas() {
    this.node.layer = Layers.Enum.UI_2D;
    const canvas = this.node.getComponent(Canvas) || this.node.addComponent(Canvas);
    const camNode = new Node('UICamera');
    camNode.layer = Layers.Enum.UI_2D;
    this.node.addChild(camNode);
    camNode.setPosition(0, 0, 1000);
    const cam = camNode.addComponent(Camera);
    cam.projection = Camera.ProjectionType.ORTHO;
    cam.visibility = Layers.Enum.UI_2D;
    cam.clearFlags = Camera.ClearFlag.SOLID_COLOR;
    cam.clearColor = col('#0b1226');
    cam.near = 1; cam.far = 2000; cam.priority = 0;
    canvas.cameraComponent = cam;
    canvas.alignCanvasWithScreen = true;
    this.portrait = this.isPortrait();
    this.setResolution();
  }
  private isPortrait() { const s = screen.windowSize; return s.height > s.width * 1.1; }
  private setResolution() {
    if (this.portrait) view.setDesignResolutionSize(720, 1280, ResolutionPolicy.SHOW_ALL);
    else view.setDesignResolutionSize(1280, 720, ResolutionPolicy.SHOW_ALL);
  }
  private onResize() {
    const p = this.isPortrait();
    if (p === this.portrait) return;
    this.portrait = p;
    this.setResolution();
    this.applyLayout(false);
  }

  /* ================= 存檔 ================= */
  private load(key: string) { try { return JSON.parse(sys.localStorage.getItem(key) || 'null'); } catch (e) { return null; } }
  private loadSave() {
    const saved = this.load(this.def.storeKey);
    if (saved && typeof saved.bal === 'number') {
      this.S.bal = this.localBal = saved.bal;
      this.S.bi = Math.min(BETS.length - 1, Math.max(0, saved.bi | 0));
    }
  }
  save() {
    if (!this.online) this.localBal = this.S.bal;
    try { sys.localStorage.setItem(this.def.storeKey, JSON.stringify({ bal: this.localBal, bi: this.S.bi })); } catch (e) { /* 忽略 */ }
  }

  /* ================= 連線後台 ================= */
  /** 連伺服器取得帳號與餘額。連不到時停用旋轉並自動重連（與網頁版相同，2026-12-26 產品決定），不改用本機點數。
   *  只有沒設定閘道（?ws= 留空）、原生平台（沒有 WebCrypto，這版只上網頁建置）或沒填公鑰的非本機環境，才是離線示範模式。 */
  private async connect() {
    if (!this.api.enabled) return;
    if (sys.isNative) {
      this.banner('離線示範模式', '原生版還不支援伺服器連線，點數只存在本機', 1800);
      return;
    }
    this.online = true;
    this.api.game = this.def.gameId;
    this.api.onPending = ev => this.pendingDone(ev);
    this.api.onLink = player => this.linkChanged(player);
    this.ui();
    await this.tryConnect();
  }

  /** 第一次連線（失敗後定時再試；連上過之後的斷線由 foxws.js 自動重連） */
  private async tryConnect() {
    clearTimeout(this.linkTimer);
    const S = this.S;
    let p: any;
    try {
      p = await this.api.session();
    } catch (e) {
      if (this.api.signedOut) { this.ui(); return; }   // pendingDone 已提示
      if (e.code === 'no_server_key') {   // 沒填公鑰又不是本機開發：不連線，留在離線示範
        this.online = false; S.bal = this.localBal; this.ui();
        this.banner('離線示範模式', e.message, 1800);
        return;
      }
      const net = ['network', 'timeout', 'closed', 'disconnected', 'protocol', 'backend_unavailable'].includes(e.code);
      const wait = e.code === 'frozen' ? 30000 : net ? Math.min(15000, 2000 * Math.pow(2, this.linkTries++)) : 30000;
      this.linkTimer = setTimeout(() => this.tryConnect(), wait);
      this.ui();
      if (e.code === 'frozen') { if (!this.downShown) { this.downShown = true; this.frozenNotice(e.message); } }
      else if (!this.downShown) { this.downShown = true; this.banner('連不到伺服器', net ? '旋轉暫停，正在自動重新連線' : `${e.message}（稍後自動重試）`, 1800); }
      return;
    }
    this.linkTries = 0;
    if (!this.owed && !S.busy) S.bal = p.balance;
    this.gotBal = true;
    const closed = await this.loadGameConfig();
    this.ui();
    if (closed) this.banner('遊戲維護中', closed, 2400);
    else if (this.downShown) this.banner('已連上伺服器', '可以繼續旋轉', 1200);
    this.downShown = false;
  }

  /** 連線狀態改變（含連上過之後的斷線與自動重連）：更新按鈕；重連後同步伺服器餘額 */
  private linkChanged(player?: any) {
    const S = this.S;
    if (this.api.link === 'ready' && player && typeof player.balance === 'number' && !S.busy && !this.owed) {
      S.bal = player.balance;
      this.gotBal = true;
    }
    this.ui();
  }

  /** 伺服器模式下要連著線才能旋轉 */
  private get linkOk() { return !this.online || this.api.link === 'ready'; }

  /** 讀後台的遊戲設定：套用投注範圍；遊戲關閉時回傳維護訊息 */
  private async loadGameConfig(): Promise<string> {
    try {
      const cfg = await this.api.config();
      const g = (cfg.games || []).find((x: any) => x.id === this.def.gameId);
      if (!g) return '';
      let lo = BETS.findIndex(b => b >= g.minBet), hi = -1;
      for (let i = 0; i < BETS.length; i++) if (BETS[i] <= g.maxBet) hi = i;
      if (lo >= 0 && hi >= lo) {
        this.betLo = lo; this.betHi = hi;
        this.S.bi = Math.min(hi, Math.max(lo, this.S.bi));
      }
      return g.enabled ? '' : (g.message || '遊戲維護中，請稍後再來');
    } catch (e) {
      return ''; // 讀不到設定就用預設範圍，真正的限制仍由伺服器把關
    }
  }

  /** 有一注還沒確認結果：補完才能再轉 */
  private get owed() { return this.online && this.api.owed; }

  /** 待補注單處理完：同步餘額並提示（可能在背景重連後發生） */
  private pendingDone(ev: PendingEvent) {
    if (this.online && !this.S.busy && typeof ev.balance === 'number') this.S.bal = ev.balance;
    this.ui();
    if (ev.kind === 'settled') this.banner('上一局已結算', `投注 ${fmt(ev.bet)}，贏分 ${fmt(ev.win || 0)}`, 2000);
    else if (ev.kind === 'expired') this.banner('上一局未確認', `超過 ${fmt(PEND_TTL_MS / 60000)} 分鐘，不再重送；餘額已同步`, 2400);
    else if (ev.kind === 'rejected') this.banner('上一局沒有成立', ev.message || '', 2000);
    else if (ev.kind === 'synced') this.banner('上一局已確認', '已在另一個分頁處理，餘額已同步', 2000);
    else if (ev.kind === 'frozen') { if (!this.S.busy) this.frozenNotice(ev.message); }   // 旋轉中由 netError 提示
    else this.signedOutNotice();
  }

  private frozenNotice(message?: string) { return this.banner('帳號已停用', `${message || '請洽客服'}；解除停用後會自動恢復`, 2400); }
  private signedOutNotice() { return this.banner('登入已失效', '請重新整理頁面後再玩', 2400); }

  /** 伺服器拒絕或連線失敗：同步餘額並提示 */
  private async netError(e: any) {
    const err = e as ApiError;
    if (err && err.data && typeof err.data.balance === 'number') this.S.bal = err.data.balance;
    if (this.api.signedOut) { this.ui(); return; }   // 登入失效：pendingDone 已提示
    const unsure = this.owed;   // 結果不明：先補一次
    if (err && (err.status === 0 || unsure)) {
      try { const p = await this.api.session(); if (!this.owed) this.S.bal = p.balance; } catch (e2) { /* 仍連不上 */ }
    }
    if (this.api.signedOut) { this.ui(); return; }   // 補單時才發現登入失效：同樣已提示，不要蓋掉
    if (err && err.code === 'bet_limit') await this.loadGameConfig(); // 後台改了投注範圍
    this.ui();
    if (unsure && !this.owed) return;   // 已補回，pendingDone 提示過了
    if (err && err.code === 'frozen') { await this.frozenNotice(err.message); return; }
    if (unsure) { await this.banner('伺服器沒有回應', '會自動補回這局結果，完成後才能旋轉', 1800); return; }
    const title = err && err.code === 'game_disabled' ? '遊戲維護中' : '無法完成這一局';
    await this.banner(title, (err && err.message) || '連線錯誤', 1800);
  }

  /** 重設為 START_BALANCE：只有餘額低於目前允許的最低投注時才能用，不限次數（2026-12-26 產品決定）。伺服器也會檢查 */
  private async resetBalance() {
    const S = this.S;
    if (S.busy) return;
    if (this.api.signedOut) { this.signedOutNotice(); return; }
    const min = BETS[this.betLo];
    if (S.bal >= min) { await this.banner('還不能重設', `餘額低於 ${fmt(min)} 時才能重設為 ${fmt(START_BALANCE)}`, 1800); return; }
    if (this.online) {
      if (!this.linkOk) { await this.banner('連不到伺服器', '連上後才能重設', 1600); return; }
      S.busy = true; this.ui();
      try { S.bal = (await this.api.reset()).balance; } catch (e) {
        S.busy = false;
        if (e.code === 'reset_not_needed') {   // 伺服器上的餘額其實還夠（例如別的分頁剛贏分）
          if (e.data && typeof e.data.balance === 'number') S.bal = e.data.balance;
          this.ui();
          await this.banner('還不能重設', e.message, 1800);
          return;
        }
        await this.netError(e);
      }
      S.busy = false;
    } else {
      S.bal = START_BALANCE;
      this.save();
    }
    this.ui();
  }


  /* ================= 小工具 ================= */
  sleep(ms: number) { return new Promise<void>(r => setTimeout(r, this.S.turbo ? ms * TURBO_SPEED : ms)); }
  bet() { return BETS[this.S.bi]; }
  sfx(kind: SfxKind, n?: number) { this.au.sfx(kind, n); }

  /* ================= 建立畫面 ================= */
  private build() {
    const root = this.root = mk('root', this.node);
    this.bg = gfx(mk('bg', root));

    // 盤面
    this.board = mk('board', root);
    this.buildBoard();

    // 石板、九尾狐
    this.tablet = new Tablet(root, this.def.tabletTitle, this.def.tabletRows);
    this.hero = mk('hero', root, 200, 260);
    drawFox(gfx(this.hero), 0.8);
    tween(this.hero).by(2, { position: new Vec3(0, 8, 0) }, { easing: 'sineInOut' })
      .by(2, { position: new Vec3(0, -8, 0) }, { easing: 'sineInOut' }).union().repeatForever().start();

    // 免費旋轉條
    this.fsNode = mk('fsbar', root, 250, 30);
    rr(gfx(this.fsNode), 0, 0, 250, 30, 15, col('#6a29b5'), col('#d9b6ff'), 1);
    this.fsLabel = text(this.fsNode, '', 14, C.ink, 0, 0, { bold: true });
    this.fsNode.active = false;

    // 返回
    this.backBtn = new Btn(root, 44, 44, 0, 0, P.round, '‹', 30, () => this.askLeave());

    // 操作按鈕
    this.cluster = mk('cluster', root);
    this.spinBtn = new Btn(this.cluster, 96, 96, 0, 0, P.spin, null, 0, () => this.play());
    this.turboBtn = new Btn(this.cluster, 48, 48, 0, 0, P.round, '⚡', 20, () => this.toggleTurbo());
    this.autoBtn = new Btn(this.cluster, 48, 48, 0, 0, P.round, 'Auto', 12, () => this.onAuto(), C.ink, true);
    this.menuBtn = new Btn(this.cluster, 48, 48, 0, 0, P.round, '⚙', 20, () => this.openSettings());
    this.autoBadge = mk('badge', this.autoBtn.node, 30, 18, 20, 20);
    rr(gfx(this.autoBadge), 0, 0, 30, 18, 9, C.gold);
    this.autoBadgeLabel = text(this.autoBadge, '', 11, C.dark, 0, 0, { bold: true });
    this.autoBadge.active = false;

    // 底部資訊列
    this.bar = mk('bar', root);
    const pill = (x: number, cap: string) => {
      const n = mk('pill', this.bar, 230, 44, x, 0);
      rr(gfx(n), 0, 0, 230, 44, 22, C.panel, C.line, 1);
      text(n, cap, 12, C.mute, -90, 0, { align: 'left' });
      return text(n, '0', 20, C.gold, 100, 0, { align: 'right', bold: true });
    };
    this.balLabel = pill(-215, '餘額');
    this.winLabel = pill(27, '贏分');
    const st = mk('stepper', this.bar, 170, 48, 238, 0);
    rr(gfx(st), 0, 0, 170, 48, 24, C.panel, C.line, 1);
    this.betMinus = new Btn(st, 36, 36, -60, 0, P.round, '−', 20, () => { if (this.S.bi > this.betLo) { this.S.bi--; this.save(); this.ui(); } });
    this.betPlus = new Btn(st, 36, 36, 60, 0, P.round, '+', 20, () => { if (this.S.bi < this.betHi) { this.S.bi++; this.save(); this.ui(); } });
    this.betLabel = text(st, '10', 20, C.gold, 0, 0, { bold: true });

    // 自動旋轉選單（點選單外的地方會關閉）
    this.catcher = mk('catcher', root, 4000, 4000);
    this.catcher.on(Node.EventType.TOUCH_END, () => this.closeAutopop());
    this.catcher.active = false;
    this.autopop = mk('autopop', root, 320, 50);
    rr(gfx(this.autopop), 0, 0, 320, 50, 25, C.box, C.gold2, 1);
    blocker(this.autopop);
    text(this.autopop, '自動旋轉', 12, C.mute, -150, 0, { align: 'left' });
    [20, 50, 100, -1].forEach((n, i) => new Btn(this.autopop, 50, 36, -55 + i * 56, 0, P.chip, n < 0 ? '∞' : String(n), 15, () => this.startAuto(n), C.ink, true));
    this.autopop.active = false;

    this.buildLeaveModal();
    this.mSet = mk('mSet', root, 4000, 4000);
    this.mSet.active = false;
    this.buildHome();
    this.setTablet(1);
  }

  /** 依目前方向擺放所有元件（盤面用縮放，不重建，動畫中也能切換） */
  private applyLayout(first: boolean) {
    const port = this.portrait, W = port ? 720 : 1280, H = port ? 1280 : 720;
    drawBackground(this.bg, W, H);
    drawBackground(this.homeBg, W, H);
    const inner = port ? this.def.boardInner.port : this.def.boardInner.land;
    const k = inner / this.innerW;
    this.board.setScale(k, k, 1);
    const bw = (this.innerW + 12) * k, bh = (this.innerH + 12) * k;
    this.backBtn.node.setPosition(-W / 2 + 36, H / 2 - 36, 0);
    this.fsNode.setPosition(0, H / 2 - 26, 0);
    this.tablet.layout(!port);
    if (!port) {
      const by = Math.min(H / 2 - 50 - bh / 2, 40);
      this.board.setPosition(0, by, 0);
      const bottom = by - bh / 2, top = by + bh / 2, right = bw / 2;
      this.tablet.node.setPosition(-bw / 2 - 80, by, 0);
      this.hero.active = true;
      this.hero.setPosition(right + 120, top - 115, 0);
      this.cluster.setPosition(right + 60, bottom + 70, 0);
      this.turboBtn.node.setPosition(0, 60, 0);
      this.autoBtn.node.setPosition(0, 0, 0);
      this.menuBtn.node.setPosition(0, -60, 0);
      this.spinBtn.node.setPosition(84, 0, 0);
      this.autopop.setPosition(Math.min(right + 180, W / 2 - 172), bottom + 70 + 130, 0);
      this.bar.setPosition(0, -H / 2 + 38, 0);
    } else {
      const by = H / 2 - 80 - bh / 2;
      this.board.setPosition(0, by, 0);
      const bottom = by - bh / 2;
      this.hero.active = false;
      this.tablet.node.setPosition(0, bottom - 55, 0);
      const cy = bottom - 200;
      this.cluster.setPosition(0, cy, 0);
      this.turboBtn.node.setPosition(-170, 0, 0);
      this.autoBtn.node.setPosition(-90, 0, 0);
      this.spinBtn.node.setPosition(10, 0, 0);
      this.menuBtn.node.setPosition(110, 0, 0);
      this.autopop.setPosition(0, cy + 95, 0);
      this.bar.setPosition(0, -H / 2 + 60, 0);
    }
    this.layoutModals(W, H);
    if (first) this.ui();
  }

  /* ================= 盤面 ================= */
  private buildBoard() {
    const gap = 4, w = this.def.boardInner.land, cw = (w - gap * (this.COLS - 1)) / this.COLS;
    const h = cw * this.ROWS + gap * (this.ROWS - 1);
    this.cellW = cw; this.innerW = w; this.innerH = h;
    const b = this.board;
    const g = gfx(mk('frame', b));
    rr(g, 0, -6, w + 30, h + 30, 22, col('#000000', 0.3)); // 陰影
    rr(g, 0, 0, w + 12, h + 12, 16, col('#161c3a'));
    rr(g, 0, (h + 12) * 0.25, w + 8, (h + 12) * 0.5, 14, col('#ffffff', 0.04));
    rr(g, 0, 0, w + 12, h + 12, 16, null, C.gold2, 3);
    this.grid = mk('grid', b, w, h);
    clip(this.grid);
    for (let i = 0; i < this.N; i++) {
      const r = (i / this.COLS) | 0, c = i % this.COLS;
      const cell = new Cell(this.grid, cw, -w / 2 + cw / 2 + c * (cw + gap), h / 2 - cw / 2 - r * (cw + gap));
      cell.tile.set(this.idleSymbol(i));
      this.cells.push(cell);
    }
    this.overlay = mk('overlay', b, w, h);
    this.floats = mk('floats', b, w, h);
    // 橫幅
    this.bannerNode = mk('banner', b, w + 12, h + 12);
    this.bannerBg = gfx(this.bannerNode);
    rr(this.bannerBg, 0, 0, w + 12, h + 12, 14, col('#050814', 0.64));
    const fs = Math.max(20, Math.min(38, w / 14));
    this.bannerTitle = text(this.bannerNode, '', fs, C.gold, 0, fs * 0.45, { bold: true, shadow: col('#f6c85f', 0.6) });
    this.bannerSub = text(this.bannerNode, '', Math.round(fs * 0.5), C.ink, 0, -fs * 0.55);
    this.bannerNode.active = false;
  }

  cellPos(i: number): Vec3 { return this.cells[i].node.position.clone(); }

  setTile(i: number, s: number) {
    const c = this.cells[i];
    this.resetFx(i);
    c.tile.set(s);
  }
  /** 清除格子的所有特效（脈動、變暗、消除），回到原位 */
  resetFx(i: number) {
    const c = this.cells[i], t = c.tile.node;
    stopTweens(t);
    t.setScale(1, 1, 1); t.angle = 0; setAlpha(t, 1);
    c.glow.active = false;
  }
  /** 整格從上方 rows 列處落下 */
  drop(i: number, rows: number, delay: number) {
    const h = this.cells[i].holder;
    stopTweens(h);
    h.setPosition(0, rows * this.cellW * 1.05, 0);
    setAlpha(h, 0);
    const d = this.S.turbo ? 0.12 : 0.38;
    tween(h).delay(delay).to(d, { position: new Vec3(0, 0, 0) }, { easing: 'backOut' }).start();
    tween(opacity(h)).delay(delay).to(0.15, { opacity: 255 }).start();
  }
  placeNow(i: number) {
    const h = this.cells[i].holder;
    stopTweens(h);
    h.setPosition(0, 0, 0); setAlpha(h, 1);
  }
  markWin(i: number) {
    const c = this.cells[i], t = c.tile.node;
    stopTweens(t); setAlpha(t, 1);
    c.glow.active = true;
    t.setScale(0.94, 0.94, 1);
    tween(t).to(0.5, { scale: new Vec3(1.08, 1.08, 1) }, { easing: 'sineInOut' })
      .to(0.5, { scale: new Vec3(0.94, 0.94, 1) }, { easing: 'sineInOut' }).union().repeatForever().start();
  }
  markDim(i: number) { setAlpha(this.cells[i].tile.node, 0.35); }
  popCell(i: number) {
    const c = this.cells[i], t = c.tile.node;
    stopTweens(t); c.glow.active = false;
    tween(t).to(0.25, { scale: new Vec3(0.1, 0.1, 1), angle: -80 }).start();
    tween(opacity(t)).to(0.25, { opacity: 0 }).start();
  }
  spawnCell(i: number) { spawnFx(this.cells[i].tile.node, 0.5); }
  clearWins() { for (let i = 0; i < this.N; i++) this.resetFx(i); this.overlay.destroyAllChildren(); }

  /** 每軸整軸從上方落下，由左到右依序停（WayGame / LineGame） */
  spinReels(g: number[]) {
    this.clearWins();
    const delay = this.S.turbo ? REEL_DELAY / 3 : REEL_DELAY;
    for (let i = 0; i < this.N; i++) {
      this.setTile(i, g[i]);
      this.drop(i, this.ROWS, (i % this.COLS) * delay);
    }
  }
  /** 中獎格發光脈動，其餘變暗 */
  showWins(cellLists: number[][]) {
    const hit = new Set<number>();
    cellLists.forEach(l => l.forEach(i => hit.add(i)));
    for (let i = 0; i < this.N; i++) { if (hit.has(i)) this.markWin(i); else this.markDim(i); }
  }

  floatText(i: number, s: string) {
    const p = this.cellPos(i);
    const l = text(this.floats, s, Math.max(14, Math.min(26, this.innerW / 22)), C.white, p.x, p.y, { bold: true, outline: col('#7a4b00') });
    const n = l.node;
    tween(n).by(1.1, { position: new Vec3(0, 34, 0) }, { easing: 'quadOut' }).call(() => n.destroy()).start();
    tween(opacity(n)).to(1.1, { opacity: 0 }).start();
  }

  banner(title: string, sub: string, ms: number) {
    this.bannerTitle.string = title;
    this.bannerSub.string = sub;
    this.bannerSub.node.active = !!sub;
    this.bannerTitle.node.setPosition(0, sub ? this.bannerTitle.fontSize * 0.45 : 0, 0);
    this.bannerNode.active = true;
    spawnFx(this.bannerNode, 0.45);
    return this.sleep(ms).then(() => { this.bannerNode.active = false; });
  }

  fsbar(s: string | null) {
    this.fsLabel.string = s || '';
    this.fsNode.active = !!s;
  }
  setRoundWin(v: number) { this.winLabel.string = fmt(v); }
  showStep(ctx: RoundCtx, stepWin: number) { ctx.shown += stepWin; this.setRoundWin(round2(ctx.shown * ctx.bet)); }
  setTablet(m: number, animate = false) { this.tablet.set(this.tabletValues(m), animate); }
  protected tabletValues(m: number): string[] { return ['×' + m]; }

  /* ================= 介面更新 ================= */
  ui() {
    const S = this.S, b = this.bet();
    this.balLabel.string = this.online && !this.gotBal ? '—' : fmt(S.bal);
    this.betLabel.string = fmt(b);
    this.betMinus.disabled = S.busy || S.bi <= this.betLo;
    this.betPlus.disabled = S.busy || S.bi >= this.betHi;
    this.spinBtn.disabled = S.busy || (!this.api.signedOut && (S.bal < b || this.owed || !this.linkOk));   // 登入失效時保持可按，按了會再提示一次
    const running = S.autoOn && !S.stop;
    this.autoBtn.on = running;
    this.autoBtn.fg = running ? C.dark : C.ink;
    this.autoBadge.active = running;
    if (running) this.autoBadgeLabel.string = S.auto === Infinity ? '∞' : String(S.auto + (S.busy ? 1 : 0));
    this.autoBtn.disabled = S.autoOn ? false : (S.busy || this.api.signedOut || S.bal < b || this.owed || !this.linkOk);
    this.turboBtn.on = S.turbo;
  }

  /* ================= 播放一局 ================= */
  async play() {
    const S = this.S;
    if (this.api.signedOut && !S.busy) { S.stop = true; this.signedOutNotice(); return; }
    if (S.busy || S.bal < this.bet() || this.owed || !this.linkOk) return;
    S.busy = true;
    const B = this.bet();
    S.bal = round2(S.bal - B);
    this.ui();

    let round: any, win: number, finalBal: number;
    if (this.online) {
      // 伺服器模式：結果、扣款、派彩都在後台完成，這裡只播放
      try {
        const r = await this.api.spin(this.def.gameId, B);
        round = r.round; win = r.win; finalBal = r.balance;
        S.bal = round2(finalBal - win); // 以伺服器扣款後的餘額為準
        this.ui();
      } catch (e) {
        S.bal = round2(S.bal + B);
        S.stop = true; // 中斷自動旋轉
        S.busy = false;
        await this.netError(e);
        this.ui();
        return;
      }
    } else {
      this.save();
      round = this.E.playRound(this.rng, this.CFG, true);
      win = round2(round.win * B);
      finalBal = round2(S.bal + win);
    }

    const ctx: RoundCtx = { bet: B, shown: 0 };
    this.au.ensure();
    this.setRoundWin(0);
    this.onRoundStart();
    const players = this.players();
    for (const st of round.steps) await players[st.type](st, ctx);

    S.bal = finalBal;
    this.save();
    const note = this.roundNotes(round);
    if (round.capped) note.push(`達上限 ${fmt(this.CFG.cap)}×`);
    S.hist.unshift({ t: clock(), bet: B, win, note: note.join('、') || '—' });
    S.hist.length = Math.min(S.hist.length, HIST_MAX);
    this.setRoundWin(win);
    this.fsbar(null);
    this.onRoundEnd();
    if (win >= B * BIG_WIN) {
      this.sfx('big');
      await this.banner(win >= B * MEGA_WIN ? '超級大獎' : '大獎', `+${fmt(win)}（${(win / B).toFixed(1)}×）`, 1600);
    }
    S.busy = false; this.ui();
    if (S.leave && !S.autoOn) this.goHome();
  }

  private async autoLoop() {
    const S = this.S;
    S.autoOn = true; S.stop = false; this.ui();
    while (S.auto > 0 && S.bal >= this.bet() && !S.stop && this.linkOk) {
      S.auto--; this.ui();
      await this.play();
      if (S.leave) break;
      await this.sleep(350);
    }
    S.auto = 0; S.stop = false; S.autoOn = false; this.ui();
    if (S.leave) this.goHome();
  }

  /* ================= 主畫面按鈕 ================= */
  private toggleTurbo() { this.S.turbo = !this.S.turbo; this.ui(); }
  private onAuto() {
    const S = this.S;
    if (S.autoOn) { S.stop = true; S.auto = 0; this.ui(); return; }
    if (S.busy || S.bal < this.bet() || this.owed || !this.linkOk) return;
    if (this.autopop.active) this.closeAutopop();
    else { this.autopop.active = true; this.catcher.active = true; spawnFx(this.autopop, 0.3); }
  }
  private closeAutopop() { this.autopop.active = false; this.catcher.active = false; }
  private startAuto(n: number) {
    const S = this.S;
    this.closeAutopop();
    if (S.busy || S.autoOn || S.bal < this.bet() || this.owed || !this.linkOk) return;
    this.au.ensure();
    S.auto = n < 0 ? Infinity : n;
    this.autoLoop();
  }
  private anyOverlay() { return this.mSet.active || this.mLeave.active || this.home.active; }
  private onKey(e: EventKeyboard) {
    if (e.keyCode === KeyCode.SPACE) {
      if (!this.anyOverlay() && !this.S.busy) { this.closeAutopop(); this.play(); }
    } else if (e.keyCode === KeyCode.ESCAPE) {
      this.mSet.active = false; this.mLeave.active = false; this.closeAutopop();
    }
  }

  /* ================= 彈窗共用 ================= */
  /** 半透明遮罩 + 置中面板；點遮罩會關閉 */
  private modalShell(m: Node, w: number, h: number, closeOnDim = true): Node {
    m.destroyAllChildren();
    const dim = mk('dim', m, 4000, 4000);
    rr(gfx(dim), 0, 0, 4000, 4000, 0, col('#030610', 0.8));
    blocker(dim);
    if (closeOnDim) dim.on(Node.EventType.TOUCH_END, () => { m.active = false; });
    const box = mk('box', m, w, h);
    rr(gfx(box), 0, 0, w, h, 16, C.box, C.gold2, 1);
    blocker(box);
    return box;
  }
  private layoutModals(W: number, H: number) {
    if (this.mSet.active) this.openSettings(this.curTab);
    this.homeBox.setPosition(0, 0, 0);
    void W; void H;
  }

  /* ---------- 返回 / 離開 ---------- */
  private leaveMsg!: Label;
  private buildLeaveModal() {
    this.mLeave = mk('mLeave', this.root, 4000, 4000);
    const box = this.modalShell(this.mLeave, 360, 210);
    text(box, '要離開遊戲嗎？', 18, C.gold, 0, 70, { bold: true });
    this.leaveMsg = text(box, '', 14, col('#d7dfef'), 0, 40, { w: 310, wrap: true });
    new Btn(box, 90, 38, -55, -65, P.sm, '取消', 14, () => { this.mLeave.active = false; });
    new Btn(box, 90, 38, 55, -65, P.sm, '離開', 14, () => this.confirmLeave(), C.dark, true).on = true;
    this.mLeave.active = false;
  }
  private askLeave() {
    this.closeAutopop();
    this.leaveMsg.string = (this.S.busy || this.S.autoOn) ? '目前這局結算完畢後會自動離開，自動旋轉也會停止。' : '離開後餘額會保留在這台裝置上。';
    this.mLeave.active = true;
  }
  private confirmLeave() {
    const S = this.S;
    this.mLeave.active = false;
    if (S.busy || S.autoOn) { S.leave = true; S.stop = true; S.auto = 0; this.ui(); return; }
    this.goHome();
  }
  private buildHome() {
    this.home = mk('home', this.root, 4000, 4000);
    blocker(this.home);
    this.homeBg = gfx(mk('bg', this.home));
    this.homeBox = mk('homebox', this.home);
    text(this.homeBox, '九尾狐寶藏', 60, C.gold, 0, 110, { bold: true, shadow: col('#f6c85f', 0.45) });
    text(this.homeBox, `${this.def.name} · 你已離開遊戲`, 16, C.mute, 0, 50);
    new Btn(this.homeBox, 220, 60, 0, -30, P.pill, '回到遊戲', 20, () => this.backFromHome(), C.dark, true);
    text(this.homeBox, '原創示範作品 · 虛擬點數，無任何真實金錢', 12, C.mute, 0, -100);
    this.home.active = false;
  }
  private goHome() { this.S.leave = false; this.au.stopMusic(); this.home.active = true; }
  private backFromHome() { this.home.active = false; this.au.ensure(); if (this.au.music) this.au.startMusic(); }

  /* ================= 設定面板 ================= */
  private curTab = 'set';
  private scroll!: ScrollBox;
  private tabBtns: Record<string, Btn> = {};
  private openSettings(tab = 'set') {
    this.closeAutopop();
    this.mSet.active = true;
    const port = this.portrait, w = port ? 680 : 760, h = port ? 1080 : 640;
    const box = this.modalShell(this.mSet, w, h);
    text(box, '設定', 17, C.gold, -w / 2 + 20, h / 2 - 30, { align: 'left', bold: true });
    new Btn(box, 64, 30, w / 2 - 50, h / 2 - 30, P.sm, '關閉', 13, () => { this.mSet.active = false; });
    const tabs: [string, string][] = [['set', '設定'], ['info', '遊戲說明'], ['hist', '歷史紀錄'], ['sim', 'RTP 模擬']];
    this.tabBtns = {};
    tabs.forEach(([id, name], i) => {
      const b = new Btn(box, 100, 34, -w / 2 + 70 + i * 106, h / 2 - 76, P.tab, name, 14, () => this.showTab(id));
      this.tabBtns[id] = b;
    });
    const sep = gfx(mk('sep', box));
    poly(sep, [[-w / 2 + 18, h / 2 - 100], [w / 2 - 18, h / 2 - 100]], null, col('#ffffff', 0.1), 1, false);
    this.scroll = new ScrollBox(box, w - 36, h - 124, 0, -50);
    this.showTab(tab);
  }
  private showTab(id: string) {
    this.curTab = id;
    for (const k in this.tabBtns) { const b = this.tabBtns[k]; b.on = k === id; b.fg = k === id ? C.gold : C.mute; }
    this.scroll.clear();
    const c = this.scroll.content, w = ut(this.scroll.node).width;
    const h = id === 'set' ? this.tabSettings(c, w) : id === 'info' ? this.tabInfo(c, w) : id === 'hist' ? this.tabHist(c, w) : this.tabSim(c, w);
    this.scroll.setHeight(h);
  }

  /* 共用排版：在 content 上由上往下寫，y 為負值游標 */
  protected para(c: Node, s: string, y: number, w: number, fs = 14, color: Color = col('#d7dfef'), x = 0): number {
    const l = text(c, s, fs, color, -w / 2 + x, y, { align: 'left', w: w - x, wrap: true });
    return y - textH(l) - 4;
  }
  protected h3(c: Node, s: string, y: number, w: number): number {
    y -= 14;
    text(c, s, 15, C.gold, -w / 2, y - 10, { align: 'left', bold: true });
    return y - 28;
  }
  private hline(c: Node, y: number, w: number) {
    poly(gfx(mk('hr', c)), [[-w / 2, y], [w / 2, y]], null, col('#ffffff', 0.08), 1, false);
  }

  private tabSettings(c: Node, w: number): number {
    const au = this.au;
    let y = -6;
    const row = (name: string) => {
      const cy = y - 26;
      text(c, name, 15, C.ink, -w / 2 + 4, cy, { align: 'left' });
      this.hline(c, y - 52, w);
      y -= 52;
      return cy;
    };
    const sw = (cy: number, on: boolean, cb: (b: Btn) => void) => {
      const b = new Btn(c, 50, 28, w / 2 - 30, cy, P.sw, null, 0);
      b.on = on;
      b.setClick(() => cb(b));
      return b;
    };
    const sliderW = w - 88 - 90;
    let cy = row('音樂');
    new Slider(c, sliderW, -w / 2 + 92 + sliderW / 2, cy, Math.round(au.mv * 100), v => { au.mv = v / 100; au.save(); au.ensure(); au.applyVol(); if (au.music) au.startMusic(); });
    sw(cy, au.music, b => { au.music = !au.music; b.on = au.music; au.save(); au.ensure(); au.sync(); });
    cy = row('音效');
    new Slider(c, sliderW, -w / 2 + 92 + sliderW / 2, cy, Math.round(au.sv * 100), v => { au.sv = v / 100; au.save(); au.ensure(); au.applyVol(); }, () => this.sfx('win', 2));
    sw(cy, au.sfxOn, b => { au.sfxOn = !au.sfxOn; b.on = au.sfxOn; au.save(); au.ensure(); au.applyVol(); this.sfx('win', 2); });
    cy = row('快速模式');
    sw(cy, this.S.turbo, b => { this.toggleTurbo(); b.on = this.S.turbo; });
    cy = row('餘額');
    new Btn(c, 150, 34, w / 2 - 80, cy, P.sm, `重設為 ${fmt(START_BALANCE)}`, 13, () => this.resetBalance());
    y = this.para(c, '餘額低於最低投注時才能重設，不限次數。', y, w, 12, C.mute);
    y -= 6;
    const mode = !this.online ? '目前為離線示範模式：點數只存在本機。'
      : this.linkOk ? '目前為伺服器模式：每局結果與點數由後台決定。' : '目前為伺服器模式，但連不到伺服器：旋轉暫停，正在自動重新連線。';
    y = this.para(c, mode + '本作品為示範，所有點數皆為虛擬，無法兌換、無任何真實金錢。音樂與音效為即時合成（網頁平台），需要先點擊畫面才會發聲。', y, w, 12, C.mute);
    return -y + 10;
  }

  private tabInfo(c: Node, w: number): number {
    let y = this.h3(c, '基本玩法', 6, w);
    for (const s of this.ruleLines()) {
      text(c, '•', 14, C.gold, -w / 2 + 4, y - 9, { align: 'left' });
      y = this.para(c, s, y, w, 14, col('#d7dfef'), 20);
    }
    y = this.extraInfo(c, y, w);
    y = this.h3(c, this.def.payTitle, y, w);
    y = this.payTable(c, y, w);
    y = this.para(c, this.def.rtpNote, y - 8, w, 12, C.mute);
    return -y + 10;
  }

  private payTable(c: Node, y: number, w: number): number {
    const E = this.E, cols = E.SYMBOLS[0].pay.length, first = 150, cw = (w - first) / cols;
    const rowH = 36;
    text(c, '符號', 13, C.mute, -w / 2 + 8, y - 14, { align: 'left' });
    for (let k = 0; k < cols; k++) text(c, this.payHead(E.PAY_MIN + k), 13, C.mute, -w / 2 + first + (k + 1) * cw - 8, y - 14, { align: 'right' });
    y -= 28; this.hline(c, y, w);
    for (let id = E.SYMBOLS.length - 1; id >= 0; id--) { // 高賠符號在上
      const sym = E.SYMBOLS[id], cy = y - rowH / 2;
      const icon = new SymbolTile(c, 28);
      icon.node.setPosition(-w / 2 + 22, cy, 0);
      icon.set(id);
      text(c, sym.name, 14, C.ink, -w / 2 + 44, cy, { align: 'left' });
      sym.pay.forEach((p: number, k: number) => text(c, fmt(p), 14, C.ink, -w / 2 + first + (k + 1) * cw - 8, cy, { align: 'right' }));
      y -= rowH; this.hline(c, y, w);
    }
    return y - 4;
  }

  private tabHist(c: Node, w: number): number {
    const cols = [{ n: '時間', x: 0.02, a: 'left' }, { n: '投注', x: 0.36, a: 'right' }, { n: '贏分', x: 0.54, a: 'right' }, { n: '倍數', x: 0.70, a: 'right' }, { n: '備註', x: 0.74, a: 'left' }] as const;
    const X = (f: number) => -w / 2 + f * w;
    let y = -4;
    cols.forEach(k => text(c, k.n, 13, C.mute, X(k.x), y - 14, { align: k.a }));
    y -= 28; this.hline(c, y, w);
    for (const r of this.S.hist) {
      const cy = y - 15;
      text(c, r.t, 13, C.ink, X(0.02), cy, { align: 'left' });
      text(c, fmt(r.bet), 13, C.ink, X(0.36), cy, { align: 'right' });
      text(c, fmt(r.win), 13, r.win > 0 ? C.good : C.ink, X(0.54), cy, { align: 'right' });
      text(c, (r.win / r.bet).toFixed(2) + '×', 13, C.ink, X(0.70), cy, { align: 'right' });
      const note = text(c, r.note, 12, C.ink, X(0.74), cy + 8, { align: 'left', w: w * 0.26, wrap: true });
      y -= Math.max(30, textH(note) + 12); this.hline(c, y, w);
    }
    if (!this.S.hist.length) y = this.para(c, `還沒有紀錄，旋轉後會出現在這裡（只保留最近 ${HIST_MAX} 局）。`, y - 10, w, 12, C.mute);
    return -y + 10;
  }

  /* ---------- RTP 模擬（在裝置上分批跑，不卡畫面） ---------- */
  private simN = 500000; private simSeed = 2026; private simText = '尚未執行'; private simRunning = false;
  private simLabel: Label | null = null;
  private tabSim(c: Node, w: number): number {
    let y = this.para(c, '使用與遊戲相同的引擎與賠付表，在裝置上快速模擬多局並統計。種子與局數相同，結果就會相同。', -6, w);
    y -= 26;
    text(c, '局數', 14, C.ink, -w / 2, y, { align: 'left' });
    const opts: [number, string][] = [[100000, '10 萬'], [500000, '50 萬'], [2000000, '200 萬']];
    const nb: Btn[] = [];
    opts.forEach(([n, s], i) => {
      const b = new Btn(c, 70, 32, -w / 2 + 80 + i * 76, y, P.sm, s, 13, () => { this.simN = n; nb.forEach((x, j) => { x.on = j === i; x.fg = j === i ? C.dark : C.ink; }); });
      b.on = this.simN === n; b.fg = b.on ? C.dark : C.ink;
      nb.push(b);
    });
    y -= 46;
    text(c, '種子', 14, C.ink, -w / 2, y, { align: 'left' });
    const seedL = text(c, String(this.simSeed), 16, C.gold, -w / 2 + 155, y, { bold: true });
    const setSeed = (v: number) => { this.simSeed = Math.max(1, v); seedL.string = String(this.simSeed); };
    new Btn(c, 36, 32, -w / 2 + 70, y, P.sm, '−', 16, () => setSeed(this.simSeed - 1));
    new Btn(c, 36, 32, -w / 2 + 240, y, P.sm, '+', 16, () => setSeed(this.simSeed + 1));
    new Btn(c, 64, 32, -w / 2 + 300, y, P.sm, '隨機', 13, () => setSeed(1 + Math.floor(Math.random() * 99999)));
    const run = new Btn(c, 110, 36, w / 2 - 60, y + 23, P.sm, '開始模擬', 14, () => this.runSim(run), C.dark, true);
    run.on = true; run.disabled = this.simRunning;
    y -= 30;
    const boxH = 210;
    const box = mk('simout', c, w, boxH, 0, y - boxH / 2);
    rr(gfx(box), 0, 0, w, boxH, 10, C.field, C.line, 1);
    this.simLabel = text(box, this.simText, 13, C.ink, -w / 2 + 12, boxH / 2 - 10, { align: 'left', w: w - 24, wrap: true, font: MONO, lh: 22 });
    y -= boxH + 8;
    y = this.para(c, this.def.simNote, y, w, 12, C.mute);
    return -y + 10;
  }
  private runSim(btn: Btn) {
    const E = this.E, n = this.simN, seed = this.simSeed, rng = E.makeRng(seed);
    const st = E.createStats(), t0 = Date.now();
    this.simRunning = true; btn.disabled = true;
    const chunk = () => {
      const end = Math.min(n, st.spins + 20000);
      while (st.spins < end) E.addStats(st, E.playRound(rng, this.CFG, false));
      const s = E.summarize(st), p = (x: number) => x.toFixed(2) + '%';
      this.simText = [
        `進度 ${fmt(s.spins)} / ${fmt(n)}`,
        `RTP：${p(s.RTP)}（主遊戲 ${p(s.baseRTP)} + 免費旋轉 ${p(s.freeRTP)}）`,
        `中獎頻率：${p(s.hitFreq)}`,
        `免費旋轉觸發：${isFinite(s.bonusEvery) ? `約每 ${s.bonusEvery} 局一次` : '尚未觸發'}`,
        `最高贏分：${s.maxWin.toFixed(1)}× 投注`,
        `單局標準差：${s.stdev.toFixed(2)}`,
        `統計誤差（RTP）：±${(1.96 * s.stderrRTP).toFixed(2)}%（95% 信賴區間）`,
        `種子：${seed}　耗時：${((Date.now() - t0) / 1000).toFixed(1)} 秒`,
      ].join('\n');
      if (this.simLabel && this.simLabel.isValid) this.simLabel.string = this.simText;
      if (st.spins < n) setTimeout(chunk, 0);
      else { this.simRunning = false; if (btn.node.isValid) btn.disabled = false; }
    };
    chunk();
  }

  /* 給子類別用的繪圖捷徑 */
  protected gfxOn(parent: Node, name = 'g'): Graphics { return gfx(mk(name, parent)); }
  protected circleAt(g: Graphics, x: number, y: number, r: number, c: Color) { circle(g, x, y, r, c); }
}
