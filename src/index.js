import 'dotenv/config';
import { Client, GatewayIntentBits, Events, Partials, EmbedBuilder } from 'discord.js';
import { commands } from './commands.js';
import { handleWhisperInteraction, sendWhisperInterface } from './whisper.js';
import { handleVoiceCommand, restoreVoice, speakInVoice } from './voice.js';
import { setupCsEmoji } from './cs-emoji.js';
import { gifEnabled, searchGif } from './gif.js';
import { handleEconomyInteraction, handleXp, taxOnPlay } from './economy.js';
import { handleGamesInteraction } from './games.js';
import { handleHelp } from './help.js';
import { openStream } from './ytdl.js';
import { startWeb } from './web.js';
import { makeArcadeBridge } from './chess-invite.js';
import { handleMemberAdd, handleWelcomeInteraction, startBatchWelcome } from './welcome.js';
import { handleRulesInteraction, resumeRules } from './rules.js';
import { handleModeration } from './moderation.js';
import { handleModStar, handleModInteraction, startMod } from './mod.js';
import { handleMusicStar, handleMusicInteraction, resolveSong } from './music.js';
import { handleGeneralChat } from './lurk.js';
import { replyContext } from './replyctx.js';
import { handleShortcut } from './shortcuts.js';
import { voiceTrigger, canVoice, speakable, synth, sendVoiceReply } from './voicemsg.js';
import { handleColorsInteraction } from './colors.js';
import { chat, generate, resetHistory, rateLimited, friendlyError } from './ai.js';
import { addKnowledge, allKnowledge } from './knowledge.js';
import { prepareMentions } from './mentions.js';

// مستخدمون مميزون (حسب اسم الحساب في ديسكورد)
const DAD_USERNAMES = new Set(['0deko9']);
const MOM_USERNAMES = new Set(['nino_aroi3a']);
// عمته رورو: أسماء حسابها تُوضع في متغير AUNT_USERNAMES (مفصولة بفاصلة)
// أخوه الكبير قوست
const BROTHER_USERNAMES = new Set(['xbghost1']);
// جدته يورامي
const GRANDMA_USERNAMES = new Set(['yurami_version2']);
const AUNT_USERNAMES = new Set((process.env.AUNT_USERNAMES ?? '').split(',').map((x) => x.trim()).filter(Boolean));
const identify = (u) => {
  const role = DAD_USERNAMES.has(u.username) ? 'dad' : MOM_USERNAMES.has(u.username) ? 'mom' : AUNT_USERNAMES.has(u.username) ? 'aunt' : BROTHER_USERNAMES.has(u.username) ? 'brother' : GRANDMA_USERNAMES.has(u.username) ? 'grandma' : 'user';
  const name = role === 'dad' ? 'بابا هلال' : role === 'mom' ? 'ماما نينو' : role === 'aunt' ? 'عمتي رورو' : role === 'brother' ? 'أخوي الكبير قوست' : role === 'grandma' ? 'جدتي يورامي' : u.displayName;
  return { id: u.id, username: u.username, name, role };
};

const isDad = (u) => DAD_USERNAMES.has(u.username);

// ===== وضع التعلم: كوكي يسأل بابا عن نفسه حتى يقول "توقف" =====
const learning = new Map(); // "channelId:userId" -> { question, lastAt }
const LEARN_TTL = 30 * 60_000; // ينتهي بعد 30 دقيقة خمول
const STOP_WORDS = ['توقف', 'وقف', 'stop'];
const FALLBACK_QUESTIONS = [
  'وش أكلتي المفضلة يا بابا؟ 🍪',
  'وش أحب الهوايات لي؟',
  'كيف أتعامل مع الناس بالسيرفر؟',
  'قل لي شي عن نينو وعنك أعرفه عن نفسي.',
  'وش اللي ما أحبه أنا؟',
];

