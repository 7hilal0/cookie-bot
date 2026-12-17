import { SlashCommandBuilder, PermissionFlagsBits } from 'discord.js';

export const commands = [
  new SlashCommandBuilder()
    .setName('chat')
    .setDescription('سولف مع البوت')
    .addStringOption((o) =>
      o.setName('message').setDescription('رسالتك').setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('reset')
    .setDescription('امسح ذاكرة المحادثة في هذه القناة'),
  new SlashCommandBuilder()
    .setName('تعلم')
    .setDescription('كوكي يسألك أسئلة عن نفسه ويتعلم من إجاباتك (لبابا فقط)'),
  new SlashCommandBuilder()
    .setName('همس')
    .setDescription('افتح واجهة الهمس: رسالة مقفلة لا يفتحها إلا الشخص الذي تختاره')
    .addStringOption((o) =>
      o.setName('اليوزر').setDescription('اختياري: يوزر الشخص أو اسمه أو ID').setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('همسات')
    .setDescription('تشغيل أو إيقاف استقبال الهمسات')
    .addBooleanOption((o) => o.setName('استقبال').setDescription('نعم = أستقبل، لا = أوقف').setRequired(true)),
  new SlashCommandBuilder().setName('تعال').setDescription('البوت يدخل الروم الصوتي اللي أنت فيه ويبقى فيه').setDMPermission(false),
  new SlashCommandBuilder().setName('اطلع').setDescription('البوت يطلع من الروم الصوتي').setDMPermission(false),
  new SlashCommandBuilder()
    .setName('رصيد').setDescription('اعرض رصيدك أو رصيد شخص').setDMPermission(false)
    .addUserOption((o) => o.setName('الشخص').setDescription('اختياري: شخص ثاني').setRequired(false)),
  new SlashCommandBuilder().setName('راتب').setDescription('استلم راتبك اليومي من الكوكز 🍪').setDMPermission(false),
  new SlashCommandBuilder().setName('متجر').setDescription('متجر السيرفر: اشترِ رتباً ومنتجات بالكوكز').setDMPermission(false),
  new SlashCommandBuilder().setName('توب').setDescription('الأغنياء وأبطال الألعاب').setDMPermission(false),
  new SlashCommandBuilder()
    .setName('اعطاء').setDescription('(أدمن) أعطِ أو اسحب كوكز وانتصارات').setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addUserOption((o) => o.setName('الشخص').setDescription('الشخص').setRequired(true))
    .addIntegerOption((o) => o.setName('المبلغ').setDescription('موجب للإعطاء وسالب للسحب').setRequired(false))
    .addIntegerOption((o) => o.setName('انتصارات').setDescription('عدد الانتصارات للإضافة').setRequired(false)),
  new SlashCommandBuilder()
    .setName('اضافة_منتج').setDescription('(أدمن) أضف منتجاً للمتجر').setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((o) => o.setName('الاسم').setDescription('اسم المنتج').setRequired(true).setMaxLength(60))
    .addIntegerOption((o) => o.setName('السعر').setDescription('السعر بالكوكز').setRequired(true).setMinValue(1))
    .addRoleOption((o) => o.setName('الرتبة').setDescription('اختياري: رتبة تُعطى عند الشراء').setRequired(false)),
  new SlashCommandBuilder()
    .setName('حذف_منتج').setDescription('(أدمن) احذف منتجاً من المتجر').setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((o) => o.setName('الاسم').setDescription('اسم المنتج بالضبط').setRequired(true)),
  new SlashCommandBuilder()
    .setName('حجرة').setDescription('حجرة ورقة مقص ضد كوكي أو ضد صديق').setDMPermission(false)
    .addUserOption((o) => o.setName('الخصم').setDescription('اختياري: صديق تلعب ضده (بدونه تلعب ضد كوكي)').setRequired(false)),
  new SlashCommandBuilder()
    .setName('اكس_او').setDescription('إكس أو ضد كوكي أو ضد صديق').setDMPermission(false)
    .addUserOption((o) => o.setName('الخصم').setDescription('اختياري: صديق تلعب ضده (بدونه تلعب ضد كوكي)').setRequired(false)),
  new SlashCommandBuilder()
    .setName('خمن').setDescription('خمّن الرقم السري من 1 إلى 100 (اللعبة مشتركة للقناة)').setDMPermission(false)
    .addIntegerOption((o) => o.setName('الرقم').setDescription('تخمينك').setRequired(true).setMinValue(1).setMaxValue(100)),
  new SlashCommandBuilder().setName('سؤال').setDescription('سؤال معلومات: أول من يجاوب صح يفوز').setDMPermission(false),
  new SlashCommandBuilder().setName('ping').setDescription('اختبار سرعة البوت'),
].map((c) => c.toJSON());
