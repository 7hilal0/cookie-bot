// رسم صور كوكي بستايل آيفون الداكن (التوب، الرصيد، رأس لوحة الألعاب).
// الملف ما يستورد شي: يرسم على أي ctx من نوع Canvas 2D، فنقدر نجربه في المتصفح أيضاً.

export const C = {
  bg: '#090b10',
  card: '#141821',
  fill: '#1d222d',
  track: '#2b3240',
  line: '#2a3140',
  text: '#f2f5fa',
  sub: '#8c96a8',
  blue: '#0a84ff',
  amber: '#e8b24a', // ذهبي المركز الأول فقط
  amberT: '#e9b861',
  silver: '#c9ced6',
  bronze: '#c98a55',
  green: '#30d158',
};

let FONT = 'sans-serif';
export const setFont = (family) => { FONT = family; };
const F = (px, w = 'bold') => `${w} ${px}px ${FONT}`;
const fmt = (n) => Number(n || 0).toLocaleString('en');

// قص النص لين يدخل في العرض المحدد
function fit(x, text, max) {
  const s = String(text ?? '');
  if (x.measureText(s).width <= max) return s;
  let t = s;
  while (t.length > 1 && x.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}

// نص عربي: يمين أو يسار أو وسط
function txt(x, s, px, y, { align = 'right', size = 20, weight = 'bold', color = C.text, max } = {}) {
  x.font = F(size, weight);
  x.fillStyle = color;
  x.direction = 'rtl';
  x.textAlign = align;
  x.fillText(max ? fit(x, s, max) : String(s), px, y);
  x.direction = 'ltr';
}

// أرقام وكلمات لاتينية (يسار لليمين)
function num(x, s, px, y, { align = 'left', size = 20, weight = 'bold', color = C.text } = {}) {
  x.font = F(size, weight);
  x.fillStyle = color;
  x.direction = 'ltr';
  x.textAlign = align;
  x.fillText(String(s), px, y);
  return x.measureText(String(s)).width;
}

function rrect(x, px, py, w, h, r, color) {
  x.fillStyle = color;
  x.beginPath();
  x.roundRect(px, py, w, h, r);
  x.fill();
}

function glow(x, cx, cy, r, alpha = 0.18) {
  const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
  g.addColorStop(0, `rgba(10,132,255,${alpha})`);
  g.addColorStop(1, 'rgba(10,132,255,0)');
  x.fillStyle = g;
  x.fillRect(cx - r, cy - r, r * 2, r * 2);
}

// صورة دائرية مع حلقة ملونة (لو ما فيه صورة: دائرة رمادية)
function avatar(x, img, cx, cy, r, ring, ringW = 4) {
  if (ring) {
    x.fillStyle = ring;
    x.beginPath(); x.arc(cx, cy, r + ringW + 3, 0, Math.PI * 2); x.fill();
    x.fillStyle = C.card;
    x.beginPath(); x.arc(cx, cy, r + 3, 0, Math.PI * 2); x.fill();
  }
  x.save();
  x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.closePath(); x.clip();
  if (img) x.drawImage(img, cx - r, cy - r, r * 2, r * 2);
  else { x.fillStyle = C.track; x.fillRect(cx - r, cy - r, r * 2, r * 2); }
  x.restore();
}

function logo(x, img, px, py, size) {
  if (img) x.drawImage(img, px, py, size, size);
}

// ===================== التوب =====================
// rows: [{name, value}] حتى 10، imgs: صور الأفاتار بنفس الترتيب
export function topSize(rows) {
  const rest = Math.max(0, rows.length - 3);
  return { W: 1200, H: rest ? 452 + rest * 42 + 40 : rows.length ? 430 : 360 };
}

export function drawTop(x, { title, subtitle, unit, rows }, imgs, logoImg) {
  const { W, H } = topSize(rows);
  x.fillStyle = C.bg; x.fillRect(0, 0, W, H);
  glow(x, W / 2, 150, 560, 0.16);

  logo(x, logoImg, W / 2 - 32, 22, 64);
  txt(x, title, W / 2, 136, { align: 'center', size: 50 });
  if (subtitle) txt(x, subtitle, W / 2, 170, { align: 'center', size: 20, weight: 'normal', color: C.sub });

  if (!rows.length) {
    txt(x, 'ما أحد هنا بعد!', W / 2, 270, { align: 'center', size: 28, color: C.sub });
    return;
  }

  // المنصة: الأول بالوسط، الثاني يمين، الثالث يسار
  const pod = [
    { i: 0, cx: 600, cy: 270, r: 60, ring: C.amber },
    { i: 1, cx: 930, cy: 282, r: 48, ring: C.silver },
    { i: 2, cx: 270, cy: 282, r: 48, ring: C.bronze },
  ];
  for (const p of pod) {
    const row = rows[p.i];
    if (!row) continue;
    avatar(x, imgs[p.i], p.cx, p.cy, p.r, p.ring);
    // شارة الرقم تحت الصورة
    const by = p.cy + p.r + 4;
    x.fillStyle = p.ring; x.beginPath(); x.arc(p.cx, by, 15, 0, Math.PI * 2); x.fill();
    num(x, p.i + 1, p.cx, by + 6, { align: 'center', size: 17, color: '#1a1206' });
    txt(x, row.name, p.cx, by + 50, { align: 'center', size: 22, max: 240 });
    num(x, `${fmt(row.value)} ${unit}`, p.cx, by + 78, { align: 'center', size: 19, weight: 'normal', color: C.amberT });
  }

  // القائمة من 4 لين 10
  const rest = rows.slice(3);
  if (!rest.length) return;
  const top = 452, rowH = 42;
  rrect(x, 120, top, 960, rest.length * rowH + 24, 26, 'rgba(255,255,255,0.055)');
  rest.forEach((row, k) => {
    const y = top + 12 + k * rowH, mid = y + rowH / 2;
    if (k) { x.fillStyle = C.line; x.fillRect(150, y, 900, 1); }
    num(x, k + 4, 1040, mid + 7, { align: 'center', size: 20, color: C.sub });
    avatar(x, imgs[k + 3], 990, mid, 14, null);
    txt(x, row.name, 960, mid + 7, { align: 'right', size: 20, weight: 'normal', max: 430 });
    num(x, `${fmt(row.value)} ${unit}`, 150, mid + 7, { size: 20, weight: 'normal', color: C.amberT });
  });
}

// ===================== بطاقة الرصيد =====================
export const BALANCE_SIZE = { W: 1200, H: 530 };

export function drawBalance(x, { name, since, coins, wins, rank, winRank, items = [] }, av, logoImg) {
  const { W, H } = BALANCE_SIZE;
  x.fillStyle = C.bg; x.fillRect(0, 0, W, H);
  glow(x, 80, 40, 520, 0.14);
  rrect(x, 36, 36, W - 72, H - 72, 36, C.card);

  // الصورة والاسم (يمين)
  avatar(x, av, 1052, 136, 56, C.blue);
  txt(x, name, 964, 132, { size: 40, max: 400 });
  if (since) txt(x, since, 964, 170, { size: 20, weight: 'normal', color: C.sub });

  // الرصيد (يسار)
  txt(x, 'الرصيد', 84, 102, { align: 'left', size: 18, weight: 'normal', color: C.sub });
  logo(x, logoImg, 78, 118, 62);
  const w = num(x, fmt(coins), 152, 176, { size: 64 });
  num(x, 'Cs', 152 + w + 14, 176, { size: 40, color: C.amberT });

  // ثلاث مربعات (من اليمين)
  const tiles = [
    { left: 782, label: 'ترتيب الأغنياء', value: `#${rank}` },
    { left: 433, label: 'الانتصارات', value: fmt(wins) },
    { left: 84, label: 'ترتيب أكثر فوز في الألعاب', value: `#${winRank}` },
  ];
  for (const t of tiles) {
    rrect(x, t.left, 230, 334, 164, 26, C.fill);
    // يصغّر الخط لين يدخل العنوان كامل (بدل ما ينقص)
    let ls = 24;
    x.font = F(ls, 'normal');
    while (ls > 16 && x.measureText(t.label).width > 300) x.font = F(--ls, 'normal');
    txt(x, t.label, t.left + 167, 282, { align: 'center', size: ls, weight: 'normal', color: C.sub, max: 300 });
    num(x, t.value, t.left + 167, 362, { align: 'center', size: 58 });
  }

  // المشتريات
  const list = items.length ? items.join('، ') : 'لا شيء بعد';
  txt(x, `المشتريات: ${list}`, 1116, 450, { size: 18, weight: 'normal', color: C.sub, max: 1030 });
}

// ===================== رأس لوحة الألعاب =====================
export const BANNER_SIZE = { W: 1200, H: 360 };

// tiles: [{label, value}] من اليمين لليسار (حتى 3)
export function drawBanner(x, { name, subtitle, tiles = [] }, av, logoImg) {
  const { W, H } = BANNER_SIZE;
  x.fillStyle = C.bg; x.fillRect(0, 0, W, H);
  glow(x, W - 120, 0, 620, 0.16);

  avatar(x, av, 1100, 112, 50, C.blue);
  txt(x, name, 1018, 112, { size: 44, max: 720 });
  if (subtitle) txt(x, subtitle, 1018, 152, { size: 22, weight: 'normal', color: C.sub, max: 720 });
  logo(x, logoImg, 64, 44, 110);

  const lefts = [782, 433, 84];
  tiles.slice(0, 3).forEach((t, k) => {
    const left = lefts[k];
    rrect(x, left, 214, 334, 104, 22, C.fill);
    txt(x, t.label, left + 167, 250, { align: 'center', size: 17, weight: 'normal', color: C.sub });
    num(x, t.value, left + 167, 296, { align: 'center', size: 32, color: t.accent ? C.amberT : C.text });
  });
}

// ===================== لوحة ألوان الأسماء =====================
// colors: [{hex:'F7C5C2', name:'وردي فاتح'}] — 5 في كل صف، من اليمين لليسار
export function colorsSize(n) {
  return { W: 1200, H: 200 + Math.ceil(n / 5) * 172 + 24 };
}

export function drawColors(x, { title, subtitle, colors }, logoImg) {
  const { W, H } = colorsSize(colors.length);
  x.fillStyle = C.bg; x.fillRect(0, 0, W, H);
  glow(x, W / 2, 60, 620, 0.16);
  logo(x, logoImg, W / 2 - 30, 20, 60);
  txt(x, title, W / 2, 128, { align: 'center', size: 46 });
  if (subtitle) txt(x, subtitle, W / 2, 164, { align: 'center', size: 20, weight: 'normal', color: C.sub });

  const cw = 212, gap = 16, left0 = (W - (5 * cw + 4 * gap)) / 2;
  colors.forEach((c, k) => {
    const col = k % 5, row = Math.floor(k / 5);
    const px = W - left0 - cw - col * (cw + gap); // أول لون فوق يمين
    const py = 200 + row * 172;
    const hex = '#' + c.hex;
    rrect(x, px, py, cw, 112, 24, hex);
    // حد خفيف عشان الأسود والكحلي يبانون على الخلفية الغامقة
    x.strokeStyle = 'rgba(255,255,255,0.14)'; x.lineWidth = 2;
    x.beginPath(); x.roundRect(px + 1, py + 1, cw - 2, 110, 23); x.stroke();
    // رقم اللون داخل المربع بلون يبان عليه
    const r = parseInt(c.hex.slice(0, 2), 16), g = parseInt(c.hex.slice(2, 4), 16), b = parseInt(c.hex.slice(4, 6), 16);
    const light = 0.299 * r + 0.587 * g + 0.114 * b > 150;
    num(x, k + 1, px + cw - 18, py + 38, { align: 'right', size: 26, color: light ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.85)' });
    num(x, hex, px + 16, py + 98, { size: 15, weight: 'normal', color: light ? 'rgba(0,0,0,0.45)' : 'rgba(255,255,255,0.6)' });
    txt(x, c.name, px + cw / 2, py + 148, { align: 'center', size: 21, max: cw - 10 });
  });
}
