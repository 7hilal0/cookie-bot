// ===== فوكه 🍒: ماكينة حظ 3×3 (منطق اللعبة فقط، بدون ديسكورد) =====
// 3 بكرات × 3 صفوف = 9 خانات. خمس خطوط فوز: 3 صفوف + قطرين.
// الرهان واحد للّفة كلها، وكل خط فائز يدفع (الرهان × مضاعف الفاكهة).
import crypto from 'node:crypto';

export const SYMBOLS = [
  { s: '🍒', w: 30, x: 2 },
  { s: '🍋', w: 24, x: 3 },
  { s: '🍊', w: 18, x: 5 },
  { s: '🍇', w: 12, x: 8 },
  { s: '🍉', w: 8, x: 14 },
  { s: '⭐', w: 5, x: 40 },
  { s: '💎', w: 3, x: 100 },
];
export const PAIR = { s: '🍒', x: 0.6 }; // كرزتين في أول خانتين من الخط (والثالثة غير كرز)
export const MIN_BET = 10, MAX_BET = 1_000_000;

// [صف، بكرة] لكل خط
export const LINES = [
  { name: 'الصف العلوي', c: [[0, 0], [0, 1], [0, 2]] },
  { name: 'الصف الأوسط', c: [[1, 0], [1, 1], [1, 2]] },
  { name: 'الصف السفلي', c: [[2, 0], [2, 1], [2, 2]] },
  { name: 'القطر ↘', c: [[0, 0], [1, 1], [2, 2]] },
  { name: 'القطر ↗', c: [[2, 0], [1, 1], [0, 2]] },
];

const TOTAL = SYMBOLS.reduce((a, b) => a + b.w, 0);
export function randSymbol() {
  let r = crypto.randomInt(TOTAL);
  for (const y of SYMBOLS) { r -= y.w; if (r < 0) return y.s; }
  return SYMBOLS[0].s;
}
export const spinGrid = () => Array.from({ length: 3 }, () => Array.from({ length: 3 }, randSymbol));

export function evaluate(grid, bet) {
  const wins = [];
  LINES.forEach((ln, idx) => {
    const [a, b, c] = ln.c.map(([r, k]) => grid[r][k]);
    let x = 0, sym = a, kind = '';
    if (a === b && b === c) { x = SYMBOLS.find((y) => y.s === a).x; kind = 'three'; }
    else if (a === PAIR.s && b === PAIR.s) { x = PAIR.x; kind = 'pair'; }
    if (x) wins.push({ line: idx, name: ln.name, sym, x, kind, pay: Math.floor(bet * x) });
  });
  return { wins, payout: wins.reduce((t, w) => t + w.pay, 0) };
}

export const spin = (bet) => { const grid = spinGrid(); return { grid, ...evaluate(grid, bet) }; };
