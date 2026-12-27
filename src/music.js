// مشغّل الأغاني: *شغل مع ملف صوتي أو رابط يوتيوب/ساوند كلاود (أو رد على رسالة فيها واحد منهم) — ولوحة تحكم
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { PassThrough } from 'node:stream';
import { spawn } from 'node:child_process';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, StringSelectMenuBuilder } from 'discord.js';
import { createAudioPlayer, createAudioResource, AudioPlayerStatus, StreamType, VoiceConnectionStatus } from '@discordjs/voice';
import { joinFor, goHome, musicBusy } from './voice.js';
import { favorites, removeFavorite, toggleFavorite } from './favorites.js';
import { isYouTube, linkInfo, mediaLink, openStream, searchSong, youtubeTitle, MAX_SECONDS } from './ytdl.js';

const MAX_QUEUE = 25;
const sessions = new Map(); // guildId -> session
const loading = new Set(); // أعضاء ننتظر روابطهم

// ملفات ديسكورد (الروابط لها ytdl.js)
export function audioTracks(msg) {
  return [...(msg?.attachments?.values?.() ?? [])]
    .filter((a) => (/^audio\//.test(a.contentType ?? '') || /\.(mp3|ogg|wav|m4a|flac|opus|aac)$/i.test(a.name ?? '')) &&
      /^https:\/\/(cdn\.discordapp\.com|media\.discordapp\.net)\//.test(a.url))
    .map((a) => ({ url: a.url, title: String(a.title || a.name || 'مقطع').replace(/[*_`~|<>@]/g, ' ').slice(0, 80) }));
}

// نسخة مؤقتة من الأغنية الشغالة: التقديم وتغيير الصوت والتكرار تصير على طول بدون تنزيل ثاني
const TMP = path.join(os.tmpdir(), 'cookie-music');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });
const AHEAD = 64 * 1024 * 1024; // ننزّل الأغنية كاملة قدام، بدون ما ننتظر التشغيل
const drop = (t) => { if (t?.file) fs.rm(t.file, { force: true }, () => {}); if (t) t.file = null; };

function transcode(t, { at = 0, volume = 100 } = {}) {
  const file = t.link && t.file ? t.file : null;
  const src = t.link && !file ? openStream(t) : null; // yt-dlp ينزّل ويمرر لـ ffmpeg مباشرة
  const input = file ?? (src ? 'pipe:0' : t.url);
  const seek = at > 0 ? ['-ss', String(at)] : [];
  const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-protocol_whitelist', file ? 'file' : src ? 'pipe' : 'https,tls,tcp,crypto',
    ...(src ? [] : seek), '-i', input, ...(src ? seek : []), '-vn', ...(volume === 100 ? [] : ['-af', `volume=${volume / 100}`]),
    '-c:a', 'libopus', '-ar', '48000', '-ac', '2', '-b:a', '96k', '-f', 'ogg', 'pipe:1'],
  { stdio: [src ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
  if (src) {
    const tmp = path.join(TMP, crypto.randomUUID());
    const save = fs.createWriteStream(tmp);
    let saved = false;
    const done = new Promise((ok) => { save.on('finish', () => ok(true)); save.on('error', (e) => { console.warn('[music] tmp:', e.message); src.stdout.unpipe(save); ok(false); }); });
    src.on('close', async (code) => {
      saved = code === 0 && (await done) && !t.gone && !t.file;
      if (saved) t.file = tmp; else { src.stdout.unpipe(save); save.destroy(); fs.rm(tmp, { force: true }, () => {}); }
    });
    src.on('error', (e) => { console.warn('[music] yt:', e.message); ff.kill('SIGKILL'); });
    src.stderr.on('data', (d) => { if (/error/i.test(d)) console.warn('[music] yt:', String(d).slice(0, 200)); });
    ff.stdin.on('error', () => {}); // ffmpeg انقفل قبل ما يخلص التنزيل (تخطي أو إيقاف)
    src.stdout.pipe(save);
    src.stdout.pipe(new PassThrough({ highWaterMark: AHEAD })).pipe(ff.stdin);
    ff.on('close', () => src.kill('SIGKILL'));
  }
  ff.on('error', (e) => { console.warn('[music] ffmpeg:', e.message); ff.stdout.destroy(); });
  ff.stderr.on('data', (d) => console.warn('[music] ffmpeg:', String(d).slice(0, 200)));
  return ff;
}

const btn = (id, emoji, label, style = ButtonStyle.Secondary) =>
  new ButtonBuilder().setCustomId(`mu:${id}`).setEmoji(emoji).setLabel(label).setStyle(style);

const time = (sec) => {
  const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, x = String(Math.floor(sec % 60)).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
};
const line = (t, n) => `${n + 1}. ${t.title}${t.seconds ? ` \`${time(t.seconds)}\`` : ''}`;

const VOL = { min: 25, max: 200, step: 25 };

function view(s) {
  const t = s.current;
  const e = new EmbedBuilder().setColor(s.paused ? 0x99aab5 : 0xf2a93b).setTitle(s.paused ? '⏸️ متوقفة' : '🎶 الحين تشتغل')
    .setDescription(`## ${t?.title ?? '—'}`)
    .addFields(
      { name: '⏱️ المدة', value: t?.seconds ? time(t.seconds) : '—', inline: true },
      { name: '🎧 الروم', value: `<#${s.roomId}>`, inline: true },
      { name: '👤 طلبها', value: `<@${t?.by}>`, inline: true },
      { name: '🔊 الصوت', value: `${s.volume}%`, inline: true },
    );
  if (s.queue.length) {
    e.addFields({ name: `📜 التالي (${s.queue.length})`, value: s.queue.slice(0, 5).map(line).join('\n') + (s.queue.length > 5 ? `\n+${s.queue.length - 5} غيرها` : '') });
  }
  return {
    embeds: [e],
    components: [
      new ActionRowBuilder().addComponents(
        btn('restart', '⏮️', 'من البداية'),
        btn('back', '⏪', '10 ث'),
        btn('pause', s.paused ? '▶️' : '⏸️', s.paused ? 'كمّل' : 'وقّف مؤقت', s.paused ? ButtonStyle.Success : ButtonStyle.Primary),
        btn('fwd', '⏩', '10 ث'),
        btn('skip', '⏭️', 'التالي'),
      ),
      new ActionRowBuilder().addComponents(
        btn('down', '🔉', 'أهدى').setDisabled(s.volume <= VOL.min),
        btn('up', '🔊', 'أعلى').setDisabled(s.volume >= VOL.max),
        btn('loop', '🔁', s.loop ? 'تكرار: شغال' : 'تكرار', s.loop ? ButtonStyle.Success : ButtonStyle.Secondary),
        btn('shuffle', '🔀', 'خلط').setDisabled(s.queue.length < 2),
        btn('list', '📜', 'القائمة'),
      ),
      new ActionRowBuilder().addComponents(
        btn('fav', '⭐', 'المفضلة').setDisabled(!t?.link),
        btn('stop', '⏹️', 'إيقاف', ButtonStyle.Danger),
      ),
    ],
    allowedMentions: { parse: [] },
  };
}

async function showPanel(s) {
  await s.message?.delete().catch(() => {});
  s.message = await s.text.send(view(s)).catch(() => null);
}

// يشغّل الأغنية الحالية من ثانية معيّنة وبمستوى الصوت الحالي
function playFrom(s, at = 0) {
  s.ff?.kill('SIGKILL');
  s.at = at;
  s.paused = false;
  s.ff = transcode(s.current, { at, volume: s.volume });
  s.res = createAudioResource(s.ff.stdout, { inputType: StreamType.OggOpus });
  s.player.play(s.res);
}
const position = (s) => s.at + (s.res?.playbackDuration ?? 0) / 1000;

function playNext(s) {
  const old = s.current;
  s.current = s.loop && s.current && !s.skip ? s.current : s.queue.shift();
  s.skip = false;
  if (old && old !== s.current && !s.queue.includes(old)) { old.gone = true; drop(old); }
  if (!s.current) return end(s, '✅ خلصت القائمة');
  playFrom(s);
  showPanel(s).catch(() => {});
}

function end(s, why) {
  if (s.done) return;
  s.done = true;
  for (const t of [s.current, ...s.queue]) if (t) { t.gone = true; drop(t); }
  sessions.delete(s.guild.id);
  musicBusy.delete(s.guild.id);
  s.ff?.kill('SIGKILL');
  s.player.stop(true);
  s.sub?.unsubscribe();
  s.message?.edit({ content: why, embeds: [], components: [] }).catch(() => {});
  goHome(s.guild);
}

async function start(m, room) {
  const guild = m.guild;
  musicBusy.add(guild.id);
  let conn;
  try { conn = await joinFor(room); } catch (e) { musicBusy.delete(guild.id); throw e; }
  const s = { guild, roomId: room.id, text: m.channel, queue: [], player: createAudioPlayer(), loop: false, volume: 100, at: 0 };
  s.sub = conn.subscribe(s.player);
  s.player.on(AudioPlayerStatus.Idle, (old) => {
    if (s.done) return;
    if (!s.at && (old?.resource?.playbackDuration ?? 0) < 500) { // ملف خربان أو رابط انرفض: لا تكرره للأبد
      s.skip = true;
      if (s.current) s.text.send({ content: `ما قدرت أشغّل **${s.current.title}** 😕`, allowedMentions: { parse: [] } }).catch(() => {});
    }
    playNext(s);
  });
  s.player.on('error', (e) => { console.warn('[music]', e.message); s.skip = true; }); // بعدها يجي Idle
  conn.on(VoiceConnectionStatus.Destroyed, () => end(s, '⏹️ طلعت من الروم'));
  sessions.set(guild.id, s);
  return s;
}

const NOT_FOUND = 'ما لقيتها 😕 جرب تكتب اسم الأغنية مع اسم الفنان، أو ارفعها كملف مع `*شغل`';
const found = (hit) => ({ track: hit, say: `لقيتها ✅ **${hit.title}**` }); // ما نذكر المصدر للأعضاء
// يجهّز رابط أو اسم أغنية. يرجع { track, say } أو { no: سبب الرفض }
export async function resolveSong({ link, name }) {
  if (!link) {
    const hit = await searchSong(name);
    return hit ? found(hit) : { no: NOT_FOUND };
  }
  let info;
  try {
    info = await linkInfo(link);
  } catch (e) {
    console.warn('[music] link:', e.kind, e.message);
    if (e.kind === 'gone') return { no: 'هذا المقطع خاص أو محذوف أو مقيّد 🔒' };
    if (e.kind === 'drm') return { no: 'هذي النسخة محمية وما أقدر أشغّلها 🔒 جرب `*شغل` مع اسم الأغنية، وأدور لك نسخة ثانية' };
    if (!isYouTube(link)) return { no: 'ما قدرت أفتح الرابط 😕 تأكد منه وجرب مرة ثانية' };
    // يوتيوب يحظر السيرفر: ناخذ اسم المقطع وندور نفس الأغنية في ساوند كلاود
    const yt = await youtubeTitle(link);
    if (!yt?.title) return { no: 'هذا المقطع خاص أو محذوف أو مقيّد 🔒' };
    const hit = (await searchSong(yt.title)) ?? (await searchSong(`${yt.author} ${yt.title}`));
    return hit ? found(hit) : { no: NOT_FOUND };
  }
  if (info.preview) return { no: 'هذا الرابط يعطيني أول 30 ثانية بس 🔒 جرب `*شغل` مع اسم الأغنية' };
  if (info.live) return { no: 'ما أقدر أشغّل البث المباشر 📡' };
  if (info.seconds > MAX_SECONDS) return { no: 'المقطع طويل، الحد ساعتين ⏳' };
  return { track: { link, title: info.title, seconds: info.seconds, info: info.info } };
}

// قائمة المفضلة: اختيار أغنية يشغّلها، وقائمة ثانية للحذف (لصاحبها بس)
function favView(uid) {
  const list = favorites(uid);
  if (!list.length) return { content: '⭐ مفضلتك فاضية. شغّل أغنية واضغط زر **المفضلة** في اللوحة', components: [], allowedMentions: { parse: [], repliedUser: false } };
  const menu = (kind, text) => new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`mu:${kind}:${uid}`).setPlaceholder(text)
    .addOptions(list.map((f, n) => ({ label: f.title.slice(0, 100) || 'مقطع', value: String(n) }))));
  return { content: `⭐ **مفضلة <@${uid}>** (${list.length})`, components: [menu('fplay', '▶️ اختر أغنية وأشغّلها'), menu('fdel', '🗑️ احذف أغنية')], allowedMentions: { parse: [], repliedUser: false } };
}

async function handleFavMenu(i) {
  const [, kind, uid] = i.customId.split(':');
  if (i.user.id !== uid) return i.reply({ content: 'هذي مفضلة غيرك 😄 اكتب `*مفضلتي`', flags: MessageFlags.Ephemeral });
  const n = Number(i.values[0]);
  if (kind === 'fdel') { removeFavorite(uid, n); return i.update(favView(uid)); }
  const f = favorites(uid)[n];
  if (!f) return i.update(favView(uid));
  await i.deferUpdate();
  // نفس طريق *شغل: كأنه كتب الأمر مع الرابط
  return handleMusicStar({ guild: i.guild, author: i.user, member: i.member, channel: i.channel, content: `*شغل ${f.link}`, attachments: new Map(), reply: (p) => i.channel.send(p) });
}

export async function handleMusicStar(m) {
  if (!m.guild || m.author.bot) return false;
  if (/^\*\s?(مفضلتي|مفضلة|مفضله|المفضلة|المفضله)$/.test(m.content.trim())) { await m.reply(favView(m.author.id)); return true; }
  const cmd = /^\*\s?(شغل|شغلي|اغاني|أغاني|موسيقى|موسيقا)(\s|$)/.exec(m.content.trim())?.[1];
  if (!cmd) return false;
  const note = async (content) => {
    await m.reply({ content, allowedMentions: { parse: [], repliedUser: false } });
    return true;
  };
  const room = m.member?.voice?.channel;
  let tracks = audioTracks(m);
  let link = tracks.length ? null : mediaLink(m.content);
  if (!tracks.length && !link && m.reference?.messageId) {
    const ref = await m.fetchReference().catch(() => null);
    tracks = audioTracks(ref);
    if (!tracks.length) link = mediaLink(ref?.content);
  }
  // بدون رابط ولا ملف: الكلام بعد الأمر اسم أغنية
  const name = tracks.length || link ? '' : m.content.trim().replace(/^\*\s?\S+/, '').replace(/<[@#][!&]?\d+>/g, ' ').trim().slice(0, 120);
  let s = sessions.get(m.guild.id);
  if (/https?:\/\//i.test(name)) return note('ما أقدر أشغّل هذا الرابط 😕 اكتب `*شغل` مع اسم الأغنية');
  if (!tracks.length && !link && name.length < 2) {
    if (s) { s.text = m.channel; await showPanel(s); return true; }
    return note('اكتب `*شغل` ومعه اسم الأغنية أو رابطها أو ملف صوتي، أو رد على رسالة فيها رابط أو ملف بـ`*شغل` 🎵');
  }
  if (!room) return note('ادخل روم صوتي أول 🎧');
  if (link || name) {
    if (loading.has(m.author.id)) return note('لسا أجهز طلبك الأول ⏳');
    if (loading.size >= 3) return note('عندي طلبات كثيرة الحين، جرب بعد شوي ⏳');
    loading.add(m.author.id);
    const typing = setInterval(() => m.channel.sendTyping().catch(() => {}), 8_000); // البحث ممكن ياخذ لين 20 ثانية
    try {
      await m.channel.sendTyping().catch(() => {});
      const got = await resolveSong({ link, name });
      if (got.no) return note(got.no);
      if (got.say && !sessions.has(m.guild.id)) await note(got.say); // لو فيه أغنية شغالة تكفي رسالة «انضافت»
      tracks = [got.track];
    } catch (e) {
      console.warn('[music] song:', e.kind, e.message);
      return note('ما قدرت أجيب الأغنية 😕 جرب مرة ثانية');
    } finally { clearInterval(typing); loading.delete(m.author.id); }
    s = sessions.get(m.guild.id); // ممكن تغيّر الوضع وإحنا ننتظر
  }
  if (s && s.roomId !== room.id) return note(`أنا أشغّل الحين في <#${s.roomId}> 🎶`);
  if (!s) {
    if (!room.joinable || !room.speakable) return note('ما أقدر أدخل أو أتكلم في رومك 🔒');
    s = await start(m, room).catch((e) => { console.warn('[music] join:', e?.message ?? e); return null; });
    if (!s) return note('ما قدرت أدخل الروم 😕 جرّب مرة ثانية');
  }
  const free = Math.max(0, MAX_QUEUE - s.queue.length);
  if (!free) return note(`القائمة مليانة (${MAX_QUEUE}) 📚`);
  s.queue.push(...tracks.slice(0, free).map((t) => ({ ...t, by: m.author.id })));
  if (!s.current) playNext(s);
  else { await note(`➕ انضافت للقائمة: **${tracks[0].title}**`); await showPanel(s); }
  return true;
}

export async function handleMusicInteraction(i) {
  if (i.isStringSelectMenu?.() && /^mu:f(play|del):/.test(i.customId)) { await handleFavMenu(i); return true; }
  if (!i.isButton?.() || !i.customId.startsWith('mu:')) return false;
  const eph = (content) => i.reply({ content, flags: MessageFlags.Ephemeral });
  const s = sessions.get(i.guild.id);
  if (!s) { await eph('ما فيه شي شغال 🔇'); return true; }
  if (i.member?.voice?.channelId !== s.roomId) { await eph('لازم تكون معي في الروم 🎧'); return true; }
  const act = i.customId.slice(3);
  if (act === 'pause') {
    s.paused = !s.paused;
    if (s.paused) s.player.pause(); else s.player.unpause();
    await i.update(view(s));
  } else if (act === 'loop') {
    s.loop = !s.loop;
    await i.update(view(s));
  } else if (act === 'list') {
    await eph(`🎶 **${s.current?.title ?? '—'}**\n\n${s.queue.length ? s.queue.map(line).join('\n').slice(0, 1800) : 'ما فيه أغاني بعدها. زيد بـ`*شغل`'}`);
  } else if (act === 'shuffle') {
    for (let n = s.queue.length - 1; n > 0; n--) {
      const k = Math.floor(Math.random() * (n + 1));
      [s.queue[n], s.queue[k]] = [s.queue[k], s.queue[n]];
    }
    await i.update(view(s));
  } else if (act === 'fav') {
    if (!s.current?.link) { await eph('أقدر أحفظ الأغاني اللي من بحث أو رابط بس، مو الملفات المرفوعة'); return true; }
    const res = toggleFavorite(i.user.id, s.current);
    await eph(res === 'added' ? `⭐ انحفظت **${s.current.title}** في مفضلتك. شوفها بـ\`*مفضلتي\``
      : res === 'removed' ? `شلت **${s.current.title}** من مفضلتك` : 'مفضلتك مليانة (25)، احذف وحدة من `*مفضلتي`');
  } else if (['restart', 'back', 'fwd', 'up', 'down'].includes(act)) {
    if (!s.current) { await i.deferUpdate(); return true; }
    let at = act === 'restart' ? 0 : position(s) + (act === 'back' ? -10 : act === 'fwd' ? 10 : 0);
    if (act === 'up') s.volume = Math.min(VOL.max, s.volume + VOL.step);
    if (act === 'down') s.volume = Math.max(VOL.min, s.volume - VOL.step);
    at = Math.max(0, at);
    if (act === 'fwd' && s.current.seconds && at >= s.current.seconds - 1) {
      await i.deferUpdate();
      s.skip = true;
      playNext(s);
      return true;
    }
    playFrom(s, at);
    await i.update(view(s));
  } else if (act === 'skip') {
    await i.deferUpdate();
    s.skip = true;
    playNext(s);
  } else {
    await i.deferUpdate();
    end(s, `⏹️ وقفها <@${i.user.id}>`);
  }
  return true;
}
