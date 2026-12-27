import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags,
  ContainerBuilder, SectionBuilder, SeparatorBuilder, TextDisplayBuilder, ThumbnailBuilder,
  MediaGalleryBuilder, MediaGalleryItemBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder,
} from 'discord.js';
import { awardWin, fmt, getStats, rollDice, refreshTop, DICE_PER_HOUR, DICE_BURST, hasTool, takeTool, luckBoost } from './economy.js';
import { renderGamesBanner } from './toppic.js';
import { signToken, avatarPath, shopUrl } from './arcade-auth.js';
import { handleSlots } from './slots.js';
import { SYMBOLS } from './slot-core.js';
import { generate } from './ai.js';

// ===== الألعاب: حجرة ورقة مقص، إكس أو، خمّن الرقم، أسئلة =====
// الفوز يعطي كوكز وانتصارات (ويحرّك رتبة بطل الألعاب)
const REWARD = { rpsBot: 100, rpsPvp: 250, tttBot: 150, tttPvp: 300, guess: 300, quiz: 25 };
const MAX_REWARDS_PER_HOUR = 10; // حماية من تكرار اللعب لجمع الفلوس

const eph = (content) => ({ content, flags: MessageFlags.Ephemeral });
const pick = (a) => a[Math.floor(Math.random() * a.length)];
// بعد ما تخلص اللعبة، لوحتها تختفي بعد 50 ثانية
const GAME_GONE_MS = 50_000;
const vanish = (msg, ms = GAME_GONE_MS) => { const t = setTimeout(() => msg?.delete?.().catch(() => {}), ms); t.unref?.(); };
const sid = () => crypto.randomBytes(4).toString('hex');

// ----- سقف المكافآت -----
const rewardLog = new Map();
const canReward = (uid) => {
  const l = (rewardLog.get(uid) ?? []).filter((t) => Date.now() - t < 3600_000);
  rewardLog.set(uid, l);
  return l.length < MAX_REWARDS_PER_HOUR;
};
// ----- فترة التهدئة لكل لعبة (على حسب جائزتها) -----
// كل 50 Cs = دقيقة: 100 → 2 د، 150 → 3 د، 200 → 4 د، 250 → 5 د، 300 → 6 د
// فترة التهدئة لكل لعبة (بالميلي ثانية)
const CD_MS = {
  rpsBot: 25_000, rpsPvp: 25_000, // حجرة ورقة مقص
  tttBot: 10_000, tttPvp: 10_000, // إكس أو
  guess: 80_000,                  // خمّن الرقم: دقيقة و20 ثانية
  quiz: 60_000,                   // الأسئلة: دقيقة (تبدأ بعد ما تخلص الجولة)
  mem: 20_000,                    // ذاكرة الإيموجي: 20 ثانية بعد نهاية الجولة
};
// يكتب المدة بشكل مقروء: 25 ث، أو 1 د و20 ث
const fmtCd = (ms) => {
  const m = Math.floor(ms / 60_000), sec = Math.round((ms % 60_000) / 1000);
  return [m ? `${m} د` : '', sec ? `${sec} ث` : ''].filter(Boolean).join(' و');
};
const cooldowns = new Map(); // `${uid}:${key}` -> وقت انتهاء التهدئة
const cdUntil = (uid, key) => {
  const t = cooldowns.get(`${uid}:${key}`) ?? 0;
  return t > Date.now() ? t : 0;
};
// عدد اللعبات المسموحة ورا بعض قبل ما تبدأ فترة التهدئة (غير المذكور = لعبة وحدة)
const CD_PLAYS = { rpsBot: 4, rpsPvp: 4, tttBot: 5, tttPvp: 5, guess: 3, quiz: 3 };
const PLAYS_KEEP = 15 * 60_000; // لو وقفت 15 دقيقة، العدّاد يرجع من الصفر
const plays = new Map(); // `${uid}:${key}` -> { n, at }
const playsDone = (uid, key) => {
  const p = plays.get(`${uid}:${key}`);
  return p && Date.now() - p.at < PLAYS_KEEP ? p.n : 0;
};
function cdStart(uid, key) {
  const need = CD_PLAYS[key] ?? 1;
  if (need > 1) {
    const n = playsDone(uid, key) + 1;
    if (n < need) { plays.set(`${uid}:${key}`, { n, at: Date.now() }); return; }
    plays.delete(`${uid}:${key}`);
  }
  cooldowns.set(`${uid}:${key}`, Date.now() + CD_MS[key]);
}
// نص يوصف التهدئة في لوحة الألعاب: «4 لعبات ثم ⏳ 25 ث»
const cdLabel = (key) => `${(CD_PLAYS[key] ?? 1) > 1 ? `${CD_PLAYS[key]} لعبات ثم ` : ''}⏳ ${fmtCd(CD_MS[key])}`;
// سطر صغير تحت نتيجة اللعبة: كم لعبة باقية أو إن التهدئة بدأت
const cdNote = (uid, key) => {
  if (cdUntil(uid, key)) return `⏳ فترة تهدئة ${fmtCd(CD_MS[key])}`;
  const left = (CD_PLAYS[key] ?? 1) - playsDone(uid, key);
  return left > 1 ? `🔁 باقي ${left} لعبات قبل التهدئة` : left === 1 && (CD_PLAYS[key] ?? 1) > 1 ? '🔁 باقي لعبة وحدة قبل التهدئة' : '🔁 العب مرة ثانية';
};
const cdMsg = (until, name) =>
  eph(`⏳ **${name}** في فترة تهدئة، ترجع تلعبها <t:${Math.ceil(until / 1000)}:R>`);
const CD_NAME = { rpsBot: 'حجرة ورقة مقص ضد كوكي', rpsPvp: 'حجرة ورقة مقص ضد صديق', tttBot: 'إكس أو ضد كوكي', tttPvp: 'إكس أو ضد صديق', guess: 'خمّن الرقم', quiz: 'السؤال', mem: 'ذاكرة الإيموجي' };
// ساعة السرعة ⏱️: لو اللعبة في تهدئة وعندك الأداة، تنصرف تلقائياً وتتخطى الانتظار
function trySpeed(i, uid, key) {
  if (!i?.guild || !takeTool(i.guild.id, uid, 'stopwatch')) return false;
  cooldowns.delete(`${uid}:${key}`);
  i.channel?.send({ content: `⏱️ <@${uid}> استخدم **ساعة السرعة** وتخطّى وقت الانتظار!`, allowedMentions: { parse: [] } })
    .then((m) => vanish(m)).catch(() => {});
  return true;
}
// فحص بدون صرف الأداة (للوحات اللي بعدها فحص حقيقي): يرفض فقط لو ما عندك ساعة سرعة
const cdPeek = (i, key) => {
  const u = cdUntil(i.user.id, key);
  return u && !(i.guild && hasTool(i.guild.id, i.user.id, 'stopwatch')) ? cdMsg(u, CD_NAME[key]) : null;
};
// تهدئة بدون ما تبدأ العد (تستعمل لما التهدئة تبدأ بعد نهاية اللعبة)
const cdCheck = (uid, key, i) => {
  const u = cdUntil(uid, key);
  if (!u || trySpeed(i, uid, key)) return null;
  return cdMsg(u, CD_NAME[key]);
};
// يرجّع رسالة رفض لو اللعبة لسا تهدّأ، أو null ويبدأ التهدئة
function useCooldown(uid, key, i) {
  const no = cdCheck(uid, key, i);
  if (no) return no;
  cdStart(uid, key);
  return null;
}
const gameCooldown = (uid, game, vsBot, i) =>
  game === 'ttt' ? cdCheck(uid, `ttt${vsBot ? 'Bot' : 'Pvp'}`, i) : useCooldown(uid, `${game}${vsBot ? 'Bot' : 'Pvp'}`, i);

// ----- كوكي يخسر متعمد: بعد 4 انتصارات متتالية عليه، يبدأ يخسر -----
const BOT_STREAK = new Map(); // uid -> عدد الانتصارات المتتالية على كوكي
const THROW_AFTER = 4;
const botThrows = (uid) => (BOT_STREAK.get(uid) ?? 0) >= THROW_AFTER;
const botResult = (uid, res) => { // res: 'win' | 'lose' | 'draw'
  if (res === 'win') BOT_STREAK.set(uid, (BOT_STREAK.get(uid) ?? 0) + 1);
  else if (res === 'lose') BOT_STREAK.set(uid, 0);
};
// حركة كوكي وهو يخسر: ما يسدّ خانة تفوز فيها، وما يفوزش هو
const winsWith = (b, k, s) => { const t = [...b]; t[k] = s; return Boolean(winLine(t, s)); };
function throwMove(board) {
  const free = board.map((v, k) => (v ? null : k)).filter((k) => k !== null);
  const userWins = free.filter((k) => winsWith(board, k, 'x'));
  const notWinning = free.filter((k) => !winsWith(board, k, 'o'));
  const safe = notWinning.filter((k) => !userWins.includes(k));
  return pick(safe.length ? safe : notWinning.length ? notWinning : free);
}

// ----- زر «العب مرة ثانية» 🔁 -----
const againRow = (spec) =>
  new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`gm_again:${spec}`).setLabel('العب مرة ثانية').setEmoji('🔁').setStyle(ButtonStyle.Success)
  );
const withoutAgain = (m) =>
  (m?.components ?? []).filter((r) => !r.components?.some((c) => c.customId?.startsWith('gm_again')));

async function reward(i, uid, coins) {
  if (!canReward(uid)) return '\n(وصلت حد المكافآت لهذي الساعة ⏳)';
  rewardLog.get(uid).push(Date.now());
  const lk = luckBoost(i.guild.id, uid, coins); // تعويذة الحظ 🍀 تضاعف الجائزة
  await awardWin(i.guild, uid, lk.coins, i.channel);
  return `\n🎁 +${fmt(lk.coins)}${lk.used ? ' 🍀 (تعويذة الحظ ×2)' : ''}`;
}

// ----- تعليقات كوكي -----
const BOT_WIN = ['فزت عليك! 😎🍪', 'هذي المرة لي 😄', 'لعبة حلوة، لكني فزت! 🍪', 'مرة ثانية؟ ما راح أتساهل! 😏'];
const BOT_LOSE = ['أحسنت! فزت عليّ 👏', 'والله لعبت صح! أعطيك الفوز 🤍', 'ما توقعت! مبروك 🎉', 'أنت قوي! بس المرة الجاية لي 😤'];
const DRAW = ['تعادل! 🤝', 'ما غلب أحد، أعيدها؟ 😄', 'تعادل جميل 🍪'];

// ===================== حجرة ورقة مقص =====================
const RPS = {
  r: { e: '✊', n: 'حجرة', beats: 's' },
  p: { e: '✋', n: 'ورقة', beats: 'r' },
  s: { e: '✌️', n: 'مقص', beats: 'p' },
};
const rpsRow = (id) =>
  new ActionRowBuilder().addComponents(
    ...Object.entries(RPS).map(([k, v]) =>
      new ButtonBuilder().setCustomId(`gm_rps:${id}:${k}`).setLabel(v.n).setEmoji(v.e).setStyle(ButtonStyle.Primary)
    )
  );