async function nextQuestion() {
  const known = allKnowledge().slice(-40).map((k) => `- ${k.q}`).join('\n') || '(لا شيء بعد)';
  const system =
    'أنتِ كوكي، بوت بصفة بنت مرحة (تتكلمين عن نفسك بصيغة المؤنث)، وأبوك هلال يعلّمك عن نفسك عن طريق أسئلة تسألها له. ' +
    'اكتب سؤالاً واحداً فقط، قصيراً وعفوياً وبالفصحى المبسطة، عن نفسك أنت (شخصيتك، ذوقك، هواياتك، عائلتك، طريقتك مع الناس...)، ' +
    'ولا تكرر ما سبق. لا تكتب أي شيء غير السؤال.\nالأسئلة السابقة:\n' + known;
  try {
    const q = (await generate(system, [{ role: 'user', text: 'اسأل سؤالك التالي' }])).trim();
    if (q) return q.slice(0, 300);
  } catch (err) {
    console.error('تعذر توليد سؤال:', err);
  }
  return FALLBACK_QUESTIONS[Math.floor(Math.random() * FALLBACK_QUESTIONS.length)];
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildExpressions, // تحديث إيموجي Cs
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildVoiceStates, // الروم الصوتي
    GatewayIntentBits.DirectMessages, // الرد في الخاص
    GatewayIntentBits.MessageContent, // فعّله من Developer Portal
    // ترحيب الأعضاء الجدد: يحتاج SERVER MEMBERS INTENT مفعّل في Developer Portal ثم WELCOME_ENABLED=1
    ...(process.env.WELCOME_ENABLED === '1' ? [GatewayIntentBits.GuildMembers] : []),
  ],
  partials: [Partials.Channel, Partials.Message], // مطلوب لاستقبال رسائل الخاص
});

client.once(Events.ClientReady, async (c) => {
  console.log(`البوت شغال: ${c.user.tag} 🚀`);
  startBatchWelcome(c); // ترحيب جماعي كل 30 دقيقة
  startMod(c); // فك الميوت لما تخلص مدته
  resumeRules(c); // تبديل GIF القوانين (لو كان شغال قبل إعادة التشغيل)
  try {
    // تسجيل أوامر / تلقائياً عند كل تشغيل
    await c.application.commands.set(commands);
    console.log(`تم تسجيل ${commands.length} أوامر ✅`);
    await setupCsEmoji(c);
    if (gifEnabled()) console.log('[gif] test:', (await searchGif('hello')) ?? 'لا نتيجة');
    await restoreVoice(c);
    for (const q of [{ link: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }, { link: 'https://youtu.be/kJQP7kiw5Fk' }, { name: 'محمد عبده الاماكن' }, { name: 'zzqxv kkjw pplm' }]) resolveSong(q).then((r) => { console.log('[song] test', JSON.stringify(q), JSON.stringify(r)); if (r.track) { let n = 0; const p = openStream(r.track.link); p.stdout.on('data', (d) => { n += d.length; }); p.on('close', (c) => console.log('[song] bytes', r.track.title, n, 'exit', c)); } }, (e) => console.warn('[song] test fail', JSON.stringify(q), e.message));
  } catch (err) {
    console.error('فشل تسجيل الأوامر:', err);
  }
});

client.on(Events.InteractionCreate, async (i) => {
  if (await handleHelp(i, isDad(i.user))) return;
  if (await handleWelcomeInteraction(i)) return;
  if (await handleRulesInteraction(i)) return;
  if (await handleModeration(i)) return;
  if (await handleModInteraction(i)) return;
  if (await handleMusicInteraction(i)) return;
  if (await handleColorsInteraction(i)) return;
  if (await handleEconomyInteraction(i)) return;
  if (await handleGamesInteraction(i)) {
    taxOnPlay(i.guild, i.user.id, i.channel).catch((e) => console.warn('[tax]', e?.message ?? e));
    return;
  }
  if (await handleWhisperInteraction(i)) return;
  if (!i.isChatInputCommand()) return;
  try {
    if (await handleVoiceCommand(i)) return;
    if (i.commandName === 'ping') {
      return i.reply(`🏓 ${Math.round(client.ws.ping)}ms`);
    }
    if (i.commandName === 'reset') {
      resetHistory(i.channelId);
      return i.reply('تم مسح الذاكرة 🧹');
    }
    if (i.commandName === 'تعلم') {
      if (!isDad(i.user)) return i.reply({ content: 'هذا الأمر لبابا بس 😄', ephemeral: true });
      await i.deferReply();
      const question = await nextQuestion();
      learning.set(`${i.channelId}:${i.user.id}`, { question, lastAt: Date.now() });
      return i.editReply(
        `تمام يا بابا، بسألك عن نفسي وأحفظ جواباتك 🍪\nإذا تبي توقف اكتب **توقف**.\n\n${question}`
      );
    }
    if (i.commandName === 'chat') {
      if (rateLimited(i.user.id)) return i.reply({ content: 'على رسلك! انتظر دقيقة ⏳', ephemeral: true });
      await i.deferReply();
      const reply = await chat(i.channelId, identify(i.user), i.options.getString('message'), { guild: i.guild, member: i.member });
      if (!reply) return i.editReply('😒');
      const pm = prepareMentions(reply, isDad(i.user), i.guild);
      return i.editReply(withGif(pm.reply, pm.allowed));
    }
  } catch (err) {
    console.error(err);
    const msg = friendlyError(err);
    if (i.deferred || i.replied) await i.editReply(msg);
    else await i.reply({ content: msg, ephemeral: true });
  }
});

