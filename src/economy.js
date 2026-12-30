import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, StringSelectMenuBuilder,
} from 'discord.js';
import { isBotAdmin, isPublicVoice } from './perms.js';
import { csEmoji } from './cs-emoji.js';
import { renderTop, renderBalance } from './toppic.js';
import { shopUrl } from './arcade-auth.js';
import { gainXp, gainVoiceXp, levelInfo } from './levels.js';

// ===== نظام الفلوس (كوكز / Cs) =====
export const CUR_NAME = 'كوكز';
export const CUR_SHORT = 'Cs'; // أول وآخر حرف من Cookies
const DAILY = 150;
const DAY = 24 * 3600_000;

const DIR = process.env.DATA_DIR || './data';
const FILE = path.join(DIR, 'economy.json');
let db = { guilds: {} };
try {
  db = { guilds: {}, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) };
} catch {}
function save() {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(db));
  fs.renameSync(FILE + '.tmp', FILE);
}

const G = (gid) =>
  (db.guilds[gid] ??= { users: {}, shop: [], top: { rich: { roleId: null, holder: null }, gamer: { roleId: null, holder: null } } });
const U = (g, uid) => (g.users[uid] ??= { coins: 0, wins: 0, lastDaily: 0, items: [] });
// قراءة فقط (ما تنشئ سجل لمن ما لعب)
export const getStats = (gid, uid) => {
  const u = db.guilds[gid]?.users?.[uid];
  return { coins: u?.coins ?? 0, wins: u?.wins ?? 0 };
};

// ===== خصم عشوائي 💸: احتمال صغير وقت اللعب بس =====
const TAX = { chance: 0.01, minCoins: 200, pct: [0.01, 0.10], max: 1000, gap: 6 * 3600_000 };
const TAX_REASONS = ['ضريبة الكوكز 🧾', 'كوكي جاعت وأكلت منها 🍪', 'طاحت من جيبك 🕳️', 'فاتورة كهرباء كوكي 💡', 'قط الشارع خطفها 🐈'];
export function randomTax(u, now = Date.now(), rand = Math.random) {
  if (u.coins < TAX.minCoins || now - (u.taxAt ?? 0) < TAX.gap || rand() >= TAX.chance) return 0;
  const amt = Math.min(TAX.max, Math.max(1, Math.round(u.coins * (TAX.pct[0] + rand() * (TAX.pct[1] - TAX.pct[0])))));
  u.coins -= amt;
  u.taxAt = now;
  return amt;
}

export async function taxOnPlay(guild, uid, channel) {
  if (!guild || !channel) return;
  const user = U(G(guild.id), uid);
  const lost = randomTax(user);
  if (!lost) return;
  save();
  const why = TAX_REASONS[Math.floor(Math.random() * TAX_REASONS.length)];
  await channel.send({ content: `💸 <@${uid}> ${why}\nانخصم منك **${fmt(lost)}** • رصيدك الآن: ${fmt(user.coins)}`, allowedMentions: { parse: [] } });
  await announce(channel, await syncTop(guild));
}

// ===== اللفلات ⭐ =====
export async function handleXp(m) {
  if (!m.guild || m.author.bot || (m.type !== 0 && m.type !== 19)) return;
  if (m.content.trim().length < 2 && !m.attachments.size && !m.stickers.size) return;
  const r = gainXp(U(G(m.guild.id), m.author.id));
  if (!r) return;
  save();
  if (!r.up) return;
  await announceLevel(m.guild, m.author.id, r, 'chat', m.channel, (msg) => m.reply(msg));
}

// رسالة الترقية: روم الإعلانات اللي حددته الإدارة، وإلا المكان اللي ترقّى فيه
const LEVEL_WHY = {
  chat: { icon: '💬', name: 'لفل الشات', why: 'بسبب سوالفك في الشات' },
  voice: { icon: '🎙️', name: 'لفل الفويس', why: 'بسبب جلوسك في الفويس' },
};
async function announceLevel(guild, uid, r, kind, fallback, sendHere) {
  const id = G(guild.id).levelChannel;
  const room = id ? (guild.channels.cache.get(id) ?? (await guild.channels.fetch(id).catch(() => null))) : null;
  const k = LEVEL_WHY[kind];
  const msg = {
    content: `${k.icon} مبروك <@${uid}>! ارتفع **${k.name}** ${k.why}، وصلت **لفل ${r.level}** ⭐ وكسبت **${fmt(r.reward)}**`,
    allowedMentions: { users: [uid], repliedUser: false },
  };
  const sent = room ? await room.send(msg).catch((e) => console.warn('[xp] room:', e?.message)) : null;
  if (!sent) await sendHere(msg).catch(() => {});
  await announce(sent ? room : fallback, await syncTop(guild));
}

// دقيقة فويس في روم واحد: present = كل الموجودين، earning = اللي ينحسب لهم XP
export async function voiceMinute(channel, present, earning, now = Date.now()) {
  const g = G(channel.guild.id);
  for (const uid of present) {
    const u = U(g, uid);
    u.voiceAt = now; // آخر مرة كان في الفويس
    delete u.voiceDmN; // رجع، فنبدأ عدّ الدعوات من جديد
  }
  const ups = earning.map((uid) => [uid, gainVoiceXp(U(g, uid))]).filter(([, r]) => r.up);
  save();
  for (const [uid, r] of ups) await announceLevel(channel.guild, uid, r, 'voice', channel, (msg) => channel.send(msg));
}