const rpsWinner = (a, b) => (a === b ? 0 : RPS[a].beats === b ? 1 : 2);

// ===================== إكس أو =====================
const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const winLine = (b, s) => LINES.find((l) => l.every((x) => b[x] === s));
function tttRows(id, board, disabled = false, line = []) {
  const rows = [];
  for (let r = 0; r < 3; r++) {
    const row = new ActionRowBuilder();
    for (let c = 0; c < 3; c++) {
      const k = r * 3 + c;
      const v = board[k];
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`gm_ttt:${id}:${k}`)
          .setLabel(v === 'x' ? '❌' : v === 'o' ? '⭕' : '⬜')
          .setStyle(line.includes(k) ? ButtonStyle.Success : v === 'x' ? ButtonStyle.Danger : v === 'o' ? ButtonStyle.Primary : ButtonStyle.Secondary)
          .setDisabled(disabled || v !== null)
      );
    }
    rows.push(row);
  }
  return rows;
}
function botMove(board) {
  const free = board.map((v, k) => (v ? null : k)).filter((k) => k !== null);
  if (Math.random() < 0.85) {
    for (const s of ['o', 'x']) {
      for (const k of free) {
        const t = [...board];
        t[k] = s;
        if (winLine(t, s)) return k; // يفوز أو يمنع فوزك
      }
    }
    if (free.includes(4)) return 4;
  }
  return pick(free);
}

// ===================== أسئلة =====================
const QUIZ = [
  ['ما عاصمة اليابان؟', ['طوكيو', 'كيوتو', 'أوساكا', 'ناغويا'], 0],
  ['كم عدد قارات العالم؟', ['5', '6', '7', '8'], 2],
  ['ما أكبر كوكب في المجموعة الشمسية؟', ['زحل', 'المشتري', 'نبتون', 'الأرض'], 1],
  ['ما أسرع حيوان بري؟', ['الأسد', 'الفهد', 'الحصان', 'النمر'], 1],
  ['كم يساوي 12 × 12؟', ['124', '144', '132', '154'], 1],
  ['ما الغاز الذي يحتاجه الإنسان للتنفس؟', ['النيتروجين', 'الهيدروجين', 'الأكسجين', 'الهيليوم'], 2],
  ['ما أكبر محيط في العالم؟', ['الأطلسي', 'الهندي', 'المتجمد', 'الهادئ'], 3],
  ['كم عدد أضلاع المسدس؟', ['5', '6', '7', '8'], 1],
  ['ما اللون الناتج من خلط الأزرق والأصفر؟', ['الأخضر', 'البرتقالي', 'البنفسجي', 'الأحمر'], 0],
  ['ما عاصمة المملكة العربية السعودية؟', ['جدة', 'الدمام', 'الرياض', 'مكة'], 2],
  ['ما عاصمة الإمارات العربية المتحدة؟', ['دبي', 'أبوظبي', 'الشارقة', 'العين'], 1],
  ['ما عاصمة قطر؟', ['الدوحة', 'الوكرة', 'الخور', 'الريان'], 0],
  ['من مخترع المصباح الكهربائي المشهور؟', ['نيوتن', 'إديسون', 'أينشتاين', 'تسلا'], 1],
  ['كم عدد ألوان قوس قزح؟', ['5', '6', '7', '9'], 2],
  ['ما أصغر دولة في العالم مساحةً؟', ['موناكو', 'الفاتيكان', 'مالطا', 'سان مارينو'], 1],
  ['ما الكوكب المعروف بالكوكب الأحمر؟', ['المريخ', 'الزهرة', 'عطارد', 'أورانوس'], 0],
  ['ما عملة اليابان؟', ['الوون', 'اليوان', 'الين', 'الدولار'], 2],
  ['ما أكبر حيوان في العالم؟', ['الفيل', 'الحوت الأزرق', 'القرش الأبيض', 'الزرافة'], 1],
  ['كم دقيقة في الساعة؟', ['30', '50', '60', '100'], 2],
  ['ما عاصمة فرنسا؟', ['ليون', 'مرسيليا', 'نيس', 'باريس'], 3],
  ['ما اللغة الرسمية في البرازيل؟', ['الإسبانية', 'البرتغالية', 'الإنجليزية', 'الفرنسية'], 1],
  ['أي عنصر رمزه الكيميائي Au؟', ['الفضة', 'الذهب', 'النحاس', 'الحديد'], 1],
  ['كم عدد لاعبي فريق كرة القدم داخل الملعب؟', ['9', '10', '11', '12'], 2],
  ['ما أعلى جبل في العالم؟', ['كي 2', 'إفرست', 'كليمنجارو', 'مون بلان'], 1],
  ['ما عاصمة تركيا؟', ['إسطنبول', 'أنقرة', 'إزمير', 'بورصة'], 1],
  ['أي حيوان يُلقّب بسفينة الصحراء؟', ['الحصان', 'الحمار', 'الجمل', 'الغزال'], 2],
  ['كم عدد حروف اللغة العربية؟', ['26', '28', '30', '32'], 1],
  ['من رسم لوحة الموناليزا؟', ['بيكاسو', 'فان غوخ', 'دا فينشي', 'مايكل أنجلو'], 2],
  ['ما أقرب نجم إلى الأرض؟', ['الشعرى', 'الشمس', 'القطب', 'سيريوس'], 1],
];

// ----- أسئلة جديدة من الذكاء الاصطناعي المربوط بكوكي (والقائمة فوق احتياط لو فشل) -----
const TOPICS = ['جغرافيا', 'علوم', 'حيوانات', 'رياضيات', 'تاريخ قديم', 'فضاء', 'رياضة', 'أكل وطبخ', 'تقنية وألعاب فيديو', 'لغة عربية', 'جسم الإنسان', 'اختراعات', 'أعلام ودول', 'طبيعة ونباتات', 'أنمي وكرتون', 'فيزياء', 'كيمياء', 'عواصم', 'بحار ومحيطات', 'معالم مشهورة'];
// الصعوبة تزيد مع كل جواب صح
const LEVELS = [
  ['سهل جداً', 'سؤال سهل جداً يعرفه طفل'],
  ['سهل', 'سؤال سهل يعرفه أغلب الناس'],
  ['متوسط', 'سؤال متوسط يحتاج ثقافة عامة'],
  ['صعب', 'سؤال صعب يعرفه المهتمون فقط'],
  ['صعب جداً', 'سؤال صعب جداً بتفاصيل دقيقة، والخيارات الغلط قريبة جداً من الصح'],
  ['خبير', 'سؤال للخبراء فقط، معلومة نادرة لكن مؤكدة، والخيارات متشابهة جداً'],
];
const MAX_LEVEL = LEVELS.length;

// آخر الأسئلة اللي طلعت تنحفظ في ملف: السؤال ما يرجع إلا بعد ما يطلع SEEN_MAX سؤال غيره (يتكرر بس قليل)
const SEEN_MAX = 150;
const SEEN_FILE = path.join(process.env.DATA_DIR || './data', 'quiz-seen.json');
const norm = (q) => String(q).replace(/[\s؟?!.،,:"'«»()-]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
let seenList = [];
try { seenList = JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8')).slice(-SEEN_MAX); } catch {}
const seen = new Set(seenList.map(norm));
let saveTimer = null;
function remember(q) {
  if (seen.has(norm(q))) return;
  seen.add(norm(q));
  seenList.push(q);
  while (seenList.length > SEEN_MAX) seen.delete(norm(seenList.shift()));
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(SEEN_FILE), { recursive: true });
      fs.writeFileSync(SEEN_FILE, JSON.stringify(seenList));
    } catch (e) { console.warn('[quiz] تعذر حفظ الأسئلة:', e?.message ?? e); }
  }, 2000);
}
const shuffleQ = ([q, opts, ans]) => {
  const order = opts.map((_, k) => k).sort(() => Math.random() - 0.5);
  return [q, order.map((k) => opts[k]), order.indexOf(ans)];
};

// كل طلب للذكاء يجيب 10 أسئلة وتنحفظ في مخزون لكل مستوى (سؤال لكل طلب كان يخلّص حصة كوكي)
const BATCH = 10;
const AI_REST_MS = 30 * 60_000; // لو فشل الذكاء نرتاح نص ساعة ونلعب من القائمة
const STOCK_FILE = path.join(process.env.DATA_DIR || './data', 'quiz-stock.json');
let stock = {}; // level -> [[q, opts, ans]]
try { stock = JSON.parse(fs.readFileSync(STOCK_FILE, 'utf8')) ?? {}; } catch {}
const refills = new Map(); // level -> طلب شغّال الحين
let aiRestUntil = 0;
function saveStock() {
  try {
    fs.mkdirSync(path.dirname(STOCK_FILE), { recursive: true });
    fs.writeFileSync(STOCK_FILE, JSON.stringify(stock));
  } catch (e) { console.warn('[quiz] تعذر حفظ المخزون:', e?.message ?? e); }
}

function validQuestion(j) {
  const q = String(j?.q ?? '').trim();
  const opts = Array.isArray(j?.options) ? j.options.map((o) => String(o).trim()) : [];
  const ans = Number(j?.answer);
  const ok = q && q.length <= 200 && opts.length === 4 && opts.every((o) => o && o.length <= 80)
    && new Set(opts).size === 4 && Number.isInteger(ans) && ans >= 0 && ans <= 3;
  return ok ? [q, opts, ans] : null;
}

async function fetchQuestions(level) {
  const [lname, ldesc] = LEVELS[level - 1];
  const topics = [...TOPICS].sort(() => Math.random() - 0.5).slice(0, BATCH);
  const system = 'أنت تكتب أسئلة مسابقات ثقافة عامة بالعربية البسيطة لسيرفر ديسكورد. السؤال قصير وواضح، وجوابه معروف ومؤكد ولا خلاف عليه. تجنّب السياسة والدين والأحداث الجارية والأرقام التي تتغير. أجب بـ JSON فقط بدون أي نص آخر.';
  const prompt = `اكتب ${BATCH} أسئلة جديدة ومختلفة، موزعة على هذه المجالات: ${topics.join('، ')}.
مستوى الصعوبة لكل الأسئلة: ${lname} (${level} من ${MAX_LEVEL}) — ${ldesc}.
لكل سؤال 4 خيارات قصيرة (كل خيار أقل من 40 حرف)، واحد فقط صحيح، والخيارات الغلط معقولة.
لا تكرر ولا تشابه هذه الأسئلة: ${seenList.slice(-60).join(' | ') || 'لا يوجد'}
الشكل: [{"q": "السؤال", "options": ["أ", "ب", "ج", "د"], "answer": رقم الخيار الصحيح من 0 إلى 3}]`;
  const txt = String(await generate(system, [{ role: 'user', text: prompt }], false, { spare: false, maxTokens: 4000 }));
  // نقرأ كل سؤال لحاله: لو انقطع الرد أو انكسر سؤال، الباقي يبقى سليم
  const have = new Set((stock[level] ?? []).map(([q]) => norm(q)));
  const list = [];
  for (const part of txt.match(/\{[^{}]*\}/g) ?? []) {
    let item = null;
    try { item = validQuestion(JSON.parse(part)); } catch {}
    if (!item || seen.has(norm(item[0])) || have.has(norm(item[0]))) continue;
    have.add(norm(item[0]));
    list.push(item);
  }
  if (!list.length) throw new Error('ما فيه أسئلة صالحة');
  stock[level] = [...(stock[level] ?? []), ...list];
  saveStock();
}

