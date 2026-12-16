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
    .setDescription('أرسل رسالة خاصة لشخص عن طريق البوت (اسمك يظهر له)')
    .setDMPermission(false)
    .addUserOption((o) => o.setName('الشخص').setDescription('من تريد أن تهمس له').setRequired(true))
    .addStringOption((o) =>
      o.setName('الرسالة').setDescription('نص الهمسة').setRequired(true).setMaxLength(1000)
    ),
  new SlashCommandBuilder()
    .setName('همسات')
    .setDescription('تشغيل أو إيقاف استقبال الهمسات')
    .addBooleanOption((o) => o.setName('استقبال').setDescription('نعم = أستقبل، لا = أوقف').setRequired(true)),
  new SlashCommandBuilder().setName('ping').setDescription('اختبار سرعة البوت'),
].map((c) => c.toJSON());
