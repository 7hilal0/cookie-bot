// فويس كوكي 🎙️: أي رسالة تنتهي بحرف V لحاله، ترد عليها برسالة صوتية.
// الصوت من Gemini TTS، وffmpeg يحوّله لـ OGG/Opus (الصيغة اللي يقبلها ديسكورد للفويس).
import { spawn } from 'node:child_process';

const MODELS = [process.env.GEMINI_TTS_MODEL, 'gemini-3.1-flash-tts-preview', 'gemini-2.5-flash-preview-tts'].filter(Boolean);
const VOICE = process.env.GEMINI_TTS_VOICE || 'Sulafat'; // صوت بنت
const USER_GAP = 60_000; // فويس واحد كل دقيقة لكل عضو (عشان حد Gemini المجاني)
const last = new Map();

// يرجع الكلام بدون V، أو null لو الرسالة ما تنتهي بـ V لحالها (كلمات مثل TV ما تنحسب)
export function voiceTrigger(content) {
  // المنشن بعد V (مثل: كيفك V @Cookie) ما يمنع التفعيل
  content = String(content).replace(/(\s*<@[!&]?\d+>)+\s*$/, '');
  const m = /^([\s\S]*?[^A-Za-z0-9\s])?\s*(?<![A-Za-z0-9])[Vv]$/.exec(String(content).trim());
  const said = m?.[1]?.trim() ?? '';
  if (m && said) return said;
  const spaced = /^([\s\S]*\S)\s+[Vv]$/.exec(String(content).trim());
  return spaced ? spaced[1].trim() : null;
}

export function canVoice(uid, now = Date.now()) {
  if (now - (last.get(uid) ?? 0) < USER_GAP) return false;
  last.set(uid, now);
  return true;
}

// نص ينقرأ: بدون منشنات وإيموجي وروابط
export const speakable = (text) => String(text ?? '')
  .replace(/<a?:\w+:\d+>|<[@#][!&]?\d+>|https?:\/\/\S+/g, '')
  .replace(/[\p{Extended_Pictographic}\uFE0F\u200D*_~`|>]/gu, '')
  .replace(/\s+/g, ' ').trim().slice(0, 400);

// Azure Speech الرسمي: يشتغل إذا انحطّ AZURE_SPEECH_KEY و AZURE_SPEECH_REGION
async function azureTts(text) {
  const voice = process.env.AZURE_SPEECH_VOICE || 'ar-DZ-AminaNeural';
  const xml = text.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const res = await fetch(`https://${process.env.AZURE_SPEECH_REGION}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': process.env.AZURE_SPEECH_KEY,
      'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'raw-24khz-16bit-mono-pcm',
      'User-Agent': 'cookie-bot',
    },
    body: `<speak version="1.0" xml:lang="ar-SA"><voice name="${voice}">${xml}</voice></speak>`,
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Azure TTS: ${res.status}`);
  const pcm = Buffer.from(await res.arrayBuffer());
  if (!pcm.length) throw new Error('Azure TTS: ما رجع صوت');
  return { pcm, rate: 24000 };
}

async function tts(text) {
  if (process.env.AZURE_SPEECH_KEY && process.env.AZURE_SPEECH_REGION) {
    try {
      return await azureTts(text);
    } catch (e) {
      console.warn('[voicemsg]', e?.message ?? e); // نرجع لقوقل
    }
  }
  let error;
  for (const model of MODELS) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY ?? '' },
      body: JSON.stringify({
        contents: [{ parts: [{ text }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } } },
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) { error = new Error(`TTS ${model}: ${res.status} ${(await res.text()).slice(0, 200)}`); continue; }
    const part = (await res.json()).candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData;
    if (!part) { error = new Error(`TTS ${model}: ما رجع صوت`); continue; }
    let pcm = Buffer.from(part.data, 'base64');
    if (pcm.subarray(0, 4).toString() === 'RIFF') pcm = pcm.subarray(44);
    return { pcm, rate: Number(/rate=(\d+)/.exec(part.mimeType ?? '')?.[1] ?? 24000) };
  }
  throw error;
}

export function toOgg(pcm, rate) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-loglevel', 'error', '-f', 's16le', '-ar', String(rate), '-ac', '1', '-i', 'pipe:0',
      '-c:a', 'libopus', '-b:a', '32k', '-ar', '48000', '-f', 'ogg', 'pipe:1']);
    const out = [], err = [];
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => err.push(d));
    p.on('error', reject);
    p.stdin.on('error', () => {});
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`ffmpeg: ${Buffer.concat(err)}`))));
    p.stdin.end(pcm);
  });
}

// شكل الموجة اللي يظهر في ديسكورد (لين 256 عيّنة من 0 إلى 255)
export function waveform(pcm) {
  const n = Math.floor(pcm.length / 2);
  const bars = Math.max(1, Math.min(256, n));
  const step = Math.max(1, Math.floor(n / bars));
  const out = Buffer.alloc(bars);
  for (let b = 0; b < bars; b++) {
    let peak = 0;
    for (let k = b * step; k < Math.min(n, (b + 1) * step); k++) peak = Math.max(peak, Math.abs(pcm.readInt16LE(k * 2)));
    out[b] = Math.min(255, Math.round((peak / 32767) * 255));
  }
  return out.toString('base64');
}

// يحول الكلام لصوت (مرة وحدة، ويصلح للروم الصوتي أو للرسالة الصوتية)
export async function synth(text) {
  const { pcm, rate } = await tts(text);
  return { pcm, rate, ogg: await toOgg(pcm, rate) };
}
// يرسل الكلام كرسالة صوتية ردّاً على m
export async function sendVoiceReply(m, { pcm, rate, ogg: data }) {
  await m.client.rest.post(`/channels/${m.channelId}/messages`, {
    body: {
      flags: 8192, // IS_VOICE_MESSAGE
      attachments: [{ id: '0', filename: 'voice-message.ogg', duration_secs: pcm.length / 2 / rate, waveform: waveform(pcm) }],
      message_reference: { message_id: m.id, fail_if_not_exists: false },
      allowed_mentions: { parse: [], replied_user: false },
    },
    files: [{ name: 'voice-message.ogg', data, contentType: 'audio/ogg' }],
  });
}
