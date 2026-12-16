import { SYSTEM_PROMPT } from './personality.js';
import { knowledgeBlock } from './knowledge.js';
import { getUser, applyMood, moodText, addFacts, factsBlock } from './memory.js';

// المزود: gemini (افتراضي، مجاني) أو claude
const PROVIDER = (process.env.AI_PROVIDER || 'gemini').toLowerCase();
const MAX_HISTORY = 20;

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const CLAUDE_MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';

// حد زمني: 5 رسائل لكل مستخدم كل دقيقة
const hits = new Map();
export function rateLimited(userId, max = 5, windowMs = 60_000) {
  const now = Date.now();
  const list = (hits.get(userId) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= max) { hits.set(userId, list); return true; }
  list.push(now);
  hits.set(userId, list);
  return false;
}

export function friendlyError(err) {
  const status = err?.status;
  if (status === 401 || status === 403) return 'مفتاح الذكاء الاصطناعي غير صحيح 🔑';
  if (status === 402) return 'رصيد الذكاء الاصطناعي خلص 😢';
  if (status === 429) return 'الضغط عالي الحين، جرب بعد شوي ⏳';
  return 'صار خطأ، حاول مرة ثانية 😅';
}

function httpError(res, body) {
  const e = new Error(`API ${res.status}: ${body.slice(0, 300)}`);
  e.status = res.status;
  return e;
}

// ذاكرة لكل قناة: [{ role: 'user' | 'assistant', text }]
const history = new Map();
export function resetHistory(channelId) {
  history.delete(channelId);
}

async function askGemini(system, msgs, json = false) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY ?? '' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: msgs.map((m) => ({
          role: m.role === 'user' ? 'user' : 'model',
          parts: [{ text: m.text }],
        })),
        generationConfig: { maxOutputTokens: 1000, ...(json ? { responseMimeType: 'application/json' } : {}) },
      }),
    }
  );
  const body = await res.text();
  if (!res.ok) throw httpError(res, body);
  const data = JSON.parse(body);
  return data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') || '';
}

async function askClaude(system, msgs) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY ?? '',
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: CLAUDE_MODEL,
      max_tokens: 800,
      system,
      messages: msgs.map((m) => ({ role: m.role, content: m.text })),
    }),
  });
  const body = await res.text();
  if (!res.ok) throw httpError(res, body);
  return JSON.parse(body).content?.filter((b) => b.type === 'text').map((b) => b.text).join('\n') || '';
}

// طلب واحد للنموذج بتعليمات ورسائل مخصصة
export async function generate(system, msgs, json = false) {
  return PROVIDER === 'claude' ? askClaude(system, msgs) : askGemini(system, msgs, json);
}

const OUTPUT_FORMAT = `

أجب دائماً بكائن JSON فقط وبدون أي نص خارجه، بهذا الشكل:
{"reply": "ردك على الشخص، أو null إذا قررت ألا ترد", "mood_change": 0, "facts": []}

- mood_change: رقم صحيح من -3 إلى 3 يعبّر عن أثر معاملة هذا الشخص في رسالته الحالية على مزاجك تجاهه:
  لطف أو مزح خفيف +1، احترام كبير أو موقف جميل +2، رسالة عادية 0، استفزاز أو سخرية مؤذية -1 إلى -2، إهانة واضحة -3، اعتذار صادق بعد خلاف +2 إلى +3.
- facts: مصفوفة معلومات مهمة ودائمة ذُكرت صراحة في رسالته الحالية، كل عنصر {"about": "اسم الشخص أو الشيء", "fact": "المعلومة"}.
  أمثلة: عمر شخص، اسمه، علاقته بأحد، بلده، شيء مهم يخصه. لا تحفظ الكلام العابر ولا السوالف العادية، ولا المعلومات الحساسة (أرقام هواتف، عناوين، كلمات سر، بيانات مالية أو هوية). إن لم يوجد شيء فاتركها [].
  استخدم الاسم المعروف في السيرفر في about.
- لا تضع في reply أي ذكر للـ JSON أو للمزاج أو للذاكرة.`;

function parseOutput(raw) {
  const tryParse = (t) => {
    try {
      return JSON.parse(t);
    } catch {
      return null;
    }
  };
  let obj = tryParse(raw.trim());
  if (!obj) {
    const m = raw.match(/\{[\s\S]*\}/);
    if (m) obj = tryParse(m[0]);
  }
  if (!obj || typeof obj !== 'object') return { reply: raw.trim(), mood: 0, facts: [] };
  const reply = typeof obj.reply === 'string' && obj.reply.trim() ? obj.reply.trim() : null;
  return { reply, mood: Number(obj.mood_change) || 0, facts: obj.facts };
}

// user = { id, username, name, role: 'dad' | 'mom' | 'user' }
// يرجع null إذا قرر كوكي ألا يرد
export async function chat(channelId, user, text) {
  const profile = getUser(user);
  const msgs = history.get(channelId) ?? [];
  msgs.push({ role: 'user', text: `${user.name}: ${text}` });
  while (msgs.length > MAX_HISTORY) msgs.shift();
  while (msgs.length && msgs[0].role !== 'user') msgs.shift(); // لازم تبدأ برسالة مستخدم

  const who =
    user.role === 'dad' || user.role === 'mom'
      ? `الشخص الذي يكلمك الآن هو ${user.name}. لا تزعل منه أبداً ورد عليه دائماً بحب.`
      : `الشخص الذي يكلمك الآن: ${user.name}. مزاجك تجاهه: ${moodText(profile.affinity)}.`;
  const system = SYSTEM_PROMPT + knowledgeBlock() + factsBlock() + '\n\n' + who + OUTPUT_FORMAT;

  let out;
  try {
    out = parseOutput((await generate(system, msgs, true)) || '');
  } catch (e) {
    msgs.pop(); // لا نحتفظ برسالة فشلت
    throw e;
  }

  applyMood(user.id, out.mood, user.role);
  addFacts(out.facts, user.name);

  // الأب والأم دائماً يُرد عليهما
  if (!out.reply && (user.role === 'dad' || user.role === 'mom')) out.reply = '🤍';

  msgs.push({ role: 'assistant', text: out.reply ?? '(سكتّ ولم أرد)' });
  history.set(channelId, msgs);
  return out.reply ? out.reply.slice(0, 1900) : null;
}
