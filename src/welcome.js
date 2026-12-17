import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AttachmentBuilder } from 'discord.js';
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import { isBotAdmin } from './perms.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
GlobalFonts.registerFromPath(path.join(dir, '../assets/font.ttf'), 'CookieFont');
const F = (px) => `bold ${px}px CookieFont`;

let bgPromise, starPromise;
const starImg = () => (starPromise ??= loadImage(path.join(dir, '../assets/star.png')).catch(() => null));
const background = () => (bgPromise ??= loadImage(path.join(dir, '../assets/welcome-bg.jpg')).catch(() => null));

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

// بطاقة الترحيب: الصورة كخلفية + أفاتار العضو + اسمه ورقمه
export async function renderWelcome({ name, avatarUrl, guildName, count }) {
  const W = 1000, H = 470;
  const c = createCanvas(W, H);
  const x = c.getContext('2d');
  x.beginPath(); x.roundRect(0, 0, W, H, 28); x.clip();

  const [bg, av, star] = await Promise.all([background(), avatar(avatarUrl), starImg()]);
  if (bg) {
    // تغطية كاملة بدون تشوه (cover)
    const s = Math.max(W / bg.width, H / bg.height);
    const w = bg.width * s, h = bg.height * s;
    x.drawImage(bg, (W - w) / 2, (H - h) / 2, w, h);
  } else {
    x.fillStyle = '#1d2a22'; x.fillRect(0, 0, W, H);
  }
  // تعتيم متدرج عشان النص يبان
  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(10,15,12,0.25)'); g.addColorStop(1, 'rgba(10,15,12,0.8)');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  x.fillStyle = '#3b82f6'; x.fillRect(0, 0, W, 8);

  // الأفاتار
  const cx = W / 2, cy = 205, r = 80;
  x.save();
  x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.closePath(); x.clip();
  if (av) x.drawImage(av, cx - r, cy - r, r * 2, r * 2);
  else { x.fillStyle = '#4b5060'; x.fillRect(cx - r, cy - r, r * 2, r * 2); }
  x.restore();
  x.lineWidth = 7; x.strokeStyle = '#3b82f6';
  x.beginPath(); x.arc(cx, cy, r + 4, 0, Math.PI * 2); x.stroke();

  // النجمة فوق صورة العضو
  if (star) {
    const sh = 100, sw = star.width * (sh / star.height);
    x.drawImage(star, cx - sw / 2, 16, sw, sh);
  }

  x.direction = 'rtl'; x.textAlign = 'center';
  x.fillStyle = '#ffffff'; x.font = F(46);
  x.fillText(`أهلاً بك يا ${fit(x, name, 560)}`, cx, 335);
  x.fillStyle = '#7ab8ff'; x.font = F(30);
  x.fillText(`في ${fit(x, guildName, 600)} 🍪`, cx, 385);
  x.fillStyle = '#d5dbe3'; x.font = F(24);
  x.fillText(`أنت العضو رقم ${count}`, cx, 430);
  x.direction = 'ltr';
  return c.toBuffer('image/png');
}

// روم الترحيب: WELCOME_CHANNEL_ID إن وُجد، وإلا أي روم نصي اسمه فيه "ترحيب"
export function welcomeChannel(guild) {
  const id = process.env.WELCOME_CHANNEL_ID;
  if (id) return guild.channels.cache.get(id) ?? null;
  return guild.channels.cache.find((ch) => ch.isTextBased() && !ch.isThread() && ch.name.includes('ترحيب')) ?? null;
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
    files: [new AttachmentBuilder(png, { name: 'welcome.png' })],
    allowedMentions: { users: [member.id] },
  });
}

// عضو جديد
export async function handleMemberAdd(member) {
  if (member.user.bot) return;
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
