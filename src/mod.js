// إشراف بالنجمة: *باند *تايم *ميوت *طرد *نقل — مع لوحة خاصة لصاحب الأمر وسجل في روم محدد
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType, EmbedBuilder, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle, PermissionFlagsBits as P, StringSelectMenuBuilder, UserSelectMenuBuilder,
} from 'discord.js';
import { isBotAdmin } from './perms.js';
import { searchGif } from './gif.js';

const GIFS = {
  ban: ['anime ban hammer', '🔨 انتبند'],
  kick: ['anime kick', '👢 انطرد'],
  timeout: ['anime time out sit in corner', '⏳ أخذ تايم أوت'],
  mute: ['anime shush quiet', '🔇 انكتم'],
  move: ['anime drag away', '🚚 انتقل'],
};

// إعلان العقوبة بـ GIF مناسب في روم الأمر
async function announce(channel, action, targetId) {
  const [query, text] = GIFS[action];
  const url = await searchGif(query);
  const e = new EmbedBuilder().setColor(0xed4245).setDescription(`<@${targetId}> ${text}`);
  if (url) e.setImage(url);
  await channel.send({ embeds: [e], allowedMentions: { parse: [] } });
}

const DIR = process.env.DATA_DIR || './data';
const FILE = path.join(DIR, 'mod.json');
let data = {};
try { data = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
const save = () => { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(data)); };
const conf = (gid) => {
  const g = (data[gid] ??= {});
  g.roles ??= []; g.mutes ??= {};
  return g;
};

const TITLES = { ban: '🔨 باند', timeout: '⏳ تايم أوت', mute: '🔇 ميوت فويس', kick: '👢 طرد', move: '🚚 نقل' };
const TTL = 10 * 60_000;
const pending = new Map(); // id -> { action, actorId, targetId, reason, at }
const eph = (content, extra = {}) => ({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] }, ...extra });

export const canModerate = (guild, member, user) =>
  isBotAdmin({ guild, user, member, memberPermissions: member?.permissions }) ||
  conf(guild.id).roles.some((id) => member?.roles?.cache?.has(id));

export function parseMod(content) {
  const m = /^\*\s?(باند|حظر|تايم|تيب|تايماوت|ميوت|فويس|طرد|كيك|نقل)(?:\s+(اوت|أوت|فويس))?(?=\s|<|$)\s*([\s\S]*)$/.exec(String(content).trim());
  if (!m) return null;
  const [, word, sub, rest] = m;
  const action = word === 'باند' || word === 'حظر' ? 'ban'
    : word === 'طرد' || word === 'كيك' ? 'kick'
    : word === 'نقل' ? 'move'
    : word === 'ميوت' || word === 'فويس' || sub === 'فويس' ? 'mute' : 'timeout';
  const targetId = /<@!?(\d+)>/.exec(rest)?.[1] ?? null;
  return { action, targetId, reason: rest.replace(/<@!?\d+>/, '').trim().slice(0, 300) };
}

// يرجع سبب المنع، أو null لو مسموح
function blocked(guild, actor, target, action) {
  const me = guild.members.me;
  if (target.id === actor.id) return 'ما تقدر تستخدمه على نفسك 😄';
  if (target.id === me.id) return 'تبيني أعاقب نفسي؟ 😒';
  if (target.id === guild.ownerId) return 'هذا مالك السيرفر، ما ينلمس 👑';
  if (actor.id !== guild.ownerId && canModerate(guild, target, target.user))
    return 'الأدمن ما يقدر يعاقب أدمن ثاني 🛡️';
  if (actor.id !== guild.ownerId && actor.roles.highest.comparePositionTo(target.roles.highest) <= 0)
    return 'رتبته مثل رتبتك أو أعلى منك 🔒';
  const ok = action === 'ban' ? target.bannable
    : action === 'kick' ? target.kickable
    : action === 'timeout' ? target.moderatable
    : me.permissions.has(action === 'mute' ? P.MuteMembers : P.MoveMembers);
  return ok ? null : 'ما عندي صلاحية على هذا الشخص: عطني الصلاحية وارفع رتبتي فوق رتبته 🔒';
}