client.on(Events.GuildMemberAdd, handleMemberAdd);

// الرد عند المنشن
client.on(Events.MessageCreate, async (m) => {
  if (m.author.bot) return;
  handleXp(m).catch((e) => console.warn('[xp]', e?.message ?? e));
  // أوامر الإشراف بالنجمة (*باند *تايم ...)
  if (await handleModStar(m).catch((e) => { console.warn('[mod]', e?.message ?? e); return true; })) return;
  // مشغّل الأغاني (*شغل)
  if (await handleMusicStar(m).catch((e) => { console.warn('[music]', e?.message ?? e); return true; })) return;
  // اختصارات الألعاب بالنجمة (*نرد ...)
  if (await handleShortcut(m, handleGamesInteraction).catch((e) => { console.warn('[shortcut]', e?.message ?? e); return true; })) {
    if (!/^\*\s?اختصارات/.test(m.content.trim())) taxOnPlay(m.guild, m.author.id, m.channel).catch((e) => console.warn('[tax]', e?.message ?? e));
    return;
  }

  // وضع التعلم: رسائل بابا في القناة تُعتبر إجابات
  const key = `${m.channelId}:${m.author.id}`;
  const session = learning.get(key);
  if (session && isDad(m.author)) {
    if (Date.now() - session.lastAt > LEARN_TTL) {
      learning.delete(key);
    } else {
      const answer = m.content.trim();
      if (!answer) return;
      if (STOP_WORDS.some((w) => answer.toLowerCase().startsWith(w))) {
        learning.delete(key);
        return m.reply(`تمام يا بابا، وقفت ✋ صرت أعرف عن نفسي ${allKnowledge().length} شي. شكراً! 🤍`);
      }
      try {
        addKnowledge(session.question, answer);
        await m.channel.sendTyping();
        const question = await nextQuestion();
        learning.set(key, { question, lastAt: Date.now() });
        return m.reply(`حفظتها ✅\n\n${question}`);
      } catch (err) {
        console.error(err);
        return m.reply('ما قدرت أحفظ الإجابة، جرب مرة ثانية 😅');
      }
    }
  }

  // رسالة تنتهي بحرف V وموجهة لكوكي (منشن أو رد على رسالتها): ترد بصوتها
  const said = m.guild ? voiceTrigger(m.content) : null;
  if (said) {
    const toHer = m.mentions.has(client.user, { ignoreEveryone: true }) ||
      (m.reference?.messageId && (await m.fetchReference().catch(() => null))?.author?.id === client.user.id);
    if (toHer) return voiceAnswer(m, said).catch((e) => console.warn('[voicemsg]', e?.message ?? e));
  }

  // كتابة كلمة "همس" وحدها تفتح واجهة الهمس
  if (/^(\*\s?)?همس$/.test(m.content.trim())) return sendWhisperInterface(m).catch((e) => console.error(e));

  const isDM = !m.guild;
  // لو العضو يرد (Reply) على رسالة: نقراها عشان نفهم الموضوع
  const ref = m.reference?.messageId ? await m.fetchReference().catch(() => null) : null;
  // في السيرفر: يرد عند المنشن أو لو العضو يرد على رسالة كوكي. في الخاص: يرد على كل رسالة.
  if (!isDM && !m.mentions.has(client.user, { ignoreEveryone: true }) && ref?.author?.id !== client.user.id) {
    handleGeneralChat(m, client).catch((e) => console.warn('[lurk]', e?.message ?? e)); // الشات العام: سلام وردود تلقائية
    return;
  }
  // نشيل منشن البوت، ومنشن الباقين نخليه اسماً (عشان الأفعال: احضن فلان)
  const known = new Map(); // من منشنهم في رسالته (للأب)
  const text = m.content
    .replace(new RegExp(`<@!?${client.user.id}>`, 'g'), '')
    .replace(/<@!?(\d+)>/g, (_, id) => {
      const mem = m.guild?.members.cache.get(id);
      const u = m.mentions.users.get(id);
      const nm = mem?.displayName ?? u?.displayName ?? u?.username ?? 'شخص';
      known.set(nm.toLowerCase(), id);
      return '@' + nm;
    })
    .trim();
  const ctx = replyContext(ref, client.user.id, m.guild);
  if (!text && !ctx) return m.reply('هلا! 👋');
  if (rateLimited(m.author.id)) return m.reply('على رسلك! انتظر دقيقة ⏳');
  try {
    await m.channel.sendTyping();
    // رد بدون كلام (منشن بس) على رسالة: نطلب من كوكي يعلّق عليها
    const reply = await chat(m.channelId, identify(m.author), `${ctx}${text || 'علّق على هذي الرسالة'}`, { guild: m.guild, member: m.member, said: text });
    if (reply) {
      const pm = prepareMentions(reply, isDad(m.author), m.guild, known);
      m.reply(withGif(pm.reply, pm.allowed));
    }
    else m.react('😒').catch(() => {}); // زعلان ولا يرد
  } catch (err) {
    console.error(err);
    m.reply(friendlyError(err));
  }
});