// طلب واحد فقط لكل مستوى في نفس الوقت، ولا نطلب وقت الراحة
function refill(level) {
  if (Date.now() < aiRestUntil) return Promise.resolve();
  if (!refills.has(level)) {
    refills.set(level, fetchQuestions(level)
      .catch((e) => {
        aiRestUntil = Date.now() + AI_REST_MS;
        console.warn('[quiz] سؤال الذكاء فشل، نستخدم القائمة نص ساعة:', String(e?.message ?? e).slice(0, 120));
      })
      .finally(() => refills.delete(level)));
  }
  return refills.get(level);
}

function takeStock(level) {
  const list = stock[level] ?? [];
  while (list.length) {
    const item = list.shift();
    if (!seen.has(norm(item[0]))) { saveStock(); return item; }
  }
  return null;
}

// يجيب سؤال جديد (من المخزون، وإذا فضى نعبّيه، وبعدها القائمة الاحتياطية)
export async function nextQuestion(level) {
  let item = takeStock(level);
  if (!item) {
    await Promise.race([refill(level), new Promise((r) => setTimeout(r, 12_000))]);
    item = takeStock(level);
  }
  if (!item) {
    const fresh = QUIZ.filter(([q]) => !seen.has(norm(q)));
    item = pick(fresh.length ? fresh : QUIZ);
  }
  remember(item[0]);
  return shuffleQ(item);
}

// ===================== الحالات في الذاكرة =====================
const games = new Map(); // id -> { type, ... }

const TTL = 10 * 60_000;
function gc() {
  const now = Date.now();
  for (const [k, g] of games) if (now - g.at > TTL) games.delete(k);
}

// ===================== لوحة الألعاب =====================
const GAMES = {
  rps: 'حجرة ورقة مقص',
  ttt: 'إكس أو',
};

const WIDE = '\u3164'.repeat(18); // مسافة خفية (ما تنقصّ مثل المسافة العادية)
const DICE_COOLDOWN = 60_000; // فترة تبريد النرد بعد ما تخلص الرميات المتتالية
const DICE_FACE = ['🐢', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅']; // 🐢 = صفر
const PANEL_TTL = 3 * 60_000; // اللوحة تختفي بعد 3 دقايق لو ما اخترت لعبة
const panelTimers = new Map(); // messageId -> مؤقت الحذف

const arcadeUrl = () =>
  process.env.ARCADE_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : null);

// إيموجي كيس الكوكيز (13، أو emoji_55 القديم) من سيرفر اللوحة نفسه فقط (ما نبحث في سيرفرات ثانية، عشان ما نجيب إيموجي بنفس الاسم من غير سيرفر)
function bagEmoji(guild) {
  const find = (n) => guild?.emojis?.cache?.find((x) => x.name === n && x.available !== false);
  const e = find('13') ?? find('emoji_55'); // الأولوية للنسخة الجديدة اسمها 13
  return e ? `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>` : '🎁';
}

// صورة رأس اللوحة (الاسم والصورة والرصيد) بستايل آيفون — null لو فشل الرسم
async function panelBanner(ownerId, name, avatarUrl, guild) {
  try {
    const { coins, wins } = getStats(guild.id, ownerId);
    const used = (rewardLog.get(ownerId) ?? []).filter((t) => Date.now() - t < 3600_000).length;
    return await renderGamesBanner({
      name,
      subtitle: 'لوحة الألعاب • اختر لعبة واربح كوكز',
      avatarUrl,
      tiles: [
        { label: 'رصيدك', value: `${Math.round(coins).toLocaleString('en')} Cs`, accent: true },
        { label: 'انتصاراتك', value: Number(wins || 0).toLocaleString('en') },
        { label: 'مكافآت باقية هالساعة', value: `${Math.max(0, MAX_REWARDS_PER_HOUR - used)} / ${MAX_REWARDS_PER_HOUR}` },
      ],
    });
  } catch (e) {
    console.error('[games] تعذر رسم رأس اللوحة:', e?.message ?? e);
    return null;
  }
}

function panel(ownerId, name, avatarUrl, guild, banner = null) {
  const { coins, wins } = getStats(guild.id, ownerId);
  const GIFT = bagEmoji(guild);
  const item = (emoji, name, desc, reward, id, style) =>
    new SectionBuilder()
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(`### ${emoji} ${name}\n${desc}\n-# ${GIFT} ${reward}`))
      .setButtonAccessory(new ButtonBuilder().setCustomId(`gm_menu:${id}:${ownerId}`).setLabel('العب').setStyle(style));
  const container = new ContainerBuilder().setAccentColor(0xe8b24a);
  if (banner) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://games.png').setDescription(`لوحة ألعاب ${name}`))
    );
  } else {
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${name}\n🎮 لوحة الألعاب — اختر لعبة وابدأ، والفوز يعطيك كوكز 🍪\n💰 رصيدك: **${fmt(coins)}** • 🏆 انتصاراتك: **${wins}**`))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(avatarUrl))
    );
  }
  container
    .addSeparatorComponents(new SeparatorBuilder())
    .addSectionComponents(item('✊', 'حجرة ورقة مقص', 'العب ضد كوكي أو ضد صديق، وكل واحد يختار حركته والأقوى يفوز.', `${REWARD.rpsBot} - ${REWARD.rpsPvp} Cs • ${cdLabel('rpsBot')}`, 'rps', ButtonStyle.Primary))
    .addSeparatorComponents(new SeparatorBuilder())
    .addSectionComponents(item('❌', 'إكس أو', 'ضد كوكي أو صديق، أول من يكمّل 3 خانات في صف يفوز.', `${REWARD.tttBot} - ${REWARD.tttPvp} Cs • ${cdLabel('tttBot')}`, 'ttt', ButtonStyle.Primary))
    .addSeparatorComponents(new SeparatorBuilder())
    .addSectionComponents(item('🔢', 'خمّن الرقم', 'رقم سري من 1 إلى 100: فردي (5 محاولات مع تلميح) أو جماعي مع الشلة (7 دقائق).', `${REWARD.guess} Cs • ${cdLabel('guess')}`, 'guess', ButtonStyle.Success))
    .addSeparatorComponents(new SeparatorBuilder())
    .addSectionComponents(item('🧠', 'سؤال', 'أسئلة من ذكاء كوكي 🤖 تصعب مع كل جواب صح. فردي (20 ث) أو جماعي (30 ث).', `${REWARD.quiz}+ Cs لكل جواب صح • ${cdLabel('quiz')}`, 'quiz', ButtonStyle.Success))
    .addSeparatorComponents(new SeparatorBuilder())
    .addSectionComponents(item('🧩', 'ذاكرة الإيموجي', 'يطلع ترتيب عشوائي من 3 إيموجي لـ6 ثواني ويختفي، وتكرره بنفس الترتيب من لوحة الـ9. كل مستوى يزيد إيموجي وما له نهاية، وغلطة وحدة تخلصها.', `${memPot(1)}+ Cs (تزيد مع كل مستوى) • ⏳ ${fmtCd(CD_MS.mem)}`, 'mem', ButtonStyle.Success));
  // آخر زر: موقع اركيد (الشطرنج حالياً) — يظهر لما يكون للموقع رابط
  const arcade = arcadeUrl();
  if (arcade) {
    container
      .addSeparatorComponents(new SeparatorBuilder())
      .addTextDisplayComponents(new TextDisplayBuilder().setContent('### 🕹️ اركيد\nموقع ألعاب من تصميم كوكي: شطرنج ضد كوكي أو مع صديق (ندعوه في الخاص) مع مراهنة بالكوكز.\n-# ' + GIFT + ' 100 Cs لكل فوز في الشطرنج'))
      // زر عريض: ديسكورد ما يمدّد الزر بنفسه، فنوسّع الاسم بمسافات خفية على الجانبين
      .addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`gm_arcade:${ownerId}`).setLabel(`${WIDE}اركيد${WIDE}`).setEmoji('🕹️').setStyle(ButtonStyle.Primary)
        )
      );
  }
  // النرد: تحت زر اركيد
  container
    .addSeparatorComponents(new SeparatorBuilder())
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent('### 🎲 نرد\nارمِ النرد وخذ جائزة: 🐢 صفر • 1 • 20 • 90 • 160 • 200 • أو **1000** (الأندر 🍀 واحد من مية). ' + DICE_BURST + ' رميات ورا بعض ثم يبرد ' + fmtCd(DICE_COOLDOWN) + '، وحد ' + DICE_PER_HOUR + ' رمية في الساعة.\n-# ' + GIFT + ' 0 - 1000 Cs'))
        .setButtonAccessory(new ButtonBuilder().setCustomId(`gm_dice:${ownerId}`).setLabel('ارمِ').setEmoji('🎲').setStyle(ButtonStyle.Success))
    );
  // فوكه 🍒: تحت النرد
  container
    .addSeparatorComponents(new SeparatorBuilder())
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`### 🍒 فوكه\nماكينة حظ 3×3: حط الفلوس اللي تبيها، وكل فاكهة تدبّل رهانك على حسبها: ${SYMBOLS.map((y) => y.s + '×' + y.x).join(' ')}. 3 لفّات كل ساعة، والفوز والخسارة بالحظ 🎰\n-# ${GIFT} من ×0.6 إلى ×100 من رهانك`))
        .setButtonAccessory(new ButtonBuilder().setCustomId(`gm_slotopen:${ownerId}`).setLabel('العب').setEmoji('🍒').setStyle(ButtonStyle.Danger))
    );
  container
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# هذي اللوحة لك وحدك • الحد ${MAX_REWARDS_PER_HOUR} مكافآت بالساعة`))
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`gm_cancel:${ownerId}`).setLabel('إلغاء').setEmoji('🗑️').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(`gm_shop:${ownerId}`).setLabel('متجر').setEmoji('🛒').setStyle(ButtonStyle.Primary)
      )
    );
  const out = { components: [container], flags: MessageFlags.IsComponentsV2 };
  if (banner) out.files = [{ attachment: banner, name: 'games.png' }];
  return out;
}

