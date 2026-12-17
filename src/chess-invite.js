import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { signToken, arcadeBase, avatarPath } from './arcade-auth.js';

const byHost = new Map(); // hostId -> [وقت]
const byTarget = new Map(); // targetId -> وقت آخر دعوة

// دعوة عضو من السيرفر: رسالة في الخاص برابط الغرفة (مع توكن باسمه)
const memberCache = new Map(); // guildId -> { at, list }

// جسر بين الموقع والبوت: قائمة أعضاء السيرفر + إرسال الدعوات في الخاص
export function makeArcadeBridge(client) {
  const getGuild = async (guildId) => client.guilds.cache.get(guildId) ?? (await client.guilds.fetch(guildId).catch(() => null));

  async function members(guildId) {
    const hit = memberCache.get(guildId);
    if (hit && Date.now() - hit.at < 60_000) return hit.list;
    const guild = await getGuild(guildId);
    if (!guild) return [];
    const all = await guild.members.fetch().catch(() => guild.members.cache);
    const list = [...all.values()]
      .filter((m) => !m.user.bot)
      .map((m) => ({ id: m.id, n: m.displayName, a: m.displayAvatarURL({ extension: 'png', size: 64 }) }))
      .sort((a, b) => a.n.localeCompare(b.n, 'ar'));
    memberCache.set(guildId, { at: Date.now(), list });
    return list;
  }

  async function invite({ guildId, hostId, hostName, query, uid, roomId }) {
    const base = arcadeBase();
    if (!base) return { error: 'الموقع مو جاهز' };
    const now = Date.now();
    const hist = (byHost.get(hostId) ?? []).filter((t) => now - t < 3600_000);
    if (hist.length >= 30) return { error: 'كثرت الدعوات، جرب بعد شوي ⏳' };

    const guild = await getGuild(guildId);
    if (!guild) return { error: 'ما لقيت السيرفر' };
    let m = null;
    if (uid) m = await guild.members.fetch(String(uid)).catch(() => null);
    else {
      const q = String(query ?? '').replace(/^@/, '').toLowerCase();
      const found = await guild.members.search({ query: q, limit: 10 }).catch(() => null);
      const people = found ? [...found.values()].filter((x) => !x.user.bot) : [];
      m = people.find((x) => x.user.username.toLowerCase() === q || x.displayName.toLowerCase() === q) ?? people[0] ?? null;
    }
    if (!m || m.user.bot) return { error: 'ما لقيت هالشخص في السيرفر 🤔' };
    if (m.id === hostId) return { error: 'هذا أنت 😄' };
    if (now - (byTarget.get(m.id) ?? 0) < 6_000) return { error: 'انتظر 6 ثواني وادعُه مرة ثانية ⏳' };

    const url = `${base}/chess?r=${roomId}&t=${encodeURIComponent(signToken({ u: m.id, n: m.displayName, g: guildId, a: avatarPath(m.displayAvatarURL({ extension: 'png', size: 64 })) }, 24 * 3600_000))}`;
    try {
      await m.send({
        content: `♟️ <@${m.id}> — <@${hostId}> دعاك للعب شطرنج!`,
        embeds: [new EmbedBuilder().setColor(0x3b82f6).setTitle('♟️ دعوة للعب شطرنج').setDescription(`<@${hostId}> دعاك للعب شطرنج في **${guild.name}** 🍪\nاضغط الزر وتدخل الغرفة على طول.`)],
        components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('العب الآن').setEmoji('♟️').setStyle(ButtonStyle.Link).setURL(url))],
      });
    } catch {
      return { error: `ما قدرت أراسل ${m.displayName} (الخاص مقفل عنده). أرسل له رابط الغرفة بنفسك.` };
    }
    hist.push(now); byHost.set(hostId, hist); byTarget.set(m.id, now);
    return { ok: true, name: m.displayName };
  }

  return { invite, members };
}
