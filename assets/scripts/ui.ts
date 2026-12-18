/* 九尾狐寶藏 — Cocos 介面小工具：建節點、畫圖、文字、按鈕、滑桿、捲動區。三款遊戲共用。 */
import {
  Node, Layers, UITransform, Graphics, Label, Color, UIOpacity, Vec3, tween, Tween,
  BlockInputEvents, Mask, EventTouch, EventMouse, HorizontalTextAlignment, VerticalTextAlignment,
} from 'cc';

/* ---------- 顏色 ---------- */
export function col(hex: string, a = 1): Color {
  const c = new Color(hex);
  c.a = Math.round(a * 255);
  return c;
}
export const C = {
  gold: col('#f6c85f'), gold2: col('#c98b1d'), ink: col('#f4efe3'), mute: col('#9fb0c8'),
  panel: col('#080c1c', 0.78), line: col('#f6c85f', 0.4), good: col('#58d68d'),
  dark: col('#2a1700'), box: col('#10172e'), field: col('#0a1022'), cream: col('#fff3c2'),
  white: col('#ffffff'), btn: col('#1f2a58'), btnHi: col('#33407a'),
};

export const FONT = 'system-ui, "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif';
export const MONO = 'Menlo, Consolas, "PingFang TC", monospace';

/* ---------- 節點 ---------- */
export function mk(name: string, parent: Node | null, w = 0, h = 0, x = 0, y = 0): Node {
  const n = new Node(name);
  n.layer = Layers.Enum.UI_2D;
  n.addComponent(UITransform).setContentSize(w, h);
  if (parent) parent.addChild(n);
  n.setPosition(x, y, 0);
  return n;
}
export function size(n: Node, w: number, h: number) { n.getComponent(UITransform)!.setContentSize(w, h); }
export function ut(n: Node) { return n.getComponent(UITransform)!; }
export function gfx(n: Node): Graphics { return n.getComponent(Graphics) || n.addComponent(Graphics); }
export function opacity(n: Node): UIOpacity { return n.getComponent(UIOpacity) || n.addComponent(UIOpacity); }
export function setAlpha(n: Node, a: number) { opacity(n).opacity = Math.round(a * 255); }
export function stopTweens(n: Node) { Tween.stopAllByTarget(n); const o = n.getComponent(UIOpacity); if (o) Tween.stopAllByTarget(o); }
/** 全螢幕擋點擊（彈窗底層用） */
export function blocker(n: Node) { n.addComponent(BlockInputEvents); }
export function clip(n: Node) { n.addComponent(Mask); } // 預設為矩形遮罩，大小取 UITransform

