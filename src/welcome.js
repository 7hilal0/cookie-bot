import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AttachmentBuilder, EmbedBuilder } from 'discord.js';
import { searchGif } from './gif.js';
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import { isBotAdmin } from './perms.js';
import { buildPalette, makeMapper, encodeGif } from './gif-encoder.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
GlobalFonts.registerFromPath(path.join(dir, '../assets/font.ttf'), 'CookieFont');
const F = (px) => `bold ${px}px CookieFont`;

let bgPromise, starPromise;
const background = () => (bgPromise ??= loadImage(path.join(dir, '../assets/welcome-bg.jpg')).catch(() => null));
// شيت النجمة: 30 إطار (6 أعمدة × 5 صفوف) كل خلية 156×260
const SHEET = { cols: 6, frames: 30, cw: 156, ch: 260 };
const starSheet = () => (starPromise ??= loadImage(path.join(dir, '../assets/star-sheet.png')).catch(() => null));

async function avatar(url) {
  try {
    const r = await fetch(url);
    return await loadImage(Buffer.from(await r.arrayBuffer()));
  } catch {
    return null;
  }
}

const fit = (x, text, max) => {
  let t = String(text);
  while (t.length > 1 && x.measureText(t).width > max) t = t.slice(0, -1);
  return t === String(text) ? t : t + '…';
};

const W = 1000, H = 450;
const CX = W / 2, CY = 160, R = 80;
const STAR_L = CX - 250, STAR_R = CX + 250; // مركز النجمتين على الجانبين
const STAR_Y = CY - SHEET.ch / 2;
// المنطقة اللي تتغير بين الإطارات (النجمتين وما بينهما)
const RX = STAR_L - SHEET.cw / 2, RY = STAR_Y, RW = STAR_R - STAR_L + SHEET.cw, RH = SHEET.ch;
const yieldLoop = () => new Promise((r) => setImmediate(r));

// الجزء الثابت من البطاقة (بدون النجوم)
async function renderBase({ name, avatarUrl, guildName, count }) {
  const c = createCanvas(W, H);
  const x = c.getContext('2d');
  x.beginPath(); x.roundRect(0, 0, W, H, 28); x.clip();

  const [bg, av] = await Promise.all([background(), avatar(avatarUrl)]);
  if (bg) {
    const s = Math.max(W / bg.width, H / bg.height);
    const w = bg.width * s, h = bg.height * s;
    x.drawImage(bg, (W - w) / 2, -h * 0.395, w, h); // السماء فوق والغيوم تحت
  } else {
    x.fillStyle = '#1d2a22'; x.fillRect(0, 0, W, H);
  }
  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(4,10,40,0.10)'); g.addColorStop(1, 'rgba(4,10,40,0.58)');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  x.fillStyle = '#3b82f6'; x.fillRect(0, 0, W, 8);

  x.save();
  x.beginPath(); x.arc(CX, CY, R, 0, Math.PI * 2); x.closePath(); x.clip();
  if (av) x.drawImage(av, CX - R, CY - R, R * 2, R * 2);
  else { x.fillStyle = '#4b5060'; x.fillRect(CX - R, CY - R, R * 2, R * 2); }
  x.restore();
  x.lineWidth = 7; x.strokeStyle = '#3b82f6';
  x.beginPath(); x.arc(CX, CY, R + 4, 0, Math.PI * 2); x.stroke();

  x.direction = 'rtl'; x.textAlign = 'center';
  x.fillStyle = '#ffffff'; x.font = F(46);
  x.fillText(`أهلاً بك يا ${fit(x, name, 560)}`, CX, 335);
  x.fillStyle = '#7ab8ff'; x.font = F(30);
  x.fillText(`في ${fit(x, guildName, 600)} 🍪`, CX, 385);
  x.fillStyle = '#d5dbe3'; x.font = F(24);
  x.fillText(`أنت العضو رقم ${count}`, CX, 428);
  x.direction = 'ltr';
  return c;
}

