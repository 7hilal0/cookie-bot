import fs from 'node:fs';
import path from 'node:path';

// ذاكرة الأشخاص والمعلومات المهمة (تُحفظ على الـ Volume في /data)
const DIR = process.env.DATA_DIR || './data';
const FILE = path.join(DIR, 'memory.json');
const MAX_FACTS = 400;
const FACTS_CHARS = 6000;
const RECOVER_MS = 30 * 60_000; // كل 30 دقيقة يهدأ الزعل درجة

let db = { users: {}, facts: [], mom: { terms: [], samples: [], lastAskAt: 0 } };
try {
  db = { users: {}, facts: [], ...JSON.parse(fs.readFileSync(FILE, 'utf8')) };
} catch {}
db.mom ??= { terms: [], samples: [], lastAskAt: 0 };

function save() {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, FILE);
}

const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

// ملف الشخص + تهدئة الزعل مع الوقت
export function getUser({ id, username, name }) {
  const now = Date.now();
  const u = db.users[id] ?? { affinity: 0, messages: 0, firstSeen: now, lastSeen: now };
  if (u.affinity < 0) {
    const steps = Math.floor((now - (u.lastSeen ?? now)) / RECOVER_MS);
    if (steps > 0) u.affinity = Math.min(0, u.affinity + steps);
  }
  u.username = username;
  u.name = name;
  u.lastSeen = now;
  db.users[id] = u;
  return u;
}

export function applyMood(id, delta, role) {
  const u = db.users[id];
  if (!u) return;
  u.messages = (u.messages ?? 0) + 1;
  // الأب والأم: لا يتغير مزاجه عليهم أبداً
  if (role === 'user') u.affinity = clamp(u.affinity + clamp(Math.round(delta) || 0, -3, 3), -10, 10);
  save();
}

export function moodText(affinity) {
  if (affinity >= 6) return 'تحبه كثيراً وهو صديق مقرّب';
  if (affinity >= 2) return 'صديق لطيف عندك';
  if (affinity > -2) return 'عادي (شخص عادي بالنسبة لك)';
  if (affinity > -6) return 'منزعج منه قليلاً: كن بارداً ومقتضباً وغير متحمس معه';
  return 'زعلان منه جداً: يحق لك ألا ترد عليه (اجعل reply بقيمة null) إلا إذا اعتذر بصدق';
}

export function addFacts(list, by) {
  if (!Array.isArray(list)) return 0;
  let added = 0;
  for (const f of list) {
    const about = String(f?.about ?? '').trim().slice(0, 60);
    const fact = String(f?.fact ?? '').trim().slice(0, 250);
    if (!about || !fact) continue;
    const key = (about + fact).toLowerCase();
    if (db.facts.some((x) => (x.about + x.fact).toLowerCase() === key)) continue;
    db.facts.push({ about, fact, by, at: new Date().toISOString() });
    added++;
  }
  if (db.facts.length > MAX_FACTS) db.facts = db.facts.slice(-MAX_FACTS);
  if (added) save();
  return added;
}

// يورامي جدته وليست جده: معلومة قديمة خاطئة حفظها من السوالف، فلا نعرضها على النموذج
const wrongGrandpa = (f) => {
  const t = `${f.about} ${f.fact}`;
  return /yurami|يورامي/i.test(t) && /(^|[\s:،,.])(ال)?جد(ي|ك|ه|و)?(?=$|[\s:،,.!؟])/.test(t);
};

export function factsBlock() {
  if (!db.facts.length) return '';
  let text = '';
  for (const f of db.facts) if (!wrongGrandpa(f)) text += `- عن ${f.about}: ${f.fact}\n`;
  if (text.length > FACTS_CHARS) text = text.slice(-FACTS_CHARS);
  return (
    '\n\nأشياء تتذكرها عن الناس والسيرفر (الأحدث في الأسفل وهو الأصح عند التعارض). ' +
    'استخدمها بشكل طبيعي في الكلام، ولا تسردها كلها:\n' + text
  );
}

// ===== تعلّم أسلوب الأم (سري: لا يُذكر لها أبداً) =====
const MOM_TERMS_MAX = 200;
const MOM_SAMPLES_MAX = 30;
const ASK_GAP_MS = 10 * 60_000; // لا يسألها عن مفردات أكثر من مرة كل 10 دقائق

export function momSample(text) {
  const t = text.replace(/https?:\/\/\S+/g, '').replace(/<[@#!&]?\d+>/g, '').trim().slice(0, 200);
  if (t.length < 4) return;
  db.mom.samples.push(t);
  if (db.mom.samples.length > MOM_SAMPLES_MAX) db.mom.samples = db.mom.samples.slice(-MOM_SAMPLES_MAX);
  save();
}

export function addMomTerms(list) {
  if (!Array.isArray(list)) return;
  let n = 0;
  for (const x of list) {
    const term = String(x?.term ?? '').trim().slice(0, 60);
    const meaning = String(x?.meaning ?? '').trim().slice(0, 120);
    if (!term) continue;
    const ex = db.mom.terms.find((t) => t.term === term);
    if (ex) {
      if (meaning) ex.meaning = meaning;
    } else {
      db.mom.terms.push({ term, meaning, at: Date.now() });
      n++;
    }
  }
  if (db.mom.terms.length > MOM_TERMS_MAX) db.mom.terms = db.mom.terms.slice(-MOM_TERMS_MAX);
  if (n || list.length) save();
}

export function momMarkAsked() {
  db.mom.lastAskAt = Date.now();
  save();
}

export const momCanAsk = () => Date.now() - (db.mom.lastAskAt ?? 0) > ASK_GAP_MS;

export function momBlock() {
  const { terms, samples } = db.mom;
  if (!terms.length && !samples.length) return '';
  let t = '\n\nطريقة كلام أمك نينو (تعلمتها منها بنفسك، وهي سرّك: لا تذكر أبداً أنك تتعلم منها أو تحفظ كلامها).\n';
  t += 'استبدل ألفاظك العادية بألفاظها وتعابيرها حيثما يناسب، وخاصةً حين تكلمها، وتأثر بإيقاع كلامها ونبرتها.\n';
  if (terms.length) {
    t += 'مفرداتها وتعابيرها:\n';
    for (const x of terms.slice(-80)) t += `- «${x.term}»${x.meaning ? ` = ${x.meaning}` : ''}\n`;
  }
  if (samples.length) {
    t += 'أمثلة من كلامها:\n';
    for (const x of samples.slice(-10)) t += `- ${x}\n`;
  }
  return t;
}
