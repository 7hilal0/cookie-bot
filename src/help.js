import { EmbedBuilder, MessageFlags, PermissionFlagsBits as P } from 'discord.js';
import { isBotAdmin } from './perms.js';
import { canModerate } from './mod.js';

// من يقدر يستخدم الأوامر (نفس فحوصات الأوامر نفسها)
const access = (i, dad) => ({
  dad,
  guild: Boolean(i.guild),
  mod: Boolean(i.guild) && canModerate(i.guild, i.member, i.user), // رتب الإشراف + الإدارة
  admin: isBotAdmin(i),
  owner: Boolean(i.guild) && (i.user.id === i.guild.ownerId || Boolean(i.memberPermissions?.has(P.Administrator))),
});

// كل قسم: [العنوان، من يشوفه، السطور]. السطر [الشرط، النص] يظهر فقط لمن يقدر يستخدمه.
const all = () => true;
const inGuild = (a) => a.guild;
const SECTIONS = [
  ['👥 الأوامر', all, [
    [all, '`/chat` سوالف مع كوكي (أو منشن لها، أو راسلها في الخاص)'],
    [inGuild, 'منشنها (أو رد عليها) واكتب `V` بالآخر: ترد بفويس، وإذا أنت بروم صوتي تتكلم فيه 🎙️'],
    [all, '`/reset` مسح ذاكرة المحادثة في القناة'],
    [inGuild, '`/العاب` لوحة الألعاب 🎮'],
    [inGuild, '`*اختصارات` اختصارات الألعاب بالنجمة: `*نرد` `*حجرة` `*فوكه 500` ...'],
    [all, '`/همس` رسالة مقفلة لشخص (أو اكتب `*همس`) و`/همسات` لإيقافها'],
    [inGuild, '`/تعال` `/اطلع` كوكي تدخل وتطلع من الروم الصوتي 🎧'],
    [inGuild, '`*شغل` مع اسم أغنية أو رابط أو ملف صوتي: كوكي تدخل رومك وتشغله مع لوحة تحكم 🎶، و`*مفضلتي` أغانيك المحفوظة ⭐'],
    [all, '`/ping` سرعة البوت'],
  ]],
  ['🍪 الكوكز واللفلات', inGuild, [
    [all, '`/رصيد` `/راتب` `/متجر` (حقيبتك + متجر الأدوات) `/توب`'],
    [all, '`/لفل` لفل الشات 💬 ولفل الفويس 🎙️ (كل ترقية لها جائزة)، وتوب اللفلات في `/توب`'],
    [all, '`/نهب` @شخص: انهب كوكزه 🥷 المبلغ عشوائي، وممكن ضربة العمر أو غرامة'],
  ]],
  ['🤍 لبابا', (a) => a.dad, [
    [all, '`/تعلم` كوكي تسألك عن نفسها وتحفظ جوابك'],
  ]],
  ['🛡️ الإشراف', (a) => a.mod, [
    [all, '`*باند` `*تايم` `*ميوت` `*طرد` `*نقل` مع منشن (والسبب)، وتطلع لوحة تحكم لصاحب الأمر'],
    [all, '`*ادمن` شرح أوامر الإشراف'],
  ]],
  ['⚙️ الإدارة', (a) => a.admin, [
    [(a) => a.owner, '`/اشراف انشاء_رتبة` `/اشراف رتبة_ادمن` `/اشراف روم_السجل`'],
    [all, '`/حذف العدد:` حذف أي عدد من الرسائل • `/حذف الكل:True` حذف كل رسائل القناة'],
    [all, '`/ادارة اعطاء` إعطاء أو سحب كوكز وانتصارات'],
    [all, '`/ادارة روم_اللفلات الروم:` تحديد روم رسائل الترقية'],
    [all, '`/ادارة دعوات_الفويس` تشغيل أو إيقاف دعوة الغايبين عن الفويس في الخاص'],
    [all, '`/ادارة اضافة_منتج` `/ادارة حذف_منتج` منتجات المتجر'],
    [all, '`/الوان الروم:` تنزيل لوحة ألوان الأسماء في روم'],
    [all, '`/القوانين` نشر القوانين • `/تجربة_ترحيب` بطاقة ترحيب تجريبية'],
  ]],
];

export const helpFields = (a) => SECTIONS.filter(([, see]) => see(a))
  .map(([name, , lines]) => ({ name, value: lines.filter(([see]) => see(a)).map(([, t]) => t).join('\n') }));

// /مساعدة: كل شخص يشوف فقط الأوامر اللي يقدر يستخدمها (الرد يظهر له وحده)
export async function handleHelp(i, dad = false) {
  if (!i.isChatInputCommand() || i.commandName !== 'مساعدة') return false;
  const e = new EmbedBuilder().setColor(0x5865f2).setTitle('📖 أوامر كوكي').addFields(helpFields(access(i, dad)));
  await i.reply({ embeds: [e], flags: MessageFlags.Ephemeral });
  return true;
}