// سجل السيرفر لدعوات الفويس (voicewatch.js)
export const guildData = G;
export const saveEconomy = save;

// ===== مراهنات الشطرنج (ضمان مؤقت) =====
// الرهان يُسحب من الطرفين لحظة بدء اللعبة ويبقى محفوظاً هنا حتى النهاية.
// الغرف في الذاكرة، فلو انطفى البوت قبل النهاية نرجّع المبلغ للطرفين عند الإقلاع.
db.escrow ??= {};
{
  const left = Object.values(db.escrow);
  for (const e of left) {
    const g = db.guilds[e.gid];
    if (!g) continue;
    U(g, e.a).coins += e.amount;
    U(g, e.b).coins += e.amount;
  }
  db.escrow = {};
  if (left.length) {
    save();
    console.log(`[eco] رجّعت ${left.length} مراهنة شطرنج معلّقة بعد إعادة التشغيل`);
  }
}

// يسحب مبلغ الرهان من اللاعبين معاً (أو ولا واحد). كله بدون await، فما أحد يقدر يصرف الرصيد بينهم.
export function escrowOpen(gid, roomId, a, b, amount) {
  amount = Math.floor(Number(amount));
  if (!(amount > 0) || !a || !b || a === b || db.escrow[roomId]) return { ok: false, error: 'bad' };
  const g = G(gid), ua = U(g, a), ub = U(g, b);
  if (ua.coins < amount) return { ok: false, who: a };
  if (ub.coins < amount) return { ok: false, who: b };
  ua.coins -= amount;
  ub.coins -= amount;
  db.escrow[roomId] = { gid, a, b, amount, t: Date.now() };
  save();
  return { ok: true };
}

// نهاية لعبة شطرنج: الفائز ياخذ الرهان كامل + جائزة الفوز. التعادل يرجّع الرهان لكل واحد.
// winnerId = null للتعادل. مرة وحدة وبحفظ واحد (ما يضيع شي لو توقف البوت).
export function chessSettle(gid, { roomId, winnerId = null, prize = 0 }) {
  const esc = db.escrow[roomId];
  if (esc) gid = esc.gid;
  if (esc && winnerId && winnerId !== esc.a && winnerId !== esc.b) winnerId = null;
  const g = G(gid);
  let pot = 0, refunded = false;
  if (esc) {
    delete db.escrow[roomId];
    if (winnerId) pot = esc.amount * 2;
    else {
      U(g, esc.a).coins += esc.amount;
      U(g, esc.b).coins += esc.amount;
      refunded = true;
    }
  }
  if (winnerId && (pot || prize)) {
    const u = U(g, winnerId);
    u.coins += pot + prize;
    u.wins += 1;
  } else prize = 0;
  if (esc || prize) save();
  return { pot, prize, refunded };
}

export const refreshTop = async (guild) => announce(null, await syncTop(guild));

// ===== متجر الأدوات 🛒 (ساعة السرعة، تعويذة الحظ، الدرع، تذكرة النرد) =====
// كل عضو يملك من كل أداة واحدة. السعر عام للسيرفر، يرتفع مع كل شراء، ويرجع للأساس كل يوم (بتوقيت الجزائر).
export const TOOLS = { stopwatch: 600, ticket: 700, shield: 850, luck: 1000 };
export const TOOL_INFO = {
  stopwatch: { name: 'ساعة السرعة', emoji: '⏱️', desc: 'تلغي وقت الانتظار تلقائياً أول ما تعلق فيه (حجرة ورقة مقص، إكس أو، خمّن الرقم، الأسئلة، النرد)' },
  luck: { name: 'تعويذة الحظ', emoji: '🍀', desc: 'تضاعف جائزة فوزك الجاي ×2 (حجرة ورقة مقص، إكس أو، خمّن الرقم، الأسئلة)' },
  shield: { name: 'الدرع', emoji: '🛡️', desc: 'إذا خسرت في فوكه 🍒، يرجّع لك نص خسارتك' },
  ticket: { name: 'تذكرة النرد', emoji: '🎟️', desc: 'تعطيك 5 رميات نرد زيادة لما تخلص رمياتك الـ15 في الساعة' },
};
// الأداة عندك في الحقيبة (غير مفعّلة)، وما تشتغل إلا بعد ما تضغط «فعّل» من /متجر.
// المفعّلة تنصرف تلقائياً وقت الحاجة. takeTool ترجع true وتشيل الأداة لو كانت مفعّلة.
const isArmed = (u, id) => Boolean(u?.tools?.[id] && u.armed?.[id]);
const consume = (u, id) => { delete u.tools[id]; if (u.armed) delete u.armed[id]; };
export function takeTool(gid, uid, id) {
  const u = db.guilds[gid]?.users?.[uid];
  if (!isArmed(u, id)) return false;
  consume(u, id);
  save();
  return true;
}
export const hasTool = (gid, uid, id) => isArmed(db.guilds[gid]?.users?.[uid], id);
export const getTools = (gid, uid) => {
  const u = db.guilds[gid]?.users?.[uid];
  return Object.fromEntries(Object.keys(u?.tools ?? {}).map((id) => [id, isArmed(u, id) ? 2 : 1])); // 1 = بالحقيبة، 2 = مفعّلة
};
export function activateTool(gid, uid, id) {
  const u = db.guilds[gid]?.users?.[uid];
  if (!u?.tools?.[id]) return { error: 'ما عندك هالأداة' };
  if (u.armed?.[id]) return { error: 'مفعّلة من قبل' };
  (u.armed ??= {})[id] = 1;
  save();
  return { ok: true };
}
// تعويذة الحظ: تضاعف جائزة واحدة
export function luckBoost(gid, uid, coins) {
  return takeTool(gid, uid, 'luck') ? { coins: coins * 2, used: true } : { coins, used: false };
}
const algiersDay = () => new Date(Date.now() + 3600_000).toISOString().slice(0, 10);
function toolShop(g) {
  const day = algiersDay();
  if (!g.toolShop || g.toolShop.day !== day) g.toolShop = { day, sold: {}, prices: {} };
  return g.toolShop;
}
const toolPrice = (ts, id) => ts.prices[id] ?? TOOLS[id];

