// الأغاني المفضلة ⭐ لكل عضو (نحفظ الاسم والرابط بس)
import fs from 'node:fs';
import path from 'node:path';

const DIR = process.env.DATA_DIR || './data';
const FILE = path.join(DIR, 'favorites.json');
export const MAX_FAVS = 25; // حد قائمة الاختيار في ديسكورد
let db = {};
try { db = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
const save = () => {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(db));
  fs.renameSync(FILE + '.tmp', FILE);
};

export const favorites = (uid) => db[uid] ?? [];
export function removeFavorite(uid, n) {
  const [gone] = favorites(uid).splice(n, 1);
  if (gone) save();
  return gone ?? null;
}
// يضيفها، أو يشيلها لو موجودة. يرجع 'added' | 'removed' | 'full'
export function toggleFavorite(uid, { title, link }) {
  const list = (db[uid] ??= []);
  const at = list.findIndex((f) => f.link === link);
  if (at >= 0) { removeFavorite(uid, at); return 'removed'; }
  if (list.length >= MAX_FAVS) return 'full';
  list.push({ title, link });
  save();
  return 'added';
}
