// كوكي في الشات العام: يرد على السلام والتحية، وعلى آخر رسالة ما أحد رد عليها لو فهمها.
// ما يرد على اللي ما يفهمه، وما يكثر الكلام (حدود في الروم وحدود لكل عضو).
import { lurkReply } from './ai.js';

const GENERAL_ID = process.env.GENERAL_CHAT_ID || '1251478698901901382'; // الشات العام
const QUIET_MS = Number(process.env.LURK_QUIET_MS) || 90_000;            // لازم يهدأ الشات هالمدة قبل ما يفكر يرد
const LURK_GAP_MS = 5 * 60_000;                                           // بين كل رد تلقائي والثاني في الروم
const GREET_GAP_MS = 5 * 60_000;                                          // بين تحيتين لنفس العضو
const MAX_PER_HOUR = 10;
const MAX_AGE_MS = 10 * 60_000;                                           // ما يرد على رسالة أقدم من 10 دقايق

// تحية (رسالة قصيرة كلها سلام أو هلا)
const GREET = /^(?:يا\s*)?(?:(?:ال)?سلام(?:\s*عليكم)?(?:\s*ورحمة\s*الله(?:\s*وبركاته)?)?|سلامو?\s*عليكم|هلا(?:\s*والله)?(?:\s*فيكم)?|هلا\s*بالجميع|اهلين|أهلين|اهلا|أهلاً|اهلاً|مرحبا|مرحباً|مرحبتين|هلو|هاي|هلا\s*وغلا|صباح\s*(?:الخير|النور)|مساء\s*(?:الخير|النور)|كيف\s*الحال|شلونكم|شخباركم|hi+|hello+|hey+|hii+|sup|yo|salam|salaam|assalam(?:u)?\s*alaikum|good\s*(?:morning|evening))(?:\s*(?:everyone|all|guys|يا\s*شباب|يا\s*جماعة|جميعاً|للجميع|يا\s*ناس|يا\s*اهل\s*الشات))?[\s!.,،؟?~\u{1F300}-\u{1FAFF}\u2600-\u27BF]*$/iu;
const ISLAMIC = /سلام\s*عليكم|سلامو?\s*عليكم|^(?:ال)?سلام$|salam|salaam|alaikum/i;

const lastGreet = new Map();   // uid -> وقت آخر تحية
const timers = new Map();      // channelId -> مؤقت التفكير
const log = [];                // أوقات الردود التلقائية (لحد الساعة)
let lastLurkAt = 0;

export const _deps = { lurkReply };

const clean = (m) => m.content.replace(/<a?:\w+:\d+>/g, '').replace(/https?:\/\/\S+/g, '').trim();
const nameOf = (m) => m.member?.displayName ?? m.author.displayName ?? m.author.username;
const underLimit = () => { const t = Date.now(); while (log.length && t - log[0] > 3600_000) log.shift(); return log.length < MAX_PER_HOUR; };

// موجّهة لشخص ثاني؟ (منشن لغيرنا، أو رد على رسالة شخص غير كوكي)
async function directedAtOthers(m, client) {
  if ([...m.mentions.users.values()].some((u) => u.id !== client.user.id)) return true;
  if (m.mentions.everyone || m.mentions.roles?.size) return true;
  if (m.reference?.messageId) {
    const ref = m.mentions.repliedUser ?? (await m.fetchReference().then((r) => r.author).catch(() => null));
    if (ref && ref.id !== client.user.id) return true;
  }
  return false;
}

function greetingReply(m, text) {
  const t = text.toLowerCase();
  if (ISLAMIC.test(t)) return 'وعليكم السلام ورحمة الله وبركاته 🤍';
  if (/صباح/.test(t) || /morning/.test(t)) return 'صباح النور ☀️🍪';
  if (/مساء/.test(t) || /evening/.test(t)) return 'مساء النور 🌙🍪';
  const pool = [`هلا والله ${nameOf(m)} 👋🍪`, `يا هلا فيك ${nameOf(m)} 🍪`, `أهلين ${nameOf(m)} 👋`, `هلا بك 🤍🍪`];
  return pool[Math.floor(Math.random() * pool.length)];
}

export async function handleGeneralChat(m, client) {
  if (!m.guild || m.channelId !== GENERAL_ID || m.author.bot) return;
  if (m.type !== 0 && m.type !== 19) return; // رسالة عادية أو رد فقط
  const text = clean(m);
  if (!text) return;

  // 1) سلام وتحية: رد فوري
  if (text.length <= 40 && GREET.test(text)) {
    if (await directedAtOthers(m, client)) return;
    if (Date.now() - (lastGreet.get(m.author.id) ?? 0) < GREET_GAP_MS || !underLimit()) return;
    lastGreet.set(m.author.id, Date.now());
    log.push(Date.now());
    await m.reply({ content: greetingReply(m, text), allowedMentions: { repliedUser: false } }).catch((e) => console.warn('[lurk] greet:', e?.message));
    return;
  }

  // 2) باقي الرسائل: ننتظر لين يهدأ الشات، وبعدين نفكر في آخر رسالة
  clearTimeout(timers.get(m.channelId));
  const t = setTimeout(() => think(m, client).catch((e) => console.warn('[lurk]', e?.message ?? e)), QUIET_MS);
  t.unref?.();
  timers.set(m.channelId, t);
}

async function think(m, client) {
  const ch = m.channel;
  const now = Date.now();
  if (now - lastLurkAt < LURK_GAP_MS || !underLimit()) return;
  if (now - m.createdTimestamp > MAX_AGE_MS) return;
  if (ch.lastMessageId !== m.id) return; // أحد (أو بوت) تكلّم بعدها: ما نحتاج نرد
  const text = clean(m);
  if (text.length < 4 || (await directedAtOthers(m, client))) return;

  const recent = [...(await ch.messages.fetch({ limit: 8 })).values()].reverse();
  if (recent.at(-1)?.id !== m.id) return;
  const lines = recent.filter((x) => clean(x)).map((x) => `${x.author.id === client.user.id ? 'كوكي (أنت)' : nameOf(x)}: ${clean(x).slice(0, 300)}`);

  const reply = await _deps.lurkReply(lines, { guild: m.guild, member: m.member });
  if (!reply) return;
  if (ch.lastMessageId !== m.id) return; // تغيّر الوضع أثناء التفكير
  lastLurkAt = Date.now();
  log.push(lastLurkAt);
  await m.reply({ content: reply, allowedMentions: { parse: [], repliedUser: false } }).catch((e) => console.warn('[lurk] reply:', e?.message));
}
