import fs from 'node:fs';
import path from 'node:path';
import { PermissionFlagsBits } from 'discord.js';

// رتبة الإدارة: تُحدَّد بالاسم تلقائياً ("إدارة عليا") أو بالأمر /ادارة رتبة
const DIR = process.env.DATA_DIR || './data';
const FILE = path.join(DIR, 'config.json');
let cfg = { guilds: {} };
try {
  cfg = { guilds: {}, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) };
} catch {}

export function setAdminRole(guildId, roleId) {
  (cfg.guilds[guildId] ??= {}).adminRoleId = roleId;
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(cfg));
}

// يوحّد الهمزات والتاء المربوطة للمقارنة
const norm = (t) => t.replace(/[\u064B-\u065F\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').toLowerCase();

export function adminRole(guild) {
  const id = cfg.guilds[guild.id]?.adminRoleId;
  if (id) {
    const r = guild.roles.cache.get(id);
    if (r) return r;
  }
  return guild.roles.cache.find((r) => {
    const n = norm(r.name);
    return n.includes('ادار') && n.includes('عليا');
  });
}

// الأدمن: مالك السيرفر، أو Administrator، أو صاحب رتبة الإدارة
export function isBotAdmin(i) {
  if (!i.guild) return false;
  if (i.user.id === i.guild.ownerId) return true;
  if (i.memberPermissions?.has(PermissionFlagsBits.Administrator)) return true;
  const role = adminRole(i.guild);
  if (!role) return false;
  const rs = i.member?.roles;
  return Array.isArray(rs) ? rs.includes(role.id) : Boolean(rs?.cache?.has(role.id));
}
