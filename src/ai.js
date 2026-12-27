import { serverMap } from './servermap.js';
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
// نموذج احتياطي يُجرَّب إذا كان النموذج الأساسي مضغوطاً (503)
const GEMINI_FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL || '';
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

// شكل الرد المطلوب من Gemini (يمنع الـ JSON المكسور)
// gif قبل الحقول الطويلة، وحقول ماما لا تُطلب إلا معها: النموذج كان يملؤها حشواً حتى ينقطع الرد ويضيع الـ GIF
const replySchema = (mom) => ({
  type: 'OBJECT',
  properties: {
    reply: { type: 'STRING', nullable: true },
    gif: { type: 'STRING', nullable: true },
    mood_change: { type: 'INTEGER' },
    facts: { type: 'ARRAY', items: { type: 'OBJECT', properties: { about: { type: 'STRING' }, fact: { type: 'STRING' } } } },
    ...(mom ? {
      asked: { type: 'BOOLEAN' },
      mom_terms: { type: 'ARRAY', items: { type: 'OBJECT', properties: { term: { type: 'STRING' }, meaning: { type: 'STRING' } } } },
    } : {}),
  },
  required: ['reply', 'mood_change'],
  propertyOrdering: ['reply', 'gif', 'mood_change', 'facts', ...(mom ? ['asked', 'mom_terms'] : [])],
});

async function askGemini(system, msgs, json = false, model = GEMINI_MODEL, maxTokens = 1000) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY ?? '' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: msgs.map((m) => ({
          role: m.role === 'user' ? 'user' : 'model',
          parts: [{ text: m.text }],
        })),
        generationConfig: { maxOutputTokens: maxTokens, ...(json ? { responseMimeType: 'application/json', responseSchema: replySchema(json === 'mom') } : {}) },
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

// احتياطي: Groq (المجاني) يرد إذا Gemini خلصت حصته أو تعطل. يشتغل فقط مع GROQ_API_KEY
// حد Groq المجاني للتوكنز صغير، فنقص التعليمات (نبقي أولها وآخرها) ونرسل آخر 6 رسائل
const clip = (s, n = 5000) => (s.length > n * 2 ? `${s.slice(0, n)}\n…\n${s.slice(-n)}` : s);
async function askGroq(system, msgs, json) {
  let last;
  for (const model of (process.env.GROQ_MODEL || 'openai/gpt-oss-120b,qwen/qwen3.8-27b').split(',')) {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      body: JSON.stringify({
        model: model.trim(),
        messages: [{ role: 'system', content: clip(system) }, ...msgs.slice(-6).map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text }))],
        max_completion_tokens: 1000,
        ...(model.includes('gpt-oss') ? { reasoning_effort: 'low' } : {}),
        ...(json ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = await res.text();
    if (res.ok) return JSON.parse(body).choices?.[0]?.message?.content || '';
    last = httpError(res, body);
    console.warn(`[ai] groq ${model}: ${res.status}`);
  }
  throw last;
}