export function shopState(gid, uid) {
  const g = G(gid), ts = toolShop(g), u = U(g, uid);
  const prices = {};
  for (const id of Object.keys(TOOLS)) prices[id] = toolPrice(ts, id);
  return { balance: u.coins, inventory: { ...(u.tools ?? {}) }, sold: { ...ts.sold }, prices };
}

// الشراء كله بدون await: الخصم والتسجيل في خطوة وحدة، فما أحد يقدر يشتري مرتين بنفس اللحظة.
export function shopBuy(gid, uid, id) {
  if (!Object.hasOwn(TOOLS, id)) return { error: 'أداة غير معروفة' };
  const g = G(gid), ts = toolShop(g), u = U(g, uid);
  u.tools ??= {};
  if (u.tools[id]) return { error: 'عندك هالأداة من قبل، وكل عضو يملك منها واحدة' };
  const cost = toolPrice(ts, id);
  if (u.coins < cost) return { error: 'رصيدك ما يكفي' };
  const before = u.coins, sales = ts.sold[id] ?? 0;
  u.coins -= cost;
  u.tools[id] = 1;
  ts.sold[id] = sales + 1;
  // الزيادة تتبع رصيد المشتري: 5% عند 2000 Cs (من 1% إلى 10%)، وإذا اشتراها 10 أعضاء أو أكثر اليوم تصير 1%
  const wealth = Math.min(2, Math.max(0.2, before / 2000));
  const rise = sales >= 10 ? 0.01 : 0.05 * wealth;
  ts.prices[id] = Math.round((cost * (1 + rise)) / 5) * 5;
  save();
  return shopState(gid, uid);
}

// ===== فوكه 🍒 (ماكينة الحظ): الخصم والربح في خطوة وحدة بدون await =====
// 3 لفّات، وبعدها الماكينة تهدّأ ساعة. العدّاد يرجع من الصفر لو ما لعبت ساعة كاملة.
export const SLOT_SPINS = 3, SLOT_COOLDOWN = 3600_000;
export function slotCooldown(gid, uid) {
  const u = db.guilds[gid]?.users?.[uid];
  const left = (u?.slotUntil ?? 0) - Date.now();
  return left > 0 ? left : 0;
}
export function playSlots(gid, uid, bet, spinFn) {
  bet = Math.floor(Number(bet));
  if (!(bet > 0)) return { ok: false, error: 'bad' };
  const u = U(G(gid), uid), now = Date.now();
  if ((u.slotUntil ?? 0) > now) return { ok: false, error: 'cool', left: u.slotUntil - now };
  if (u.coins < bet) return { ok: false, error: 'funds', coins: u.coins };
  if (now - (u.slotLast ?? 0) > SLOT_COOLDOWN) u.slotN = 0; // ساعة بدون لعب: نبدأ من جديد
  const r = spinFn(bet); // { grid, wins, payout }
  u.coins += r.payout - bet;
  // الدرع: لو خسرت (الراجع أقل من الرهان) يرجّع لك نص الخسارة
  let shielded = 0;
  if (r.payout < bet && isArmed(u, 'shield')) {
    shielded = Math.floor((bet - r.payout) / 2);
    consume(u, 'shield');
    u.coins += shielded;
  }
  u.slotLast = now;
  u.slotN = (u.slotN ?? 0) + 1;
  let coolUntil = 0, spinsLeft = SLOT_SPINS - u.slotN;
  if (u.slotN >= SLOT_SPINS) { u.slotUntil = coolUntil = now + SLOT_COOLDOWN; u.slotN = 0; spinsLeft = 0; }
  save();
  return { ok: true, ...r, bet, coins: u.coins, spinsLeft, coolUntil, shielded };
}

