/* 九尾狐寶藏 — 向量美術：符號、背景、九尾狐。全部用 Graphics 即時繪製，不需要圖片資源。
 * 符號圖形沿用網頁版 SVG（viewBox 100×100）的座標，在這裡換算成 Cocos 座標（中心為原點、y 向上）。 */
import { Node, Graphics, Label, Color } from 'cc';
import { mk, gfx, text, col, rr, circle, ellipse, poly, rotEllipse, glow, vGradient, paint, C } from './ui';

/* ---------- 符號外觀：索引對應 engine.js 的符號 id（0~7 一般、8 WILD、9 BONUS） ---------- */
interface SymView { shape?: 'jade' | 'sap' | 'eme' | 'ame' | 'wild' | 'bonus'; emoji?: string; c1?: string; c2?: string }
export const SYMBOL_VIEW: Record<number, SymView> = {
  0: { shape: 'jade' }, 1: { shape: 'sap' }, 2: { shape: 'eme' }, 3: { shape: 'ame' },
  4: { emoji: '🦉', c1: '#3d5a80', c2: '#1b2a49' },
  5: { emoji: '🐯', c1: '#e08a2b', c2: '#8a3d0a' },
  6: { emoji: '🐲', c1: '#c0392b', c2: '#5c0f1a' },
  7: { emoji: '🦊', c1: '#f08a3c', c2: '#8a2f0d' },
  8: { shape: 'wild' },
  9: { shape: 'bonus' },
};

/** 一格符號：Graphics 畫圖形 + 一個 Label（WILD/BONUS 字樣或 emoji） */
export class SymbolTile {
  node: Node; private g: Graphics; private lab: Label; sym = -1;
  constructor(parent: Node, public size: number) {
    this.node = mk('tile', parent, size, size);
    this.g = gfx(this.node);
    this.lab = text(this.node, '', 12, C.white, 0, 0, { bold: true });
  }
  set(sym: number) {
    this.sym = sym;
    drawSymbol(this.g, this.lab, sym, this.size);
  }
}

/** 把 SVG 座標 (0~100, y 向下) 換成以中心為原點的座標 */
function P(k: number) { return (x: number, y: number) => [(x - 50) * k, (50 - y) * k]; }
/** 擬漸層：先畫深色底，再往左上縮小畫一層亮色 */
function gem(g: Graphics, pts: number[][], dark: string, light: string, stroke: string, k: number) {
  poly(g, pts, col(dark));
  const cx = -8 * k, cy = 8 * k;
  poly(g, pts.map(([x, y]) => [cx + (x - cx) * 0.72, cy + (y - cy) * 0.72]), col(light, 0.75));
  poly(g, pts, null, col(stroke), 3 * k);
}

