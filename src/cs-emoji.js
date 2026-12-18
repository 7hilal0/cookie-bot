import { createCanvas } from '@napi-rs/canvas';

// إيموجي العملة — الأولوية لإيموجي السيرفر emoji_55 (كيس الكوكيز) ثم Cs، وإلا إيموجي التطبيق
let appTag = null, appUrl = null;
let guildTag = null, guildUrl = null;
export const csEmoji = () => guildTag ?? appTag ?? '🍪';
export const csEmojiUrl = () => guildUrl ?? appUrl;

function drawIcon() {
  const c = createCanvas(128, 128);
  const x = c.getContext('2d');
  const g = x.createRadialGradient(50, 45, 8, 64, 64, 64);
  g.addColorStop(0, '#ffe27a'); g.addColorStop(1, '#e0a010');
  x.fillStyle = g; x.beginPath(); x.arc(64, 64, 60, 0, Math.PI * 2); x.fill();
  x.lineWidth = 6; x.strokeStyle = '#b87808'; x.stroke();
  x.fillStyle = '#7a4a00'; x.font = 'bold 58px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('Cs', 64, 68);
  return c.toBuffer('image/png');
}

function refreshGuild(client) {
  // الأولوية: كيس الكوكيز (emoji_55) ثم Cs القديم
  const ok = (e) => e.guild && e.available !== false;
  const em = ['emoji_55', 'cs'].map((n) => client.emojis.cache.find((e) => e.name?.toLowerCase() === n && ok(e))).find(Boolean);
  guildTag = em ? `<${em.animated ? 'a' : ''}:${em.name}:${em.id}>` : null;
  guildUrl = em ? em.imageURL({ extension: 'png', size: 128 }) : null;
  console.log('[emoji] Cs =', csEmoji());
}

export async function setupCsEmoji(client) {
  try {
    const list = await client.application.emojis.fetch();
    let em = list.find((e) => e.name === 'Cs');
    em ??= await client.application.emojis.create({ attachment: drawIcon(), name: 'Cs' });
    appTag = `<:${em.name}:${em.id}>`;
    appUrl = em.imageURL({ extension: 'png', size: 128 });
  } catch (e) {
    console.error('[emoji] تعذر إنشاء إيموجي التطبيق:', e?.message ?? e);
  }
  refreshGuild(client);
  for (const ev of ['emojiCreate', 'emojiUpdate', 'emojiDelete']) client.on(ev, () => refreshGuild(client));
}
