import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import { drawTop, topSize, drawBalance, BALANCE_SIZE, drawBanner, BANNER_SIZE, drawColors, colorsSize, setFont } from './cards.js';

const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), '../assets');
GlobalFonts.registerFromPath(path.join(ASSETS, 'font.ttf'), 'CookieFont');
setFont('CookieFont');

// شعار الكوكي (يتحمّل مرة وحدة)
let logoP = null;
const cookieLogo = () => (logoP ??= loadImage(path.join(ASSETS, 'cookie-logo.png')).catch(() => null));

async function avatar(url) {
  if (!url) return null;
  try {
    const r = await fetch(url);
    return await loadImage(Buffer.from(await r.arrayBuffer()));
  } catch {
    return null;
  }
}

// rows: [{name, avatarUrl, value}] (حتى 10) — يرجع PNG buffer
export async function renderTop({ title, subtitle, unit, rows }) {
  const { W, H } = topSize(rows);
  const c = createCanvas(W, H);
  const [imgs, logo] = await Promise.all([Promise.all(rows.map((r) => avatar(r.avatarUrl))), cookieLogo()]);
  drawTop(c.getContext('2d'), { title, subtitle, unit, rows }, imgs, logo);
  return c.toBuffer('image/png');
}

// بطاقة الرصيد
export async function renderBalance({ name, since, avatarUrl, coins, wins, rank, winRank, items }) {
  const c = createCanvas(BALANCE_SIZE.W, BALANCE_SIZE.H);
  const [av, logo] = await Promise.all([avatar(avatarUrl), cookieLogo()]);
  drawBalance(c.getContext('2d'), { name, since, coins, wins, rank, winRank, items }, av, logo);
  return c.toBuffer('image/png');
}

// رأس لوحة الألعاب
export async function renderGamesBanner({ name, subtitle, avatarUrl, tiles }) {
  const c = createCanvas(BANNER_SIZE.W, BANNER_SIZE.H);
  const [av, logo] = await Promise.all([avatar(avatarUrl), cookieLogo()]);
  drawBanner(c.getContext('2d'), { name, subtitle, tiles }, av, logo);
  return c.toBuffer('image/png');
}

// لوحة ألوان الأسماء
export async function renderColorsPanel({ title, subtitle, colors }) {
  const { W, H } = colorsSize(colors.length);
  const c = createCanvas(W, H);
  drawColors(c.getContext('2d'), { title, subtitle, colors }, await cookieLogo());
  return c.toBuffer('image/png');
}