// اختيار الخصم (رسالة تظهر لك أنت فقط)
const pickerView = (game) => ({
  content: `**${GAMES[game]}** — اختر خصمك:`,
  components: [
    new ActionRowBuilder().addComponents(
      new UserSelectMenuBuilder().setCustomId(`gm_pick:${game}`).setPlaceholder('👤 اختر صديقاً').setMinValues(1).setMaxValues(1)
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`gm_bot:${game}`).setLabel('العب ضد كوكي').setEmoji('🤖').setStyle(ButtonStyle.Secondary)
    ),
  ],
  flags: MessageFlags.Ephemeral,
});

// اسم وصورة اللي بدأ اللعبة (تظهر فوق رسالة اللعبة)
const who = (i) => ({
  name: i.member?.displayName ?? i.user.displayName ?? i.user.username,
  icon: (i.member ?? i.user).displayAvatarURL({ extension: 'png', size: 128 }),
});
const header = (w, title) => new EmbedBuilder().setColor(0xe67e22).setAuthor({ name: `${w.name} • ${title}`, iconURL: w.icon });

// ---- إنشاء الألعاب (opp = مستخدم أو null لكوكي) ----
function newRps(p1, opp, w) {
  const id = sid();
  const vsBot = !opp;
  games.set(id, { type: 'rps', p1, p2: vsBot ? 'bot' : opp.id, choices: {}, at: Date.now() });
  return {
    content: vsBot
      ? `✊✋✌️ <@${p1}> ضد **كوكي**! اختر:`
      : `✊✋✌️ <@${p1}> ⚔️ <@${opp.id}>\nكل واحد يختار سراً، وتظهر النتيجة لما يختار الاثنان:`,
    embeds: [header(w, '✊ حجرة ورقة مقص')],
    components: [rpsRow(id)],
    allowedMentions: { users: vsBot ? [p1] : [p1, opp.id] },
  };
}

function newTtt(p1, opp, w) {
  const id = sid();
  const vsBot = !opp;
  const board = Array(9).fill(null);
  games.set(id, { type: 'ttt', x: p1, o: vsBot ? 'bot' : opp.id, board, turn: 'x', at: Date.now() });
  return {
    content: `❌ <@${p1}> ضد ⭕ ${vsBot ? '**كوكي**' : `<@${opp.id}>`}\nالدور: <@${p1}>`,
    embeds: [header(w, '❌ إكس أو')],
    components: tttRows(id, board),
    allowedMentions: { users: vsBot ? [p1] : [p1, opp.id] },
  };
}

// ===================== لعبة الأسئلة: فردي وجماعي =====================
// فردي: 20 ثانية لكل سؤال، لو جاوبت صح تكمّل لسؤال أصعب، ولو غلطت تخلص الجولة
// جماعي: 30 ثانية لكل سؤال، أول من يجاوب صح يفوز، ويجي سؤال أصعب تلقائياً
const QUIZ_TIME = { solo: 20_000, group: 30_000 };
const QUIZ_TICK = { solo: 2_000, group: 3_000 };
const GROUP_MAX_Q = 10; // أقصى عدد أسئلة في الجولة الجماعية
const CONTINUE_WAIT = 60_000; // وقت ضغط «كمّل» قبل ما تخلص الجولة
const quizReward = (level) => REWARD.quiz + (level - 1) * 5;
const quizRuns = new Map(); // solo: `s:${uid}` | group: `g:${channelId}` -> id

function timeBar(left, total) {
  const cells = 10;
  const full = Math.max(0, Math.ceil((left / total) * cells));
  const c = left / total > 0.5 ? '🟩' : left / total > 0.25 ? '🟨' : '🟥';
  return `${c.repeat(full)}${'⬛'.repeat(cells - full)} **${Math.max(0, Math.ceil(left / 1000))}** ث`;
}

function quizHead(g) {
  return `🧠 **سؤال ${g.n}** • المستوى ${g.level}/${MAX_LEVEL}: **${LEVELS[g.level - 1][0]}**${g.streak ? ` • 🔥 ${g.streak}` : ''}`;
}

const QNUM = ['1️⃣', '2️⃣', '3️⃣', '4️⃣'];
const optsText = (g) => g.opts.map((o, k) => `${QNUM[k]} ${o}`).join('\n');

function quizRow(g, reveal = false, picked = null) {
  return new ActionRowBuilder().addComponents(
    ...g.opts.map((o, k) =>
      new ButtonBuilder()
        .setCustomId(`gm_q:${g.id}:${g.n}:${k}`)
        .setLabel(String(k + 1))
        .setStyle(reveal && k === g.ans ? ButtonStyle.Success : reveal && k === picked ? ButtonStyle.Danger : ButtonStyle.Secondary)
        .setDisabled(reveal)
    )
  );
}

function quizAskView(g) {
  const left = g.endAt - Date.now();
  const who = g.mode === 'solo'
    ? `-# 👤 فردي: <@${g.owner}> بس يجاوب • الصح يعطي ${fmt(quizReward(g.level))} ويكمّلك لسؤال أصعب`
    : `-# 👥 جماعي: أول من يجاوب صح يفوز بـ ${fmt(quizReward(g.level))} • كل واحد له محاولة وحدة`;
  return `${quizHead(g)}\n## ${g.q}\n${optsText(g)}\n⏱️ ${timeBar(left, QUIZ_TIME[g.mode])}\n${who}`;
}

// كل التعديلات على رسالة اللعبة تمشي بالدور عشان ما يكتب العدّاد فوق النتيجة
function quizEdit(g, payload) {
  g.chain = g.chain.then(() => (typeof payload === 'function' ? payload() : payload))
    .then((p) => (p ? g.msg.edit(p) : null))
    .catch(() => {});
  return g.chain;
}

function stopTimers(g) {
  clearInterval(g.tick);
  clearTimeout(g.timer);
  clearTimeout(g.waitTimer);
}

async function askNext(g) {
  g.phase = 'loading';
  g.n++;
  const [q, opts, ans] = await (g.prefetch ?? nextQuestion(g.level));
  g.prefetch = g.level < MAX_LEVEL ? nextQuestion(g.level + 1) : nextQuestion(g.level); // نجهّز اللي بعده من الحين
  Object.assign(g, { q, opts, ans, answered: new Set(), phase: 'ask', endAt: Date.now() + QUIZ_TIME[g.mode] });
  await quizEdit(g, { content: quizAskView(g), embeds: [g.embed], components: [quizRow(g)], allowedMentions: { parse: [] } });
  const qn = g.n;
  g.tick = setInterval(() => {
    quizEdit(g, () => (g.phase === 'ask' && g.n === qn ? { content: quizAskView(g) } : null));
  }, QUIZ_TICK[g.mode]);
  g.timer = setTimeout(() => {
    if (g.phase !== 'ask' || g.n !== qn) return;
    endQuiz(g, '⌛ انتهى الوقت!');
  }, QUIZ_TIME[g.mode]);
}

function endQuiz(g, why, picked = null) {
  stopTimers(g);
  g.phase = 'done';
  games.delete(g.id);
  quizRuns.delete(g.runKey);
  cdStart(g.owner, 'quiz'); // التهدئة تبدأ بعد ما تخلص الجولة
  const sum = g.mode === 'solo'
    ? `🏁 جاوبت صح **${g.streak}** ${g.streak === 1 ? 'سؤال' : 'أسئلة'} ووصلت المستوى **${g.level}** (${LEVELS[g.level - 1][0]})`
    : `🏁 انتهت الجولة بعد **${g.n}** ${g.n === 1 ? 'سؤال' : 'أسئلة'}${g.winners.size ? `\n🏆 ${[...g.winners].map(([u, c]) => `<@${u}> ×${c}`).join(' • ')}` : ''}`;
  const reveal = g.q ? `\n${g.q}\n${optsText(g)}\n✅ الجواب: **${g.opts[g.ans]}**` : '';
  vanish(g.msg);
  return quizEdit(g, {
    content: `${quizHead(g)}\n${why}${reveal}\n\n${sum}\n-# ${cdNote(g.owner, 'quiz')}`,
    components: [...(g.q ? [quizRow(g, true, picked)] : []), againRow(`quiz:${g.mode}:${g.owner}`)],
    allowedMentions: { parse: [] },
  });
}

async function startQuiz(i, ch, mode) {
  const runKey = mode === 'solo' ? `s:${i.user.id}` : `g:${ch.id}`;
  if (quizRuns.has(runKey)) return eph(mode === 'solo' ? 'عندك جولة أسئلة شغالة الحين 🧠' : 'فيه جولة أسئلة جماعية شغالة في هذي القناة 👥');
  const no0 = cdCheck(i.user.id, 'quiz', i);
  if (no0) return no0;
  const id = sid();
  const w = who(i);
  const g = {
    type: 'quiz', id, mode, owner: i.user.id, runKey, level: 1, streak: 0, n: 0,
    winners: new Map(), chain: Promise.resolve(), phase: 'loading', prefetch: null,
    embed: header(w, mode === 'solo' ? '🧠 أسئلة — فردي' : '🧠 أسئلة — جماعي'), at: Date.now(),
  };
  games.set(id, g);
  quizRuns.set(runKey, id);
  g.msg = await ch.send({ content: '🧠 كوكي تحضّر لك سؤال… 🤖', embeds: [g.embed], allowedMentions: { parse: [] } });
  askNext(g).catch((e) => { console.error('[quiz]', e); endQuiz(g, 'صار خطأ 😅'); });
  return null;
}

async function quizAnswer(i, g, qn, k) {
  if (g.phase !== 'ask' || g.n !== qn) return i.reply(eph('هذا السؤال خلص ⌛'));
  if (g.mode === 'solo' && i.user.id !== g.owner) return i.reply(eph('هذي جولة فردية مو لك 🔒 ابدأ جولتك من /العاب'));
  if (g.answered.has(i.user.id)) return i.reply(eph('جاوبت من قبل على هذا السؤال 😄'));
  g.at = Date.now();
  if (k !== g.ans) {
    if (g.mode === 'solo') {
      await i.deferUpdate();
      return endQuiz(g, '❌ غلط!', k);
    }
    g.answered.add(i.user.id);
    return i.reply(eph('❌ غلط! ما تقدر تجاوب مرة ثانية على هذا السؤال'));
  }
  // ✅ صح
  g.phase = 'between';
  stopTimers(g);
  await i.deferUpdate();
  const coins = quizReward(g.level);
  const extra = (await reward(i, i.user.id, coins)).trim();
  g.streak++;
  g.winners.set(i.user.id, (g.winners.get(i.user.id) ?? 0) + 1);
  const solved = `${quizHead(g)}\n${g.q}\n${optsText(g)}\n✅ <@${i.user.id}> جاوب صح: **${g.opts[g.ans]}** 🎉 ${extra}`;
  const nextLevel = Math.min(MAX_LEVEL, g.level + 1);
  if (g.mode === 'solo') {
    await quizEdit(g, {
      content: `${solved}\n\n➡️ تكمّل؟ السؤال الجاي أصعب: **${LEVELS[nextLevel - 1][0]}**`,
      components: [
        quizRow(g, true),
        new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`gm_qnext:${g.id}`).setLabel('كمّل').setEmoji('➡️').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId(`gm_qstop:${g.id}`).setLabel('وقف').setEmoji('🏁').setStyle(ButtonStyle.Secondary)
        ),
      ],
      allowedMentions: { parse: [] },
    });
    g.waitTimer = setTimeout(() => { if (g.phase === 'between') endQuiz(g, '⌛ ما كمّلت، خلصت الجولة'); }, CONTINUE_WAIT);
    return;
  }
  // جماعي: سؤال أصعب تلقائياً بعد 4 ثواني
  if (g.n >= GROUP_MAX_Q) {
    g.q = null;
    return endQuiz(g, `${solved}\n\n🎊 خلصت الأسئلة العشرة!`);
  }
  await quizEdit(g, { content: `${solved}\n\n⏭️ السؤال الجاي (${LEVELS[nextLevel - 1][0]}) بعد ثواني…`, components: [quizRow(g, true)], allowedMentions: { parse: [] } });
  g.level = nextLevel;
  g.waitTimer = setTimeout(() => askNext(g).catch(() => endQuiz(g, 'صار خطأ 😅')), 4_000);
}

