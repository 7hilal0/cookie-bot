import crypto from 'node:crypto';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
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

export async function handleGamesInteraction(i) {
  try {
    // ================= أوامر =================
    if (i.isChatInputCommand()) {
      const names = ['حجرة', 'اكس_او', 'خمن', 'سؤال'];
      if (!names.includes(i.commandName)) return false;
      if (!i.guild) return void (await i.reply(eph('الألعاب تعمل داخل السيرفر فقط 🎮')));
      const botId = i.client.user.id;
      gc();

      if (i.commandName === 'حجرة' || i.commandName === 'اكس_او') {
        const opp = i.options.getUser('الخصم');
        if (opp?.bot && opp.id !== botId) return void (await i.reply(eph('ما أقدر ألعب مع البوتات الثانية 🤖')));
        if (opp?.id === i.user.id) return void (await i.reply(eph('تلعب ضد نفسك؟ 😄')));
        const vsBot = !opp || opp.id === botId;
        const id = sid();
        const p2 = vsBot ? 'bot' : opp.id;
        if (i.commandName === 'حجرة') {
          games.set(id, { type: 'rps', p1: i.user.id, p2, choices: {}, at: Date.now() });
          return void (await i.reply({
            content: vsBot ? `✊✋✌️ <@${i.user.id}> ضد **كوكي**! اختر:` : `✊✋✌️ <@${i.user.id}> ⚔️ <@${opp.id}>\nكل واحد يختار سراً، وتظهر النتيجة لما يختار الاثنان:`,
            components: [rpsRow(id)],
            allowedMentions: { users: vsBot ? [i.user.id] : [i.user.id, opp.id] },
          }));
        }
        const board = Array(9).fill(null);
        games.set(id, { type: 'ttt', x: i.user.id, o: p2, board, turn: 'x', at: Date.now() });
        const who = vsBot ? '**كوكي**' : `<@${opp.id}>`;
        return void (await i.reply({
          content: `❌ <@${i.user.id}> ضد ⭕ ${who}\nالدور: <@${i.user.id}>`,
          components: tttRows(id, board),
          allowedMentions: { users: vsBot ? [i.user.id] : [i.user.id, opp.id] },
        }));
      }

      if (i.commandName === 'خمن') {
        const n = i.options.getInteger('الرقم');
        let g = guessGames.get(i.channelId);
        if (!g || Date.now() - g.at > TTL) {
          g = { secret: 1 + Math.floor(Math.random() * 100), at: Date.now(), tries: 0 };
          guessGames.set(i.channelId, g);
        }
        g.tries++;
        g.at = Date.now();
        if (n === g.secret) {
          guessGames.delete(i.channelId);
          const extra = await reward(i, i.user.id, REWARD.guess);
          return void (await i.reply({ content: `🎯 <@${i.user.id}> خمّن الرقم **${n}** صح بعد ${g.tries} محاولات! 🎉${extra}`, allowedMentions: { parse: [] } }));
        }
        return void (await i.reply(`${n < g.secret ? '🔼 أكبر' : '🔽 أصغر'} من **${n}** — (رقم بين 1 و100، المحاولة ${g.tries})`));
      }

      if (i.commandName === 'سؤال') {
        const [q, opts, ans] = pick(QUIZ);
        const id = sid();
        const g = { type: 'quiz', q, opts, ans, answered: new Set(), done: false, at: Date.now() };
        games.set(id, g);
        const row = (dis = false, reveal = false) =>
          new ActionRowBuilder().addComponents(
            ...opts.map((o, k) =>
              new ButtonBuilder()
                .setCustomId(`gm_q:${id}:${k}`)
                .setLabel(o.slice(0, 80))
                .setStyle(reveal && k === ans ? ButtonStyle.Success : ButtonStyle.Secondary)
                .setDisabled(dis)
            )
          );
        g.row = row;
        await i.reply({ content: `🧠 **سؤال:** ${q}\n⏱️ أول من يجاوب صح يفوز بـ ${fmt(REWARD.quiz)} (40 ثانية)`, components: [row()] });
        setTimeout(() => {
          if (g.done) return;
          g.done = true;
          i.editReply({ content: `⌛ انتهى الوقت! الجواب: **${opts[ans]}**`, components: [row(true, true)] }).catch(() => {});
        }, 40_000);
        return true;
      }
      return true;
    }

    // ================= أزرار =================
    const [kind, id, arg] = (i.customId ?? '').split(':');
    if (!kind?.startsWith('gm_')) return false;
    const g = games.get(id);
    if (!g) return void (await i.reply(eph('انتهت هذه اللعبة ⌛ ابدأ لعبة جديدة')));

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
      const a = g.choices[g.p1];
      const b = g.choices[g.p2];
      const w = rpsWinner(a, b);
      games.delete(id);
      let text = `<@${g.p1}> ${RPS[a].e} ${RPS[a].n}  ⚔️  <@${g.p2}> ${RPS[b].e} ${RPS[b].n}\n`;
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
