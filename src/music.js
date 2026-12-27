// مشغّل الأغاني: *شغل مع ملف صوتي أو رابط يوتيوب/ساوند كلاود (أو رد على رسالة فيها واحد منهم) — ولوحة تحكم
import { spawn } from 'node:child_process';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags } from 'discord.js';
import { createAudioPlayer, createAudioResource, AudioPlayerStatus, StreamType, VoiceConnectionStatus } from '@discordjs/voice';
import { joinFor, goHome, musicBusy } from './voice.js';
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

function transcode({ url, link, info }) {
  const src = link ? openStream({ link, info }) : null; // yt-dlp ينزّل ويمرر لـ ffmpeg مباشرة
  const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-protocol_whitelist', link ? 'pipe' : 'https,tls,tcp,crypto',
    '-i', link ? 'pipe:0' : url, '-vn', '-c:a', 'libopus', '-ar', '48000', '-ac', '2', '-b:a', '96k', '-f', 'ogg', 'pipe:1'],
  { stdio: [link ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
  if (src) {
    src.on('error', (e) => { console.warn('[music] yt:', e.message); ff.kill('SIGKILL'); });
    src.stderr.on('data', (d) => console.warn('[music] yt:', String(d).slice(0, 200)));
    ff.stdin.on('error', () => {}); // ffmpeg انقفل قبل ما يخلص التنزيل (تخطي أو إيقاف)
    src.stdout.pipe(ff.stdin);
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

function view(s) {
  const t = s.current;
  const e = new EmbedBuilder().setColor(s.paused ? 0x99aab5 : 0xf2a93b).setTitle(s.paused ? '⏸️ متوقفة' : '🎶 الحين تشتغل')
    .setDescription(`## ${t?.title ?? '—'}`)
    .addFields(
      { name: '⏱️ المدة', value: t?.seconds ? time(t.seconds) : '—', inline: true },
      { name: '🎧 الروم', value: `<#${s.roomId}>`, inline: true },
      { name: '👤 طلبها', value: `<@${t?.by}>`, inline: true },
    );
  if (s.queue.length) {
    e.addFields({ name: `📜 التالي (${s.queue.length})`, value: s.queue.slice(0, 5).map(line).join('\n') + (s.queue.length > 5 ? `\n+${s.queue.length - 5} غيرها` : '') });
  }
  return {
    embeds: [e],
    components: [
      new ActionRowBuilder().addComponents(
        btn('restart', '⏮️', 'من البداية'),
        btn('pause', s.paused ? '▶️' : '⏸️', s.paused ? 'كمّل' : 'وقّف مؤقت', s.paused ? ButtonStyle.Success : ButtonStyle.Primary),
        btn('skip', '⏭️', 'التالي'),
      ),
      new ActionRowBuilder().addComponents(
        btn('loop', '🔁', s.loop ? 'تكرار: شغال' : 'تكرار', s.loop ? ButtonStyle.Success : ButtonStyle.Secondary),
        btn('shuffle', '🔀', 'خلط').setDisabled(s.queue.length < 2),
        btn('list', '📜', 'القائمة'),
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

function playNext(s) {
  s.ff?.kill('SIGKILL');
  s.current = s.loop && s.current && !s.skip ? s.current : s.queue.shift();
  s.skip = false;
  s.paused = false;
  if (!s.current) return end(s, '✅ خلصت القائمة');
  s.ff = transcode(s.current);
  s.player.play(createAudioResource(s.ff.stdout, { inputType: StreamType.OggOpus }));
  showPanel(s).catch(() => {});
}

function end(s, why) {
  if (s.done) return;
  s.done = true;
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
  const s = { guild, roomId: room.id, text: m.channel, queue: [], player: createAudioPlayer(), loop: false };
  s.sub = conn.subscribe(s.player);
  s.player.on(AudioPlayerStatus.Idle, (old) => {
    if (s.done) return;
    if ((old?.resource?.playbackDuration ?? 0) < 500) { // ملف خربان أو رابط انرفض: لا تكرره للأبد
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

export async function handleMusicStar(m) {
  if (!m.guild || m.author.bot) return false;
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
  } else if (act === 'restart') {
    await i.deferUpdate();
    if (s.current) s.queue.unshift(s.current);
    s.skip = true;
    playNext(s);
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