const quizModeRow = (owner) =>
  new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`gm_qmode:solo:${owner}`).setLabel('فردي (20 ثانية)').setEmoji('👤').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`gm_qmode:group:${owner}`).setLabel('جماعي (30 ثانية)').setEmoji('👥').setStyle(ButtonStyle.Success)
  );

// ===================== ذاكرة الإيموجي 🧩 =====================
// لوحة 3×3 فيها 9 إيموجي ظاهرة. فوق اللوحة يطلع ترتيب عشوائي من الإيموجي (3 في أول مستوى) لمدة 6 ثواني،
// ثم يختفي الترتيب ولازم تضغط نفس الإيموجي بنفس الترتيب. كل مستوى يزيد إيموجي وما له نهاية.
// غلطة أو انتهاء الوقت = تخلص الجولة. الجائزة تبدأ من 30 وتزيد 10 ثم 20 ثم 30 ثم 40 وتبقى تزيد 40، وتنصرف عند نهاية الجولة.
const MEM_VIEW_MS = 6_000; // وقت ظهور الترتيب
const MEM_ASK_BASE = 5_000; // وقت الجواب = هذا + ثانية ونص لكل إيموجي
const MEM_STEPS = [10, 20, 30, 40]; // زيادات الجائزة، وآخر رقم يتكرر
const MEM_FRUIT = ['🍎', '🍏', '🍐', '🍊', '🍋', '🍌', '🍉', '🍇', '🍓', '🍒', '🍑', '🍍', '🥝', '🍅', '🥥'];
const MEM_ANIMAL = ['🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯', '🦁', '🐮', '🐷', '🐸', '🐵', '🐔', '🐧', '🐦', '🐺', '🐴', '🐆', '🐪', '🦆', '🐘'];
const MEM_MIX = [...MEM_FRUIT, ...MEM_ANIMAL, '🍕', '🍔', '🍟', '🍩', '🍪', '⚽', '🏀', '🎈', '🎁', '🚗', '🚀', '⭐', '🌙', '🌈', '🔥', '💎', '🎵', '🐢', '🐙', '🦋'];
const memRuns = new Map(); // uid -> id
const memPot = (level) => { let p = 30; for (let l = 2; l <= level; l++) p += MEM_STEPS[Math.min(l - 2, MEM_STEPS.length - 1)]; return p; };
const memCount = (level) => 2 + level; // 3 إيموجي في المستوى الأول، ويزيد واحد كل مستوى
const memAskMs = (n) => MEM_ASK_BASE + n * 1500;
const shuffle = (a) => { const r = [...a]; for (let k = r.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [r[k], r[j]] = [r[j], r[k]]; } return r; };
// ترتيب عشوائي: بدون تكرار لين 9، وبعدها يسمح بالتكرار (بس مو ورا بعض)
function memSeq(n) {
  const seq = shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8]).slice(0, Math.min(n, 9));
  while (seq.length < n) {
    let k;
    do k = Math.floor(Math.random() * 9); while (k === seq.at(-1));
    seq.push(k);
  }
  return seq;
}

const memSeqText = (g) => g.seq.map((k) => g.grid[k]).join('  ➜  ');
function memHead(g) {
  const now = g.pot ? ` • 🎁 معك ${fmt(g.pot)}` : '';
  return `🧩 **ذاكرة الإيموجي** • المستوى **${g.level}** • 🎯 ${g.seq.length} إيموجي${now}`;
}
const memProgress = (g) => g.seq.map((_, n) => (n < g.pos ? '🟩' : '⬜')).join('');

// اللوحة: الإيموجي دايماً ظاهرة، state(k) → { style, off }
function memGrid(g, state) {
  const rows = [];
  for (let r = 0; r < 3; r++) {
    const row = new ActionRowBuilder();
    for (let c = 0; c < 3; c++) {
      const k = r * 3 + c;
      const st = state(k);
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`gm_mem:${g.id}:${g.level}:${k}`)
          .setEmoji(g.grid[k])
          .setStyle(st.style ?? ButtonStyle.Secondary)
          .setDisabled(Boolean(st.off))
      );
    }
    rows.push(row);
  }
  return rows;
}
const memStopRow = (g) =>
  new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`gm_mem:${g.id}:stop`).setLabel('وقف واستلم').setEmoji('🏁').setStyle(ButtonStyle.Secondary)
  );

function memViewPayload(g) {
  return {
    content: `${memHead(g)}\n👀 **احفظ الترتيب:**\n## ${memSeqText(g)}\n-# ⏱️ ${MEM_VIEW_MS / 1000} ثواني وتختفي، وبعدها تضغط نفس الإيموجي بنفس الترتيب`,
    embeds: [g.embed],
    components: [...memGrid(g, () => ({ off: true })), memStopRow(g)],
    allowedMentions: { parse: [] },
  };
}
function memAskPayload(g) {
  return {
    content: `${memHead(g)}\n❓ **كرّر الترتيب** (${g.pos}/${g.seq.length})\n## ${memProgress(g)}\n-# ⏱️ باقي <t:${Math.ceil(g.endAt / 1000)}:R> • غلطة وحدة تخلص الجولة`,
    embeds: [g.embed],
    components: [...memGrid(g, () => ({})), memStopRow(g)],
    allowedMentions: { parse: [] },
  };
}
function memClearPayload(g) {
  return {
    content: `${memHead(g)}\n✅ **أحسنت!** الترتيب صح، خلصت المستوى ${g.level} 🎉\n## ${memSeqText(g)}\n🎁 الجائزة الحين: **${fmt(g.pot)}** • المستوى الجاي أصعب…`,
    embeds: [g.embed],
    components: [...memGrid(g, () => ({ off: true })), memStopRow(g)],
    allowedMentions: { parse: [] },
  };
}

function memStopTimers(g) { clearTimeout(g.timer); clearTimeout(g.waitTimer); }

// يجهّز مستوى جديد ويرجّع رسالة الحفظ
function memBeginLevel(g) {
  g.level++;
  const pool = g.level >= 4 ? shuffle(Math.random() < 0.5 ? MEM_FRUIT : MEM_ANIMAL) : shuffle(MEM_MIX); // من المستوى 4 كلها من نوع واحد فتتشابه
  g.grid = pool.slice(0, 9);
  g.seq = memSeq(memCount(g.level));
  g.pos = 0;
  g.phase = 'view';
  g.at = Date.now();
  const lv = g.level;
  g.timer = setTimeout(() => {
    if (g.phase !== 'view' || g.level !== lv) return;
    g.phase = 'ask';
    g.endAt = Date.now() + memAskMs(g.seq.length);
    g.msg.edit(memAskPayload(g)).catch(() => {});
    g.timer = setTimeout(() => {
      if (g.phase === 'ask' && g.level === lv) memEnd(g, '⌛ انتهى الوقت!');
    }, memAskMs(g.seq.length));
  }, MEM_VIEW_MS);
  return memViewPayload(g);
}

async function memEnd(g, why, tapped = null) {
  if (g.phase === 'done') return;
  memStopTimers(g);
  g.phase = 'done';
  games.delete(g.id);
  memRuns.delete(g.owner);
  cdStart(g.owner, 'mem');
  let extra = '';
  if (g.pot > 0) extra = (await reward({ guild: g.guild, channel: g.channel }, g.owner, g.pot).catch(() => '')).trim();
  const fail = why.startsWith('❌') || why.startsWith('⌛');
  const reveal = fail ? `\n✅ الترتيب الصح كان:\n## ${memSeqText(g)}` : '';
  vanish(g.msg);
  await g.msg.edit({
    content: `${memHead(g)}\n${why}${reveal}\n🏁 خلصت **${g.won}** ${g.won === 1 ? 'مستوى' : 'مستويات'}${g.pot ? `\n${extra || `🎁 ${fmt(g.pot)}`}` : '\n(ما ربحت شي هذي المرة، جرّب ثاني 😄)'}\n-# 🔁 تقدر تعيد بعد ${fmtCd(CD_MS.mem)}`,
    embeds: [g.embed],
    components: [...(g.grid ? memGrid(g, (k) => ({ off: true, style: k === tapped ? ButtonStyle.Danger : ButtonStyle.Secondary })) : []), againRow(`mem:${g.owner}`)],
    allowedMentions: { parse: [] },
  }).catch(() => {});
}

async function startMem(i, ch) {
  if (memRuns.has(i.user.id)) return eph('عندك جولة ذاكرة شغالة الحين 🧩');
  const no0 = cdCheck(i.user.id, 'mem', i);
  if (no0) return no0;
  const g = {
    type: 'mem', id: sid(), owner: i.user.id, level: 0, pot: 0, won: 0, phase: 'view', pos: 0,
    guild: i.guild, channel: ch, embed: header(who(i), '🧩 ذاكرة الإيموجي'), at: Date.now(), grid: null, seq: [],
  };
  games.set(g.id, g);
  memRuns.set(g.owner, g.id);
  try {
    g.msg = await ch.send(memBeginLevel(g));
  } catch (e) {
    games.delete(g.id); memRuns.delete(g.owner); memStopTimers(g);
    console.error('[mem]', e);
    return eph('ما قدرت أبدأ اللعبة 😅 جرّب مرة ثانية');
  }
  return null;
}

