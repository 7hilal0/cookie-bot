import crypto from 'node:crypto';

// توكن موقّع يثبت هوية مستخدم ديسكورد في موقع اركيد (يُعطى فقط عبر رسالة خاصة بصاحبها)
const key = crypto
  .createHash('sha256')
  .update('arcade-v1:' + (process.env.DISCORD_TOKEN || crypto.randomBytes(16).toString('hex')))
  .digest();

const mac = (body) => crypto.createHmac('sha256', key).update(body).digest('base64url');

// payload: { u: userId, n: اسم العرض, g: guildId }
export function signToken(payload, ttlMs = 12 * 3600_000) {
  const body = Buffer.from(JSON.stringify({ ...payload, e: Date.now() + ttlMs })).toString('base64url');
  return `${body}.${mac(body)}`;
}

export function verifyToken(t) {
  if (typeof t !== 'string' || t.length > 1000) return null;
  const [body, sig] = t.split('.');
  if (!body || !sig) return null;
  const exp = mac(body);
  if (sig.length !== exp.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p && p.e > Date.now() && p.u && p.g ? p : null;
  } catch {
    return null;
  }
}

export const arcadeBase = () =>
  process.env.ARCADE_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : null);

// رابط المتجر الخاص بالعضو: نفس التوكن الموقّع، ومعه صفحة المتجر
export function shopUrl(user, member, guildId) {
  const base = arcadeBase();
  if (!base) return null;
  const token = signToken({ u: user.id, n: member?.displayName ?? user.displayName ?? user.username, g: guildId, a: avatarPath((member ?? user).displayAvatarURL({ extension: 'png', size: 64 })) });
  return `${base}/shop?t=${encodeURIComponent(token)}`;
}

// الأفاتار نخزّنه كمسار قصير داخل التوكن (يقصّر الرابط)، ونرجّعه رابطاً كاملاً عند العرض
export const avatarPath = (url) =>
  typeof url === 'string' ? url.replace(/^https:\/\/cdn\.discordapp\.com\//, '').replace(/\?.*$/, '').slice(0, 120) : undefined;
export const avatarUrl = (path) =>
  typeof path === 'string' && /^[A-Za-z0-9_\-\/.]{1,120}$/.test(path) && !path.includes('..')
    ? `https://cdn.discordapp.com/${path}?size=64`
    : null;