export function drawSymbol(g: Graphics, lab: Label, sym: number, size: number) {
  const v = SYMBOL_VIEW[sym] || {}, k = size / 100, p = P(k);
  g.clear();
  lab.string = '';
  lab.node.setPosition(0, 0, 0);
  if (v.emoji) {
    rr(g, 0, 0, size, size, 12 * k, col(v.c2!));
    rr(g, -size * 0.06, size * 0.08, size * 0.86, size * 0.8, 10 * k, col(v.c1!, 0.7));
    rr(g, 0, 0, size - 2, size - 2, 12 * k, null, col('#ffffff', 0.35), 2);
    lab.fontSize = Math.round(size * 0.6); lab.lineHeight = Math.round(size * 0.7);
    lab.string = v.emoji;
    return;
  }
  switch (v.shape) {
    case 'jade': {
      circle(g, 0, 0, 36 * k, col('#0e9f78'));
      circle(g, -5 * k, 5 * k, 28 * k, col('#6fe6bd', 0.8));
      circle(g, 0, 0, 36 * k, null, col('#e8fff6'), 3 * k);
      circle(g, 0, 0, 14 * k, col('#0b6e55', 0.55));
      rotEllipse(g, ...p(38, 36) as [number, number], 10 * k, 6 * k, -30, ...p(38, 36) as [number, number], col('#ffffff', 0.55));
      break;
    }
    case 'sap': {
      const pts = [[50, 12], [84, 31], [84, 69], [50, 88], [16, 69], [16, 31]].map(([x, y]) => p(x, y));
      gem(g, pts, '#2557c7', '#9fd0ff', '#e5f2ff', k);
      poly(g, [[50, 12], [84, 31], [50, 50], [16, 31]].map(([x, y]) => p(x, y)), col('#ffffff', 0.28));
      poly(g, [[50, 50], [84, 69], [50, 88], [16, 69]].map(([x, y]) => p(x, y)), col('#0a1f5c', 0.3));
      break;
    }
    case 'eme': {
      const pts = [[28, 14], [72, 14], [88, 30], [88, 70], [72, 86], [28, 86], [12, 70], [12, 30]].map(([x, y]) => p(x, y));
      gem(g, pts, '#2f9d2f', '#d8ff8a', '#f3ffd9', k);
      rr(g, 0, 0, 40 * k, 40 * k, 0, col('#1c6b1c', 0.35));
      poly(g, [[28, 14], [72, 14], [60, 30], [40, 30]].map(([x, y]) => p(x, y)), col('#ffffff', 0.35));
      break;
    }
    case 'ame': {
      const pts = [[50, 8], [88, 50], [50, 92], [12, 50]].map(([x, y]) => p(x, y));
      gem(g, pts, '#7a2bc9', '#f1b6ff', '#fbe9ff', k);
      poly(g, [[50, 8], [88, 50], [50, 50]].map(([x, y]) => p(x, y)), col('#ffffff', 0.3));
      poly(g, [[50, 50], [88, 50], [50, 92]].map(([x, y]) => p(x, y)), col('#3d0f75', 0.3));
      break;
    }
    case 'wild': {
      circle(g, 0, 0, 40 * k, col('#b9700f'));
      circle(g, -4 * k, 5 * k, 33 * k, col('#f6c85f'));
      circle(g, -9 * k, 12 * k, 16 * k, col('#fff6c2', 0.7));
      circle(g, 0, 0, 40 * k, null, col('#fff3c2'), 4 * k);
      g.strokeColor = col('#8a4f06'); g.lineWidth = 2 * k; // 虛線內圈
      for (let i = 0; i < 28; i++) {
        const a0 = i / 28 * Math.PI * 2, a1 = a0 + Math.PI * 2 / 28 * 0.45;
        g.moveTo(Math.cos(a0) * 32 * k, Math.sin(a0) * 32 * k);
        g.lineTo(Math.cos(a1) * 32 * k, Math.sin(a1) * 32 * k);
      }
      g.stroke();
      lab.fontSize = Math.round(25 * k); lab.lineHeight = Math.round(28 * k);
      lab.color = col('#5a2f00');
      lab.string = 'WILD';
      break;
    }
    case 'bonus': {
      const [cx, cy] = p(50, 48);
      circle(g, cx, cy, 36 * k, col('#3b1a8c'));
      circle(g, cx - 4 * k, cy + 5 * k, 29 * k, col('#b76bff'));
      circle(g, cx - 9 * k, cy + 11 * k, 13 * k, col('#ffe3ff', 0.6));
      circle(g, cx, cy, 36 * k, null, col('#f3dcff'), 4 * k);
      rotEllipse(g, ...p(38, 34) as [number, number], 11 * k, 6 * k, -30, ...p(38, 34) as [number, number], col('#ffffff', 0.6));
      rr(g, ...p(50, 84) as [number, number], 56 * k, 12 * k, 5 * k, col('#6d4a12'), col('#f6c85f'), 2 * k);
      lab.fontSize = Math.round(17 * k); lab.lineHeight = Math.round(20 * k);
      lab.color = C.white;
      lab.string = 'BONUS';
      lab.node.setPosition(cx, cy, 0);
      break;
    }
  }
  if (v.shape !== 'wild' && v.shape !== 'bonus') lab.color = C.white;
}

