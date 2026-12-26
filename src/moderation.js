import { MessageFlags, PermissionFlagsBits as P } from 'discord.js';
import { isBotAdmin } from './perms.js';
import { logAction } from './mod.js';

const NEEDED = [
  [P.ViewChannel, 'View Channel'],
  [P.ReadMessageHistory, 'Read Message History'],
  [P.ManageMessages, 'Manage Messages'],
];
const BULK_LIMIT = 14 * 24 * 3600_000 - 60_000; // ديسكورد ما يحذف بالجملة الأقدم من 14 يوم
const running = new Set(); // قنوات فيها حذف شغال

// /حذف العدد: أو /حذف الكل: — للإدارة فقط
export async function handleModeration(i) {
  if (!i.isChatInputCommand() || i.commandName !== 'حذف') return false;
  const eph = (content) => ({ content, flags: MessageFlags.Ephemeral });

  if (!i.guild) return void (await i.reply(eph('هذا الأمر يعمل داخل السيرفر فقط'))) ?? true;
  if (!isBotAdmin(i)) return void (await i.reply(eph('هذا الأمر للإدارة فقط 🔒'))) ?? true;

  const all = i.options.getBoolean('الكل') === true;
  const count = all ? Infinity : i.options.getInteger('العدد');
  if (!count) return void (await i.reply(eph('اكتب العدد، أو اختر `الكل: True` لحذف كل الرسائل'))) ?? true;

  const perms = i.appPermissions ?? i.channel?.permissionsFor?.(i.client.user);
  const missing = NEEDED.filter(([f]) => !perms?.has(f)).map(([, n]) => `**${n}**`);
  if (missing.length) {
    await i.reply(eph(`ناقصني صلاحيات في هذي القناة: ${missing.join('، ')} 😕\nأعطني إياها من إعدادات القناة أو رتبتي.`));
    return true;
  }
  if (running.has(i.channelId)) return void (await i.reply(eph('فيه حذف شغال في هذي القناة الحين، انتظر يخلص ⏳'))) ?? true;

  await i.deferReply({ flags: MessageFlags.Ephemeral });
  running.add(i.channelId);
  const status = (t) => i.editReply(t).catch(() => {}); // التوكن يخلص بعد 15 دقيقة، نكمل الحذف عادي
  let done = 0, seen = 0, before;
  let lastUpdate = Date.now();
  try {
    while (seen < count) {
      const batch = await i.channel.messages.fetch({ limit: Math.min(100, count - seen), ...(before && { before }) });
      if (!batch.size) break;
      seen += batch.size;
      before = batch.last().id;
      const now = Date.now();
      const fresh = batch.filter((m) => now - m.createdTimestamp < BULK_LIMIT);
      const old = batch.filter((m) => now - m.createdTimestamp >= BULK_LIMIT);
      if (fresh.size > 1) done += (await i.channel.bulkDelete(fresh, true).catch(() => ({ size: 0 }))).size;
      else if (fresh.size === 1) done += await fresh.first().delete().then(() => 1, () => 0);
      for (const m of old.values()) {
        done += await m.delete().then(() => 1, () => 0);
        if (Date.now() - lastUpdate > 5000) { lastUpdate = Date.now(); await status(`جاري الحذف… ${done} 🗑️ (الرسائل القديمة تنحذف وحدة وحدة) ⏳`); }
      }
      if (Date.now() - lastUpdate > 3000) { lastUpdate = Date.now(); await status(`جاري الحذف… ${done} 🗑️ ⏳`); }
      if (batch.size < 100 && !all) break;
    }
    console.log(`[mod] ${i.user.username} /حذف ${all ? 'الكل' : count}: deleted ${done}/${seen}`);
    if (done) await logAction(i.guild, { actorId: i.user.id, title: '🗑️ حذف رسائل', detail: `${done} رسالة في <#${i.channelId}>` });
    if (!seen) await status('ما لقيت رسائل في هذي القناة 🤔');
    else await status(`تم حذف **${done}** رسالة 🗑️${!all && seen < count ? `\n(ما كان في القناة غير ${seen} رسالة)` : ''}`);
  } catch (e) {
    console.error('[mod] delete failed:', e?.code, e?.message ?? e);
    await status(`وقف الحذف بعد ${done} رسالة 😕 (${e?.code ?? 'خطأ'})`);
  } finally {
    running.delete(i.channelId);
  }
  return true;
}
