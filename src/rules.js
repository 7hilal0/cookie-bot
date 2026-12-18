import { EmbedBuilder, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { searchGif } from './gif.js';
import { isBotAdmin } from './perms.js';

// نص القوانين كما كتبته الإدارة (ينرسل كما هو)
export const RULES_TEXT = `### 🌟 __قوانين السيرفر__ 🌟

1. **🔹 الاحترام المتبادل 🔹**:
   - يُمنع التهجم أو الإساءة لأي عضو.
   - يُمنع استخدام الألفاظ النابية أو المسيئة.

2. **🔹 عدم السبام 🔹**:
   - يُمنع إرسال رسائل عشوائية أو مكررة.
   - يُمنع نشر الإعلانات دون إذن الإدارة.

3. **🔹 المحتوى الملائم 🔹**:
   - يُمنع نشر المحتويات المسيئة أو الغير قانونية.
   - يُمنع نشر الروابط المشبوهة أو البرمجيات الخبيثة.

4. **🔹 القنوات المخصصة 🔹**:
   - استخدم القنوات بشكل صحيح وفقًا للغرض المخصص لها.
   - لا تنشر محتوى خارج موضوع القناة.

5. **🔹 الخصوصية والأمان 🔹**:
   - يُمنع نشر معلومات شخصية عنك أو عن الآخرين.
   - احترم خصوصية الآخرين ولا تنشر محادثات خاصة دون إذن.

6. **🔹 احترام الإدارة 🔹**:
   - اتبع تعليمات المشرفين والإداريين.
   - لا تجادل في القرارات الإدارية في القنوات العامة.

7. **🔹 القوانين الإضافية 🔹**:
   - قد تُضاف قوانين جديدة حسب الحاجة، ويتعين على جميع الأعضاء الالتزام بها.
   - تابع الإعلانات للتحديثات على القوانين والسياسات.

### ✨ نصائح إضافية ✨:

- **🤝 التعاون والمساعدة**: ساعد الأعضاء الجدد وكن دائمًا متعاونًا.
- **⏳ التحلي بالصبر**: قد يواجه الأعضاء مشاكل تقنية أو أسئلة، كن صبورًا في التعامل معهم.

||@here @everyone||

نتمنى للجميع تجربة ممتعة وآمنة في السيرفر! 💫`;

const ANIME_WELCOME = ['anime girl waving', 'anime girl wave hand', 'anime girl hi wave', 'waving anime girl'];
const rulesChannel = (guild) =>
  guild.channels.cache.find((ch) => ch.isTextBased() && !ch.isThread() && ch.name.includes('قوانين')) ?? null;

// أمر الإدارة: /القوانين ينشر القوانين + GIF ترحيب أنمي في روم القوانين
export async function handleRulesInteraction(i) {
  if (!i.isChatInputCommand() || i.commandName !== 'القوانين') return false;
  if (!isBotAdmin(i)) {
    await i.reply({ content: 'هذا الأمر للإدارة بس 😄', flags: MessageFlags.Ephemeral });
    return true;
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const ch = i.options.getChannel('الروم') ?? rulesChannel(i.guild);
  if (!ch) {
    await i.editReply('ما لقيت روم القوانين 😅 (اسمه لازم يحتوي "قوانين" أو اختره من الخيارات)');
    return true;
  }
  const gif = await searchGif(ANIME_WELCOME[Math.floor(Math.random() * ANIME_WELCOME.length)]);
  await ch.send({
    content: RULES_TEXT,
    embeds: gif ? [new EmbedBuilder().setColor(0x3b82f6).setImage(gif)] : [],
    allowedMentions: { parse: ['everyone'] },
  });
  await i.editReply(`نشرت القوانين في <#${ch.id}> ✅${gif ? '' : ' (بدون GIF، ما لقيتش صورة أنمي)'}`);
  return true;
}
