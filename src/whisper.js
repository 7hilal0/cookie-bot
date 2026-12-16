import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags,
  ModalBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder,
} from 'discord.js';
import { rateLimited } from './ai.js';

/*
  الهمس: واجهة بأزرار (اختيار الشخص + كتابة الرسالة + إرسال).
  الهمسة تُنشر في القناة كرسالة مقفلة، ولا يفتحها إلا المستلم (يراها هو فقط).
*/
const DIR = process.env.DATA_DIR || './data';
const FILE = path.join(DIR, 'whisper.json');
const KEEP_MS = 7 * 24 * 3600_000; // تُحذف الهمسات بعد 7 أيام
const SESSION_MS = 15 * 60_000;

let db = { optout: [], blocked: {}, whispers: {} };
try {
  db = { ...db, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) };
} catch {}
function save() {
  const now = Date.now();
  for (const [k, w] of Object.entries(db.whispers)) if (now - w.at > KEEP_MS) delete db.whispers[k];
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(db));
  fs.renameSync(FILE + '.tmp', FILE);
}

export const DM_NOTE =
  'الهمس يعمل داخل قنوات السيرفر فقط 💌 (لأني أحتاج أعرف أعضاء السيرفر وأنشر الهمسة المقفلة هناك). اكتب /همس أو كلمة همس في أي قناة بالسيرفر.';
const eph = (content) => ({ content, flags: MessageFlags.Ephemeral });
const canWhisper = (from, to) => !db.optout.includes(to) && !(db.blocked[to] ?? []).includes(from);
const limited = (id) => rateLimited(`wh:${id}`, 3, 10 * 60_000); // 3 همسات كل 10 دقائق

// ---------- جلسات الواجهة (في الذاكرة) ----------
const sessions = new Map();
function newSession(ownerId, isPublic) {
  const now = Date.now();
  for (const [k, s] of sessions) if (now - s.at > SESSION_MS) sessions.delete(k);
  const sid = crypto.randomBytes(5).toString('hex');
  sessions.set(sid, { ownerId, toId: null, text: null, isPublic, at: now });
  return sid;
}

function ui(sid, s) {
  const ready = Boolean(s.toId && s.text);
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('💌 واجهة الهمس')
    .setDescription(
      'اختر الشخص، اكتب رسالتك، ثم اضغط **إرسال**.\n' +
        'تظهر الهمسة في القناة كرسالة **مقفلة 🔒** ولا يقدر يفتحها إلا هو.\n' +
        'ملاحظة: اسمك يظهر له دائماً.'
    )
    .addFields(
      { name: '👤 المستلم', value: s.toId ? `<@${s.toId}>` : 'لم يُحدد بعد', inline: true },
      { name: '✉️ الرسالة', value: s.text ? `✅ مكتوبة (${s.text.length} حرف)` : 'لم تُكتب بعد', inline: true }
    );
  if (s.warn) embed.setFooter({ text: s.warn });
  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(
        new UserSelectMenuBuilder().setCustomId(`wh_ui:pick:${sid}`).setPlaceholder('👤 اختر الشخص').setMinValues(1).setMaxValues(1)
      ),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`wh_ui:write:${sid}`).setLabel('اكتب الرسالة').setEmoji('✍️').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`wh_ui:send:${sid}`).setLabel('إرسال').setEmoji('📨').setStyle(ButtonStyle.Success).setDisabled(!ready),
        new ButtonBuilder().setCustomId(`wh_ui:cancel:${sid}`).setLabel('إلغاء').setEmoji('🗑️').setStyle(ButtonStyle.Danger)
      ),
    ],
  };
}

// واجهة عند كتابة كلمة "همس" في الشات
export async function sendWhisperInterface(m) {
  const sid = newSession(m.author.id, true);
  await m.channel.send({ ...ui(sid, sessions.get(sid)), allowedMentions: { parse: [] } });
  m.delete().catch(() => {});
}

// ---------- نشر الهمسة المقفلة ----------
async function postWhisper(channel, from, toId, text) {
  const wid = crypto.randomBytes(6).toString('hex');
  db.whispers[wid] = { from: from.id, fromName: from.name, to: toId, text, at: Date.now() };
  save();
  return channel.send({
    content: `💌 همسة من **${from.name}** إلى <@${toId}>\n🔒 مقفلة، ولا يفتحها إلا هو`,
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`wh_open:${wid}`).setLabel('فتح الهمسة').setEmoji('🔓').setStyle(ButtonStyle.Primary)
      ),
    ],
    allowedMentions: { users: [toId] },
  });
}

const replyRow = (fromId) =>
  new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`wh_reply:${fromId}`).setLabel('رد').setEmoji('💬').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`wh_block:${fromId}`).setLabel('حظر').setEmoji('🚫').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('wh_optout').setLabel('لا أريد همسات').setEmoji('🔕').setStyle(ButtonStyle.Secondary)
  );

const textModal = (customId, title) =>
  new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title)
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('text').setLabel('رسالتك').setStyle(TextInputStyle.Paragraph).setMaxLength(1000).setRequired(true)
      )
    );

const channelOf = (i) => i.channel ?? i.client.channels.fetch(i.channelId);
const nameOf = (i) => i.member?.displayName ?? i.user.displayName;