async function memTap(i, g, tok, cell) {
  if (i.user.id !== g.owner) return i.reply(eph('هذي جولة غيرك 🔒 ابدأ جولتك من /العاب'));
  if (tok === 'stop') { // وقف واستلم
    await i.deferUpdate();
    return memEnd(g, '🏁 وقّفت الجولة');
  }
  if (g.phase === 'view') return i.reply(eph('احفظ الترتيب أول 👀 لسا ما اختفى'));
  if (g.phase !== 'ask' || tok !== String(g.level)) return i.reply(eph('هذي الخطوة خلصت ⌛'));
  g.at = Date.now();
  const k = Number(cell);
  if (k !== g.seq[g.pos]) {
    await i.deferUpdate();
    return memEnd(g, `❌ غلط! الإيموجي ${g.grid[k]} مو دوره`, k);
  }
  g.pos++;
  if (g.pos < g.seq.length) return i.update(memAskPayload(g));
  // كرّرت الترتيب كامل: خلص المستوى
  clearTimeout(g.timer);
  g.phase = 'between';
  g.won++;
  g.pot = memPot(g.level);
  await i.update(memClearPayload(g));
  g.waitTimer = setTimeout(() => {
    if (g.phase !== 'between') return;
    g.msg.edit(memBeginLevel(g)).catch(() => memEnd(g, 'صار خطأ 😅'));
  }, 3_000);
}

// ===================== خمّن الرقم: طورين =====================
const guessGames = new Map(); // channelId -> جماعي
const soloGames = new Map(); // `${channelId}:${uid}` -> فردي
const SOLO_MAX = 5, SOLO_TTL = 15 * 60_000;
const GROUP_MS = 7 * 60_000, GROUP_PER = 2, GROUP_REFILL = 15_000;

const guessModal = (id = 'gm_guessmodal') =>
  new ModalBuilder()
    .setCustomId(id)
    .setTitle('خمّن الرقم (1 - 100)')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('num').setLabel('تخمينك').setStyle(TextInputStyle.Short).setMinLength(1).setMaxLength(3).setRequired(true)
      )
    );
const guessBtn = (id = 'gm_guessbtn') =>
  new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(id).setLabel('خمّن').setEmoji('🔢').setStyle(ButtonStyle.Success)
  );
const modeRow = (owner) =>
  new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`gm_gmode:solo:${owner}`).setLabel('فردي (5 محاولات)').setEmoji('👤').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`gm_gmode:group:${owner}`).setLabel('جماعي (7 دقائق)').setEmoji('👥').setStyle(ButtonStyle.Success)
  );
const ephem = (x) => ({ ...x, flags: MessageFlags.Ephemeral });
const parseGuess = (i) => {
  const n = Number(i.fields.getTextInputValue('num').trim());
  return Number.isInteger(n) && n >= 1 && n <= 100 ? n : null;
};
const hintOf = (n, secret) =>
  `${n < secret ? '🔼 أكبر من' : '🔽 أصغر من'}${Math.abs(n - secret) <= 3 ? ' 🔥 قريب جداً!' : ''}`;
const narrow = (g, n) => {
  if (n < g.secret) g.lo = Math.max(g.lo, n + 1);
  else g.hi = Math.min(g.hi, n - 1);
};

// ----- فردي: خاص لصاحبه، 5 محاولات مع تلميح -----
function soloView(g, uid, state = 'play') {
  const left = SOLO_MAX - g.tries;
  const hist = g.log.map((l) => `${l.hint} **${l.n}**`).join('\n') || '_ما خمّنت بعد_';
  const tip = g.tries >= 3 ? `\n💡 تلميح: الرقم **${g.secret % 2 ? 'فردي' : 'زوجي'}**` : '';
  const e = new EmbedBuilder()
    .setColor(state === 'win' ? 0x2ecc71 : state === 'lose' ? 0xe74c3c : 0x5865f2)
    .setAuthor({ name: g.w.name, iconURL: g.w.icon })
    .setTitle('👤 خمّن الرقم — فردي')
    .setDescription(
      state === 'win' ? `🎉 خمّنت الرقم **${g.secret}** صح بعد ${g.tries} محاولات!${g.extra ?? ''}`
        : state === 'lose' ? `💀 خلصت محاولاتك! الرقم كان **${g.secret}**`
        : `الرقم السري بين **${g.lo}** و **${g.hi}**\nباقي لك **${left}** من ${SOLO_MAX} محاولات${tip}`
    )
    .addFields({ name: 'تخميناتك', value: hist });
  return { content: '', embeds: [e], components: state === 'play' ? [guessBtn(`gm_solobtn:${uid}`)] : [againRow(`gsolo:${uid}`)] };
}

function soloStart(i) {
  const k = `${i.channelId}:${i.user.id}`;
  let g = soloGames.get(k);
  if (!g || Date.now() - g.at > SOLO_TTL) {
    const no = useCooldown(i.user.id, 'guess', i);
    if (no) return i.reply(no);
    g = { secret: 1 + Math.floor(Math.random() * 100), tries: 0, lo: 1, hi: 100, log: [], at: Date.now(), w: who(i) };
    soloGames.set(k, g);
  }
  return i.update(soloView(g, i.user.id));
}

async function doSolo(i, uid, n) {
  const k = `${i.channelId}:${uid}`;
  const g = soloGames.get(k);
  if (!g || Date.now() - g.at > SOLO_TTL) return i.reply(ephem({ content: 'ما عندك لعبة فردية شغالة، افتح /العاب واختر فردي 👤' }));
  g.tries++;
  g.at = Date.now();
  if (n === g.secret) {
    soloGames.delete(k);
    g.extra = await reward(i, uid, REWARD.guess);
    return i.reply(ephem(soloView(g, uid, 'win')));
  }
  narrow(g, n);
  g.log.push({ hint: hintOf(n, g.secret), n });
  if (g.tries >= SOLO_MAX) {
    soloGames.delete(k);
    return i.reply(ephem(soloView(g, uid, 'lose')));
  }
  return i.reply(ephem(soloView(g, uid)));
}

// ----- جماعي: لوحة وحدة في القناة، 7 دقائق، محاولتين لكل شخص تترجع كل 15 ثانية -----
function groupView(g, done = false) {
  const hist = g.log.slice(-6).map((l) => `${l.hint} **${l.n}** — ${l.name}`).join('\n') || '_لا تخمينات بعد_';
  const e = new EmbedBuilder()
    .setColor(done ? 0x2ecc71 : 0x5865f2)
    .setAuthor({ name: `بدأها ${g.w.name}`, iconURL: g.w.icon })
    .setTitle('👥 خمّن الرقم — جماعي')
    .setDescription(
      done === 'win' ? `🎯 **${g.winner}** خمّن الرقم **${g.secret}** صح بعد ${g.tries} محاولات! 🎉${g.extra ?? ''}`
        : done === 'time' ? `⌛ انتهى الوقت! الرقم كان **${g.secret}**`
        : `الرقم السري بين **${g.lo}** و **${g.hi}**\nكل واحد عنده ${GROUP_PER} محاولات، وترجع محاولة كل 15 ثانية\nتنتهي <t:${Math.floor(g.endAt / 1000)}:R>`
    )
    .addFields({ name: `آخر التخمينات (${g.tries})`, value: hist })
    .setFooter({ text: `الجائزة ${REWARD.guess} Cs` });
  return { content: '', embeds: [e], components: done ? [againRow('ggroup')] : [guessBtn()] };
}

async function groupStart(i, again = false) {
  const cur = guessGames.get(i.channelId);
  if (cur && Date.now() < cur.endAt) {
    const busy = 'فيه لعبة جماعية شغالة في هذي القناة الحين 👥';
    return again ? i.reply(eph(busy)) : i.update({ content: busy, components: [] });
  }
  const no = useCooldown(i.user.id, 'guess', i);
  if (no) return i.reply(no);
  const g = {
    secret: 1 + Math.floor(Math.random() * 100), lo: 1, hi: 100, log: [], tries: 0,
    users: new Map(), endAt: Date.now() + GROUP_MS, channel: i.channel, msgId: null, timer: null, w: who(i),
  };
  guessGames.set(i.channelId, g);
  g.timer = setTimeout(() => endGroup(i.channelId, 'time'), GROUP_MS);
  const msg = await i.channel.send(groupView(g));
  g.msgId = msg.id;
  if (again) return i.update({ components: [] }); // نشيل زر الإعادة من اللعبة القديمة
  return i.update({ content: 'بدأت اللعبة الجماعية 👥', components: [] });
}

async function endGroup(cid, why) {
  const g = guessGames.get(cid);
  if (!g) return;
  clearTimeout(g.timer);
  guessGames.delete(cid);
  const msg = await g.channel.messages.fetch(g.msgId).catch(() => null);
  if (msg) await msg.edit(groupView(g, why)).catch(() => {});
  vanish(msg);
}

async function doGroup(i, n) {
  const g = guessGames.get(i.channelId);
  if (!g || Date.now() >= g.endAt) return i.reply(ephem({ content: 'ما فيه لعبة جماعية شغالة، افتح /العاب واختر جماعي 👥' }));
  const uid = i.user.id, now = Date.now();
  const u = g.users.get(uid) ?? { tokens: GROUP_PER, last: now };
  const add = Math.floor((now - u.last) / GROUP_REFILL);
  if (add > 0) {
    u.tokens = Math.min(GROUP_PER, u.tokens + add);
    u.last = u.tokens >= GROUP_PER ? now : u.last + add * GROUP_REFILL;
  }
  g.users.set(uid, u);
  if (u.tokens <= 0) {
    const wait = Math.ceil((u.last + GROUP_REFILL - now) / 1000);
    return i.reply(ephem({ content: `خلصت محاولاتك ⏳ ترجع محاولة بعد ${wait} ثانية` }));
  }
  if (u.tokens === GROUP_PER) u.last = now; // بداية عدّ الاسترجاع
  u.tokens--;
  g.tries++;
  const name = i.member?.displayName ?? i.user.username;

  if (n === g.secret) {
    g.winner = name;
    g.log.push({ hint: '🎯', n, name });
    await i.reply(ephem({ content: '🎉 صح! الجائزة في اللوحة' }));
    g.extra = await reward(i, uid, REWARD.guess);
    return endGroup(i.channelId, 'win');
  }
  narrow(g, n);
  g.log.push({ hint: hintOf(n, g.secret), n, name });
  const msg = await g.channel.messages.fetch(g.msgId).catch(() => null);
  if (msg) await msg.edit(groupView(g)).catch(() => {});
  return i.reply(ephem({ content: `✅ سجّلت تخمينك **${n}** (باقي لك ${u.tokens} من ${GROUP_PER})` }));
}

