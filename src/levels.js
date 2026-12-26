// حساب اللفلات (بدون أي استيراد، عشان نقدر نختبره لحاله)
export const XP_GAP = 60_000; // رسالة وحدة تنحسب كل دقيقة (ضد السبام)
export const LEVEL_CS = 100; // جائزة الترقية = رقم اللفل × 100 Cs

// الـXP المطلوب للانتقال من لفل L إلى اللي بعده
export const xpNeeded = (L) => 5 * L * L + 50 * L + 100;

// من مجموع الـXP: اللفل، وكم جمعت داخله، وكم يبقى
export function levelInfo(total) {
  let level = 0, into = Math.max(0, total || 0);
  while (into >= xpNeeded(level)) into -= xpNeeded(level++);
  return { level, into, need: xpNeeded(level) };
}

// يضيف XP على سجل العضو. يرجع null لو ما انحسبت، وإلا { level, up, reward }
export function gainXp(u, now = Date.now(), rand = Math.random) {
  if (now - (u.xpAt ?? 0) < XP_GAP) return null;
  const before = levelInfo(u.xp).level;
  u.xp = (u.xp ?? 0) + 15 + Math.floor(rand() * 11); // من 15 إلى 25
  u.xpAt = now;
  const level = levelInfo(u.xp).level;
  let reward = 0;
  for (let l = before + 1; l <= level; l++) reward += l * LEVEL_CS;
  u.coins += reward;
  return { level, up: level > before, reward };
}
