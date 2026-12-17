import { SlashCommandBuilder } from 'discord.js';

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
  new SlashCommandBuilder().setName('ping').setDescription('اختبار سرعة البوت'),
].map((c) => c.toJSON());