// يرجع true إذا تعامل مع التفاعل
export async function handleWhisperInteraction(i) {
  try {
    if (i.isChatInputCommand()) {
      if (i.commandName === 'همس') {
        if (!i.guild) return void (await i.reply(eph(DM_NOTE)));
        const sid = newSession(i.user.id, false);
        await i.reply({ ...ui(sid, sessions.get(sid)), flags: MessageFlags.Ephemeral });
        return true;
      }
      if (i.commandName === 'همسات') {
        const on = i.options.getBoolean('استقبال');
        db.optout = db.optout.filter((x) => x !== i.user.id);
        if (!on) db.optout.push(i.user.id);
        save();
        await i.reply(eph(on ? 'تم تفعيل استقبال الهمسات ✅' : 'تم إيقاف الهمسات 🔕'));
        return true;
      }
      return false;
    }

    const [kind, a, b] = (i.customId ?? '').split(':');
    if (!kind?.startsWith('wh_')) return false;

    // ===== الواجهة =====
    if (kind === 'wh_ui' || kind === 'wh_uimodal') {
      const sid = kind === 'wh_ui' ? b : a;
      const s = sessions.get(sid);
      if (!s) return void (await i.reply(eph('انتهت هذه الواجهة، اكتب /همس من جديد ⏳')));
      if (i.user.id !== s.ownerId) return void (await i.reply(eph('هذه الواجهة ليست لك 🔒')));
      s.at = Date.now();
      s.warn = null;

      if (kind === 'wh_uimodal') {
        s.text = i.fields.getTextInputValue('text').trim();
        return void (await (i.isFromMessage() ? i.update(ui(sid, s)) : i.reply(eph('تم ✅'))));
      }
      if (a === 'pick') {
        const user = i.users.first();
        if (user.bot) s.warn = 'ما يمكن الهمس للبوتات 🤖';
        else if (user.id === i.user.id) s.warn = 'ما يمكنك الهمس لنفسك 😄';
        else s.toId = user.id;
        return void (await i.update(ui(sid, s)));
      }
      if (a === 'write') return void (await i.showModal(textModal(`wh_uimodal:${sid}`, 'اكتب همستك')));
      if (a === 'cancel') {
        sessions.delete(sid);
        if (s.isPublic) return void (await i.message.delete().catch(() => {}));
        return void (await i.update({ content: 'تم الإلغاء 🗑️', embeds: [], components: [] }));
      }
      if (a === 'send') {
        if (!s.toId || !s.text) return void (await i.reply(eph('اختر الشخص واكتب الرسالة أولاً')));
        if (!canWhisper(i.user.id, s.toId)) {
          s.warn = 'هذا الشخص لا يستقبل همسات منك';
          return void (await i.update(ui(sid, s)));
        }
        if (limited(i.user.id)) {
          s.warn = 'على رسلك! 3 همسات فقط كل 10 دقائق ⏳';
          return void (await i.update(ui(sid, s)));
        }
        await postWhisper(await channelOf(i), { id: i.user.id, name: nameOf(i) }, s.toId, s.text);
        sessions.delete(sid);
        await i.update({ content: 'تم إرسال همستك ✅', embeds: [], components: [] });
        if (s.isPublic) setTimeout(() => i.message?.delete().catch(() => {}), 4000);
        return true;
      }
      return true;
    }

    // ===== فتح الهمسة =====
    if (kind === 'wh_open') {
      const w = db.whispers[a];
      if (!w) return void (await i.reply(eph('انتهت صلاحية هذه الهمسة ⌛')));
      if (i.user.id !== w.to) return void (await i.reply(eph('🔒 هذه الهمسة ليست لك')));
      await i.reply({
        content: `💌 **همسة** من **${w.fromName}**:\n>>> ${w.text}`,
        components: [replyRow(w.from)],
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
      if (!i.message.content.includes('👀')) i.message.edit({ content: i.message.content + '\n👀 تم فتحها' }).catch(() => {});
      return true;
    }

    // ===== أزرار الهمسة المفتوحة =====
    if (kind === 'wh_reply') return void (await i.showModal(textModal(`wh_modal:${a}`, 'ردّك على الهمسة')));
    if (kind === 'wh_block') {
      const list = (db.blocked[i.user.id] ??= []);
      if (!list.includes(a)) list.push(a);
      save();
      return void (await i.reply(eph('تم حظره ✅ لن تصلك همسات منه.')));
    }
    if (kind === 'wh_optout') {
      if (!db.optout.includes(i.user.id)) db.optout.push(i.user.id);
      save();
      return void (await i.reply(eph('تم إيقاف الهمسات 🔕 (ترجعها بالأمر /همسات)')));
    }
    if (kind === 'wh_modal') {
      const text = i.fields.getTextInputValue('text').trim();
      if (!canWhisper(i.user.id, a)) return void (await i.reply(eph('هذا الشخص لا يستقبل همسات منك.')));
      if (limited(i.user.id)) return void (await i.reply(eph('على رسلك! 3 همسات فقط كل 10 دقائق ⏳')));
      await postWhisper(await channelOf(i), { id: i.user.id, name: nameOf(i) }, a, text);
      await i.reply(eph('تم إرسال ردك ✅ (ظهر كهمسة مقفلة في القناة)'));
      return true;
    }
  } catch (err) {
    console.error('whisper error:', err);
    try {
      if (i.deferred || i.replied) await i.followUp(eph('صار خطأ 😅'));
      else await i.reply(eph('صار خطأ 😅'));
    } catch {}
    return true;
  }
  return false;
}