export async function logAction(guild, { actorId, title, targetId, reason, detail }) {
  const id = conf(guild.id).log;
  if (!id) return;
  const room = await guild.channels.fetch(id).catch(() => null);
  if (!room) return;
  const e = new EmbedBuilder().setColor(0xed4245).setTitle(title).setTimestamp().addFields(
    { name: 'استخدمه', value: `<@${actorId}>`, inline: true },
    ...(targetId ? [{ name: 'على', value: `<@${targetId}>`, inline: true }] : []),
    ...(detail ? [{ name: 'التفاصيل', value: detail, inline: true }] : []),
    ...(reason ? [{ name: 'السبب', value: reason }] : []),
  );
  await room.send({ embeds: [e], allowedMentions: { parse: [] } }).catch((err) => console.warn('[mod-log]', err?.message ?? err));
}

const ADMIN_HELP = [
  '`*باند @فلان السبب` 🔨',
  '`*طرد @فلان السبب` 👢',
  '`*تايم @فلان` أو `*تيب اوت` ⏳ بالدقايق',
  '`*ميوت @فلان` أو `*تيب فويس` 🔇 بالدقايق',
  '`*نقل @فلان` 🚚 من روم صوتي لروم',
  '`/حذف` 🗑️ حذف رسائل',
  '`/اشراف رتبة_ادمن` و`/اشراف روم_السجل` ⚙️ (لصاحب Administrator)',
  '',
  'تقدر ترد على رسالة الشخص بدل المنشن.',
  'اكتب `*ميوت` أو `*تايم` لحاله: تطلع لك قائمة المعاقبين الحين وتقدر تفكهم 🔓',
].join('\n');

// *ادمن: قائمة أوامر الإدارة (إطار أحمر)
async function adminList(m) {
  const allowed = canModerate(m.guild, m.member, m.author);
  const msg = await m.reply({
    ...(allowed
      ? { embeds: [new EmbedBuilder().setColor(0xed4245).setTitle('🛡️ أوامر الإدارة').setDescription(ADMIN_HELP)] }
      : { content: 'هذا الأمر للإدارة فقط 🔒' }),
    allowedMentions: { parse: [], repliedUser: false },
  });
  setTimeout(() => msg.delete().catch(() => {}), allowed ? 60_000 : 12_000).unref?.();
  return true;
}

// المعاقبين حالياً: { id, name, until } (until = 0 يعني بدون مدة معروفة)
export async function activeList(guild, action) {
  const now = Date.now(), out = new Map();
  if (action === 'timeout') {
    const all = await guild.members.fetch({ time: 8_000 }).catch(() => guild.members.cache);
    for (const x of all.values()) if ((x.communicationDisabledUntilTimestamp ?? 0) > now) out.set(x.id, { id: x.id, name: x.displayName, until: x.communicationDisabledUntilTimestamp });
  } else if (action === 'mute') {
    const { mutes } = conf(guild.id);
    const ids = new Set([...Object.keys(mutes), ...[...guild.voiceStates.cache.values()].filter((v) => v.serverMute).map((v) => v.id)]);
    for (const id of ids) {
      const x = guild.members.cache.get(id) ?? (await guild.members.fetch(id).catch(() => null));
      if (x) out.set(id, { id, name: x.displayName, until: mutes[id] > now ? mutes[id] : 0 });
    }
  }
  return [...out.values()].sort((a, b) => (a.until || Infinity) - (b.until || Infinity));
}

const newPending = (p) => {
  for (const [k, v] of pending) if (Date.now() - v.at > TTL) pending.delete(k);
  const id = crypto.randomBytes(4).toString('hex');
  pending.set(id, { ...p, at: Date.now() });
  return id;
};

