import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';

GlobalFonts.registerFromPath(path.join(path.dirname(fileURLToPath(import.meta.url)), '../assets/font.ttf'), 'CookieFont');
const F = (px) => `bold ${px}px CookieFont`;

async function avatar(url) {
  try {
    const r = await fetch(url);
    return await loadImage(Buffer.from(await r.arrayBuffer()));
  } catch {
    return null;
  }
}

function circle(x, img, cx, cy, r, ring) {
  x.save();
  x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.closePath(); x.clip();
  if (img) x.drawImage(img, cx - r, cy - r, r * 2, r * 2);
  else { x.fillStyle = '#4b5060'; x.fillRect(cx - r, cy - r, r * 2, r * 2); }
  x.restore();
  x.lineWidth = 6; x.strokeStyle = ring; x.beginPath(); x.arc(cx, cy, r + 3, 0, Math.PI * 2); x.stroke();
}

const fit = (x, text, max) => {
  let t = String(text);
  while (t.length > 1 && x.measureText(t).width > max) t = t.slice(0, -1);
  return t === String(text) ? t : t + '…';
};

// rows: [{name, avatarUrl, value}] (حتى 10) — يرجع PNG buffer
export async function renderTop({ title, unit, accent, rows }) {
  const W = 900, rest = rows.slice(3);
  const H = 515 + rest.length * 52 + (rest.length ? 20 : 0);
  const c = createCanvas(W, H);
  const x = c.getContext('2d');
  const bg = x.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#23263a'); bg.addColorStop(1, '#14151f');
  x.fillStyle = bg; x.fillRect(0, 0, W, H);
  x.textAlign = 'center'; x.fillStyle = accent; x.font = F(38);
  x.fillText(title, W / 2, 56);

  const imgs = await Promise.all(rows.map((r) => avatar(r.avatarUrl)));
  // ترتيب المنصة: 2 - 1 - 3
  const slots = [
    { i: 1, cx: 190, r: 62, base: 455, h: 90, color: '#c0c7d1', label: '2' },
    { i: 0, cx: 450, r: 78, base: 455, h: 150, color: '#ffd24a', label: '1' },
    { i: 2, cx: 710, r: 56, base: 455, h: 60, color: '#d08a4a', label: '3' },
  ];
  for (const s of slots) {
    x.fillStyle = s.color; x.globalAlpha = 0.9;
    x.fillRect(s.cx - 95, s.base - s.h, 190, s.h);
    x.globalAlpha = 1;
    x.fillStyle = '#1b1c28'; x.font = F(44); x.textAlign = 'center';
    x.fillText(s.label, s.cx, s.base - s.h / 2 + 15);
    const row = rows[s.i];
    if (!row) continue;
    const ay = s.base - s.h - s.r - 62;
    circle(x, imgs[s.i], s.cx, ay, s.r, s.color);
    x.fillStyle = '#ffffff'; x.font = F(24);
    x.fillText(fit(x, row.name, 190), s.cx, ay + s.r + 30);
    x.fillStyle = s.color; x.font = F(22);
    x.fillText(`${row.value.toLocaleString('en')} ${unit}`, s.cx, ay + s.r + 56);
  }
  rest.forEach((row, k) => {
    const y = 485 + k * 52, idx = k + 4, ai = imgs[k + 3];
    x.fillStyle = 'rgba(255,255,255,0.07)';
    x.beginPath(); x.roundRect(60, y, W - 120, 44, 12); x.fill();
    x.textAlign = 'left'; x.fillStyle = accent; x.font = F(24);
    x.fillText(String(idx), 80, y + 31);
    circle(x, ai, 150, y + 22, 17, 'rgba(255,255,255,0.25)');
    x.fillStyle = '#fff'; x.font = F(22);
    x.fillText(fit(x, row.name, 400), 185, y + 30);
    x.textAlign = 'right'; x.fillStyle = accent;
    x.fillText(`${row.value.toLocaleString('en')} ${unit}`, W - 80, y + 30);
  });
  if (!rows.length) {
    x.textAlign = 'center'; x.fillStyle = '#aab'; x.font = F(28);
    x.fillText('ما أحد هنا بعد!', W / 2, 220);
  }
  return c.toBuffer('image/png');
}
