import fs from 'node:fs';
import path from 'node:path';
import { ChannelType, PermissionFlagsBits as P } from 'discord.js';

// ===== خريطة السيرفر: كوكي يعرف الرومات عشان يدل الناس "وين ألقى كذا؟" =====
// تُبنى من السيرفر نفسه وقت الرسالة (فأي روم جديد أو اسم متغير يبان على طول)،
// وفيها فقط الرومات اللي يقدر يشوفها الشخص اللي يكلّم كوكي، عشان ما تنكشف الرومات الخاصة.

const DIR = process.env.DATA_DIR || './data';
const FILE = path.join(DIR, 'places.json');
let places = {};
try { places = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { places = {}; }

// أماكن معروفة يسجلها البوت بنفسه (مثل روم لوحة الألوان): places[guildId][key] = channelId
export function rememberPlace(guildId, key, channelId) {
  places[guildId] ??= {};
  places[guildId][key] = channelId;
  try {
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(places, null, 2));
  } catch (e) {
    console.error('[places] تعذر الحفظ:', e?.message ?? e);
  }
}

const PLACE_LABELS = { colors: 'لوحة ألوان الأسماء (يختار منها العضو لون اسمه)' };

const ICON = {
  [ChannelType.GuildVoice]: '🔊 صوتي',
  [ChannelType.GuildStageVoice]: '🎤 منصة',
  [ChannelType.GuildForum]: '💬 منتدى',
  [ChannelType.GuildAnnouncement]: '📢 إعلانات',
  [ChannelType.GuildMedia]: '🖼️ وسائط',
};
const MAX_CHANNELS = 120;
const MAX_CHARS = 5000;
const clean = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export function serverMap(guild, member) {
  if (!guild || !member) return '';
  const canSee = (ch) => {
    try { return ch.permissionsFor(member)?.has(P.ViewChannel) ?? false; } catch { return false; }
  };
  const all = [...guild.channels.cache.values()];
  const cats = all.filter((c) => c.type === ChannelType.GuildCategory).sort((a, b) => a.rawPosition - b.rawPosition);
  const kids = all.filter((c) => c.type !== ChannelType.GuildCategory && !c.isThread?.() && canSee(c));
  const byPos = (a, b) => (a.type === ChannelType.GuildVoice) - (b.type === ChannelType.GuildVoice) || a.rawPosition - b.rawPosition;

  const line = (c) => {
    const kind = ICON[c.type] ? ` [${ICON[c.type]}]` : '';
    const topic = clean(c.topic, 90);
    return `- <#${c.id}> اسمه "${c.name}"${kind}${topic ? ` — ${topic}` : ''}`;
  };

  const lines = [];
  let count = 0;
  const free = kids.filter((c) => !c.parentId).sort(byPos);
  for (const c of free) if (count++ < MAX_CHANNELS) lines.push(line(c));
  for (const cat of cats) {
    const inCat = kids.filter((c) => c.parentId === cat.id).sort(byPos);
    if (!inCat.length) continue;
    lines.push(`📁 قسم "${cat.name}":`);
    for (const c of inCat) if (count++ < MAX_CHANNELS) lines.push(line(c));
  }

  const known = Object.entries(places[guild.id] ?? {})
    .filter(([, id]) => guild.channels.cache.has(id) && canSee(guild.channels.cache.get(id)))
    .map(([k, id]) => `- ${PLACE_LABELS[k] ?? k}: <#${id}>`);

  if (!lines.length && !known.length) return '';
  let text = lines.join('\n');
  if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS) + '\n…';

  return `

[خريطة السيرفر "${clean(guild.name, 60)}"] هذه رومات السيرفر الحقيقية التي يقدر يشوفها الشخص الذي يكلمك:
${text}${known.length ? `\nأماكن مهمة:\n${known.join('\n')}` : ''}

قواعد الدلالة:
- إذا سألك أحد عن مكان شيء في السيرفر (وين أسولف، وين الصور، وين ألعب، وين القوانين، وين أغير لوني...) فدلّه على الروم المناسب بكتابة رمزه كما هو بالضبط مثل <#123> ليصير رابطاً يضغط عليه، وقل له بكلمة لماذا هذا الروم.
- اختر الروم من اسمه ووصفه وقسمه. لا تخترع رومات غير موجودة في الخريطة، وإذا لم تجد شيئاً مناسباً فقل إنك لم تجده واقترح أقرب روم.
- لا تسرد الخريطة كلها إلا إذا طلب أحد قائمة الرومات.`;
}
