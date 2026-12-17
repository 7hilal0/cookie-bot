import crypto from 'node:crypto';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags,
  ModalBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder,
} from 'discord.js';
import { awardWin, fmt } from './economy.js';

// ===== الألعاب: حجرة ورقة مقص، إكس أو، خمّن الرقم، أسئلة =====
// الفوز يعطي كوكز وانتصارات (ويحرّك رتبة بطل الألعاب)
const REWARD = { rpsBot: 10, rpsPvp: 25, tttBot: 15, tttPvp: 30, guess: 30, quiz: 20 };
const MAX_REWARDS_PER_HOUR = 10; // حماية من تكرار اللعب لجمع الفلوس

const eph = (content) => ({ content, flags: MessageFlags.Ephemeral });
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const sid = () => crypto.randomBytes(4).toString('hex');

// ----- سقف المكافآت -----
const rewardLog = new Map();
const canReward = (uid) => {
  const l = (rewardLog.get(uid) ?? []).filter((t) => Date.now() - t < 3600_000);
  rewardLog.set(uid, l);
  return l.length < MAX_REWARDS_PER_HOUR;
};
async function reward(i, uid, coins) {
  if (!canReward(uid)) return '\n(وصلت حد المكافآت لهذي الساعة ⏳)';
  rewardLog.get(uid).push(Date.now());
  await awardWin(i.guild, uid, coins, i.channel);
  return `\n🎁 +${fmt(coins)}`;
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

// ===================== الحالات في الذاكرة =====================
const games = new Map(); // id -> { type, ... }
const guessGames = new Map(); // channelId -> { secret, at, tries }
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

function panel(ownerId) {
  const e = new EmbedBuilder()
    .setColor(0xe67e22)
    .setTitle('🎮 لوحة الألعاب')
    .setDescription(
      [
        `✊ **حجرة ورقة مقص** — ضد كوكي أو صديق (${REWARD.rpsBot}-${REWARD.rpsPvp} Cs)`,
        `❌ **إكس أو** — ضد كوكي أو صديق (${REWARD.tttBot}-${REWARD.tttPvp} Cs)`,
        `🔢 **خمّن الرقم** — رقم سري من 1 إلى 100 للقناة كلها (${REWARD.guess} Cs)`,
        `🧠 **سؤال** — أول من يجاوب صح يفوز (${REWARD.quiz} Cs)`,
      ].join('\n')
    )
    .setFooter({ text: `هذي اللوحة لك وحدك • اضغط لعبة للبدء • الفوز يعطيك كوكز 🍪 • الحد ${MAX_REWARDS_PER_HOUR} مكافآت بالساعة` });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`gm_menu:rps:${ownerId}`).setLabel('حجرة ورقة مقص').setEmoji('✊').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`gm_menu:ttt:${ownerId}`).setLabel('إكس أو').setEmoji('❌').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`gm_menu:guess:${ownerId}`).setLabel('خمّن الرقم').setEmoji('🔢').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`gm_menu:quiz:${ownerId}`).setLabel('سؤال').setEmoji('🧠').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`gm_cancel:${ownerId}`).setLabel('إلغاء').setEmoji('🗑️').setStyle(ButtonStyle.Danger)
  );
  return { embeds: [e], components: [row] };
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

// ---- إنشاء الألعاب (opp = مستخدم أو null لكوكي) ----
function newRps(p1, opp) {
  const id = sid();
  const vsBot = !opp;
  games.set(id, { type: 'rps', p1, p2: vsBot ? 'bot' : opp.id, choices: {}, at: Date.now() });
  return {
    content: vsBot
      ? `✊✋✌️ <@${p1}> ضد **كوكي**! اختر:`
      : `✊✋✌️ <@${p1}> ⚔️ <@${opp.id}>\nكل واحد يختار سراً، وتظهر النتيجة لما يختار الاثنان:`,
    components: [rpsRow(id)],
    allowedMentions: { users: vsBot ? [p1] : [p1, opp.id] },
  };
}

function newTtt(p1, opp) {
  const id = sid();
  const vsBot = !opp;
  const board = Array(9).fill(null);
  games.set(id, { type: 'ttt', x: p1, o: vsBot ? 'bot' : opp.id, board, turn: 'x', at: Date.now() });
  return {
    content: `❌ <@${p1}> ضد ⭕ ${vsBot ? '**كوكي**' : `<@${opp.id}>`}\nالدور: <@${p1}>`,
    components: tttRows(id, board),
    allowedMentions: { users: vsBot ? [p1] : [p1, opp.id] },
  };
}