// بطاقة الترحيب كـ GIF متحرك: نجمتان تدوران على جانبي صورة العضو
export async function renderWelcome(info) {
  const [base, sheet] = await Promise.all([renderBase(info), starSheet()]);
  const wk = createCanvas(W, H);
  const x = wk.getContext('2d');
  x.drawImage(base, 0, 0);
  const { cols, frames: N, cw, ch } = SHEET;

  // نرسم كل الإطارات ونحتفظ بالبكسلات
  const raw = [];
  for (let f = 0; f < N; f++) {
    x.drawImage(base, RX, RY, RW, RH, RX, RY, RW, RH);
    if (sheet) {
      const src = (k) => [(k % cols) * cw, Math.floor(k / cols) * ch, cw, ch];
      x.drawImage(sheet, ...src(f), STAR_L - cw / 2, STAR_Y, cw, ch);
      x.save();
      x.translate(STAR_R, 0); x.scale(-1, 1); // اليمين مقلوب وبطور مختلف
      x.drawImage(sheet, ...src((f + N / 2) % N), -cw / 2, STAR_Y, cw, ch);
      x.restore();
    }
    raw.push(f === 0 ? x.getImageData(0, 0, W, H).data : x.getImageData(RX, RY, RW, RH).data);
    if (f % 6 === 5) await yieldLoop();
  }

  return buildGif(raw);
}

// raw[0]: كامل W×H، والباقي: المنطقة المتغيّرة RGBA فقط → GIF
export async function buildGif(raw) {
  const N = raw.length;
  // لوحة الألوان من الجزء الثابت + عينات من النجوم
  const samples = [];
  const take = (data, step) => {
    for (let i = 0; i < data.length; i += 4 * step) if (data[i + 3] >= 128) samples.push(data[i], data[i + 1], data[i + 2]);
  };
  take(raw[0], 9);
  for (let f = 1; f < N; f += 4) take(raw[f], 5);
  const palette = buildPalette(Uint8Array.from(samples), 255);
  const TR = 255; // لون شفاف
  const full = new Uint8Array(768); full.set(palette);
  const map = makeMapper(palette);

  const state = new Uint8Array(W * H);
  const frames = [];
  // الإطار الأول كامل
  {
    const d = raw[0], idx = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) idx[i] = d[i * 4 + 3] < 128 ? TR : map(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
    state.set(idx);
    frames.push({ x: 0, y: 0, w: W, h: H, idx, delay: 6, transparent: TR });
  }
  // الباقي: فقط البكسلات اللي تغيّرت (البقية شفافة)
  for (let f = 1; f < N; f++) {
    const d = raw[f], diff = new Uint8Array(RW * RH).fill(TR);
    let x0 = RW, y0 = RH, x1 = -1, y1 = -1;
    for (let yy = 0; yy < RH; yy++) {
      for (let xx = 0; xx < RW; xx++) {
        const p = yy * RW + xx, si = (RY + yy) * W + RX + xx;
        const v = d[p * 4 + 3] < 128 ? TR : map(d[p * 4], d[p * 4 + 1], d[p * 4 + 2]);
        if (v !== state[si]) {
          state[si] = v; diff[p] = v;
          if (xx < x0) x0 = xx; if (xx > x1) x1 = xx;
          if (yy < y0) y0 = yy; if (yy > y1) y1 = yy;
        }
      }
    }
    if (x1 < 0) { frames.push({ x: RX, y: RY, w: 1, h: 1, idx: new Uint8Array([TR]), delay: 6, transparent: TR }); continue; }
    const w = x1 - x0 + 1, h = y1 - y0 + 1, idx = new Uint8Array(w * h);
    for (let yy = 0; yy < h; yy++) idx.set(diff.subarray((y0 + yy) * RW + x0, (y0 + yy) * RW + x0 + w), yy * w);
    frames.push({ x: RX + x0, y: RY + y0, w, h, idx, delay: 6, transparent: TR });
    if (f % 6 === 0) await yieldLoop();
  }
  return encodeGif({ width: W, height: H, palette: full, frames });
}

// روم الترحيب: روم محدد (شات ترحيب). لو ما انلقى نرجع لـ WELCOME_CHANNEL_ID ثم لأي روم اسمه فيه «ترحيب». ما ينرسل أبداً في الشات العام.
const WELCOME_CHANNEL_ID = '1251481072336633907'; // شات ترحيب
const GENERAL_CHAT_ID = '1251478698901901382'; // الشات العام: ممنوع الترحيب فيه
export function welcomeChannel(guild) {
  const ok = (ch) => ch && ch.id !== GENERAL_CHAT_ID && ch.isTextBased?.();
  const fixed = guild.channels.cache.get(WELCOME_CHANNEL_ID);
  if (ok(fixed)) return fixed;
  const env = process.env.WELCOME_CHANNEL_ID && guild.channels.cache.get(process.env.WELCOME_CHANNEL_ID);
  if (ok(env)) return env;
  return guild.channels.cache.find((ch) => ok(ch) && !ch.isThread() && ch.name.includes('ترحيب')) ?? null;
}

