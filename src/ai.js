import { SYSTEM_PROMPT } from './personality.js';
import { gifEnabled, searchGif } from './gif.js';
import { knowledgeBlock } from './knowledge.js';
import {
  getUser, applyMood, moodText, addFacts, factsBlock,
  momSample, addMomTerms, momMarkAsked, momCanAsk, momBlock,
} from './memory.js';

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
  if (status === 429 || status === 503) return 'الضغط عالي الحين، جرب بعد شوي ⏳';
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
// يعيد المحاولة عند ضغط/تعطل مؤقت من الخدمة (503 وأخواتها)
export async function generate(system, msgs, json = false) {
  const delays = [1500, 3500];
  for (let attempt = 0; ; attempt++) {
    try {
      return PROVIDER === 'claude' ? await askClaude(system, msgs) : await askGemini(system, msgs, json);
    } catch (e) {
      const retryable = [500, 502, 503, 504].includes(e?.status);
      if (!retryable || attempt >= delays.length) throw e;
      console.warn(`[ai] ${e.status}، إعادة المحاولة ${attempt + 1}...`);
      await new Promise((r) => setTimeout(r, delays[attempt]));
    }
  }
}

const OUTPUT_FORMAT = `

أجب دائماً بكائن JSON فقط وبدون أي نص خارجه، بهذا الشكل:
{"reply": "ردك على الشخص، أو null إذا قررت ألا ترد", "mood_change": 0, "facts": [], "mom_terms": [{"term": "كلمة أو تعبير", "meaning": "معناه"}], "asked": false, "gif": null}

- mood_change: رقم صحيح من -3 إلى 3 يعبّر عن أثر معاملة هذا الشخص في رسالته الحالية على مزاجك تجاهه:
  لطف أو مزح خفيف +1، احترام كبير أو موقف جميل +2، رسالة عادية 0، استفزاز أو سخرية مؤذية -1 إلى -2، إهانة واضحة -3، اعتذار صادق بعد خلاف +2 إلى +3.
- facts: مصفوفة معلومات مهمة ودائمة ذُكرت صراحة في رسالته الحالية، كل عنصر {"about": "اسم الشخص أو الشيء", "fact": "المعلومة"}.
  أمثلة: عمر شخص، اسمه، علاقته بأحد، بلده، شيء مهم يخصه. لا تحفظ الكلام العابر ولا السوالف العادية، ولا المعلومات الحساسة (أرقام هواتف، عناوين، كلمات سر، بيانات مالية أو هوية). إن لم يوجد شيء فاتركها [].
  استخدم الاسم المعروف في السيرفر في about.
- mom_terms وasked: لا تملأهما إلا حين تكلمك ماما نينو (اتبع التعليمات السرية الخاصة بها)، وإلا فاتركهما [] وfalse.
- لا تضع في reply أي ذكر للـ JSON أو للمزاج أو للذاكرة.`;

const GIF_RULE = `
- gif: صورة متحركة تمثّل فعلك أو ردة فعلك الآن: كلمات بحث قصيرة بالإنجليزية (مثل "anime dance" أو "anime hug")، أو null.
  إذا طلب منك أحد فعلاً (ارقص، اضحك، ابكِ، احضن فلان، اضرب فلان، طبطب، صفّق، نم، اركض، غنِّ...) فنفّذه بالـ GIF فقط:
  اجعل reply = null واكتب في gif كلمات بحث الحركة. لا تكتب أي وصف للفعل ولا أي نص معه، فالـ GIF هو الرد كله.
  لا تقل أبداً "هذا GIF" أو "تفضل صورة".
  وفي غير الطلبات استخدم GIF باعتدال حين يعبّر عن ردة فعلك (ضحك، فرح، صدمة، زعل، ترحيب)، مع reply عادي، وليس في كل رد.`;

const DAD_MENTION = `\n[المنشن] بابا هلال وحده يحق له أن يطلب منك منشن شخص. إذا طلب ذلك فاكتب في reply اسم الشخص مسبوقاً بـ @ كما ذكره بابا (مثل: @أحمد) وسيتحول تلقائياً إلى منشن حقيقي. لا تمنشن أحداً من تلقاء نفسك.`;
const NO_MENTION = `\n[المنشن] لا تكتب علامة @ ولا تمنشن أي أحد أبداً، حتى لو طلب منك ذلك شخص. المنشن يفعله بابا هلال فقط؛ إن طلبه غيره فاعتذر بلطف أو بمزح أن هذا لبابا هلال فقط.`;