async function sendQuiz(i, ch) {
  const [q, opts, ans] = pick(QUIZ);
  const id = sid();
  const g = { type: 'quiz', q, opts, ans, answered: new Set(), done: false, at: Date.now() };
  games.set(id, g);
  g.row = (dis = false, reveal = false) =>
    new ActionRowBuilder().addComponents(
      ...opts.map((o, k) =>
        new ButtonBuilder()
          .setCustomId(`gm_q:${id}:${k}`)
          .setLabel(o.slice(0, 80))
          .setStyle(reveal && k === ans ? ButtonStyle.Success : ButtonStyle.Secondary)
          .setDisabled(dis)
      )
    );
  const msg = await ch.send({
    content: `🧠 **سؤال** (بدأه <@${i.user.id}>): ${q}\n⏱️ أول من يجاوب صح يفوز بـ ${fmt(REWARD.quiz)} (40 ثانية)`,
    components: [g.row()],
    allowedMentions: { parse: [] },
  });
  setTimeout(() => {
    if (g.done) return;
    g.done = true;
    games.delete(id);
    msg.edit({ content: `⌛ انتهى الوقت! الجواب: **${opts[ans]}**`, components: [g.row(true, true)] }).catch(() => {});
  }, 40_000);
}

const guessModal = () =>
  new ModalBuilder()
    .setCustomId('gm_guessmodal')
    .setTitle('خمّن الرقم (1 - 100)')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('num').setLabel('تخمينك').setStyle(TextInputStyle.Short).setMinLength(1).setMaxLength(3).setRequired(true)
      )
    );
const guessBtn = () =>
  new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('gm_guessbtn').setLabel('خمّن').setEmoji('🔢').setStyle(ButtonStyle.Success)
  );

// لوحة واحدة للعبة في القناة تتحدّث مع كل تخمين بدل رسائل كثيرة
function guessBoard(g, done = false) {
  const hist = g.log.slice(-6).map((l) => `${l.hint} **${l.n}** — ${l.name}`).join('\n') || '_لا تخمينات بعد_';
  const e = new EmbedBuilder()
    .setColor(done ? 0x2ecc71 : 0x5865f2)
    .setTitle('🔢 خمّن الرقم')
    .setDescription(
      done
        ? `🎯 **${g.winner}** خمّن الرقم **${g.secret}** صح بعد ${g.tries} محاولات! 🎉${g.extra ?? ''}`
        : `الرقم السري بين **${g.lo}** و **${g.hi}**\nاضغط **خمّن** واكتب رقمك — أي أحد يقدر يشارك`
    )
    .addFields({ name: `آخر التخمينات (${g.tries})`, value: hist })
    .setFooter({ text: `الجائزة ${REWARD.guess} Cs • تنتهي بعد 10 دقائق بدون تخمين` });
  return { content: '', embeds: [e], components: done ? [] : [guessBtn()], allowedMentions: { parse: [] } };
}

async function doGuess(i, n) {
  let g = guessGames.get(i.channelId);
  if (!g || Date.now() - g.at > TTL) {
    g = { secret: 1 + Math.floor(Math.random() * 100), at: Date.now(), tries: 0, lo: 1, hi: 100, log: [], msgId: null };
    guessGames.set(i.channelId, g);
  }
  g.tries++;
  g.at = Date.now();
  const name = i.member?.displayName ?? i.user.username;
  let done = false;
  if (n === g.secret) {
    done = true;
    guessGames.delete(i.channelId);
    g.winner = name;
    g.log.push({ hint: '🎯', n, name });
    g.extra = await reward(i, i.user.id, REWARD.guess);
  } else {
    if (n < g.secret) g.lo = Math.max(g.lo, n + 1);
    else g.hi = Math.min(g.hi, n - 1);
    g.log.push({ hint: n < g.secret ? '🔼 أكبر من' : '🔽 أصغر من', n, name });
  }
  const view = guessBoard(g, done);
  // التخمين من زر اللوحة الحالية: نعدّل نفس الرسالة
  if (g.msgId && i.message?.id === g.msgId) return i.update(view);
  // غير ذلك: نرسل لوحة جديدة ونحذف القديمة
  const oldId = g.msgId;
  const msg = await i.reply({ ...view, withResponse: true }).then((r) => r.resource?.message ?? null);
  g.msgId = msg?.id ?? null;
  if (oldId) (await chanOf(i)).messages.delete(oldId).catch(() => {});
  // لوحة قديمة ضُغط منها الزر: نحذفها كمان
  if (i.message && i.message.id !== oldId && i.message.components?.[0]?.components?.[0]?.customId === 'gm_guessbtn') i.message.delete().catch(() => {});
}

const chanOf = async (i) => i.channel ?? (await i.client.channels.fetch(i.channelId));

