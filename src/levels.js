// حساب اللفلات (بدون أي استيراد، عشان نقدر نختبره لحاله)
export const XP_GAP = 60_000; // رسالة وحدة تنحسب كل دقيقة (ضد السبام)
export const LEVEL_CS = 25; // جائزة كل ترقية، ثابتة

// الـXP المطلوب للانتقال من لفل L إلى اللي بعده
export const xpNeeded = (L) => 5 * L * L + 50 * L + 100;

// من مجموع الـXP: اللفل، وكم جمعت داخله، وكم يبقى
export function levelInfo(total) {
  let level = 0, into = Math.max(0, total || 0);
  while (into >= xpNeeded(level)) into -= xpNeeded(level++);
  return { level, into, need: xpNeeded(level) };
}

// لفلين منفصلين لكل عضو: الشات (xp) والفويس (voiceXp)
function addXp(u, key, amount) {
  const before = levelInfo(u[key]).level;
  u[key] = (u[key] ?? 0) + amount;
  const level = levelInfo(u[key]).level;
  const reward = (level - before) * LEVEL_CS;
  u.coins += reward;
  return { level, up: level > before, reward };
}

// XP الشات. يرجع null لو ما انحسبت، وإلا { level, up, reward }
export function gainXp(u, now = Date.now(), rand = Math.random) {
  if (now - (u.xpAt ?? 0) < XP_GAP) return null;
  u.xpAt = now;
  return addXp(u, 'xp', 15 + Math.floor(rand() * 11)); // من 15 إلى 25
}

// XP الفويس: تُستدعى مرة كل دقيقة لكل عضو جالس في الروم
export const gainVoiceXp = (u, rand = Math.random) => addXp(u, 'voiceXp', 5 + Math.floor(rand() * 6)); // من 5 إلى 10