async function sendWelcome(member, channel) {
  const png = await renderWelcome({
    name: member.displayName,
    avatarUrl: member.displayAvatarURL({ extension: 'png', size: 256 }),
    guildName: member.guild.name,
    count: member.guild.memberCount,
  });
  return channel.send({
    content: `<@${member.id}> أهلاً وسهلاً في **${member.guild.name}** 🍪👋`,
    files: [new AttachmentBuilder(png, { name: 'welcome.gif' })],
    allowedMentions: { users: [member.id] },
  });
}

// ===== ترحيب جماعي كل 30 دقيقة: GIF + رسالة قصيرة + منشن لكل اللي دخلوا =====
const BATCH_MS = 30 * 60_000;
const pending = new Map(); // guildId -> Set(memberId)
const BATCH_LINES = [
  'أهلاً وسهلاً بالأعضاء الجدد! نورتوا السيرفر 🍪🤍',
  'يا هلا بالجدد! حياكم الله بيننا، وإذا تحتاجون شي منشنوا كوكي 🍪',
  'نورتونا يا جماعة! السيرفر صار أحلى فيكم ✨🍪',
  'مرحبا بالعيلة الجديدة! اقعدوا وارتاحوا وجربوا /العاب 🎮🍪',
];
const GIF_QUERIES = ['anime welcome', 'anime wave hello', 'welcome party anime', 'anime happy greeting'];
const rnd = (a) => a[Math.floor(Math.random() * a.length)];

async function flushBatch(client) {
  for (const [gid, ids] of pending) {
    pending.delete(gid);
    try {
      const guild = client.guilds.cache.get(gid);
      if (!guild) continue;
      // اللي لسا في السيرفر بس (لو أحد دخل وطلع ما نمنشنه)
      const here = [...ids].filter((id) => guild.members.cache.has(id));
      if (!here.length) continue;
      const ch = welcomeChannel(guild); // نفس روم الترحيب
      if (!ch) { console.warn('[welcome] ما لقيت روم للترحيب الجماعي'); continue; }
      const gif = await searchGif(rnd(GIF_QUERIES));
      // ديسكورد يحب الرسائل القصيرة: 25 منشن بالرسالة
      for (let k = 0; k < here.length; k += 25) {
        const part = here.slice(k, k + 25);
        await ch.send({
          content: `${k === 0 ? rnd(BATCH_LINES) + '\n' : ''}${part.map((id) => `<@${id}>`).join(' ')}`,
          embeds: k === 0 && gif ? [new EmbedBuilder().setColor(0x3b82f6).setImage(gif)] : [],
          allowedMentions: { users: part },
        });
      }
      console.log(`[welcome] ترحيب جماعي بـ ${here.length} عضو في ${guild.name}`);
    } catch (err) {
      console.error('[welcome] فشل الترحيب الجماعي:', err);
    }
  }
}

export function startBatchWelcome(client) {
  const t = setInterval(() => flushBatch(client).catch(() => {}), BATCH_MS);
  t.unref?.();
}

// عضو جديد
export async function handleMemberAdd(member) {
  if (member.user.bot) return;
  if (!pending.has(member.guild.id)) pending.set(member.guild.id, new Set());
  pending.get(member.guild.id).add(member.id); // ينضاف للترحيب الجماعي الجاي
  try {
    const ch = welcomeChannel(member.guild);
    if (!ch) return console.warn('[welcome] ما لقيت روم الترحيب');
    await sendWelcome(member, ch);
  } catch (err) {
    console.error('[welcome] فشل الترحيب:', err);
  }
}

// أمر تجربة للإدارة: يرسل بطاقة ترحيب لك في روم الترحيب
export async function handleWelcomeInteraction(i) {
  if (!i.isChatInputCommand() || i.commandName !== 'تجربة_ترحيب') return false;
  if (!isBotAdmin(i)) {
    await i.reply({ content: 'هذا الأمر للإدارة بس 😄', ephemeral: true });
    return true;
  }
  await i.deferReply({ ephemeral: true });
  try {
    const ch = welcomeChannel(i.guild);
    if (!ch) {
      await i.editReply('ما لقيت روم الترحيب 😅 (اسمه لازم يحتوي "ترحيب" أو حط WELCOME_CHANNEL_ID)');
      return true;
    }
    const member = i.member?.displayAvatarURL ? i.member : await i.guild.members.fetch(i.user.id);
    await sendWelcome(member, ch);
    await i.editReply(`أرسلت تجربة الترحيب في <#${ch.id}> ✅`);
  } catch (err) {
    console.error(err);
    await i.editReply('فشل الإرسال، تأكد إن البوت يقدر يكتب ويرفع صور في روم الترحيب.');
  }
  return true;
}