// أمر بدون منشن: لوحة فيها اختيار الشخص، وتحتها قائمة المعاقبين (ميوت وتايم)
async function askTarget(m, cmd) {
  const listed = cmd.action === 'mute' || cmd.action === 'timeout';
  const list = listed ? await activeList(m.guild, cmd.action) : [];
  const id = newPending({ ...cmd, targetId: null, actorId: m.author.id });
  const e = new EmbedBuilder().setColor(0xed4245).setTitle(TITLES[cmd.action])
    .setDescription('⚠️ **لازم تمنشن شخص** أو ترد على رسالته، أو اختره من القائمة تحت 👇');
  const rows = [new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId(`md:pick:${id}`).setPlaceholder('👤 اختر الشخص'))];
  if (listed) {
    e.addFields({
      name: `${cmd.action === 'mute' ? '🔇 اللي عليهم ميوت' : '⏳ اللي عليهم تايم'} (${list.length})`,
      value: list.length
        ? list.slice(0, 15).map((x) => `<@${x.id}>${x.until ? ` — ينفك <t:${Math.ceil(x.until / 1000)}:R>` : ''}`).join('\n') + (list.length > 15 ? `\n+${list.length - 15} غيرهم` : '')
        : 'ما فيه أحد الحين ✅',
    });
    if (list.length) {
      rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`md:active:${id}`).setPlaceholder('🔓 اختر واحد منهم عشان تفكه أو تغيّر مدته')
        .addOptions(list.slice(0, 25).map((x) => ({ label: x.name.slice(0, 100), value: x.id, ...(x.until ? { description: `باقي ${Math.ceil((x.until - Date.now()) / 60_000)} دقيقة` } : {}) })))));
    }
  }
  const msg = await m.reply({ embeds: [e], components: rows, allowedMentions: { parse: [], repliedUser: false } });
  setTimeout(() => msg.delete().catch(() => {}), 3 * 60_000).unref?.();
  return true;
}

export async function handleModStar(m) {
  if (!m.guild || m.author.bot) return false;
  if (/^\*\s?[اأإ]دمن$/.test(m.content.trim())) return adminList(m);
  const cmd = parseMod(m.content);
  if (!cmd) return false;
  const note = async (content) => {
    const msg = await m.reply({ content, allowedMentions: { parse: [], repliedUser: false } });
    setTimeout(() => msg.delete().catch(() => {}), 12_000).unref?.();
    return true;
  };
  if (!canModerate(m.guild, m.member, m.author)) return note('هذا الأمر للإدارة فقط 🔒');
  let { targetId } = cmd;
  if (!targetId && m.reference?.messageId) targetId = (await m.fetchReference().catch(() => null))?.author?.id ?? null;
  if (!targetId) return askTarget(m, cmd);
  if (cmd.action === 'ban' && !cmd.reason) return note('الباند لازم له سبب: `*باند @فلان السبب`');
  const target = await m.guild.members.fetch(targetId).catch(() => null);
  if (!target) return note('ما لقيت هذا الشخص في السيرفر');
  const no = blocked(m.guild, m.member, target, cmd.action);
  if (no) return note(no);
  const id = newPending({ ...cmd, targetId, actorId: m.author.id });
  await m.reply({
    content: `${TITLES[cmd.action]} <@${targetId}>`,
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`md:open:${id}`).setLabel('لوحة التحكم').setEmoji('🎛️').setStyle(ButtonStyle.Secondary))],
    allowedMentions: { parse: [], repliedUser: false },
  });
  return true;
}

const btn = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

function panel(id, p) {
  const rows = [];
  if (p.action === 'timeout' || p.action === 'mute') {
    rows.push(new ActionRowBuilder().addComponents([1, 5, 10, 30, 60].map((n) => btn(`md:min:${id}:${n}`, `${n} د`, ButtonStyle.Primary))));
    rows.push(new ActionRowBuilder().addComponents(btn(`md:custom:${id}`, 'مدة ثانية ✏️'), btn(`md:off:${id}`, 'فك العقوبة', ButtonStyle.Success)));
  } else if (p.action === 'move') {
    rows.push(new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId(`md:room:${id}`)
      .setPlaceholder('اختر الروم الصوتي').setChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)));
  } else {
    rows.push(new ActionRowBuilder().addComponents(btn(`md:do:${id}`, `تأكيد ${TITLES[p.action]}`, ButtonStyle.Danger)));
  }
  return eph(`${TITLES[p.action]} <@${p.targetId}>${p.reason ? `\nالسبب: ${p.reason}` : ''}`, { components: rows });
}

