import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import { isBotAdmin } from './perms.js';

// /حذف عدد: حذف رسائل بالجملة من القناة (لرتبة الإدارة فقط)
export async function handleModeration(i) {
  if (!i.isChatInputCommand() || i.commandName !== 'حذف') return false;
  const eph = (content) => ({ content, flags: MessageFlags.Ephemeral });

  if (!i.guild) return void (await i.reply(eph('هذا الأمر يعمل داخل السيرفر فقط'))) ?? true;
  if (!isBotAdmin(i)) return void (await i.reply(eph('هذا الأمر للإدارة فقط 🔒'))) ?? true;

  const count = i.options.getInteger('العدد');
  const perms = i.channel?.permissionsFor?.(i.client.user);
  if (!perms?.has(PermissionFlagsBits.ManageMessages)) {
    await i.reply(eph('ما عندي صلاحية **Manage Messages** في هذي القناة 😕'));
    return true;
  }

  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const deleted = await i.channel.bulkDelete(count, true); // true = يتجاهل الأقدم من 14 يوم
    console.log(`[mod] ${i.user.username} deleted ${deleted.size}/${count} in #${i.channel.name ?? i.channelId}`);
    let text = `تم حذف **${deleted.size}** رسالة 🗑️`;
    if (deleted.size < count) text += '\n(الباقي أقدم من 14 يوماً أو غير موجود، وديسكورد ما يسمح بحذفه بالجملة)';
    await i.editReply(text);
  } catch (e) {
    console.error('[mod] bulkDelete failed:', e?.code ?? e?.message ?? e);
    await i.editReply('ما قدرت أحذف الرسائل 😕 تأكد من صلاحياتي في هذي القناة.');
  }
  return true;
}
