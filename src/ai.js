import Anthropic from '@anthropic-ai/sdk';
import { SYSTEM_PROMPT } from './personality.js';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
const MAX_HISTORY = 20;

const SYSTEM = SYSTEM_PROMPT;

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
  if (status === 401) return 'مفتاح Anthropic غير صحيح 🔑';
  if (status === 402 || /credit|balance/i.test(err?.message ?? '')) return 'رصيد الذكاء الاصطناعي خلص 😢';
  if (status === 429) return 'الضغط عالي الحين، جرب بعد شوي ⏳';
  return 'صار خطأ، حاول مرة ثانية 😅';
}

// ذاكرة لكل قناة
const history = new Map();

export function resetHistory(channelId) {
  history.delete(channelId);
}

export async function chat(channelId, userName, text) {
  const msgs = history.get(channelId) ?? [];
  msgs.push({ role: 'user', content: `${userName}: ${text}` });
  while (msgs.length > MAX_HISTORY) msgs.shift();
  // يجب أن تبدأ المحادثة برسالة مستخدم
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();

  const res = await client.messages.create({
    model: MODEL,
    max_tokens: 800,
    system: SYSTEM,
    messages: msgs,
  });
  const reply = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n') || '...';
  msgs.push({ role: 'assistant', content: reply });
  history.set(channelId, msgs);
  return reply.slice(0, 1900);
}
