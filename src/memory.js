import fs from 'node:fs';
import path from 'node:path';

// ذاكرة الأشخاص والمعلومات المهمة (تُحفظ على الـ Volume في /data)
const DIR = process.env.DATA_DIR || './data';
const FILE = path.join(DIR, 'memory.json');
const MAX_FACTS = 400;
const FACTS_CHARS = 6000;
const RECOVER_MS = 30 * 60_000; // كل 30 دقيقة يهدأ الزعل درجة

let db = { users: {}, facts: [] };
try {
  db = { users: {}, facts: [], ...JSON.parse(fs.readFileSync(FILE, 'utf8')) };
} catch {}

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

export function factsBlock() {
  if (!db.facts.length) return '';
  let text = '';
  for (const f of db.facts) text += `- عن ${f.about}: ${f.fact}\n`;
  if (text.length > FACTS_CHARS) text = text.slice(-FACTS_CHARS);
  return (
    '\n\nأشياء تتذكرها عن الناس والسيرفر (الأحدث في الأسفل وهو الأصح عند التعارض). ' +
    'استخدمها بشكل طبيعي في الكلام، ولا تسردها كلها:\n' + text
  );
}
