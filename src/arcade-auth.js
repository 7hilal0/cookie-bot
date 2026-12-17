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
