// مراقبة الرومات الصوتية كل دقيقة: XP الفويس، ودعوة الغايبين في الخاص لما يكون فيه ناس بروم عام
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits as P } from 'discord.js';
import { voiceMinute, guildData, saveEconomy } from './economy.js';
import { isPublicVoice } from './perms.js';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
// حدود الدعوات: ديسكورد يحظر البوتات اللي ترسل خاص بكثرة، فلا ترفعها كثير
export const INVITE = {
  people: 2,            // أقل عدد ناس في الروم
  settle: 5 * MIN,      // لازم يجلسون هالمدة أول
  guildGap: 3 * HOUR,   // بين كل دفعة دعوات والثانية
  batch: 5,             // كم شخص في الدفعة
  awayMin: 2 * DAY,     // غاب عن الفويس يومين على الأقل
  awayMax: 45 * DAY,    // أكثر من كذا: تارك، ما نزعجه
  userGap: 3 * DAY,     // بين دعوتين لنفس الشخص
  ignored: 3,           // تجاهل 3 دعوات وما رجع: نوقف
};

const busySince = new Map(); // channelId -> من متى فيه ناس كفاية

const inviteRow = (gid, url, off) => new ActionRowBuilder().addComponents(
  ...(url ? [new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('ادخل الروم').setEmoji('🎧').setURL(url)] : []),
  new ButtonBuilder().setCustomId(`vinv:${off ? 'on' : 'off'}:${gid}`).setStyle(ButtonStyle.Secondary)
    .setLabel(off ? 'رجّع الدعوات' : 'لا ترسلين لي').setEmoji(off ? '🔔' : '🔕'),
);

export function pickAway(users, inVoice, now) {
  return Object.entries(users)
    .filter(([id, u]) => {
      const away = now - (u.voiceAt ?? 0);
      return !inVoice.has(id) && !u.voiceDmOff && away >= INVITE.awayMin && away <= INVITE.awayMax &&
        now - (u.voiceDmAt ?? 0) >= INVITE.userGap && (u.voiceDmN ?? 0) < INVITE.ignored;
    })
    .sort((a, b) => b[1].voiceAt - a[1].voiceAt)
    .map(([id]) => id);
}

async function invite(channel, humans, inVoice, now) {
  const { guild } = channel;
  const g = guildData(guild.id);
  const ids = pickAway(g.users, inVoice, now).slice(0, INVITE.batch);
  if (!ids.length) return;
  g.voiceInviteAt = now;
  for (const id of ids) {
    const u = g.users[id];
    // نسجل قبل الإرسال: لو طفى البوت بالنص ما تتكرر الدعوة
    u.voiceDmAt = now;
    u.voiceDmN = (u.voiceDmN ?? 0) + 1;
  }
  saveEconomy();
  const names = humans.slice(0, 3).map((m) => `**${m.displayName}**`).join(' و');
  const more = humans.length > 3 ? ` و${humans.length - 3} غيرهم` : '';
  const url = `https://discord.com/channels/${guild.id}/${channel.id}`;
  for (const id of ids) {
    const member = await guild.members.fetch(id).catch(() => null);
    if (!member || !channel.permissionsFor(member)?.has([P.ViewChannel, P.Connect])) continue;
    await member.send({
      content: `هلا ${member.displayName} 👋🍪 وحشتنا في الفويس!\nفيه ناس الحين في **${channel.name}** بسيرفر **${guild.name}**: ${names}${more}\nتعال اجلس معهم 🎧`,
      components: [inviteRow(guild.id, url, false)],
      allowedMentions: { parse: [] },
    }).catch((e) => console.warn('[vinvite]', e?.code ?? e?.message)); // خاصه مقفل غالباً
  }
}

export async function watchGuild(guild, now = Date.now()) {
  const inVoice = new Set();
  const open = [];
  for (const ch of guild.channels.cache.values()) {
    if (!ch.isVoiceBased?.()) continue;
    const humans = [...ch.members.values()].filter((m) => !m.user.bot);
    for (const m of humans) inVoice.add(m.id);
    if (!humans.length || ch.id === guild.afkChannelId) {
      busySince.delete(ch.id);
      continue;
    }
    // ينحسب الـXP لو فيه شخصين على الأقل يسمعون (مو لحاله ولا مقفل السماعة)
    const listening = humans.filter((m) => !m.voice.deaf);
    await voiceMinute(ch, humans.map((m) => m.id), listening.length >= 2 ? listening.map((m) => m.id) : [], now);

    const full = ch.userLimit > 0 && ch.members.size >= ch.userLimit;
    if (humans.length < INVITE.people) busySince.delete(ch.id);
    else {
      if (!busySince.has(ch.id)) busySince.set(ch.id, now);
      if (!full && isPublicVoice(ch) && now - busySince.get(ch.id) >= INVITE.settle) open.push([ch, humans]);
    }
  }
  const g = guildData(guild.id);
  if (!open.length || g.voiceInvitesOff || now - (g.voiceInviteAt ?? 0) < INVITE.guildGap) return;
  open.sort((a, b) => b[1].length - a[1].length); // أزحم روم
  await invite(...open[0], inVoice, now);
}

export function startVoiceWatch(client) {
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      for (const guild of client.guilds.cache.values())
        await watchGuild(guild).catch((e) => console.warn('[voicewatch]', e?.message ?? e));
    } finally {
      running = false;
    }
  }, MIN);
}

// زر «لا ترسلين لي» / «رجّع الدعوات» داخل رسالة الدعوة
export async function handleVoiceInvite(i) {
  if (!i.isButton() || !i.customId.startsWith('vinv:')) return false;
  const [, action, gid] = i.customId.split(':');
  const u = guildData(gid).users[i.user.id];
  const off = action === 'off';
  if (u) {
    if (off) u.voiceDmOff = true;
    else { delete u.voiceDmOff; delete u.voiceDmN; }
    saveEconomy();
  }
  await i.update({
    content: off ? 'تمام، ما عاد أرسل لك دعوات الفويس 🔕' : 'رجّعت لك دعوات الفويس 🔔🍪',
    components: [inviteRow(gid, null, off)],
  }).catch((e) => console.warn('[vinvite] button:', e?.message));
  return true;
}