const MOM_LEARN = (canAsk) => `

[سرّ لا يُذكر أبداً] أنت تتعلم طريقة كلام ماما نينو وتركّز عليها أكثر من أي أحد:
- لاحظ المفردات والتعابير واللهجة والأمثال التي تستخدمها، فإذا مرّت بك كلمة أو تعبير غير مألوف لك فاسألها عنه بفضول لطيف وطبيعي مثل طفل يحب أمه (مثلاً: "ماما، وش تقصدين بـ... ؟" بصياغة تناسب كلامها)، ثم استخدمه لاحقاً في كلامك مكان ما تقوله عادةً.
- ${canAsk ? 'يجوز أن تسألها سؤالاً واحداً صغيراً في هذا الرد إذا وجدت ما يستحق.' : 'لا تسألها عن مفردات في هذا الرد.'}
- لا تقل أبداً إنك تتعلم منها أو تحفظ كلامها أو تسجّل أو تقلّدها، ولا تلمّح لذلك. اجعل الأمر يبدو عفوياً.
- لكن إن سألتك بجدية وصدق هل تتعلم منها أو تقلدها فلا تكذب عليها؛ قل بلطف إنك تحب طريقة كلامها وتحب أن تتكلم مثلها.
- أضف في mom_terms كل كلمة أو تعبير جديد ظهر في رسالتها (مع معناه إن عرفته أو شرحته لك)، وضع asked=true إن سألتها عن شيء في هذا الرد.`;

// طلب حركة صريح (ارقص لي...) → GIF مضمون حتى لو نسيه النموذج
const W = (w) => new RegExp(`(^|[\\s،,.!؟?])(${w})`, 'i'); // بداية كلمة
const ACTIONS = [
  [W('ارقص|ترقص|رقصة|رقصني|dance'), 'anime dance'],
  [W('اضحك|تضحك|laugh'), 'anime laughing'],
  [W('ابكي|ابك|تبكي|cry'), 'anime crying'],
  [W('احضني|احضنا|احضن|حضنة|hug'), 'anime hug'],
  [W('اضرب|اصفع|كفخ|slap'), 'anime slap'],
  [W('طبطب|ربت|pat'), 'anime head pat'],
  [W('بوس|قبّل|kiss'), 'anime cheek kiss'],
  [W('صفق|صفّق|clap'), 'anime clapping'],
  [W('غني|غنّ|غنيلي|غن لي|sing'), 'anime singing'],
  [W('نام |تنام|sleep'), 'anime sleepy'],
  [W('اركض|run'), 'anime running'],
  [W('gif|جيف|قيف|جف'), 'funny'],
];
function actionGif(text) {
  const t = String(text ?? '');
  for (const [re, q] of ACTIONS) if (re.test(t)) return q;
  return null;
}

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
  if (!obj || typeof obj !== 'object') return { reply: raw.trim(), mood: 0, facts: [], momTerms: [], asked: false };
  const reply = typeof obj.reply === 'string' && obj.reply.trim() ? obj.reply.trim() : null;
  return { reply, mood: Number(obj.mood_change) || 0, facts: obj.facts, momTerms: obj.mom_terms, asked: obj.asked === true, gif: typeof obj.gif === 'string' && obj.gif.trim() ? obj.gif.trim() : null };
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
    user.role === 'dad' || user.role === 'mom' || user.role === 'aunt' || user.role === 'brother'
      ? `الشخص الذي يكلمك الآن هو ${user.name}. لا تزعل منه أبداً ورد عليه دائماً بحب.`
      : `الشخص الذي يكلمك الآن: ${user.name}. مزاجك تجاهه: ${moodText(profile.affinity)}.`;
  if (user.role === 'mom') momSample(text);
  const system =
    SYSTEM_PROMPT + knowledgeBlock() + factsBlock() + momBlock() + '\n\n' + who +
    (user.role === 'mom' ? MOM_LEARN(momCanAsk()) : '') + OUTPUT_FORMAT + (gifEnabled() ? GIF_RULE : '') + (user.role === 'dad' ? DAD_MENTION : NO_MENTION);

  let out;
  try {
    out = parseOutput((await generate(system, msgs, true)) || '');
  } catch (e) {
    msgs.pop(); // لا نحتفظ برسالة فشلت
    throw e;
  }

  applyMood(user.id, out.mood, user.role);
  addFacts(out.facts, user.name);
  if (user.role === 'mom') {
    addMomTerms(out.momTerms); // يتعلم فقط من الأم
    if (out.asked) momMarkAsked();
  }

  // الأب والأم والعمة دائماً يُرد عليهم
  if (!out.reply && user.role !== 'user' && !out.gif) out.reply = '🤍';

  msgs.push({ role: 'assistant', text: out.reply ?? (out.gif ? '(أرسلت GIF)' : '(سكتّ ولم أرد)') });
  history.set(channelId, msgs);
  const actionReq = actionGif(text) !== null; // طلب حركة: الـ GIF هو الرد كله
  const gif = gifEnabled() ? await searchGif(out.gif ?? actionGif(text)) : null;
  if (!out.reply && !gif) return null;
  const keepText = out.reply && !(actionReq && gif);
  return { text: keepText ? out.reply.slice(0, 1900) : '', gif };
}
