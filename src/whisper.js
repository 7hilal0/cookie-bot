import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags,
  ModalBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder,
} from 'discord.js';

/*
  الهمس: واجهة بأزرار (اختيار الشخص + كتابة الرسالة + إرسال).
  الهمسة تُنشر في القناة كرسالة مقفلة، ولا يفتحها إلا المستلم (يراها هو فقط).
*/
const DIR = process.env.DATA_DIR || './data';
const FILE = path.join(DIR, 'whisper.json');
const SESSION_MS = 24 * 3600_000; // الواجهة تبقى مفتوحة يوماً (الهمسات نفسها دائمة)

let db = { optout: [], blocked: {}, whispers: {} };
try {
  db = { ...db, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) };
} catch {}
function save() {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(db));
  fs.renameSync(FILE + '.tmp', FILE);
}

const eph = (content) => ({ content, flags: MessageFlags.Ephemeral });
const canWhisper = (from, to) => !db.optout.includes(to) && !(db.blocked[to] ?? []).includes(from);
// 3 همسات كل 10 دقائق (تُحسب فقط عند نجاح الإرسال)
const sent = new Map();
const recent = (id) => (sent.get(id) ?? []).filter((t) => Date.now() - t < 10 * 60_000);
const limited = (id) => recent(id).length >= 3;
const markSent = (id) => sent.set(id, [...recent(id), Date.now()]);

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
      'اختر الشخص من القائمة (أو بحث باليوزر 🔎)، اكتب رسالتك، ثم اضغط **إرسال**.\n' +
        'تصل الهمسة كرسالة **مقفلة 🔒** ولا يقدر يفتحها إلا هو.\n' +
        'ملاحظة: اسمك يظهر له دائماً.'
    )
    .addFields(
      { name: '👤 المستلم', value: s.toId ? `✅ **${s.toName ?? 'تم الاختيار'}**` : 'لم يُحدد بعد', inline: true },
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
        new ButtonBuilder().setCustomId(`wh_ui:user:${sid}`).setLabel('باليوزر').setEmoji('🔎').setStyle(ButtonStyle.Secondary),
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
// dest: قناة (في السيرفر) أو مستخدم (في الخاص) — كلاهما فيه send()
async function postWhisper(dest, from, toId, text) {
  const wid = crypto.randomBytes(6).toString('hex');
  const msg = await dest.send({
    content: `💌 همسة من **${from.name}** إلى <@${toId}>\n🔒 مقفلة، ولا يفتحها إلا هو`,
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`wh_open:${wid}`).setLabel('فتح الهمسة').setEmoji('🔓').setStyle(ButtonStyle.Primary)
      ),
    ],
    allowedMentions: { users: [toId] },
  });
  db.whispers[wid] = { from: from.id, fromName: from.name, to: toId, text, at: Date.now() };
  save();
  markSent(from.id);
  return msg;
}

// أين تُنشر الهمسة: في قناة السيرفر، أو في خاص المستلم إذا كنا في الخاص
async function destFor(i, toId) {
  return i.guildId ? await (i.channel ?? i.client.channels.fetch(i.channelId)) : await i.client.users.fetch(toId);
}

const sendFailText = (e) =>
  e?.code === 50007
    ? 'ما أقدر أرسل له، خاصه مغلق 😕'
    : e?.code === 50013 || e?.code === 50001
      ? 'ما عندي صلاحية إرسال في هذه القناة 😕'
      : 'صار خطأ أثناء الإرسال 😅';

// ---------- البحث باليوزر ----------
// يقبل: يوزر، اسم، منشن، أو ID. يرجع { user } أو { error }
async function resolveUser(client, raw, guild, askerId) {
  let q = raw.trim().replace(/^@/, '');
  const idm = q.match(/^<@!?(\d{17,20})>$/) || q.match(/^(\d{17,20})$/);
  if (idm) {
    try {
      return { user: await client.users.fetch(idm[1]) };
    } catch {
      return { error: 'ما لقيت شخص بهذا المعرف' };
    }
  }
  q = q.toLowerCase();
  if (!q) return { error: 'اكتب اليوزر' };
  const guilds = guild ? [guild] : [...client.guilds.cache.values()];
  const loose = new Map();
  let failed = 0;
  let searched = 0;
  for (const g of guilds) {
    if (!guild) {
      // من الخاص: نبحث فقط في السيرفرات التي أنت فيها أيضاً
      try {
        await g.members.fetch(askerId);
      } catch {
        continue;
      }
    }
    searched++;
    // 1) أعضاء يعرفهم البوت أصلاً (كتبوا في السيرفر أو اختارهم أحد) — لا يحتاج صلاحية خاصة
    const match = (m) =>
      m.user.username.toLowerCase().includes(q) || m.displayName.toLowerCase().includes(q) || (m.user.globalName ?? '').toLowerCase().includes(q);
    const found = new Map([...g.members.cache].filter(([, m]) => match(m)));
    // 2) بحث ديسكورد (يحتاج Server Members Intent)
    try {
      for (const [id, m] of await g.members.search({ query: q, limit: 10 })) found.set(id, m);
    } catch (e) {
      failed++;
      console.error('[whisper] member search failed:', e?.code ?? '', e?.message ?? e);
    }
    for (const mem of found.values()) {
      if (mem.user.username.toLowerCase() === q) return { user: mem.user }; // اليوزر فريد
      loose.set(mem.user.id, mem.user);
    }
  }
  if (!loose.size && searched && failed === searched)
    return { error: 'ما قدرت أبحث. فعّل **Server Members Intent** للبوت، أو اختر من القائمة أو اكتب ID الشخص' };
  if (loose.size === 1) return { user: [...loose.values()][0] };
  if (loose.size > 1) return { error: 'يوجد أكثر من شخص بهذا الاسم، اكتب اليوزر كاملاً' };
  return { error: 'ما لقيت أحداً بهذا الاسم. جرّب اليوزر كاملاً، أو اختره من القائمة، أو اكتب ID' };
}

