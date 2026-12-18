import fs from 'node:fs';
import path from 'node:path';
import { EmbedBuilder, MessageFlags } from 'discord.js';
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

// الحالة تتحفظ في ملف، عشان لو البوت عاود يشتغل (نشر تحديث مثلاً) التبديل يكمل
const STATE_FILE = path.join(process.env.DATA_DIR || './data', 'rules-gif.json');
const saveState = (st) => {
  try { fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true }); fs.writeFileSync(STATE_FILE, JSON.stringify(st)); }
  catch (e) { console.warn('[rules] تعذر حفظ الحالة:', e?.message ?? e); }
};
const clearState = () => { try { fs.rmSync(STATE_FILE, { force: true }); } catch {} };

// تبديل الـGIF في رسالة القوانين كل 10 ثواني، لمدة ساعة من وقت البداية
function rotate(msg, pool, startedAt = Date.now()) {
  const key = msg.channelId;
  clearInterval(rotations.get(key));
  const until = startedAt + ROTATE_FOR_MS;
  saveState({ channelId: msg.channelId, messageId: msg.id, pool, startedAt, until });
  const stop = () => { clearInterval(timer); rotations.delete(key); clearState(); };
  const tick = () => {
    if (Date.now() >= until) return stop();
    const k = Math.floor((Date.now() - startedAt) / ROTATE_MS); // نفس الصورة حسب الوقت، حتى بعد الاستئناف
    msg.edit({ embeds: rulesRowEmbed(pool[k % pool.length]) }).catch(stop); // الرسالة انحذفت؟ نوقف
  };
  const timer = setInterval(tick, ROTATE_MS);
  rotations.set(key, timer);
}

// عند تشغيل البوت: إذا فيه تبديل ما خلصش، نكمّله
export async function resumeRules(client) {
  let st;
  try { st = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return; }
  if (!st?.pool?.length || st.until <= Date.now()) return clearState();
  try {
    const ch = await client.channels.fetch(st.channelId);
    const msg = await ch.messages.fetch(st.messageId);
    rotate(msg, st.pool, st.startedAt);
    console.log('[rules] رجّعت تبديل الـGIF في القوانين');
  } catch (e) {
    console.warn('[rules] تعذر استئناف التبديل:', e?.message ?? e);
    clearState();
  }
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