// ينفذ العقوبة ويرجع نص النتيجة
async function apply(i, p, { minutes, off, roomId }) {
  const actor = await i.guild.members.fetch(i.user.id);
  if (!canModerate(i.guild, actor, i.user)) return 'ما عاد عندك صلاحية 🔒';
  const target = await i.guild.members.fetch(p.targetId).catch(() => null);
  if (!target) return 'الشخص ما عاد في السيرفر';
  const no = blocked(i.guild, actor, target, p.action);
  if (no) return no;
  const why = `${actor.user.username}: ${p.reason || 'بدون سبب'}`.slice(0, 500);
  let title = TITLES[p.action], detail;
  if (p.action === 'ban') await target.ban({ reason: why });
  else if (p.action === 'kick') await target.kick(why);
  else if (p.action === 'timeout') {
    await target.timeout(off ? null : minutes * 60_000, why);
    detail = off ? 'انفك' : `${minutes} دقيقة`;
  } else if (p.action === 'mute') {
    const g = conf(i.guild.id);
    if (!target.voice.channelId) {
      if (!off || !g.mutes[target.id]) return 'لازم يكون في روم صوتي 🎧';
      g.mutes[target.id] = 1; save(); // ينفك أول ما يدخل روم
    } else {
      await target.voice.setMute(!off, why);
      if (off) delete g.mutes[target.id];
      else g.mutes[target.id] = Date.now() + minutes * 60_000;
      save();
    }
    detail = off ? 'انفك' : `${minutes} دقيقة`;
  } else {
    if (!target.voice.channelId) return 'لازم يكون في روم صوتي 🎧';
    const room = await i.guild.channels.fetch(roomId);
    if (!room.permissionsFor(actor)?.has(P.Connect)) return 'ما تقدر تنقل لروم ما تقدر تدخله 🔒';
    await target.voice.setChannel(room, why);
    detail = `إلى <#${roomId}>`;
  }
  await logAction(i.guild, { actorId: actor.id, title, targetId: target.id, reason: p.reason, detail });
  if (!off) await announce(i.channel, p.action, target.id).catch((e) => console.warn('[mod-gif]', e?.message ?? e));
  return `تم ✅ ${title} <@${target.id}>${detail ? ` — ${detail}` : ''}`;
}

async function settings(i) {
  if (i.user.id !== i.guild.ownerId && !i.memberPermissions?.has(P.Administrator))
    return i.reply(eph('هذا لمالك السيرفر أو صاحب Administrator فقط 🔒'));
  const g = conf(i.guild.id);
  const sub = i.options.getSubcommand();
  if (sub === 'انشاء_رتبة') {
    const name = 'ادمن احمر';
    let role = i.guild.roles.cache.find((r) => r.name === name);
    if (!role) {
      if (!i.guild.members.me.permissions.has(P.ManageRoles)) return i.reply(eph('أعطني صلاحية **Manage Roles** أول 🔒'));
      // بدون صلاحيات ديسكورد: قوتها من أوامر كوكي بس
      role = await i.guild.roles.create({ name, color: 0xed4245, permissions: [], reason: `رتبة إشراف كوكي: ${i.user.username}` });
    }
    if (!g.roles.includes(role.id)) g.roles.push(role.id);
    save();
    await logAction(i.guild, { actorId: i.user.id, title: '🛡️ رتب الإشراف', detail: `أضاف <@&${role.id}>` });
    return i.reply(eph(`تم ✅ <@&${role.id}> جاهزة، أعطها للمشرفين من إعدادات السيرفر`));
  }
  if (sub === 'رتبة_ادمن') {
    const role = i.options.getRole('الرتبة');
    const remove = i.options.getBoolean('حذف') === true;
    if (!remove && role.id === i.guild.id) return i.reply(eph('ما يصير تعطي @everyone 😅'));
    g.roles = g.roles.filter((r) => r !== role.id);
    if (!remove) g.roles.push(role.id);
    save();
    await logAction(i.guild, { actorId: i.user.id, title: '🛡️ رتب الإشراف', detail: `${remove ? 'شال' : 'أضاف'} <@&${role.id}>` });
    return i.reply(eph(`تم ✅ رتب الإشراف: ${g.roles.map((r) => `<@&${r}>`).join(' ') || 'ما فيه'}`));
  }
  const off = i.options.getBoolean('الغاء') === true;
  const room = off ? null : (i.options.getChannel('الروم') ?? i.channel);
  if (room && !room.permissionsFor(i.guild.members.me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks]))
    return i.reply(eph('ناقصني أشوف الروم وأرسل فيه وأحط Embed 🔒'));
  g.log = room?.id ?? null;
  save();
  return i.reply(eph(room ? `تم ✅ سجل الإشراف في <#${room.id}>` : 'تم ✅ وقّفت السجل'));
}