async function voiceAnswer(m, said) {
  if (!canVoice(m.author.id) || rateLimited(m.author.id)) return m.react('⏳').catch(() => {});
  await m.channel.sendTyping().catch(() => {});
  const text = said.replace(new RegExp(`<@!?${client.user.id}>`, 'g'), '').trim() || 'هلا';
  let reply;
  try {
    reply = await chat(m.channelId, identify(m.author), `${text}\n(ردك هنا فويس: لازم تقولين كلام، مو GIF بس. لو طلب غنا ألّفي سطرين من عندك)`, { guild: m.guild, member: m.member, said: text });
  } catch (e) {
    console.error(e);
    return m.reply(friendlyError(e));
  }
  const spoken = speakable(reply?.text);
  if (!spoken) {
    if (reply?.gif) return m.reply(withGif(reply, { parse: [], repliedUser: false })); // ردت بـ GIF بس
    return m.react('😒').catch(() => {});
  }
  try {
    const audio = await synth(spoken);
    const room = m.member?.voice?.channel; // العضو في روم صوتي: تتكلم معه هناك بدل رسالة صوتية
    if (room?.joinable && room.speakable) {
      try {
        await speakInVoice(room, audio.ogg);
        return await m.react('🔊').catch(() => {});
      } catch (e) {
        console.error('[voice] speak failed:', e?.message ?? e);
      }
    }
    await sendVoiceReply(m, audio);
  } catch (e) {
    console.error('[voicemsg]', e?.message ?? e); // ما قدرنا نسوي الصوت: نرد كتابة
    await m.reply({ content: reply.text, allowedMentions: { parse: [], repliedUser: false } });
  }
}

// الرد مع GIF (إن وُجد) كصورة متحركة داخل إطار صغير
function withGif({ text, gif }, allowedMentions) {
  if (!gif) return { content: text, allowedMentions };
  return { content: text || undefined, embeds: [new EmbedBuilder().setColor(0xf1c40f).setImage(gif)], allowedMentions };
}

startWeb(makeArcadeBridge(client));
client.login(process.env.DISCORD_TOKEN);
