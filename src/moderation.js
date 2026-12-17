import { MessageFlags, PermissionFlagsBits as P } from 'discord.js';
import { isBotAdmin } from './perms.js';

const NEEDED = [
  [P.ViewChannel, 'View Channel'],
  [P.ReadMessageHistory, 'Read Message History'],
  [P.ManageMessages, 'Manage Messages'],
];
const BULK_LIMIT = 14 * 24 * 3600_000 - 60_000; // ديسكورد ما يحذف بالجملة الأقدم من 14 يوم

// /حذف عدد: حذف رسائل من القناة (لرتبة الإدارة فقط)
export async function handleModeration(i) {
  if (!i.isChatInputCommand() || i.commandName !== 'حذف') return false;
  const eph = (content) => ({ content, flags: MessageFlags.Ephemeral });

  if (!i.guild) return void (await i.reply(eph('هذا الأمر يعمل داخل السيرفر فقط'))) ?? true;
  if (!isBotAdmin(i)) return void (await i.reply(eph('هذا الأمر للإدارة فقط 🔒'))) ?? true;

  // صلاحيات البوت في هذي القناة كما يرسلها ديسكورد مع الأمر
  const perms = i.appPermissions ?? i.channel?.permissionsFor?.(i.client.user);
  const missing = NEEDED.filter(([f]) => !perms?.has(f)).map(([, n]) => `**${n}**`);
  if (missing.length) {
    await i.reply(eph(`ناقصني صلاحيات في هذي القناة: ${missing.join('، ')} 😕\nأعطني إياها من إعدادات القناة أو رتبتي.`));
    return true;
  }

  const count = i.options.getInteger('العدد');
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const msgs = await i.channel.messages.fetch({ limit: count });
    const now = Date.now();
    const fresh = msgs.filter((m) => now - m.createdTimestamp < BULK_LIMIT);
    const old = msgs.filter((m) => now - m.createdTimestamp >= BULK_LIMIT);
    console.log(`[mod] ${i.user.username} /حذف ${count}: fetched=${msgs.size} fresh=${fresh.size} old=${old.size}`);

    if (!msgs.size) {
      await i.editReply('ما لقيت رسائل أقدر أشوفها في هذي القناة 🤔');
      return true;
    }

    let done = 0;
    if (fresh.size > 1) done += (await i.channel.bulkDelete(fresh, true)).size;
    else if (fresh.size === 1) done += (await fresh.first().delete().then(() => 1, () => 0));

    if (old.size) {
      await i.editReply(`حذفت ${done}، وباقي ${old.size} رسالة قديمة أحذفها وحدة وحدة… ⏳`);
      for (const m of old.values()) done += await m.delete().then(() => 1, () => 0);
    }

    console.log(`[mod] deleted ${done}/${msgs.size}`);
    await i.editReply(`تم حذف **${done}** رسالة 🗑️${done < count ? `\n(ما كان في القناة غير ${msgs.size} رسالة)` : ''}`);
  } catch (e) {
    console.error('[mod] delete failed:', e?.code, e?.message ?? e);
    await i.editReply(`ما قدرت أحذف الرسائل 😕 (${e?.code ?? 'خطأ'})`).catch(() => {});
  }
  return true;
}
