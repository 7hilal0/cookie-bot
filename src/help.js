import { EmbedBuilder, MessageFlags } from 'discord.js';
import { isBotAdmin, adminRole } from './perms.js';

// /مساعدة: أوامر الجميع منفصلة عن أوامر الإدارة (تظهر الإدارة لمن يملك صلاحيتها فقط)
export async function handleHelp(i) {
  if (!i.isChatInputCommand() || i.commandName !== 'مساعدة') return false;
  const e = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('📖 أوامر كوكي')
    .addFields(
      {
        name: '👥 أوامر الجميع',
        value: [
          '`/chat` سوالف مع كوكي (أو منشن له، أو راسله في الخاص)',
          '`/reset` مسح ذاكرة المحادثة في القناة',
          '`/العاب` لوحة الألعاب 🎮',
          '`/رصيد` `/راتب` `/متجر` `/توب` نظام الكوكز 🍪',
          '`/همس` رسالة مقفلة لشخص (أو اكتب كلمة همس) و`/همسات` لإيقافها',
          '`/تعال` `/اطلع` كوكي يدخل ويطلع من الروم الصوتي 🎧',
          '`/ping` سرعة البوت',
        ].join('\n'),
      },
      { name: '🍪 للعائلة', value: '`/تعلم` كوكي يسأل بابا عن نفسه (لبابا فقط)' }
    );
  if (isBotAdmin(i)) {
    e.addFields({
      name: '🛡️ أوامر الإدارة (تحت /ادارة)',
      value: ['`/ادارة رتبة` تحديد رتبة الإدارة' + (adminRole(i.guild) ? ` (الحالية: ${adminRole(i.guild).name})` : ''), '`/ادارة اعطاء` إعطاء أو سحب كوكز وانتصارات', '`/ادارة اضافة_منتج` إضافة منتج للمتجر (مع رتبة اختيارية)', '`/ادارة حذف_منتج` حذف منتج من المتجر'].join('\n'),
    });
  }
  await i.reply({ embeds: [e], flags: MessageFlags.Ephemeral });
  return true;
}
