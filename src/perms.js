import { ChannelType, PermissionFlagsBits } from 'discord.js';

// رتبة الإدارة: الرتبة التي اسمها "الإدارة العليا" (تُعرف بالاسم تلقائياً)
// يوحّد الهمزات والتاء المربوطة للمقارنة
const norm = (t) => t.replace(/[\u064B-\u065F\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').toLowerCase();

export function adminRole(guild) {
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

// روم صوتي عام: أي عضو (@everyone) يشوفه ويقدر يدخله، ومو روم الـAFK
export const isPublicVoice = (ch) =>
  ch.type === ChannelType.GuildVoice && ch.id !== ch.guild.afkChannelId &&
  Boolean(ch.permissionsFor(ch.guild.roles.everyone)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect]));