/* ---------- 背景（夜空、月亮、星星、山丘） ---------- */
export function drawBackground(g: Graphics, w: number, h: number) {
  g.clear();
  vGradient(g, 0, 0, w, h, [[0, col('#2a1b5e')], [0.38, col('#1c2a63')], [0.72, col('#134a58')], [1, col('#0b2a35')]], 90);
  glow(g, -w / 2 + w * 0.22, h / 2 - h * 0.08, Math.max(w, h) * 0.5, col('#ffecaa'), 0.22, 24);
  // 月亮
  const mx = -w / 2 + Math.min(w, h * 1.8) * 0.07 + 60, my = h / 2 - h * 0.06 - 60;
  glow(g, mx, my, 150, col('#ffe9a0'), 0.35, 16);
  circle(g, mx, my, 60, col('#f2c35a'));
  circle(g, mx - 6, my + 6, 50, col('#ffe9a0'));
  circle(g, mx - 14, my + 12, 30, col('#fffbe6', 0.85));
  // 星星（固定種子，每次畫面一致）
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 46; i++) {
    const x = -w / 2 + rnd() * w, y = h / 2 - rnd() * h * 0.45;
    circle(g, x, y, rnd() < 0.3 ? 1.6 : 1, col('#ffffff', 0.4 + rnd() * 0.5));
  }
  // 山丘
  ellipse(g, -w * 0.3, -h / 2 - h * 0.05, w * 0.6, h * 0.3, col('#0a1d2a'));
  ellipse(g, w * 0.35, -h / 2 - h * 0.08, w * 0.6, h * 0.29, col('#0c2433'));
}

/* ---------- 九尾狐（viewBox 220×280） ---------- */
export function drawFox(g: Graphics, scale: number) {
  const k = scale, p = (x: number, y: number): [number, number] => [(x - 110) * k, (140 - y) * k];
  g.clear();
  glow(g, 0, -10 * k, 130 * k, col('#ffaa50'), 0.4, 14);
  const fox = col('#f0973f'), cream = col('#fff0da'), dark = col('#3a1c0a');
  // 九條尾巴（尾尖偏白）
  const [px, py] = p(110, 232);
  for (let i = 0; i < 9; i++) {
    const a = -72 + i * 18;
    rotEllipse(g, ...p(110, 132), 15 * k, 86 * k, a, px, py, col('#f39a45'), cream, 1.5 * k);
    rotEllipse(g, ...p(110, 74), 9 * k, 26 * k, a, px, py, col('#fff6e8', 0.85));
  }
  ellipse(g, ...p(110, 232), 42 * k, 44 * k, fox);
  ellipse(g, ...p(110, 244), 24 * k, 30 * k, cream);
  poly(g, [p(76, 150), p(70, 104), p(104, 136)], fox);
  poly(g, [p(144, 150), p(150, 104), p(116, 136)], fox);
  poly(g, [p(80, 142), p(77, 116), p(98, 136)], col('#ffb6a0'));
  poly(g, [p(140, 142), p(143, 116), p(122, 136)], col('#ffb6a0'));
  circle(g, ...p(110, 170), 38 * k, fox);
  circle(g, ...p(102, 162), 26 * k, col('#ffc46b', 0.6));
  // 口鼻
  g.moveTo(...p(110, 182));
  g.bezierCurveTo(...p(84, 176), ...p(74, 190), ...p(80, 200));
  g.bezierCurveTo(...p(92, 214), ...p(128, 214), ...p(140, 200));
  g.bezierCurveTo(...p(146, 190), ...p(136, 176), ...p(110, 182));
  g.close(); paint(g, cream);
  // 眼睛（瞇眼）
  g.lineWidth = 3.5 * k; g.strokeColor = dark; g.lineCap = Graphics.LineCap.ROUND;
  g.moveTo(...p(92, 164)); g.quadraticCurveTo(...p(100, 156), ...p(108, 164)); g.stroke();
  g.moveTo(...p(112, 164)); g.quadraticCurveTo(...p(120, 156), ...p(128, 164)); g.stroke();
  ellipse(g, ...p(110, 184), 6 * k, 4.5 * k, dark);
  poly(g, [p(110, 128), p(118, 140), p(110, 152), p(102, 140)], col('#7ee8d0'), col('#e6fff8'), 2 * k);
}

export { Color };