// ----- أماكن الألعاب -----
// اسم الروم يتقارن بالكلمات (بدون إيموجي ولا رموز، والهمزات موحّدة)
const normRoom = (t) => String(t ?? '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه');
const isRoom = (ch, ...names) => {
  const words = normRoom(ch?.name).split(/[^\u0600-\u06FFa-zA-Z]+/).filter(Boolean).map((w) => w.toLowerCase());
  return words.some((w) => names.map(normRoom).includes(w));
};
// روم الشات العام: الألعاب ممنوعة فيه (بالاسم: عام / العام / عامة، أو بالـID مباشرة)
const NO_GAMES_CHANNEL_IDS = ['1251478698901901382'];
const GAMES_ROOM_ID = '1274284113343283220'; // روم العاب (الرابط يظهر قابل للنقر)
const GAMES_ROOM = `<#${GAMES_ROOM_ID}>`;
const NO_GAMES_ROOM = (ch) => NO_GAMES_CHANNEL_IDS.includes(String(ch?.id)) || isRoom(ch, 'عام', 'العام', 'عامه', 'العامه');
const CHAT_ROOM = (ch) => isRoom(ch, 'الشات', 'شات');       // مسموحة بس نطلب منهم ينتقلو لروم الألعاب

const chanOf = async (i) => i.channel ?? (await i.client.channels.fetch(i.channelId));