// ===== النرد 🎲: ستة وجوه، الأخير (1000) أندر شوي من الباقي =====
export const DICE_FACES = [0, 1, 20, 90, 160, 200, 1000]; // الأول 🐢 سلحفاة = صفر
// المجموع 100: سلحفاة 30% • 1 20% • 20 21% • 90 15% • 160 8% • 200 5% • 1000 1% (متوسط الرمية ≈ 51 Cs)
const DICE_WEIGHTS = [30, 20, 21, 15, 8, 5, 1];
// رمية وحدة (مع وقت انتظار). كلها بدون await فما تتكرر الرمية لو ضغط مرتين بسرعة.
export const DICE_PER_HOUR = 15; // حد الرميات في الساعة
export const DICE_BURST = 5; // رميات ورا بعض قبل ما يبرد النرد
const DICE_BURST_KEEP = 15 * 60_000; // لو وقفت 15 دقيقة، العدّاد يرجع من الصفر
export function rollDice(gid, uid, cooldownMs, burst = DICE_BURST) {
  const u = U(G(gid), uid);
  const now = Date.now();
  // آخر ساعة: نخلي بس الرميات اللي صارت خلال 60 دقيقة
  u.diceLog = (u.diceLog ?? []).filter((t) => now - t < 3600_000);
  const atHourLimit = u.diceLog.length >= DICE_PER_HOUR;
  // حد الساعة: يتخطاه رصيد الرميات الزيادة، أو تذكرة النرد (5 رميات)
  if (atHourLimit && !(u.diceExtra > 0) && !isArmed(u, 'ticket')) return { ok: false, left: u.diceLog[0] + 3600_000 - now, limit: true };
  const left = (u.diceCool ?? 0) - now;
  let usedWatch = false, usedTicket = false;
  if (left > 0) {
    if (!isArmed(u, 'stopwatch')) return { ok: false, left };
    consume(u, 'stopwatch'); usedWatch = true; u.diceBurst = 0; u.diceCool = 0; // ساعة السرعة تلغي وقت الانتظار
  }
  if (atHourLimit) {
    if (u.diceExtra > 0) u.diceExtra -= 1;
    else { consume(u, 'ticket'); u.diceExtra = 4; usedTicket = true; } // 5 رميات: هذي واحدة وباقي 4
  }
  let r = Math.random() * 100, face = 0;
  for (; face < DICE_FACES.length - 1; face++) { r -= DICE_WEIGHTS[face]; if (r < 0) break; }
  const prize = DICE_FACES[face];
  // رميات متتالية: بعد عدد معيّن يبدأ التبريد
  const run = (u.lastDice && now - u.lastDice < DICE_BURST_KEEP ? (u.diceBurst ?? 0) : 0) + 1;
  u.lastDice = now;
  if (run >= burst) { u.diceBurst = 0; u.diceCool = now + cooldownMs; } else u.diceBurst = run;
  u.diceLog.push(now);
  u.coins += prize;
  save();
  return { ok: true, prize, face, rollsLeft: Math.max(0, DICE_PER_HOUR - u.diceLog.length) + (u.diceExtra ?? 0), burstLeft: u.diceBurst ? burst - u.diceBurst : 0, usedWatch, usedTicket };
}

export const fmt = (n) => `${Math.round(n).toLocaleString('en')} ${CUR_SHORT} ${csEmoji()}`;

// ===== رتب التوب (تنتقل لمن يتفوق) =====
const TOP = {
  rich: { label: '👑 الأغنى', color: 0xf1c40f, val: (u) => u.coins, title: 'الأغنى في السيرفر' },
  gamer: { label: '🏆 بطل الألعاب', color: 0xe67e22, val: (u) => u.wins, title: 'بطل الألعاب' },
};

async function syncTop(guild) {
  const g = G(guild.id);
  const changes = [];
  for (const [kind, t] of Object.entries(TOP)) {
    const entries = Object.entries(g.users).map(([id, u]) => [id, t.val(u)]).filter(([, v]) => v > 0);
    if (!entries.length) continue;
    const max = Math.max(...entries.map((e) => e[1]));
    const leaders = entries.filter((e) => e[1] === max).map((e) => e[0]);
    const cur = g.top[kind].holder;
    const next = leaders.includes(cur) ? cur : leaders[0]; // التعادل: يبقى الحالي
    if (next === cur) continue;
    g.top[kind].failed = false;
    try {
      let role = g.top[kind].roleId ? (guild.roles.cache.get(g.top[kind].roleId) ?? (await guild.roles.fetch(g.top[kind].roleId).catch(() => null))) : null;
      role ??= guild.roles.cache.find((r) => r.name === t.label) ?? (await guild.roles.create({ name: t.label, color: t.color, hoist: true, reason: 'رتبة توب' }));
      g.top[kind].roleId = role.id;
      if (cur) {
        const old = await guild.members.fetch(cur).catch(() => null);
        await old?.roles.remove(role).catch(() => {});
      }
      await (await guild.members.fetch(next)).roles.add(role);
    } catch (e) {
      g.top[kind].failed = true;
      console.warn('[eco] role sync failed:', kind, e?.code ?? e?.message ?? e);
    }
    g.top[kind].holder = next;
    changes.push({ kind, title: t.title, to: next, from: cur });
  }
  save();
  return changes;
}

