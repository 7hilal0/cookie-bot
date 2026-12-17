import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { signToken, arcadeBase } from './arcade-auth.js';

const byHost = new Map(); // hostId -> [وقت]
const byTarget = new Map(); // targetId -> وقت آخر دعوة

// دعوة عضو من السيرفر: رسالة في الخاص برابط الغرفة (مع توكن باسمه)
export function makeInviter(client) {
  return async function invite({ guildId, hostId, hostName, query, roomId }) {
    const base = arcadeBase();
    if (!base) return { error: 'الموقع مو جاهز' };
    const now = Date.now();
    const hist = (byHost.get(hostId) ?? []).filter((t) => now - t < 3600_000);
    if (hist.length >= 8) return { error: 'كثرت الدعوات، جرب بعد شوي ⏳' };

    const guild = client.guilds.cache.get(guildId) ?? (await client.guilds.fetch(guildId).catch(() => null));
    if (!guild) return { error: 'ما لقيت السيرفر' };
    const q = query.replace(/^@/, '').toLowerCase();
    const found = await guild.members.search({ query: q, limit: 10 }).catch(() => null);
    const people = found ? [...found.values()].filter((m) => !m.user.bot) : [];
    const m = people.find((x) => x.user.username.toLowerCase() === q || x.displayName.toLowerCase() === q) ?? people[0];
    if (!m) return { error: 'ما لقيت هالشخص في السيرفر 🤔' };
    if (m.id === hostId) return { error: 'هذا أنت 😄' };
    if (now - (byTarget.get(m.id) ?? 0) < 5 * 60_000) return { error: 'سبق ودعيته قبل شوي، انتظر شوي' };

    const url = `${base}/chess?r=${roomId}&t=${encodeURIComponent(signToken({ u: m.id, n: m.displayName, g: guildId }, 24 * 3600_000))}`;
    try {
      await m.send({
        embeds: [new EmbedBuilder().setColor(0x3b82f6).setTitle('♟️ دعوة للعب شطرنج').setDescription(`**${hostName}** دعاك للعب شطرنج في **${guild.name}** 🍪\nاضغط الزر وادخل الغرفة.`)],
        components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('ادخل الغرفة').setEmoji('♟️').setStyle(ButtonStyle.Link).setURL(url))],
      });
    } catch {
      return { error: `ما قدرت أراسل ${m.displayName} (الخاص مقفل عنده). أرسل له رابط الغرفة بنفسك.` };
    }
    hist.push(now); byHost.set(hostId, hist); byTarget.set(m.id, now);
    return { ok: true, name: m.displayName };
  };
}