// احتياطي: OpenRouter. يشتغل فقط مع OPENROUTER_API_KEY، والافتراضي النماذج المجانية فقط
async function askOpenRouter(system, msgs, json) {
  let last;
  // openrouter/free يختار نموذجاً مجانياً عشوائياً وبعضها يعلّق، فنجربه مرتين بمهلة قصيرة
  for (const model of (process.env.OPENROUTER_MODEL || 'openrouter/free,openrouter/free').split(',')) {
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` },
        body: JSON.stringify({
          model: model.trim(),
          messages: [{ role: 'system', content: system }, ...msgs.map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text }))],
          max_tokens: 2000, // نماذج التفكير تستهلك جزءاً منها قبل الرد
          ...(json ? { response_format: { type: 'json_object' } } : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const body = await res.text();
      if (!res.ok) throw httpError(res, body);
      const text = JSON.parse(body).choices?.[0]?.message?.content;
      if (text) return text;
      throw new Error('رد فاضي');
    } catch (e) {
      last = e;
      console.warn(`[ai] openrouter ${model}: ${e.status ?? e.message}`);
    }
  }
  throw last;
}

// يجرب الاحتياطيات اللي لها مفتاح بالترتيب
const spares = () => [
  process.env.OPENROUTER_API_KEY && askOpenRouter,
  process.env.GROQ_API_KEY && askGroq,
].filter(Boolean);
async function askSpare(system, msgs, json) {
  let last;
  for (const ask of spares()) {
    try { return await ask(system, msgs, json); } catch (e) { last = e; }
  }
  throw last;
}

// طلب واحد للنموذج بتعليمات ورسائل مخصصة
// json: false نص عادي، true رد JSON، 'mom' رد JSON مع حقول ماما
// يعيد المحاولة عند ضغط/تعطل مؤقت من الخدمة (503 وأخواتها)
// spare: false = لا يستخدم الاحتياطي (حصته قليلة ونخليها للسوالف)
export async function generate(system, msgs, json = false, { spare: useSpare = true, maxTokens } = {}) {
  const delays = [2000, 5000];
  for (let attempt = 0; ; attempt++) {
    // في آخر محاولة نجرب النموذج الاحتياطي إن وُجد
    const model = attempt === delays.length && GEMINI_FALLBACK_MODEL ? GEMINI_FALLBACK_MODEL : GEMINI_MODEL;
    try {
      return PROVIDER === 'claude' ? await askClaude(system, msgs) : await askGemini(system, msgs, json, model, maxTokens);
    } catch (e) {
      const retryable = [429, 500, 502, 503, 504].includes(e?.status);
      const spare = useSpare && retryable && PROVIDER !== 'claude' && spares().length > 0;
      // 429 = الحصة خلصت: ما ننتظر، نروح للاحتياطي فوراً
      if (spare && (e.status === 429 || attempt >= delays.length)) {
        return askSpare(system, msgs, json).catch(() => { throw e; });
      }
      // حصة خالصة وبدون احتياطي مسموح: الإعادة تضيّع طلبات بس
      if (!retryable || attempt >= delays.length || (!useSpare && e.status === 429)) throw e;
      console.warn(`[ai] ${e.status}، إعادة المحاولة ${attempt + 1}...`);
      await new Promise((r) => setTimeout(r, delays[attempt]));
    }
  }
}

const outputFormat = (mom) => `

أجب دائماً بكائن JSON فقط وبدون أي نص خارجه، بهذا الشكل:
{"reply": "ردك على الشخص، أو null إذا قررت ألا ترد", "gif": null, "mood_change": 0, "facts": []${mom ? ', "asked": false, "mom_terms": [{"term": "كلمة أو تعبير", "meaning": "معناه"}]' : ''}}

- mood_change: رقم صحيح من -3 إلى 3 يعبّر عن أثر معاملة هذا الشخص في رسالته الحالية على مزاجك تجاهه:
  لطف أو مزح خفيف +1، احترام كبير أو موقف جميل +2، رسالة عادية 0، استفزاز أو سخرية مؤذية -1 إلى -2، إهانة واضحة -3، اعتذار صادق بعد خلاف +2 إلى +3.
- facts: مصفوفة معلومات مهمة ودائمة ذُكرت صراحة في رسالته الحالية، كل عنصر {"about": "اسم الشخص أو الشيء", "fact": "المعلومة"}.
  أمثلة: عمر شخص، اسمه، علاقته بأحد، بلده، شيء مهم يخصه. لا تحفظ الكلام العابر ولا السوالف العادية، ولا المعلومات الحساسة (أرقام هواتف، عناوين، كلمات سر، بيانات مالية أو هوية). إن لم يوجد شيء فاتركها [].
  استخدم الاسم المعروف في السيرفر في about.
${mom ? '- mom_terms وasked: اتبع التعليمات السرية الخاصة بماما نينو.\n' : ''}- لا تضع في reply أي ذكر للـ JSON أو للمزاج أو للذاكرة.`;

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
// يُعتبر طلب حركة فقط إذا بدأت الرسالة بالفعل (بعد "كوكي" أو "يا" اختيارياً)
// وليست نفياً أو سؤالاً، مثل: "لا تضحك" أو "ليش تبكي؟" أو "هل ترقص؟"
const NEGATION = /^(لا|ما|ليش|لماذا|ليه|هل|مو|مب|don'?t|why|do you)(\s|$)/i;
// كلمات تمهيد ولطف قبل الفعل: "طيب ممكن ترقص" = "ارقص"
const FILLER = /^(طيب|طب|اوكي|ok|يلا|يالله|ممكن|لو\s+سمحت|بليز|please|plz|pls|تقدر|تكدر|تقدري|حبيبي|بابا|can\s+you|could\s+you|يا)(\s+|[،,]\s*)/i;
// "ممكن/تقدر ترقص؟" طلب مهذب وليس سؤالاً
const POLITE = /(^|\s)(ممكن|تقدر|تكدر|تقدري|لو\s+سمحت|بليز|please|plz|pls|can\s+you|could\s+you)(\s|$)/i;
function actionGif(text) {
  let t = String(text ?? '').trim().replace(/^(يا\s+)?(كوكي|cookie)[\s،,]*/i, '').replace(/^يا\s+/, '');
  const polite = POLITE.test(t);
  for (let i = 0; i < 5 && FILLER.test(t); i++) t = t.replace(FILLER, '').trim();
  t = t.replace(/^(يا\s+)?(كوكي|cookie)[\s،,]*/i, '').trim();
  if (!t || NEGATION.test(t) || (!polite && /[؟?]\s*$/.test(t))) return null;
  const head = t.split(/\s+/).slice(0, 2).join(' '); // أول كلمتين فقط
  for (const [re, q] of ACTIONS) if (re.test(head)) return q;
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
  if (!obj || typeof obj !== 'object') {
    // JSON مقطوع أو مكسور: نحاول نطلع نص الرد فقط، ولا نعرض JSON للأعضاء أبداً
    const m = raw.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)/);
    const looksJson = /^\s*[{\[]/.test(raw);
    const reply = m ? m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"').trim() : looksJson ? null : raw.trim();
    console.warn('[ai] رد غير صالح من النموذج:', raw.slice(0, 200));
    // الـ GIF والمزاج غالباً سليمان قبل مكان الكسر، فلا نضيّعهما
    const gif = raw.match(/"gif"\s*:\s*"([^"\\]+)"/)?.[1].trim() || null;
    const mood = Number(raw.match(/"mood_change"\s*:\s*(-?\d+)\s*[,}]/)?.[1]) || 0;
    return { reply: reply || null, mood, facts: [], momTerms: [], asked: false, gif, broken: true };
  }
  const reply = typeof obj.reply === 'string' && obj.reply.trim() ? obj.reply.trim() : null;
  return { reply, mood: Number(obj.mood_change) || 0, facts: obj.facts, momTerms: obj.mom_terms, asked: obj.asked === true, gif: typeof obj.gif === 'string' && obj.gif.trim() ? obj.gif.trim() : null };
}

// سطر في سجل Railway لكل محادثة، لمراجعة الردود وتحسينها لاحقاً (يُطفأ بـ CHAT_LOG=0)
function logChat(user, text, reply, gif, error, mood = 0) {
  if (process.env.CHAT_LOG === '0') return;
  const cut = (s) => (s == null ? null : String(s).replace(/\s+/g, ' ').slice(0, 300));
  console.log('[chat] ' + JSON.stringify({ who: user.name, role: user.role, msg: cut(text), reply: cut(reply), gif: gif ?? null, mood, error: error ?? null }));
}

// user = { id, username, name, role: 'dad' | 'mom' | 'user' }
// يرجع null إذا قرر كوكي ألا يرد
export async function chat(channelId, user, text, place = {}) {
  const profile = getUser(user);
  const msgs = history.get(channelId) ?? [];
  const userMsg = { role: 'user', text: `${user.name}: ${text}` };
  msgs.push(userMsg);
  history.set(channelId, msgs);
  while (msgs.length > MAX_HISTORY) msgs.shift();
  while (msgs.length && msgs[0].role !== 'user') msgs.shift(); // لازم تبدأ برسالة مستخدم

  const who =
    user.role === 'dad' || user.role === 'mom' || user.role === 'aunt' || user.role === 'brother' || user.role === 'grandma'
      ? `الشخص الذي يكلمك الآن هو ${user.name}. لا تزعل منه أبداً ورد عليه دائماً بحب.`
      : `الشخص الذي يكلمك الآن: ${user.name}. مزاجك تجاهه: ${moodText(profile.affinity)}.`;
  if (user.role === 'mom') momSample(text);
  const system =
    SYSTEM_PROMPT + knowledgeBlock() + factsBlock() + momBlock() + serverMap(place.guild, place.member) + '\n\n' + who +
    (user.role === 'mom' ? MOM_LEARN(momCanAsk()) : '') + outputFormat(user.role === 'mom') + (gifEnabled() ? GIF_RULE : '') + (user.role === 'dad' ? DAD_MENTION : NO_MENTION);

  // طلب حركة صريح: نفحص كلام العضو نفسه (place.said) بدون سياق الرسالة المردود عليها
  const action = gifEnabled() ? actionGif(place.said ?? text) : null;

  let out;
  try {
    // نسخة ثابتة من المحادثة: رسائل الآخرين التي تصل أثناء الانتظار لا تخرّب الطلب
    // (كان هذا يسبب خطأ 400: Requests ending with a model turn)
    const snapshot = [...msgs];
    const ask = async () => parseOutput((await generate(system, snapshot, user.role === 'mom' ? 'mom' : true)) || '');
    out = await ask();
    // رد فاضي أو مكسور بالكامل: محاولة ثانية بدل قلب بلا معنى
    if (out.broken && !out.reply && !out.gif && !action) out = await ask();
  } catch (e) {
    const idx = msgs.indexOf(userMsg); // نحذف رسالتنا نحن فقط
    if (idx !== -1) msgs.splice(idx, 1);
    logChat(user, text, null, null, e?.status ?? 'error');
    throw e;
  }

  out.gif ??= action;

  applyMood(user.id, out.mood, user.role);
  addFacts(out.facts, user.name);
  if (user.role === 'mom') {
    addMomTerms(out.momTerms); // يتعلم فقط من الأم
    if (out.asked) momMarkAsked();
  }

  // العائلة كلها دائماً يُرد عليهم
  if (!out.reply && user.role !== 'user' && !out.gif) out.reply = '🤍';

  // الرد يوضع مباشرة بعد رسالة الشخص (حتى لو وصلت رسائل أخرى أثناء الانتظار)
  const at = msgs.indexOf(userMsg);
  msgs.splice(at === -1 ? msgs.length : at + 1, 0, { role: 'assistant', text: out.reply ?? (out.gif ? '(أرسلت GIF)' : '(سكتّ ولم أرد)') });
  const gif = gifEnabled() ? await searchGif(out.gif) : null;
  logChat(user, text, out.reply, out.gif, null, out.mood);
  if (!out.reply && !gif) return null;
  const keepText = out.reply && !(action && gif); // طلب حركة صريح: الـ GIF هو الرد كله
  return { text: keepText ? out.reply.slice(0, 1900) : '', gif };
}

// ===== وضع المتابعة في الشات العام: رد على رسالة ما أحد ناداك فيها (أو سكوت) =====
const LURK_RULES = `

[وضع المتابعة] هذي آخر رسائل الشات العام، وما أحد ناداك أو منشنك. آخر سطر هو آخر رسالة، ولسا ما أحد رد عليها. قرّر: هل تقدر ترد عليها ردّاً طبيعياً وحقيقياً؟
- رد فقط إذا فهمت الرسالة بوضوح وعندك شي تقوله فعلاً: سؤال تعرف جوابه، سلام، سالفة تقدر تتفاعل معها، أو شي عن السيرفر وأوامرك.
- اجعل reply = null إذا: الرسالة غامضة أو ما فهمتها، سوالف أو نكت داخلية بين أشخاص، كلام موجّه لشخص معين، موضوع ما تعرف عنه، أو حسيت إنك ما تقدر ترد بشكل حقيقي. السكوت أفضل بكثير من رد مخمَّن أو سخيف.
- ردك قصير جداً (سطر أو سطرين). لا تعتذر، ولا تقول إنك تراقب الشات أو إنك ما ناداك أحد.
- اجعل gif = null دائماً.`;

// lines: سطور "الاسم: النص" من الأقدم للأحدث. يرجع نص الرد أو null إذا قرر السكوت.
export async function lurkReply(lines, place = {}) {
  const system = SYSTEM_PROMPT + knowledgeBlock() + serverMap(place.guild, place.member) + LURK_RULES + outputFormat(false) + NO_MENTION;
  const out = parseOutput((await generate(system, [{ role: 'user', text: lines.join('\n') }], true)) || '');
  const reply = out.reply?.trim();
  if (!reply || /^null$/i.test(reply)) return null;
  return reply.replace(/@(everyone|here)/gi, '').slice(0, 1500);
}
