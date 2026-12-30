import { ChannelType, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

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
    .setDescription('كوكي تسألك أسئلة عن نفسها وتتعلم من إجاباتك (لبابا فقط)'),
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
  new SlashCommandBuilder()
    .setName('نهب').setDescription('انهب كوكز شخص 🥷 (ممكن ضربة كبيرة، وممكن كوكي تقبض عليك!)').setDMPermission(false)
    .addUserOption((o) => o.setName('الشخص').setDescription('اللي تبي تنهبه').setRequired(true)),
  new SlashCommandBuilder()
    .setName('لفل').setDescription('اعرض لفلك أو لفل شخص ⭐').setDMPermission(false)
    .addUserOption((o) => o.setName('الشخص').setDescription('اختياري: شخص ثاني').setRequired(false)),
  new SlashCommandBuilder().setName('راتب').setDescription('استلم راتبك اليومي من الكوكز 🍪').setDMPermission(false),
  new SlashCommandBuilder().setName('متجر').setDescription('حقيبتك وزر دخول متجر الأدوات 🛒').setDMPermission(false),
  new SlashCommandBuilder().setName('توب').setDescription('الأغنياء وأبطال الألعاب واللفلات').setDMPermission(false),
  // ===== أوامر الإدارة (لصاحب رتبة الإدارة العليا / الأدمن) =====
  new SlashCommandBuilder()
    .setName('ادارة').setDescription('🛡️ أوامر الإدارة (لرتبة الإدارة العليا)').setDMPermission(false)
    .addSubcommand((c) =>
      c.setName('اعطاء').setDescription('أعطِ أو اسحب كوكز وانتصارات')
        .addUserOption((o) => o.setName('الشخص').setDescription('الشخص').setRequired(true))
        .addIntegerOption((o) => o.setName('المبلغ').setDescription('موجب للإعطاء وسالب للسحب').setRequired(false))
        .addIntegerOption((o) => o.setName('انتصارات').setDescription('عدد الانتصارات للإضافة').setRequired(false))
    )
    .addSubcommand((c) =>
      c.setName('روم_اللفلات').setDescription('حدد الروم اللي تنزل فيه رسائل الترقية')
        .addChannelOption((o) => o.setName('الروم').setDescription('الافتراضي: هذا الروم').addChannelTypes(ChannelType.GuildText).setRequired(false))
        .addBooleanOption((o) => o.setName('الغاء').setDescription('رجّع الرسائل لنفس روم العضو').setRequired(false))
    )
    .addSubcommand((c) =>
      c.setName('دعوات_الفويس').setDescription('دعوة الغايبين عن الفويس في الخاص لما يكون فيه ناس بروم عام')
        .addBooleanOption((o) => o.setName('تشغيل').setDescription('نعم = شغّلها، لا = وقّفها (بدون اختيار: اعرض الحالة)').setRequired(false))
    )
    .addSubcommand((c) =>
      c.setName('اضافة_منتج').setDescription('أضف منتجاً للمتجر')
        .addStringOption((o) => o.setName('الاسم').setDescription('اسم المنتج').setRequired(true).setMaxLength(60))
        .addIntegerOption((o) => o.setName('السعر').setDescription('السعر بالكوكز').setRequired(true).setMinValue(1))
        .addRoleOption((o) => o.setName('الرتبة').setDescription('اختياري: رتبة تُعطى عند الشراء').setRequired(false))
    )
    .addSubcommand((c) =>
      c.setName('حذف_منتج').setDescription('احذف منتجاً من المتجر')
        .addStringOption((o) => o.setName('الاسم').setDescription('اسم المنتج بالضبط').setRequired(true))
    ),
  new SlashCommandBuilder()
    .setName('اشراف').setDescription('🛡️ إعدادات الإشراف').setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((c) => c.setName('انشاء_رتبة').setDescription('كوكي تسوي رتبة «ادمن احمر» وتربطها بأوامر الإشراف'))
    .addSubcommand((c) =>
      c.setName('رتبة_ادمن').setDescription('أضف أو شيل رتبة تقدر تستخدم أوامر الإشراف')
        .addRoleOption((o) => o.setName('الرتبة').setDescription('الرتبة').setRequired(true))
        .addBooleanOption((o) => o.setName('حذف').setDescription('شيلها من الإشراف'))
    )
    .addSubcommand((c) =>
      c.setName('روم_السجل').setDescription('الروم اللي كوكي تكتب فيه من استخدم أمر ووش سوّى')
        .addChannelOption((o) => o.setName('الروم').setDescription('الافتراضي: هذا الروم').addChannelTypes(ChannelType.GuildText))
        .addBooleanOption((o) => o.setName('الغاء').setDescription('وقّف السجل'))
    ),
  new SlashCommandBuilder()
    .setName('حذف').setDescription('🛡️ احذف رسائل من هذي القناة (للإدارة)').setDMPermission(false)
    .addIntegerOption((o) => o.setName('العدد').setDescription('كم رسالة تحذف (بدون حد)').setMinValue(1))
    .addBooleanOption((o) => o.setName('الكل').setDescription('احذف كل رسائل القناة')),
  new SlashCommandBuilder()
    .setName('الوان').setDescription('🛡️ أنزّل لوحة ألوان الأسماء في روم (للإدارة)').setDMPermission(false)
    .addChannelOption((o) => o.setName('الروم').setDescription('الروم اللي تنزل فيه اللوحة (الافتراضي: هذا الروم)').addChannelTypes(ChannelType.GuildText).setRequired(false)),
  new SlashCommandBuilder()
    .setName('القوانين').setDescription('🛡️ انشر قوانين السيرفر + GIF ترحيب أنمي في روم القوانين (للإدارة)').setDMPermission(false)
    .addChannelOption((o) => o.setName('الروم').setDescription('اختياري: الروم (الافتراضي: الروم اللي اسمه فيه قوانين)').addChannelTypes(ChannelType.GuildText).setRequired(false)),
  new SlashCommandBuilder().setName('تجربة_ترحيب').setDescription('🛡️ أرسل بطاقة ترحيب تجريبية في روم الترحيب (للإدارة)').setDMPermission(false),
  new SlashCommandBuilder().setName('مساعدة').setDescription('قائمة الأوامر'),
  new SlashCommandBuilder().setName('العاب').setDescription('لوحة الألعاب: اختر لعبتك بالأزرار 🎮').setDMPermission(false),
  new SlashCommandBuilder().setName('ping').setDescription('اختبار سرعة البوت'),
].map((c) => c.toJSON());