export async function handleGamesInteraction(i) {
  try {
    if (i.isChatInputCommand()) {
      if (i.commandName !== 'العاب') return false;
      if (!i.guild) return void (await i.reply(eph('الألعاب تعمل داخل السيرفر فقط 🎮')));
      if (NO_GAMES_ROOM(i.channel)) return void (await i.reply(eph(`🤐 الألعاب ما تتلعبش في **العام**\n🎮 العب هنا: ${GAMES_ROOM}`)));
      const pName = i.member?.displayName ?? i.user.displayName ?? i.user.username;
      const pAvatar = (i.member ?? i.user).displayAvatarURL({ extension: 'png', size: 128 });
      // نرسم صورة الرأس أولاً (تأخذ لحظة) — لو فشلت نرجع للرأس النصي القديم
      await i.deferReply();
      const banner = await panelBanner(i.user.id, pName, pAvatar, i.guild);
      await i.editReply(panel(i.user.id, pName, pAvatar, i.guild, banner));
      if (CHAT_ROOM(i.channel)) await i.followUp(eph(`🎮 تقدر تلعب هنا، بس الأحسن تكمّل هنا: ${GAMES_ROOM} 🍪`));
      // تختفي اللوحة لو ما اخترت لعبة خلال 3 دقايق
      const m = await i.fetchReply().catch(() => null);
      if (m) {
        const t = setTimeout(() => {
          panelTimers.delete(m.id);
          i.deleteReply().catch(() => {}); // لو انحذفت قبل (اختيار/إلغاء) ما يصير شي
        }, PANEL_TTL);
        t.unref?.();
        panelTimers.set(m.id, t);
      }
      return true;
    }

    const [kind, a, b] = (i.customId ?? '').split(':');
    if (!kind?.startsWith('gm_')) return false;
    if (!i.guild) return void (await i.reply(eph('الألعاب تعمل داخل السيرفر فقط 🎮')));
    // في روم العام: أي لعبة ممنوعة (ما عدا زر الإلغاء)
    if (kind !== 'gm_cancel' && kind !== 'gm_shop' && NO_GAMES_ROOM(i.channel)) return void (await i.reply(eph(`🤐 الألعاب ما تتلعبش في **العام**\n🎮 العب هنا: ${GAMES_ROOM}`)));
    gc();

    // ===== فوكه 🍒 =====
    if (/^gm_slot/.test(kind)) {
      return void (await handleSlots(i, (m) => { clearTimeout(panelTimers.get(m?.id)); panelTimers.delete(m?.id); m?.delete().catch(() => {}); }));
    }

    // ===== زر تخمين (يستعمله أي أحد في القناة) =====
    if (kind === 'gm_guessbtn') return void (await i.showModal(guessModal()));
    if (kind === 'gm_gmode') {
      if (i.user.id !== b) return void (await i.reply(eph('هذي اللوحة مو لك 🔒')));
      return void (await (a === 'solo' ? soloStart(i) : groupStart(i)));
    }
    if (kind === 'gm_solobtn') {
      if (i.user.id !== a) return void (await i.reply(eph('هذي لعبة ثانية 🔒')));
      return void (await i.showModal(guessModal(`gm_solomodal:${a}`)));
    }
    if (kind === 'gm_solomodal') {
      if (i.user.id !== a) return void (await i.reply(eph('هذي لعبة ثانية 🔒')));
      const n = parseGuess(i);
      if (n === null) return void (await i.reply(eph('اكتب رقماً من 1 إلى 100 🔢')));
      return void (await doSolo(i, a, n));
    }

    // ===== زر المتجر 🛒: رابط خاص بك فقط (نفس طريقة اركيد) =====
    if (kind === 'gm_shop') {
      if (i.user.id !== a) return void (await i.reply(eph('هذي اللوحة مو لك 🔒 اكتب /العاب لتفتح لوحتك')));
      const url = shopUrl(i.user, i.member, i.guild.id);
      if (!url) return void (await i.reply(eph('المتجر مو جاهز بعد 🛒')));
      return void (await i.reply({
        content: '🛒 **متجر كوكي** — هذا رابطك الخاص (لا تشاركه مع أحد).',
        components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('افتح المتجر').setEmoji('🛒').setStyle(ButtonStyle.Link).setURL(url))],
        flags: MessageFlags.Ephemeral,
      }));
    }

    // ===== زر اركيد: رابط خاص بك فقط (يحمل هويتك عشان الدعوات) =====
    if (kind === 'gm_arcade') {
      if (i.user.id !== a) return void (await i.reply(eph('هذي اللوحة مو لك 🔒 اكتب /العاب لتفتح لوحتك')));
      clearTimeout(panelTimers.get(i.message?.id)); panelTimers.delete(i.message?.id); // اخترت لعبة: تبقى اللوحة
      const base = arcadeUrl();
      if (!base) return void (await i.reply(eph('موقع اركيد مو جاهز بعد 🕹️')));
      const token = signToken({ u: i.user.id, n: i.member?.displayName ?? i.user.displayName ?? i.user.username, g: i.guild.id, a: avatarPath((i.member ?? i.user).displayAvatarURL({ extension: 'png', size: 64 })) });
      return void (await i.reply({
        content: '🕹️ **اركيد** — هذا رابطك الخاص (لا تشاركه مع أحد، عشان باسمك تنرسل الدعوات).',
        components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('افتح اركيد').setEmoji('🕹️').setStyle(ButtonStyle.Link).setURL(`${base}/?t=${encodeURIComponent(token)}`))],
        flags: MessageFlags.Ephemeral,
      }));
    }

    // ===== النرد 🎲 =====
    if (kind === 'gm_dice') {
      if (i.user.id !== a) return void (await i.reply(eph('هذي اللوحة مو لك 🔒 اكتب /العاب لتفتح لوحتك')));
      const r = rollDice(i.guild.id, i.user.id, DICE_COOLDOWN, DICE_BURST);
      if (!r.ok) {
        const at = `<t:${Math.ceil((Date.now() + r.left) / 1000)}:R>`;
        return void (await i.reply(eph(r.limit
          ? `🎲 خلصت رمياتك الـ${DICE_PER_HOUR} في هالساعة! ترجع ترمي ${at} ⏳`
          : `🎲 النرد يحتاج يبرد شوي! ارمِه مرة ثانية ${at} ⏳`)));
      }
      clearTimeout(panelTimers.get(i.message?.id)); panelTimers.delete(i.message?.id);
      const no = { allowedMentions: { parse: [] } };
      await i.reply({ content: `🎲 <@${i.user.id}> رمى النرد… 🌀`, ...no });
      i.message?.delete().catch(() => {}); // تختفي اللوحة بعد الرمي (مثل بقية الألعاب)
      await new Promise((res) => setTimeout(res, 1300));
      const jackpot = r.prize === 1000;
      await i.editReply({
        components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`gm_dice:${i.user.id}`).setLabel('ارمِ مرة ثانية').setEmoji('🎲').setStyle(ButtonStyle.Success))],
        content: `${jackpot ? '🎉🎉 **جاكبوت!** ' : ''}🎲 [ ${DICE_FACE[r.face]} ] <@${i.user.id}> ${r.prize === 0 ? 'مبروك! حصلت **سلحفاة 🐢** وصفر كمان **0** 😂' : `طلع له **${fmt(r.prize)}**${jackpot ? ' 🤑' : ''}`}\n-# باقي ${r.rollsLeft} رميات هالساعة • ${r.burstLeft ? `🎲 ${r.burstLeft} رميات قبل ما يبرد` : `⏳ النرد يبرد ${fmtCd(DICE_COOLDOWN)}`}${r.usedWatch ? ' • ⏱️ ساعة السرعة تخطّت الانتظار' : ''}${r.usedTicket ? ' • 🎟️ تذكرة النرد أعطتك 5 رميات زيادة' : ''}`,
        ...no,
      }).catch(() => {});
      vanish(await i.fetchReply().catch(() => null)); // نتيجة النرد تختفي بعد 50 ثانية
      refreshTop(i.guild).catch(() => {}); // رتبة الأغنى
      return true;
    }

    // ===== الأسئلة 🧠 =====
    if (kind === 'gm_qmode') {
      if (i.user.id !== b) return void (await i.reply(eph('هذي اللوحة مو لك 🔒')));
      const no = await startQuiz(i, await chanOf(i), a === 'group' ? 'group' : 'solo');
      if (no) return void (await i.update({ content: no.content, components: [] }));
      return void (await i.update({ content: 'بدأت جولة الأسئلة 🧠', components: [] }));
    }
    if (kind === 'gm_q' || kind === 'gm_qnext' || kind === 'gm_qstop') {
      const [, qid, qn, k] = i.customId.split(':');
      const g = games.get(qid);
      if (!g || g.type !== 'quiz') return void (await i.reply(eph('انتهت هذه الجولة ⌛ ابدأ جولة جديدة من /العاب')));
      if (kind === 'gm_q') return void (await quizAnswer(i, g, Number(qn), Number(k)));
      if (i.user.id !== g.owner) return void (await i.reply(eph('هذي جولة مو لك 🔒')));
      if (g.phase !== 'between') return void (await i.reply(eph('⏳ لحظة…')));
      await i.deferUpdate();
      clearTimeout(g.waitTimer);
      if (kind === 'gm_qstop') return void (await endQuiz(g, '🏁 وقّفت الجولة', null));
      g.level = Math.min(MAX_LEVEL, g.level + 1);
      await quizEdit(g, { content: `${quizHead(g)}\n🧠 كوكي تحضّر سؤال أصعب… 🤖`, components: [], allowedMentions: { parse: [] } });
      askNext(g).catch(() => endQuiz(g, 'صار خطأ 😅'));
      return true;
    }

    // ===== 🔁 العب مرة ثانية =====
    if (kind === 'gm_mem') {
      const [, , tok, cell] = i.customId.split(':');
      const g = games.get(a);
      if (!g || g.type !== 'mem') return void (await i.reply(eph('هذي الجولة خلصت ⌛ ابدأ جولة جديدة من /العاب')));
      return void (await memTap(i, g, tok, cell));
    }

    if (kind === 'gm_again') {
      const [, game, p1, p2] = i.customId.split(':');
      if (game === 'quiz') {
        const mode = p1 === 'group' ? 'group' : 'solo';
        if (mode === 'solo' && i.user.id !== p2) return void (await i.reply(eph('هذي جولة ثانية 🔒 ابدأ جولتك من /العاب')));
        const no0 = cdPeek(i, 'quiz');
        if (no0) return void (await i.reply(no0));
        await i.update({ components: withoutAgain(i.message) });
        const no = await startQuiz(i, await chanOf(i), mode);
        if (no) await i.followUp(no);
        return true;
      }
      if (game === 'mem') {
        if (i.user.id !== p1) return void (await i.reply(eph('هذي جولة ثانية 🔒 ابدأ جولتك من /العاب')));
        const no0 = cdPeek(i, 'mem');
        if (no0) return void (await i.reply(no0));
        await i.update({ components: withoutAgain(i.message) });
        const no = await startMem(i, await chanOf(i));
        if (no) await i.followUp(no);
        return true;
      }
      if (game === 'gsolo') {
        if (i.user.id !== p1) return void (await i.reply(eph('هذي لعبة ثانية 🔒')));
        return void (await soloStart(i));
      }
      if (game === 'ggroup') return void (await groupStart(i, true));
      if (game === 'rps' || game === 'ttt') {
        const vsBot = p2 === 'bot';
        if (![p1, p2].includes(i.user.id)) return void (await i.reply(eph('هذي اللعبة مو لك 🔒 ابدأ لعبتك من /العاب')));
        const no = gameCooldown(i.user.id, game, vsBot, i);
        if (no) return void (await i.reply(no));
        const opp = vsBot ? null : { id: i.user.id === p1 ? p2 : p1 };
        await i.update({ components: withoutAgain(i.message) });
        const payload = game === 'rps' ? newRps(i.user.id, opp, who(i)) : newTtt(i.user.id, opp, who(i));
        await (await chanOf(i)).send(payload);
        return true;
      }
      return true;
    }

    // ===== أزرار اللوحة (لصاحبها فقط) =====
    if (kind === 'gm_menu' || kind === 'gm_cancel') {
      const owner = kind === 'gm_menu' ? b : a;
      if (i.user.id !== owner) return void (await i.reply(eph('هذي اللوحة مو لك 🔒 اكتب /العاب لتفتح لوحتك')));
      clearTimeout(panelTimers.get(i.message?.id)); panelTimers.delete(i.message?.id);
      const closePanel = () => i.message?.delete().catch(() => {}); // تختفي اللوحة بعد الاختيار

      if (kind === 'gm_cancel') {
        await i.deferUpdate();
        return void (await closePanel());
      }
      if (a === 'rps' || a === 'ttt') {
        await i.reply(pickerView(a));
        return void (await closePanel());
      }
      if (a === 'quiz') {
        const no0 = cdPeek(i, 'quiz');
        if (no0) return void (await i.reply(no0));
        await i.reply({ content: 'اختار طور الأسئلة 🧠\n👤 **فردي**: 20 ثانية لكل سؤال، وكل جواب صح يكمّلك لسؤال أصعب\n👥 **جماعي**: 30 ثانية لكل سؤال، وأول من يجاوب صح في القناة يفوز', components: [quizModeRow(owner)], flags: MessageFlags.Ephemeral });
        return void (await closePanel());
      }
      if (a === 'mem') {
        const no0 = cdPeek(i, 'mem');
        if (no0) return void (await i.reply(no0));
        if (memRuns.has(i.user.id)) return void (await i.reply(eph('عندك جولة ذاكرة شغالة الحين 🧩')));
        await i.deferUpdate();
        const no = await startMem(i, await chanOf(i));
        if (no) await i.followUp(no);
        return void (await closePanel());
      }
      if (a === 'guess') {
        const no0 = cdPeek(i, 'guess');
        if (no0) return void (await i.reply(no0));
        await i.reply({ content: 'اختار طور اللعب 🔢', components: [modeRow(owner)], flags: MessageFlags.Ephemeral });
        return void (await closePanel());
      }
      return true;
    }
    if (kind === 'gm_guessmodal') {
      const n = parseGuess(i);
      if (n === null) return void (await i.reply(eph('اكتب رقماً من 1 إلى 100 🔢')));
      return void (await doGroup(i, n));
    }

    // ===== اختيار الخصم =====
    if (kind === 'gm_pick' || kind === 'gm_bot') {
      let opp = null;
      if (kind === 'gm_pick') {
        opp = i.users.first();
        if (opp.bot) return void (await i.update({ ...pickerView(a), content: 'ما أقدر ألعب مع البوتات 🤖 اختر شخصاً غيره:' }));
        if (opp.id === i.user.id) return void (await i.update({ ...pickerView(a), content: 'تلعب ضد نفسك؟ 😄 اختر شخصاً غيرك:' }));
      }
      const no = gameCooldown(i.user.id, a, !opp, i);
      if (no) return void (await i.update({ content: no.content, components: [] }));
      const payload = a === 'rps' ? newRps(i.user.id, opp, who(i)) : newTtt(i.user.id, opp, who(i));
      await i.update({ content: 'تم ✅ بدأت اللعبة في القناة', components: [] });
      await (await chanOf(i)).send(payload);
      return true;
    }

    // ===== داخل اللعبة: kind = gm_rps | gm_ttt | gm_q، a = id، b = القيمة =====
    const id = a;
    const arg = b;
    const g = games.get(id);
    if (!g) return void (await i.reply(eph('انتهت هذه اللعبة ⌛ ابدأ لعبة جديدة من /العاب')));

    // ---- حجرة ورقة مقص ----
    if (kind === 'gm_rps') {
      const players = [g.p1, g.p2];
      if (!players.includes(i.user.id)) return void (await i.reply(eph('هذي اللعبة مو لك 🔒')));
      if (g.p2 === 'bot') {
        const mine = arg;
        const cook = botThrows(i.user.id) ? RPS[mine].beats : pick(Object.keys(RPS));
        const w = rpsWinner(mine, cook);
        games.delete(id);
        let text = `<@${i.user.id}> ${RPS[mine].e} ${RPS[mine].n}  ⚔️  **كوكي** ${RPS[cook].e} ${RPS[cook].n}\n`;
        text += w === 0 ? pick(DRAW) : w === 1 ? pick(BOT_LOSE) : pick(BOT_WIN);
        botResult(i.user.id, w === 1 ? 'win' : w === 0 ? 'draw' : 'lose');
        const gm = i.message;
        await i.update({ content: text, components: [againRow(`rps:${i.user.id}:bot`)], allowedMentions: { parse: [] } });
        vanish(gm);
        if (w === 1) { const fu = await i.followUp({ content: (await reward(i, i.user.id, REWARD.rpsBot)).trim() }); vanish(fu); }
        return true;
      }
      g.choices[i.user.id] = arg;
      if (Object.keys(g.choices).length < 2) return void (await i.reply(eph(`اخترت ${RPS[arg].e} ${RPS[arg].n} — ننتظر الثاني...`)));
      const x = g.choices[g.p1];
      const y = g.choices[g.p2];
      const w = rpsWinner(x, y);
      games.delete(id);
      let text = `<@${g.p1}> ${RPS[x].e} ${RPS[x].n}  ⚔️  <@${g.p2}> ${RPS[y].e} ${RPS[y].n}\n`;
      text += w === 0 ? pick(DRAW) : `🏆 الفائز: <@${w === 1 ? g.p1 : g.p2}>`;
      const gm = i.message;
      await i.update({ content: text, components: [againRow(`rps:${g.p1}:${g.p2}`)], allowedMentions: { parse: [] } });
      vanish(gm);
      if (w !== 0) { const fu = await i.followUp({ content: (await reward(i, w === 1 ? g.p1 : g.p2, REWARD.rpsPvp)).trim() }); vanish(fu); }
      return true;
    }

    // ---- إكس أو ----
    if (kind === 'gm_ttt') {
      const turnId = g.turn === 'x' ? g.x : g.o;
      if (![g.x, g.o].includes(i.user.id)) return void (await i.reply(eph('هذي اللعبة مو لك 🔒')));
      if (i.user.id !== turnId) return void (await i.reply(eph('مو دورك ⏳')));
      const k = Number(arg);
      if (g.board[k]) return void (await i.reply(eph('هذي الخانة ممتلئة')));
      g.board[k] = g.turn;
      g.at = Date.now();
      const vsBot = g.o === 'bot';
      const finish = async (winnerSym, line) => {
        games.delete(id);
        const draw = !winnerSym;
        const winnerId = winnerSym === 'x' ? g.x : g.o;
        let text = `❌ <@${g.x}> ضد ⭕ ${vsBot ? '**كوكي**' : `<@${g.o}>`}\n`;
        if (draw) text += pick(DRAW);
        else if (winnerId === 'bot') text += pick(BOT_WIN);
        else text += vsBot ? pick(BOT_LOSE) : `🏆 الفائز: <@${winnerId}>`;
        if (vsBot) botResult(g.x, draw ? 'draw' : winnerId === 'bot' ? 'lose' : 'win');
        cdStart(g.x, vsBot ? 'tttBot' : 'tttPvp'); // التهدئة تبدأ بعد ما تخلص اللعبة (فاز أو خسر)
        if (!vsBot) cdStart(g.o, 'tttPvp');
        const gm = i.message;
        await i.update({ content: text, components: [...tttRows(id, g.board, true, line ?? []), againRow(`ttt:${g.x}:${g.o}`)], allowedMentions: { parse: [] } });
        vanish(gm);
        if (!draw && winnerId !== 'bot') { const fu = await i.followUp({ content: (await reward(i, winnerId, vsBot ? REWARD.tttBot : REWARD.tttPvp)).trim() }); vanish(fu); }
      };
      let line = winLine(g.board, g.turn);
      if (line) return void (await finish(g.turn, line));
      if (g.board.every(Boolean)) return void (await finish(null));
      g.turn = g.turn === 'x' ? 'o' : 'x';
      if (vsBot) {
        g.board[botThrows(g.x) ? throwMove(g.board) : botMove(g.board)] = 'o';
        line = winLine(g.board, 'o');
        if (line) return void (await finish('o', line));
        if (g.board.every(Boolean)) return void (await finish(null));
        g.turn = 'x';
      }
      const next = g.turn === 'x' ? g.x : g.o;
      return void (await i.update({
        content: `❌ <@${g.x}> ضد ⭕ ${vsBot ? '**كوكي**' : `<@${g.o}>`}\nالدور: <@${next}>`,
        components: tttRows(id, g.board),
        allowedMentions: { parse: [] },
      }));
    }

  } catch (err) {
    console.error('games error:', err);
    try {
      if (i.deferred || i.replied) await i.followUp(eph('صار خطأ 😅'));
      else await i.reply(eph('صار خطأ 😅'));
    } catch {}
    return true;
  }
  return false;
}