export async function handleGamesInteraction(i) {
  try {
    if (i.isChatInputCommand()) {
      if (i.commandName !== 'العاب') return false;
      if (!i.guild) return void (await i.reply(eph('الألعاب تعمل داخل السيرفر فقط 🎮')));
      await i.reply(panel(i.user.id));
      return true;
    }

    const [kind, a, b] = (i.customId ?? '').split(':');
    if (!kind?.startsWith('gm_')) return false;
    if (!i.guild) return void (await i.reply(eph('الألعاب تعمل داخل السيرفر فقط 🎮')));
    gc();

    // ===== زر تخمين (يستعمله أي أحد في القناة) =====
    if (kind === 'gm_guessbtn') return void (await i.showModal(guessModal()));

    // ===== أزرار اللوحة (لصاحبها فقط) =====
    if (kind === 'gm_menu' || kind === 'gm_cancel') {
      const owner = kind === 'gm_menu' ? b : a;
      if (i.user.id !== owner) return void (await i.reply(eph('هذي اللوحة مو لك 🔒 اكتب /العاب لتفتح لوحتك')));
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
        await i.deferUpdate();
        await closePanel();
        return void (await sendQuiz(i, await chanOf(i)));
      }
      if (a === 'guess') {
        await i.showModal(guessModal());
        return void (await closePanel());
      }
      return true;
    }
    if (kind === 'gm_guessmodal') {
      const n = Number(i.fields.getTextInputValue('num').trim());
      if (!Number.isInteger(n) || n < 1 || n > 100) return void (await i.reply(eph('اكتب رقماً من 1 إلى 100 🔢')));
      return void (await doGuess(i, n));
    }

    // ===== اختيار الخصم =====
    if (kind === 'gm_pick' || kind === 'gm_bot') {
      let opp = null;
      if (kind === 'gm_pick') {
        opp = i.users.first();
        if (opp.bot) return void (await i.update({ ...pickerView(a), content: 'ما أقدر ألعب مع البوتات 🤖 اختر شخصاً غيره:' }));
        if (opp.id === i.user.id) return void (await i.update({ ...pickerView(a), content: 'تلعب ضد نفسك؟ 😄 اختر شخصاً غيرك:' }));
      }
      const payload = a === 'rps' ? newRps(i.user.id, opp) : newTtt(i.user.id, opp);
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
        const cook = pick(Object.keys(RPS));
        const w = rpsWinner(mine, cook);
        games.delete(id);
        let text = `<@${i.user.id}> ${RPS[mine].e} ${RPS[mine].n}  ⚔️  **كوكي** ${RPS[cook].e} ${RPS[cook].n}\n`;
        text += w === 0 ? pick(DRAW) : w === 1 ? pick(BOT_LOSE) : pick(BOT_WIN);
        await i.update({ content: text, components: [], allowedMentions: { parse: [] } });
        if (w === 1) await i.followUp({ content: (await reward(i, i.user.id, REWARD.rpsBot)).trim() });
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
      await i.update({ content: text, components: [], allowedMentions: { parse: [] } });
      if (w !== 0) await i.followUp({ content: (await reward(i, w === 1 ? g.p1 : g.p2, REWARD.rpsPvp)).trim() });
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
        await i.update({ content: text, components: tttRows(id, g.board, true, line ?? []), allowedMentions: { parse: [] } });
        if (!draw && winnerId !== 'bot') await i.followUp({ content: (await reward(i, winnerId, vsBot ? REWARD.tttBot : REWARD.tttPvp)).trim() });
      };
      let line = winLine(g.board, g.turn);
      if (line) return void (await finish(g.turn, line));
      if (g.board.every(Boolean)) return void (await finish(null));
      g.turn = g.turn === 'x' ? 'o' : 'x';
      if (vsBot) {
        g.board[botMove(g.board)] = 'o';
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

    // ---- أسئلة ----
    if (kind === 'gm_q') {
      if (g.done) return void (await i.reply(eph('انتهى السؤال ⌛')));
      if (g.answered.has(i.user.id)) return void (await i.reply(eph('جاوبت من قبل 😄')));
      const k = Number(arg);
      if (k !== g.ans) {
        g.answered.add(i.user.id);
        return void (await i.reply(eph('❌ غلط! ما تقدر تجاوب مرة ثانية')));
      }
      g.done = true;
      games.delete(id);
      await i.update({ content: `🧠 **${g.q}**\n✅ <@${i.user.id}> جاوب صح: **${g.opts[g.ans]}** 🎉`, components: [g.row(true, true)], allowedMentions: { parse: [] } });
      await i.followUp({ content: (await reward(i, i.user.id, REWARD.quiz)).trim() });
      return true;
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
