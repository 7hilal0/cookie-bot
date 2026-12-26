// اختصارات الألعاب بالنجمة: *نرد ، *حجرة @صديق ، *فوكه 500 ...
// كل اختصار يتحوّل لنفس تفاعل الزر، فالتهدئة والحدود ومنع العام تنطبق مثل ما هي.
// (بدون أي استيراد: معالج الألعاب ينعطى من برا، عشان نقدر نجربه لحاله)
const EPHEMERAL = 64; // MessageFlags.Ephemeral
const NOTICE_MS = 12_000; // رسائل الرفض والتنبيه تختفي بعد شوي (الرسائل العادية ما تقدر تكون خاصة)
const STARTED = /^(تم ✅ )?بدأت /; // تأكيدات ما لها داعي: اللعبة نفسها تنزل في القناة

export const SHORTCUT_HELP = [
  '`*العاب` لوحة الألعاب',
  '`*نرد` رمية نرد',
  '`*فوكه 500` لفّة برهان (أو `*فوكه الكل`)',
  '`*حجرة` ضد كوكي، أو `*حجرة @صديق`',
  '`*اكس` ضد كوكي، أو `*اكس @صديق`',
  '`*خمن` فردي، أو `*خمن جماعي`',
  '`*سؤال` فردي، أو `*سؤال جماعي`',
  '`*ذاكرة` ذاكرة الإيموجي',
  '`*همس` رسالة مقفلة لشخص 💌',
].join('\n');

// يوحّد الهمزات والتاء المربوطة والأرقام العربية
const norm = (t) => t.replace(/[\u064B-\u065F\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه')
  .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).toLowerCase();

const NAMES = {
  panel: ['العاب', 'الالعاب'],
  dice: ['نرد', 'النرد'],
  slots: ['فوكه', 'فواكه'],
  rps: ['حجره', 'حجر'],
  ttt: ['اكس', 'اكساو', 'xo'],
  guess: ['خمن', 'تخمين'],
  quiz: ['سؤال', 'اسئله'],
  mem: ['ذاكره', 'الذاكره'],
  help: ['اختصارات', 'الاختصارات'],
};

export function parseShortcut(content) {
  const match = /^\*\s?([^\s*]+)(?:\s+([^*]+?))?\s*$/.exec(String(content).trim());
  if (!match) return null;
  const word = norm(match[1]);
  const game = Object.keys(NAMES).find((k) => NAMES[k].includes(word));
  return game ? { game, arg: norm(match[2] ?? '') } : null;
}

// تفاعل «مزيّف» من رسالة عادية
function fromMessage(m, fields) {
  let sent = null;
  const clean = (p) => {
    const o = typeof p === 'string' ? { content: p } : { ...p };
    const temp = Boolean((o.flags ?? 0) & EPHEMERAL);
    if (o.flags) o.flags &= ~EPHEMERAL;
    if (!o.flags) delete o.flags;
    o.allowedMentions = { ...(o.allowedMentions ?? { parse: [] }), repliedUser: false };
    return { o, temp };
  };
  const send = async (p, keep = true) => {
    const { o, temp } = clean(p);
    const msg = await m.reply(o);
    if (temp) setTimeout(() => msg.delete().catch(() => {}), NOTICE_MS).unref?.();
    if (keep) sent = msg;
    return msg;
  };
  const edit = (p) => (sent ? sent.edit(clean(p).o) : send(p));
  return {
    user: m.author, member: m.member, guild: m.guild, channel: m.channel, channelId: m.channelId, client: m.client,
    message: undefined, // ما فيه لوحة نحذفها
    isChatInputCommand: () => false,
    reply: (p) => send(p),
    update: async (p) => (STARTED.test(p?.content ?? '') ? null : send(p)),
    deferReply: async () => { await m.channel.sendTyping?.(); },
    deferUpdate: async () => {},
    editReply: edit,
    followUp: (p) => send(p, false),
    fetchReply: async () => sent,
    deleteReply: async () => sent?.delete(),
    ...fields,
  };
}

// يرجع true لو الرسالة اختصار
export async function handleShortcut(m, run) {
  if (!m.guild || m.author.bot) return false;
  const s = parseShortcut(m.content);
  if (!s) return false;
  const uid = m.author.id;
  const note = async (content) => { await fromMessage(m, {}).reply({ content, flags: EPHEMERAL }); return true; };
  const press = async (customId, extra) => { await run(fromMessage(m, { customId, ...extra })); return true; };
  const group = /جماع/.test(s.arg) ? 'group' : 'solo';

  if (s.game === 'help') {
    await m.reply({ content: `⚡ **اختصارات الألعاب**\n${SHORTCUT_HELP}`, allowedMentions: { repliedUser: false } });
    return true;
  }
  if (s.game === 'panel') return press(undefined, { isChatInputCommand: () => true, commandName: 'العاب' });
  if (s.game === 'dice') return press(`gm_dice:${uid}`);
  if (s.game === 'mem') return press(`gm_menu:mem:${uid}`);
  if (s.game === 'guess') return press(`gm_gmode:${group}:${uid}`);
  if (s.game === 'quiz') return press(`gm_qmode:${group}:${uid}`);
  if (s.game === 'slots') {
    if (!s.arg) return note('اكتب الرهان مع الاختصار، مثلاً `*فوكه 500` أو `*فوكه الكل` 🍒');
    const bet = s.arg === 'الكل' || s.arg === 'كل' ? 'all' : /^\d{1,9}$/.test(s.arg.replace(/[,،\s]/g, '')) ? s.arg.replace(/[,،\s]/g, '') : null;
    if (!bet) return note('اكتب رقم صحيح للرهان، مثلاً `*فوكه 500` 🍒');
    return press(`gm_slotbet:${uid}:${bet}`);
  }
  // حجرة وإكس أو
  const id = /<@!?(\d+)>/.exec(s.arg)?.[1];
  if (!id) return press(`gm_bot:${s.game}`);
  const opp = m.mentions.users.get(id);
  if (!opp || opp.bot) return note('ما أقدر ألعب مع هذا 🤖 منشن شخص ثاني');
  if (opp.id === uid) return note('تلعب ضد نفسك؟ 😄 منشن شخص غيرك');
  return press(`gm_pick:${s.game}`, { users: { first: () => opp } });
}