async function announce(channel, changes) {
  for (const c of changes) {
    const ids = [c.to, c.from].filter(Boolean);
    await channel
      ?.send({
        content: `${TOP[c.kind].label.split(' ')[0]} <@${c.to}> صار **${c.title}**!` + (c.from ? ` (بدل <@${c.from}>)` : ''),
        allowedMentions: { users: ids },
      })
      .catch(() => {});
  }
}

// ===== واجهة للألعاب: تُستدعى عند فوز لاعب =====
export async function awardWin(guild, userId, coins, channel) {
  const g = G(guild.id);
  const u = U(g, userId);
  u.coins += coins;
  u.wins += 1;
  save();
  await announce(channel, await syncTop(guild));
}

// ===== مساعدات =====
const eph = (content) => ({ content, flags: MessageFlags.Ephemeral });
const isAdmin = isBotAdmin;

async function nameOf(guild, id) {
  const m = guild.members.cache.get(id) ?? (await guild.members.fetch(id).catch(() => null));
  return m?.displayName ?? `<@${id}>`;
}

// توب اللفلات: عرض بس، بدون رتبة تنتقل
const LEVEL_TOP = {
  level: { val: (u) => u.xp ?? 0, title: 'توب لفلات الشات', subtitle: 'أكثر الأعضاء تفاعلاً في الشات' },
  voice: { val: (u) => u.voiceXp ?? 0, title: 'توب لفلات الفويس', subtitle: 'أكثر الأعضاء جلوساً في الفويس' },
};

async function topMessage(guild, kind) {
  const g = G(guild.id);
  const isLevel = kind in LEVEL_TOP;
  const t = isLevel ? LEVEL_TOP[kind] : TOP[kind];
  const rows = Object.entries(g.users)
    .map(([id, u]) => [id, t.val(u)])
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);
  const data = await Promise.all(
    rows.map(async ([id, v]) => {
      const m = guild.members.cache.get(id) ?? (await guild.members.fetch(id).catch(() => null));
      return { name: (m?.displayName ?? 'مجهول') + (isLevel ? ` • لفل ${levelInfo(v).level}` : ''), avatarUrl: (m?.displayAvatarURL?.({ extension: 'png', size: 128 })) ?? null, value: v };
    })
  );
  const png = await renderTop({
    title: isLevel ? t.title : kind === 'rich' ? 'توب الأغنياء' : 'توب الأبطال',
    subtitle: isLevel ? t.subtitle : kind === 'rich' ? 'أغنى أعضاء السيرفر' : 'أكثر الأعضاء فوزاً في الألعاب',
    unit: isLevel ? 'XP' : kind === 'rich' ? CUR_SHORT : 'فوز',
    rows: data,
  });
  const text = isLevel
    ? 'اكتب /لفل عشان تشوف لفلك ⭐'
    : g.top[kind].failed
    ? '⚠️ ما قدرت أعطي الرتبة: أعطني صلاحية Manage Roles وارفع رتبتي فوقها'
    : `صاحب الرتبة ${t.label} ينتقل لمن يتفوق عليه`;
  return { content: text, embeds: [], files: [{ attachment: png, name: 'top.png' }], attachments: [] };
}