/* ---------- 繪圖（座標皆以節點中心為原點、y 向上） ---------- */
export function rr(g: Graphics, x: number, y: number, w: number, h: number, r: number, fill?: Color | null, stroke?: Color | null, lw = 1) {
  g.roundRect(x - w / 2, y - h / 2, w, h, Math.min(r, w / 2, h / 2));
  paint(g, fill, stroke, lw);
}
export function circle(g: Graphics, x: number, y: number, r: number, fill?: Color | null, stroke?: Color | null, lw = 1) {
  g.circle(x, y, r);
  paint(g, fill, stroke, lw);
}
export function ellipse(g: Graphics, x: number, y: number, rx: number, ry: number, fill?: Color | null, stroke?: Color | null, lw = 1) {
  g.ellipse(x, y, rx, ry);
  paint(g, fill, stroke, lw);
}
export function poly(g: Graphics, pts: number[][], fill?: Color | null, stroke?: Color | null, lw = 1, closed = true) {
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  if (closed) g.close();
  paint(g, fill, stroke, lw);
}
/** 以 (px,py) 為軸心旋轉 deg 度（順時針，與 SVG rotate 相同方向；座標為 y 向上） */
export function rotEllipse(g: Graphics, cx: number, cy: number, rx: number, ry: number, deg: number, px: number, py: number,
  fill?: Color | null, stroke?: Color | null, lw = 1) {
  const a = -deg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), pts: number[][] = [];
  for (let k = 0; k < 40; k++) {
    const t = k / 40 * Math.PI * 2, x = cx + rx * Math.cos(t) - px, y = cy + ry * Math.sin(t) - py;
    pts.push([px + x * ca - y * sa, py + x * sa + y * ca]);
  }
  poly(g, pts, fill, stroke, lw);
}
export function paint(g: Graphics, fill?: Color | null, stroke?: Color | null, lw = 1) {
  if (fill) { g.fillColor = fill; g.fill(); }
  if (stroke) { g.strokeColor = stroke; g.lineWidth = lw; g.stroke(); }
}
/** 由上到下的多段漸層，用細橫條近似 */
export function vGradient(g: Graphics, x: number, y: number, w: number, h: number, stops: [number, Color][], bands = 80) {
  const bh = h / bands;
  for (let i = 0; i < bands; i++) {
    const t = (i + 0.5) / bands;
    let k = 0;
    while (k < stops.length - 2 && t > stops[k + 1][0]) k++;
    const [t0, c0] = stops[k], [t1, c1] = stops[k + 1];
    const f = Math.max(0, Math.min(1, (t - t0) / (t1 - t0 || 1)));
    g.fillColor = lerpColor(c0, c1, f);
    g.rect(x - w / 2, y + h / 2 - (i + 1) * bh - 0.5, w, bh + 1);
    g.fill();
  }
}
export function lerpColor(a: Color, b: Color, t: number): Color {
  return new Color(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t, a.a + (b.a - a.a) * t);
}
/** 柔光（同心圓疊加近似 radial-gradient） */
export function glow(g: Graphics, x: number, y: number, r: number, c: Color, alpha: number, steps = 18) {
  for (let i = 0; i < steps; i++) {
    const k = 1 - i / steps;
    circle(g, x, y, r * k, new Color(c.r, c.g, c.b, Math.min(255, alpha / steps * 1.6 * 255)));
  }
}
export function hsl(h: number, s: number, l: number): Color {
  s /= 100; l /= 100;
  const f = (n: number) => { const k = (n + h / 30) % 12, a = s * Math.min(l, 1 - l); return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return new Color(f(0) * 255, f(8) * 255, f(4) * 255, 255);
}

/* ---------- 文字 ---------- */
export interface TextOpt {
  bold?: boolean; align?: 'left' | 'center' | 'right'; w?: number; wrap?: boolean; lh?: number;
  font?: string; outline?: Color; shadow?: Color; vAlign?: 'top' | 'center' | 'bottom';
}
export function text(parent: Node, str: string, fs: number, color: Color, x = 0, y = 0, o: TextOpt = {}): Label {
  const n = mk('txt', parent, o.w || 0, 0, x, y);
  const l = n.addComponent(Label);
  l.useSystemFont = true;
  l.fontFamily = o.font || FONT;
  l.fontSize = fs;
  l.lineHeight = o.lh || Math.round(fs * 1.35);
  l.color = color;
  l.isBold = !!o.bold;
  const align = o.align || 'center';
  l.horizontalAlign = align === 'left' ? HorizontalTextAlignment.LEFT : align === 'right' ? HorizontalTextAlignment.RIGHT : HorizontalTextAlignment.CENTER;
  l.verticalAlign = o.vAlign === 'top' ? VerticalTextAlignment.TOP : o.vAlign === 'bottom' ? VerticalTextAlignment.BOTTOM : VerticalTextAlignment.CENTER;
  ut(n).anchorX = align === 'left' ? 0 : align === 'right' ? 1 : 0.5;
  if (o.wrap && o.w) { l.overflow = Label.Overflow.RESIZE_HEIGHT; l.enableWrapText = true; ut(n).anchorY = 1; }
  else l.overflow = Label.Overflow.NONE;
  if (o.outline) { l.enableOutline = true; l.outlineColor = o.outline; l.outlineWidth = 2; }
  if (o.shadow) { l.enableShadow = true; l.shadowColor = o.shadow; l.shadowBlur = 8; }
  l.string = str;
  return l;
}
/** 立即排版並回傳文字高度（多行換行文字堆疊用） */
export function textH(l: Label): number { l.updateRenderData(true); return ut(l.node).height; }

/* ---------- 按鈕 ---------- */
export type Painter = (g: Graphics, w: number, h: number, st: { on: boolean; hover: boolean; disabled: boolean }) => void;

export class Btn {
  node: Node; g: Graphics; label: Label | null = null;
  private _on = false; private _hover = false; private _disabled = false;
  constructor(parent: Node, public w: number, public h: number, x: number, y: number, private painter: Painter,
    caption: string | null, fs = 16, private onClick?: () => void, fg: Color = C.ink, bold = false) {
    this.node = mk('btn', parent, w, h, x, y);
    const bg = mk('bg', this.node, w, h);
    this.g = gfx(bg);
    if (caption != null) this.label = text(this.node, caption, fs, fg, 0, 0, { bold });
    const n = this.node;
    n.on(Node.EventType.TOUCH_START, () => { if (!this._disabled) n.setScale(0.95, 0.95, 1); });
    n.on(Node.EventType.TOUCH_CANCEL, () => n.setScale(1, 1, 1));
    n.on(Node.EventType.TOUCH_END, (e: EventTouch) => {
      n.setScale(1, 1, 1);
      if (this._disabled) return;
      e.propagationStopped = true;
      this.onClick && this.onClick();
    });
    n.on(Node.EventType.MOUSE_ENTER, () => { this._hover = true; this.redraw(); });
    n.on(Node.EventType.MOUSE_LEAVE, () => { this._hover = false; this.redraw(); });
    this.redraw();
  }
  setClick(cb: () => void) { this.onClick = cb; return this; }
  get on() { return this._on; }
  set on(v: boolean) { if (this._on !== v) { this._on = v; this.redraw(); } }
  get disabled() { return this._disabled; }
  set disabled(v: boolean) {
    if (this._disabled === v) return;
    this._disabled = v;
    setAlpha(this.node, v ? 0.45 : 1);
    this.redraw();
  }
  set caption(s: string) { if (this.label && this.label.string !== s) this.label.string = s; }
  set fg(c: Color) { if (this.label) this.label.color = c; }
  redraw() { this.g.clear(); this.painter(this.g, this.w, this.h, { on: this._on, hover: this._hover, disabled: this._disabled }); }
}

/* 常用按鈕外觀 */
export const P = {
  round: ((g, w, _h, st) => {
    const r = w / 2;
    circle(g, 0, 0, r, st.on ? col('#d8962a') : col('#151b3c'));
    circle(g, -r * 0.18, r * 0.2, r * 0.7, st.on ? col('#ffe9a0', 0.8) : col('#33407a', 0.75));
    circle(g, 0, 0, r - 1, null, st.on ? C.cream : st.hover ? C.gold : C.gold2, 2);
  }) as Painter,
  spin: ((g, w, _h, st) => {
    const r = w / 2;
    glow(g, 0, -4, r + 18, C.gold, st.disabled ? 0 : 0.35, 10);
    circle(g, 0, 0, r, st.disabled ? col('#8a7a55') : C.gold2);
    circle(g, -r * 0.12, r * 0.14, r * 0.78, st.disabled ? col('#a89a74') : C.gold);
    circle(g, -r * 0.3, r * 0.32, r * 0.35, col('#ffe9a0', st.disabled ? 0.3 : 0.75));
    circle(g, 0, 0, r - 2, null, C.cream, 4);
    // 旋轉箭頭
    g.lineWidth = 5; g.strokeColor = C.dark; g.lineCap = Graphics.LineCap.ROUND; g.lineJoin = Graphics.LineJoin.ROUND;
    const R = r * 0.36;
    g.arc(0, 0, R, Math.PI * 0.28, Math.PI * 2.0, false); g.stroke();
    g.moveTo(R * 0.95, R * 1.05); g.lineTo(R * 0.95, R * 0.25); g.lineTo(R * 0.15, R * 0.25); g.stroke();
  }) as Painter,
  pill: ((g, w, h, st) => {
    rr(g, 0, 0, w, h, h / 2, st.on || st.hover ? C.gold : C.gold2);
    rr(g, 0, h * 0.08, w - 8, h * 0.6, h / 2, col('#ffe9a0', 0.5));
    rr(g, 0, 0, w - 2, h - 2, h / 2, null, C.cream, 3);
  }) as Painter,
  sm: ((g, w, h, st) => {
    rr(g, 0, 0, w, h, 10, st.on ? C.gold : col('#ffffff', st.hover ? 0.12 : 0.06), st.on ? C.cream : C.line, 1);
  }) as Painter,
  tab: ((g, w, h, st) => {
    if (st.on) rr(g, 0, 0, w, h, 8, col('#f6c85f', 0.16), C.line, 1);
    else if (st.hover) rr(g, 0, 0, w, h, 8, col('#ffffff', 0.05));
  }) as Painter,
  chip: ((g, w, h, st) => {
    rr(g, 0, 0, w, h, h / 2, st.hover ? C.gold : col('#ffffff', 0.07), st.hover ? C.cream : C.line, 1);
  }) as Painter,
  sw: ((g, w, h, st) => {
    rr(g, 0, 0, w, h, h / 2, st.on ? col('#7a5a12') : col('#1b2340'), C.line, 1);
    circle(g, st.on ? w / 2 - h / 2 : -w / 2 + h / 2, 0, h / 2 - 4, st.on ? C.gold : col('#7d8bb0'));
  }) as Painter,
  none: (() => { /* 透明 */ }) as Painter,
};

/* ---------- 滑桿（0..100） ---------- */
export class Slider {
  node: Node; private g: Graphics; private v = 0;
  constructor(parent: Node, private w: number, x: number, y: number, value: number,
    private onInput: (v: number) => void, private onChange?: (v: number) => void) {
    this.node = mk('slider', parent, w, 30, x, y);
    this.g = gfx(this.node);
    this.v = value;
    const setFrom = (e: EventTouch) => {
      const p = ut(this.node).convertToNodeSpaceAR(new Vec3(e.getUILocation().x, e.getUILocation().y, 0));
      const nv = Math.round(Math.max(0, Math.min(1, (p.x + this.w / 2) / this.w)) * 100);
      if (nv !== this.v) { this.v = nv; this.draw(); this.onInput(nv); }
    };
    this.node.on(Node.EventType.TOUCH_START, (e: EventTouch) => { e.propagationStopped = true; setFrom(e); });
    this.node.on(Node.EventType.TOUCH_MOVE, (e: EventTouch) => { e.propagationStopped = true; setFrom(e); });
    this.node.on(Node.EventType.TOUCH_END, () => this.onChange && this.onChange(this.v));
    this.draw();
  }
  set value(v: number) { this.v = v; this.draw(); }
  private draw() {
    const g = this.g, w = this.w, x = -w / 2 + w * this.v / 100;
    g.clear();
    rr(g, 0, 0, w, 6, 3, col('#2a3358'));
    if (this.v > 0) { g.roundRect(-w / 2, -3, w * this.v / 100, 6, 3); paint(g, C.gold); }
    circle(g, x, 0, 10, C.gold, C.cream, 2);
  }
}

/* ---------- 捲動區（拖曳 / 滑鼠滾輪） ---------- */
export class ScrollBox {
  node: Node; content: Node; private y = 0; private contentH = 0;
  constructor(parent: Node, w: number, private h: number, x: number, y: number) {
    this.node = mk('scroll', parent, w, h, x, y);
    clip(this.node);
    this.content = mk('content', this.node, w, 0, 0, h / 2);
    this.node.on(Node.EventType.TOUCH_MOVE, (e: EventTouch) => this.scrollBy(e.getUIDelta().y));
    this.node.on(Node.EventType.MOUSE_WHEEL, (e: EventMouse) => this.scrollBy(-e.getScrollY() * 0.5));
  }
  /** 內容由上往下排，y 座標為負值；排完後設定總高度 */
  setHeight(h: number) { this.contentH = h; this.scrollTo(0); }
  clear() { this.content.destroyAllChildren(); this.content.removeAllChildren(); this.setHeight(0); }
  scrollBy(d: number) { this.scrollTo(this.y + d); }
  scrollTo(y: number) {
    this.y = Math.max(0, Math.min(Math.max(0, this.contentH - this.h), y));
    this.content.setPosition(0, this.h / 2 + this.y, 0);
  }
}

/* ---------- 其他 ---------- */
export function fmt(n: number): string { // 千分位、最多 2 位小數（不依賴 Intl，原生平台也能用）
  const neg = n < 0, v = Math.round(Math.abs(n) * 100) / 100;
  const [i, d] = v.toFixed(2).split('.');
  const int = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const dec = d.replace(/0+$/, '');
  return (neg ? '-' : '') + int + (dec ? '.' + dec : '');
}
export const round2 = (n: number) => Math.round(n * 100) / 100;
export function clock(): string {
  const d = new Date(), p = (x: number) => (x < 10 ? '0' : '') + x;
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
/** 彈出（CSS spawn 動畫）：縮小旋轉 → 放大 → 回正 */
export function spawnFx(n: Node, dur = 0.5) {
  stopTweens(n);
  n.setScale(0.2, 0.2, 1); n.angle = 90; setAlpha(n, 0);
  tween(opacity(n)).to(dur * 0.4, { opacity: 255 }).start();
  tween(n).to(dur * 0.7, { scale: new Vec3(1.2, 1.2, 1), angle: 0 }, { easing: 'quadOut' })
    .to(dur * 0.3, { scale: new Vec3(1, 1, 1) }).start();
}