function applyTarget(s, ownerId, user) {
  if (user.bot) s.warn = 'ما يمكن الهمس للبوتات 🤖';
  else if (user.id === ownerId) s.warn = 'ما يمكنك الهمس لنفسك 😄';
  else {
    s.toId = user.id;
    s.toName = `${user.displayName ?? user.username} (@${user.username})`;
  }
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

const nameOf = (i) => i.member?.displayName ?? i.user.displayName;

// يرجع true إذا تعامل مع التفاعل
export async function handleWhisperInteraction(i) {
  try {
    if (i.isChatInputCommand()) {
      if (i.commandName === 'همس') {
        console.log(`[whisper] ${i.user.username} -> /همس ${i.guildId ? 'server' : 'dm'}`);
        const sid = newSession(i.user.id, false);
        const s = sessions.get(sid);
        const query = i.options.getString('اليوزر');
        if (query) {
          await i.deferReply({ flags: MessageFlags.Ephemeral });
          const r = await resolveUser(i.client, query, i.guild, i.user.id);
          if (r.user) applyTarget(s, i.user.id, r.user);
          else s.warn = r.error;
          await i.editReply(ui(sid, s));
        } else {
          await i.reply({ ...ui(sid, s), flags: MessageFlags.Ephemeral });
        }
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
    console.log(`[whisper] ${i.user.username} -> ${kind}${a && kind === 'wh_ui' ? ':' + a : ''}`);

    // ===== الواجهة =====
    if (kind === 'wh_ui' || kind === 'wh_uimodal' || kind === 'wh_usermodal') {
      const sid = kind === 'wh_ui' ? b : a;
      const s = sessions.get(sid);
      if (!s) return void (await i.reply(eph('انتهت هذه الواجهة، اكتب /همس من جديد ⏳')));
      if (i.user.id !== s.ownerId) return void (await i.reply(eph('هذه الواجهة ليست لك 🔒')));
      s.at = Date.now();
      s.warn = null;

      if (kind === 'wh_usermodal') {
        await i.deferUpdate();
        const r = await resolveUser(i.client, i.fields.getTextInputValue('text'), i.guild, i.user.id);
        if (r.user) applyTarget(s, i.user.id, r.user);
        else s.warn = r.error;
        return void (await i.editReply(ui(sid, s)));
      }
      if (kind === 'wh_uimodal') {
        s.text = i.fields.getTextInputValue('text').trim();
        return void (await (i.isFromMessage() ? i.update(ui(sid, s)) : i.reply(eph('تم ✅'))));
      }
      if (a === 'pick') {
        applyTarget(s, i.user.id, i.users.first());
        return void (await i.update(ui(sid, s)));
      }
      if (a === 'user') {
        const m = new ModalBuilder().setCustomId(`wh_usermodal:${sid}`).setTitle('بحث باليوزر').addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId('text').setLabel('اليوزر أو الاسم أو ID').setStyle(TextInputStyle.Short).setMaxLength(100).setRequired(true)
          )
        );
        return void (await i.showModal(m));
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
        try {
          await postWhisper(await destFor(i, s.toId), { id: i.user.id, name: nameOf(i) }, s.toId, s.text);
        } catch (e) {
          console.error('whisper send failed:', e?.code ?? e);
          s.warn = sendFailText(e);
          return void (await i.update(ui(sid, s)));
        }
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
      try {
        await postWhisper(await destFor(i, a), { id: i.user.id, name: nameOf(i) }, a, text);
      } catch (e) {
        console.error('whisper reply failed:', e?.code ?? e);
        return void (await i.reply(eph(sendFailText(e))));
      }
      await i.reply(eph(i.guildId ? 'تم إرسال ردك ✅ (ظهر كهمسة مقفلة في القناة)' : 'تم إرسال ردك ✅'));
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
