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
const ROTATE_MS = 10_000;          // كل 10 ثواني GIF جديدة
const ROTATE_FOR_MS = 60 * 60_000; // تتوقف بعد ساعة وتبقى على آخر GIF
const POOL_SIZE = 8;               // نجيب 8 GIFs مرة وحدة، ونبدّل بينهم (ما نبحث كل 10 ثواني)
const rotations = new Map(); // channelId -> مؤقت التبديل

const rulesRowEmbed = (url) => (url ? [new EmbedBuilder().setColor(0x3b82f6).setImage(url)] : []);
const rulesRowEmbedFor = (url) => rulesRowEmbed(url);

const rulesChannel = (guild) =>
  guild.channels.cache.find((ch) => ch.isTextBased() && !ch.isThread() && ch.name.includes('قوانين')) ?? null;

// نجيب مجموعة GIFs أنمي مختلفة (بدون تكرار)
async function gifPool() {
  const results = await Promise.all(
    Array.from({ length: POOL_SIZE }, (_, k) => searchGif(ANIME_WELCOME[k % ANIME_WELCOME.length]))
  );
  return [...new Set(results.filter(Boolean))];
}

// تبديل الـGIF في رسالة القوانين كل 10 ثواني
function rotate(msg, pool) {
  const key = msg.channelId;
  clearInterval(rotations.get(key));
  let k = 0;
  const stop = () => { clearInterval(timer); rotations.delete(key); };
  const timer = setInterval(() => {
    k++;
    if (k * ROTATE_MS >= ROTATE_FOR_MS) return stop();
    msg.edit({ embeds: rulesRowEmbed(pool[k % pool.length]) }).catch(stop); // الرسالة انحذفت؟ نوقف
  }, ROTATE_MS);
  rotations.set(key, timer);
}

// أمر الإدارة: /القوانين ينشر القوانين + GIF أنمي (يتبدل كل 10 ثواني لمدة ساعة)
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
  const pool = await gifPool();
  const msg = await ch.send({
    content: RULES_TEXT,
    embeds: rulesRowEmbedFor(pool[0]),
    allowedMentions: { parse: ['everyone'] },
  });
  if (pool.length >= 2) rotate(msg, pool);
  await i.editReply(`نشرت القوانين في <#${ch.id}> ✅ ${pool.length >= 2 ? `الـGIF تتبدل كل 10 ثواني (${pool.length} صور) لمدة ساعة` : pool.length ? 'GIF وحدة بس ما لقيتش غيرها' : 'بدون GIF، ما لقيتش صور أنمي'}`);
  return true;
}
