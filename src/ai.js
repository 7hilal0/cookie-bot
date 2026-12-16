import { SYSTEM_PROMPT } from './personality.js';
import { knowledgeBlock } from './knowledge.js';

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

async function askGemini(system, msgs) {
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
        generationConfig: { maxOutputTokens: 800 },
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
export async function generate(system, msgs) {
  return PROVIDER === 'claude' ? askClaude(system, msgs) : askGemini(system, msgs);
}

export async function chat(channelId, userName, text) {
  const msgs = history.get(channelId) ?? [];
  msgs.push({ role: 'user', text: `${userName}: ${text}` });
  while (msgs.length > MAX_HISTORY) msgs.shift();
  while (msgs.length && msgs[0].role !== 'user') msgs.shift(); // لازم تبدأ برسالة مستخدم

  let reply;
  try {
    reply = (await generate(SYSTEM_PROMPT + knowledgeBlock(), msgs)) || '...';
  } catch (e) {
    msgs.pop(); // لا نحتفظ برسالة فشلت
    throw e;
  }
  msgs.push({ role: 'assistant', text: reply });
  history.set(channelId, msgs);
  return reply.slice(0, 1900);
}