export async function handleModInteraction(i) {
  const isSettings = i.isChatInputCommand() && i.commandName === 'اشراف';
  if (!isSettings && !i.customId?.startsWith('md:')) return false;
  try {
    if (isSettings) { await settings(i); return true; }
    const [, kind, id, arg] = i.customId.split(':');
    const p = pending.get(id);
    if (!p || Date.now() - p.at > TTL) { await i.reply(eph('انتهت هذي اللوحة، أعد الأمر ⌛')); return true; }
    if (i.user.id !== p.actorId) { await i.reply(eph('اللوحة لصاحب الأمر بس 🔒')); return true; }
    if (kind === 'pick' || kind === 'active') {
      const target = await i.guild.members.fetch(i.values[0]).catch(() => null);
      if (!target) { await i.reply(eph('ما لقيت هذا الشخص في السيرفر')); return true; }
      const no = blocked(i.guild, i.member, target, p.action);
      if (no) { await i.reply(eph(no)); return true; }
      const next = { ...p, targetId: target.id };
      const nid = newPending(next);
      if (p.action === 'ban' && !p.reason) { // الباند لازم له سبب
        await i.showModal(new ModalBuilder().setCustomId(`md:reason:${nid}`).setTitle('سبب الباند').addComponents(
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('why').setLabel('ليش؟')
            .setStyle(TextInputStyle.Short).setMaxLength(300).setRequired(true))));
        return true;
      }
      await i.reply(panel(nid, next));
      return true;
    }
    if (kind === 'reason') {
      p.reason = i.fields.getTextInputValue('why').trim();
      if (!p.reason) { await i.reply(eph('الباند لازم له سبب')); return true; }
      await i.reply(panel(id, p));
      return true;
    }
    if (!p.targetId) return true;
    if (kind === 'open') { await i.reply(panel(id, p)); return true; }
    if (kind === 'custom') {
      await i.showModal(new ModalBuilder().setCustomId(`md:modal:${id}`).setTitle('المدة').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('min').setLabel('كم دقيقة؟')
          .setStyle(TextInputStyle.Short).setMaxLength(5).setRequired(true))));
      return true;
    }
    let minutes;
    if (kind === 'min') minutes = Number(arg);
    if (kind === 'modal') {
      const t = i.fields.getTextInputValue('min').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).trim();
      minutes = Number(t);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 40320) { await i.reply(eph('اكتب رقم من 1 إلى 40320')); return true; }
    }
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    await i.editReply({ content: await apply(i, p, { minutes, off: kind === 'off', roomId: i.values?.[0] }), allowedMentions: { parse: [] } });
  } catch (e) {
    console.error('[mod]', e?.message ?? e);
    const msg = 'ما قدرت أنفذ 😕 تأكد من صلاحياتي ورتبتي';
    if (i.deferred) await i.editReply(msg).catch(() => {});
    else await i.reply(eph(msg)).catch(() => {});
  }
  return true;
}

// يفك الميوت لما تخلص المدة (لو الشخص برا الروم: أول ما يرجع)
export async function sweepMutes(client, now = Date.now()) {
  for (const [gid, g] of Object.entries(data)) {
    const guild = client.guilds.cache.get(gid);
    if (!guild) continue;
    for (const [uid, until] of Object.entries(g.mutes ?? {})) {
      if (until > now) continue;
      const vs = guild.voiceStates.cache.get(uid);
      if (!vs?.channelId) continue;
      try { await vs.setMute(false, 'خلصت مدة الميوت'); delete g.mutes[uid]; save(); }
      catch (e) { console.warn('[mod] unmute', e?.message ?? e); }
    }
  }
}
export const startMod = (client) => setInterval(() => sweepMutes(client).catch(() => {}), 15_000).unref();