const topRow = (active) =>
  new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('eco_top:rich').setLabel('الأغنياء').setEmoji('👑').setStyle(active === 'rich' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('eco_top:gamer').setLabel('أبطال الألعاب').setEmoji('🏆').setStyle(active === 'gamer' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('eco_top:level').setLabel('لفل الشات').setEmoji('💬').setStyle(active === 'level' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('eco_top:voice').setLabel('لفل الفويس').setEmoji('🎙️').setStyle(active === 'voice' ? ButtonStyle.Primary : ButtonStyle.Secondary)
  );

function shopView(guild) {
  const g = G(guild.id);
  const e = new EmbedBuilder().setColor(0x5865f2).setTitle(`🛒 متجر السيرفر (${CUR_NAME})`);
  if (!g.shop.length) {
    e.setDescription('المتجر فاضي حالياً. الأدمن يضيف منتجات بالأمر `/اضافة_منتج` 🍪');
    return { embeds: [e], components: [] };
  }
  e.setDescription(g.shop.map((it) => `**${it.name}** — ${fmt(it.price)}${it.roleId ? ` (رتبة <@&${it.roleId}>)` : ''}`).join('\n'));
  return {
    embeds: [e],
    components: [
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('eco_buy')
          .setPlaceholder('🛍️ اختر منتجاً لشرائه')
          .addOptions(g.shop.slice(0, 25).map((it) => ({ label: it.name.slice(0, 100), description: fmt(it.price), value: it.id })))
      ),
    ],
  };
}

// حقيبتك 🎒: الأدوات مع زر «فعّل» لكل أداة، وزر دخول المتجر برابطك الخاص (الرسالة تظهر لك وحدك)
function bagView(i) {
  const tools = getTools(i.guild.id, i.user.id);
  const owned = Object.keys(TOOL_INFO).filter((id) => tools[id]);
  const e = new EmbedBuilder().setColor(0x2f7de1).setTitle('🎒 حقيبتك')
    .setDescription(owned.length
      ? owned.map((id) => `${TOOL_INFO[id].emoji} **${TOOL_INFO[id].name}** — ${tools[id] === 2 ? '🟢 مفعّلة' : '⚪ غير مفعّلة'}\n-# ${TOOL_INFO[id].desc}`).join('\n\n')
      : 'حقيبتك فاضية! ادخل المتجر واشترِ أول أداة 🛒')
    .setFooter({ text: `رصيدك: ${Math.round(U(G(i.guild.id), i.user.id).coins).toLocaleString('en')} ${CUR_SHORT} • الأداة ما تشتغل إلا بعد ما تفعّلها، وبعدها تنصرف تلقائياً وقت الحاجة` });
  const buttons = owned.filter((id) => tools[id] === 1)
    .map((id) => new ButtonBuilder().setCustomId(`eco_act:${id}`).setLabel(`فعّل ${TOOL_INFO[id].name}`).setEmoji(TOOL_INFO[id].emoji).setStyle(ButtonStyle.Success));
  const url = shopUrl(i.user, i.member, i.guild.id);
  const shop = url ? [new ButtonBuilder().setLabel('دخول المتجر').setEmoji('🛒').setStyle(ButtonStyle.Link).setURL(url)] : [];
  const rows = [];
  if (buttons.length) rows.push(new ActionRowBuilder().addComponents(...buttons.slice(0, 4)));
  if (shop.length) rows.push(new ActionRowBuilder().addComponents(...shop));
  return { embeds: [e], components: rows, flags: MessageFlags.Ephemeral };
}

// ===== /نهب 🥷: عشوائي: ضربة عادية أو كبيرة أو ضربة العمر، أو غرامة =====
const ROB_MIN_COINS = 100; // أقل رصيد للناهب والمنهوب
const ROB_COOLDOWN = 5 * 60_000; // كل ناهب ينهب مرة كل 5 دقايق
const ROB_PROTECT = 10 * 60_000; // اللي اننهب ما ينهب ثاني خلال 10 دقايق
// [احتمال من 100, أقل نسبة, أعلى نسبة, عنوان]
const ROB_WINS = [[35, 0.05, 0.20, '🥷💰 سرقة خفيفة'], [15, 0.20, 0.40, '💎 ضربة كبيرة'], [5, 0.40, 0.70, '🏦 ضربة العمر']];
const ROB_FINE = [0.05, 0.35]; // غرامة المسكة (الباقي 45%)
const ROB_MAX = 5000, ROB_MAX_FINE = 2500, ROB_LEAST = 20;
const between = (coins, lo, hi, max) =>
  Math.min(coins, Math.max(ROB_LEAST, Math.min(max, Math.round(coins * (lo + Math.random() * (hi - lo))))));
const inSecs = (ms) => `<t:${Math.ceil((Date.now() + ms) / 1000)}:R>`;
async function robCommand(i, g) {
  const target = i.options.getUser('الشخص', true);
  if (target.bot) return i.reply(eph('كوكي وأصحابه البوتات ما عندهم فلوس تنهبها 🤖'));
  if (target.id === i.user.id) return i.reply(eph('تنهب نفسك؟ 😄 اختر شخصاً غيرك'));
  const thief = U(g, i.user.id), victim = U(g, target.id);
  const wait = (thief.lastRob ?? 0) + ROB_COOLDOWN - Date.now();
  if (wait > 0) return i.reply(eph(`🥷 لسا الشرطة تدوّر عليك! تنهب مرة ثانية ${inSecs(wait)} ⏳`));
  if (thief.coins < ROB_MIN_COINS) return i.reply(eph(`ما ينفع تنهب وجيبك فاضي 😅 لازم يكون معك ${ROB_MIN_COINS} على الأقل عشان تدفع الغرامة لو انمسكت`));
  if (victim.coins < ROB_MIN_COINS) return i.reply(eph(`<@${target.id}> جيبه ما فيه شي يستاهل 🤏`));
  const safe = (victim.robbedAt ?? 0) + ROB_PROTECT - Date.now();
  if (safe > 0) return i.reply(eph(`🛡️ <@${target.id}> انسرق قبل شوي والناس حوله منتبهين، جرّب ${inSecs(safe)}`));
  thief.lastRob = Date.now(); // يبدأ العد فوراً عشان ما يتكرر الأمر أثناء التشويق
  save();
  await i.reply({ content: `🥷 <@${i.user.id}> يتسلل ناحية <@${target.id}>… 🌙`, allowedMentions: { users: [target.id] } });
  await new Promise((r) => setTimeout(r, 1800));
  let roll = Math.random() * 100;
  const hit = ROB_WINS.find(([chance]) => (roll -= chance) < 0);
  let text;
  if (hit) {
    const amt = between(victim.coins, hit[1], hit[2], ROB_MAX);
    victim.coins -= amt; thief.coins += amt; victim.robbedAt = Date.now();
    text = `**${hit[3]}!**\n<@${i.user.id}> نهب <@${target.id}> وهرب بـ **${fmt(amt)}**!\nرصيدك الآن: ${fmt(thief.coins)}`;
  } else {
    const fine = between(thief.coins, ROB_FINE[0], ROB_FINE[1], ROB_MAX_FINE);
    thief.coins -= fine;
    text = `🚨👮‍♀️ كوكي قبضت على <@${i.user.id}> وهو يحاول ينهب <@${target.id}>!\nانخصم منك غرامة **${fmt(fine)}**\nرصيدك الآن: ${fmt(thief.coins)}`;
  }
  save();
  await i.editReply({ content: text, allowedMentions: { users: [target.id] } }).catch(() => {});
  await announce(i.channel, await syncTop(i.guild)).catch(() => {});
}

// يرجع true إذا تعامل مع التفاعل
export async function handleEconomyInteraction(i) {
  try {
    // ===== أوامر =====
    if (i.isChatInputCommand()) {
      const names = ['لفل', 'رصيد', 'راتب', 'نهب', 'متجر', 'توب', 'ادارة'];
      if (!names.includes(i.commandName)) return false;
      // أوامر الإدارة كلها تحت /ادارة (أوامر فرعية)
      const cmd = i.commandName === 'ادارة' ? i.options.getSubcommand() : i.commandName;
      if (!i.guild) return void (await i.reply(eph('نظام الفلوس يعمل داخل السيرفر فقط 🍪')));
      const g = G(i.guild.id);

      if (cmd === 'رصيد') {
        const target = i.options.getUser('الشخص') ?? i.user;
        if (target.bot) return void (await i.reply(eph('البوتات ما عندها فلوس 🤖')));
        const u = U(g, target.id);
        const rank = Object.values(g.users).filter((x) => x.coins > u.coins).length + 1;
        const owned = u.items.map((id) => g.shop.find((s) => s.id === id)?.name).filter(Boolean);
        const winRank = Object.values(g.users).filter((x) => x.wins > u.wins).length + 1;
        await i.deferReply();
        const m = i.guild.members.cache.get(target.id) ?? (await i.guild.members.fetch(target.id).catch(() => null));
        const png = await renderBalance({
          name: m?.displayName ?? target.username,
          since: m?.joinedAt ? `عضو منذ ${m.joinedAt.getFullYear()}` : null,
          avatarUrl: (m ?? target).displayAvatarURL({ extension: 'png', size: 256 }),
          coins: u.coins, wins: u.wins, rank, winRank, items: owned,
        });
        return void (await i.editReply({ files: [{ attachment: png, name: 'balance.png' }] }));
      }

      if (cmd === 'لفل') {
        const target = i.options.getUser('الشخص') ?? i.user;
        if (target.bot) return void (await i.reply(eph('البوتات ما لها لفل 🤖')));
        const u = g.users[target.id];
        const field = (name, key) => {
          const xp = u?.[key] ?? 0;
          const { level, into, need } = levelInfo(xp);
          const rank = xp ? `#${Object.values(g.users).filter((x) => (x[key] ?? 0) > xp).length + 1}` : '—';
          const filled = Math.floor((into / need) * 12);
          return { name: `${name}: لفل ${level}`, value: `${'🟦'.repeat(filled)}${'⬛'.repeat(12 - filled)}\n**${into} / ${need}** XP للفل ${level + 1}\n-# الترتيب: ${rank} • المجموع: ${xp} XP` };
        };
        const e = new EmbedBuilder().setColor(0x0a84ff)
          .setTitle('⭐ اللفلات')
          .setDescription(`<@${target.id}>`)
          .addFields(field('💬 الشات', 'xp'), field('🎙️ الفويس', 'voiceXp'))
          .setThumbnail(target.displayAvatarURL({ extension: 'png', size: 256 }));
        return void (await i.reply({ embeds: [e], allowedMentions: { parse: [] } }));
      }

      if (cmd === 'راتب') {
        const u = U(g, i.user.id);
        const left = u.lastDaily + DAY - Date.now();
        if (left > 0) return void (await i.reply(eph(`راتبك جاهز <t:${Math.ceil((Date.now() + left) / 1000)}:R> ⏳`)));
        u.lastDaily = Date.now();
        u.coins += DAILY;
        save();
        await i.reply(`استلمت راتبك اليومي: **${fmt(DAILY)}** 🎉\nرصيدك الآن: ${fmt(u.coins)}`);
        return void (await announce(i.channel, await syncTop(i.guild)));
      }

      if (cmd === 'نهب') return void (await robCommand(i, g));

      if (cmd === 'متجر') return void (await i.reply(bagView(i)));

      if (cmd === 'توب') {
        return void ((await i.deferReply(), await i.editReply({ ...(await topMessage(i.guild, 'rich')), components: [topRow('rich')] })));
      }

      // ---- أوامر الأدمن ----
      if (!isAdmin(i)) return void (await i.reply(eph('هذا الأمر للإدارة فقط 🔒')));

      if (cmd === 'اعطاء') {
        const target = i.options.getUser('الشخص');
        if (target.bot) return void (await i.reply(eph('البوتات ما عندها فلوس 🤖')));
        const amount = i.options.getInteger('المبلغ') ?? 0;
        const wins = i.options.getInteger('انتصارات') ?? 0;
        const u = U(g, target.id);
        u.coins = Math.max(0, u.coins + amount);
        u.wins = Math.max(0, u.wins + wins);
        save();
        await i.reply({ content: `تم ✅ رصيد <@${target.id}> الآن: ${fmt(u.coins)} | 🏆 ${u.wins}`, allowedMentions: { parse: [] } });
        return void (await announce(i.channel, await syncTop(i.guild)));
      }

      if (cmd === 'روم_اللفلات') {
        // بدون اختيار: الروم اللي انكتب فيه الأمر
        const off = i.options.getBoolean('الغاء') ?? false;
        const room = off ? null : (i.options.getChannel('الروم') ?? i.channel);
        if (room) {
          const me = i.guild.members.me ?? (await i.guild.members.fetchMe());
          if (!room.permissionsFor(me)?.has(['ViewChannel', 'SendMessages']))
            return void (await i.reply(eph(`ما أقدر أكتب في <#${room.id}>، أعطني صلاحية أشوف الروم وأرسل فيه 🔒`)));
        }
        g.levelChannel = room?.id ?? null;
        save();
        return void (await i.reply(eph(room ? `تم ✅ رسائل اللفلات بتنزل في <#${room.id}>` : 'تم ✅ رسائل اللفلات بتنزل في نفس الروم اللي ترقّى فيه العضو (الشات أو شات الروم الصوتي)')));
      }

      if (cmd === 'دعوات_الفويس') {
        const on = i.options.getBoolean('تشغيل');
        if (on !== null) {
          g.voiceInvitesOff = !on;
          save();
        }
        const rooms = [...i.guild.channels.cache.values()].filter(isPublicVoice).slice(0, 20).map((c) => `<#${c.id}>`);
        return void (await i.reply(eph(
          `دعوات الفويس في الخاص: ${g.voiceInvitesOff ? '🔕 موقفة' : '🔔 شغالة'}\n` +
          (rooms.length ? `الرومات العامة اللي أدعي لها: ${rooms.join(' ')}` : '⚠️ ما لقيت روم صوتي مفتوح لـ @everyone، فما راح أرسل دعوات')
        )));
      }

      if (cmd === 'اضافة_منتج') {
        const name = i.options.getString('الاسم').trim().slice(0, 60);
        const price = i.options.getInteger('السعر');
        const role = i.options.getRole('الرتبة');
        if (role && !role.editable) return void (await i.reply(eph('ما أقدر أعطي هذي الرتبة: ارفع رتبتي فوقها في إعدادات السيرفر 🔒')));
        if (g.shop.length >= 25) return void (await i.reply(eph('وصلت الحد الأقصى: 25 منتج')));
        g.shop.push({ id: crypto.randomBytes(4).toString('hex'), name, price, roleId: role?.id ?? null });
        save();
        return void (await i.reply(eph(`تمت إضافة **${name}** بسعر ${fmt(price)} ✅`)));
      }

      if (cmd === 'حذف_منتج') {
        const name = i.options.getString('الاسم').trim();
        const idx = g.shop.findIndex((s) => s.name === name);
        if (idx < 0) return void (await i.reply(eph('ما لقيت منتج بهذا الاسم')));
        g.shop.splice(idx, 1);
        save();
        return void (await i.reply(eph(`تم حذف **${name}** ✅`)));
      }
      return true;
    }

    // ===== أزرار وقوائم =====
    const [kind, arg] = (i.customId ?? '').split(':');
    if (!kind?.startsWith('eco_')) return false;

    if (kind === 'eco_act') {
      if (!i.guild) return void (await i.reply(eph('يعمل داخل السيرفر فقط')));
      const r = activateTool(i.guild.id, i.user.id, arg);
      if (r.error) return void (await i.reply(eph(r.error)));
      return void (await i.update(bagView(i)));
    }

    if (kind === 'eco_top') {
      return void ((await i.deferUpdate(), await i.editReply({ ...(await topMessage(i.guild, arg)), components: [topRow(arg)] })));
    }

    if (kind === 'eco_buy') {
      const g = G(i.guild.id);
      const item = g.shop.find((s) => s.id === i.values[0]);
      if (!item) return void (await i.reply(eph('هذا المنتج لم يعد موجوداً')));
      const u = U(g, i.user.id);
      if (u.items.includes(item.id)) return void (await i.reply(eph('عندك هذا المنتج أصلاً 😄')));
      if (u.coins < item.price) return void (await i.reply(eph(`رصيدك ما يكفي 😕 تحتاج ${fmt(item.price - u.coins)} زيادة`)));
      if (item.roleId) {
        const role = i.guild.roles.cache.get(item.roleId);
        if (!role || !role.editable) return void (await i.reply(eph('ما أقدر أعطيك الرتبة الآن، كلّم الأدمن 😕')));
        try {
          await i.member.roles.add(role);
        } catch {
          return void (await i.reply(eph('ما قدرت أعطيك الرتبة، كلّم الأدمن 😕')));
        }
      }
      u.coins -= item.price;
      u.items.push(item.id);
      save();
      await i.reply(eph(`اشتريت **${item.name}** بـ ${fmt(item.price)} 🎉\nرصيدك الآن: ${fmt(u.coins)}`));
      return void (await announce(i.channel, await syncTop(i.guild)));
    }
  } catch (err) {
    console.error('economy error:', err);
    try {
      if (i.deferred || i.replied) await i.followUp(eph('صار خطأ 😅'));
      else await i.reply(eph('صار خطأ 😅'));
    } catch {}
    return true;
  }
  return false;
}
