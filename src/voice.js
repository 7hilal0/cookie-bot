import fs from 'node:fs';
import path from 'node:path';
import { joinVoiceChannel, getVoiceConnection, VoiceConnectionStatus, entersState, createAudioPlayer, createAudioResource, AudioPlayerStatus, StreamType } from '@discordjs/voice';
import { Readable } from 'node:stream';
import { MessageFlags } from 'discord.js';

// /تعال: يدخل الروم الصوتي ويبقى فيه (ويرجع تلقائياً إذا انقطع أو أُعيد تشغيله)
const DIR = process.env.DATA_DIR || './data';
const FILE = path.join(DIR, 'voice.json');
let desired = {}; // guildId -> channelId
try {
  desired = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {}
const save = () => {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(desired));
};

const retries = new Map();

async function connect(guild, channelId) {
  const old = getVoiceConnection(guild.id);
  if (old) old.destroy();

  const connection = joinVoiceChannel({
    channelId,
    guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator,
    selfDeaf: true, // لا يستمع لأحد
    selfMute: false, // تتكلم لما أحد يكتب لها V وهو في الروم
  });

  connection.on('stateChange', (o, n) => console.log(`[voice] ${guild.id}: ${o.status} -> ${n.status}`));
  connection.on('error', (e) => console.error('[voice] error:', e?.message ?? e));

  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    try {
      // نقل لروم ثاني أو انقطاع مؤقت: ننتظر قليلاً
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
        entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
      ]);
    } catch {
      if (connection.state.status !== VoiceConnectionStatus.Destroyed) connection.destroy();
      if (desired[guild.id]) scheduleRejoin(guild);
    }
  });

  await entersState(connection, VoiceConnectionStatus.Ready, 30_000);
  retries.delete(guild.id);
  return connection;
}

function scheduleRejoin(guild) {
  const n = (retries.get(guild.id) ?? 0) + 1;
  retries.set(guild.id, n);
  const delay = Math.min(60_000, 5_000 * n);
  setTimeout(async () => {
    const channelId = desired[guild.id];
    if (!channelId) return;
    try {
      await connect(guild, channelId);
      console.log(`[voice] rejoined ${guild.id}`);
    } catch (e) {
      console.error('[voice] rejoin failed:', e?.message ?? e);
      scheduleRejoin(guild);
    }
  }, delay);
}

// تتكلم في روم العضو (V). بعدها ترجع لروم /تعال، أو تطلع بعد دقيقة هدوء
const queue = new Map(); // guildId -> آخر كلام في الطابور
const leaveTimers = new Map();

export const musicBusy = new Set(); // سيرفرات تشتغل فيها أغاني الحين

export async function joinFor(channel) {
  const { guild } = channel;
  clearTimeout(leaveTimers.get(guild.id));
  const conn = getVoiceConnection(guild.id);
  if (conn?.joinConfig.channelId === channel.id && !conn.joinConfig.selfMute) {
    await entersState(conn, VoiceConnectionStatus.Ready, 10_000);
    return conn;
  }
  return connect(guild, channel.id);
}

// بعد الأغاني: ترجع لروم /تعال، أو تطلع بعد دقيقة هدوء
export function goHome(guild, from = getVoiceConnection(guild.id)?.joinConfig.channelId) {
  clearTimeout(leaveTimers.get(guild.id));
  if (desired[guild.id] && desired[guild.id] === from) return;
  leaveTimers.set(guild.id, setTimeout(() => {
    if (musicBusy.has(guild.id)) return;
    if (desired[guild.id]) connect(guild, desired[guild.id]).catch(() => scheduleRejoin(guild));
    else getVoiceConnection(guild.id)?.destroy();
  }, 60_000));
}

export function speakInVoice(channel, ogg) {
  const { guild } = channel;
  if (musicBusy.has(guild.id)) return Promise.reject(new Error('music playing')); // ترسل فويس بدلها
  const run = async () => {
    clearTimeout(leaveTimers.get(guild.id));
    try {
      let conn = getVoiceConnection(guild.id);
      if (conn?.joinConfig.channelId !== channel.id || conn.joinConfig.selfMute) conn = await connect(guild, channel.id);
      else await entersState(conn, VoiceConnectionStatus.Ready, 10_000);
      const player = createAudioPlayer();
      const failed = new Promise((_, reject) => player.once('error', reject));
      const sub = conn.subscribe(player);
      try {
        player.play(createAudioResource(Readable.from([ogg], { objectMode: false }), { inputType: StreamType.OggOpus }));
        await Promise.race([failed, (async () => {
          await entersState(player, AudioPlayerStatus.Playing, 5_000);
          await entersState(player, AudioPlayerStatus.Idle, 60_000);
        })()]);
      } finally {
        sub?.unsubscribe();
        player.stop(true);
      }
    } finally {
      goHome(guild, channel.id);
    }
  };
  const next = (queue.get(guild.id) ?? Promise.resolve()).catch(() => {}).then(run);
  queue.set(guild.id, next);
  return next;
}

// عند تشغيل البوت: يرجع للرومات التي كان فيها
export async function restoreVoice(client) {
  for (const [guildId, channelId] of Object.entries(desired)) {
    const guild = client.guilds.cache.get(guildId);
    if (!guild) continue;
    try {
      await connect(guild, channelId);
      console.log(`[voice] restored ${guildId}`);
    } catch (e) {
      console.error('[voice] restore failed:', e?.message ?? e);
      scheduleRejoin(guild);
    }
  }
}

export async function handleVoiceCommand(i) {
  if (i.commandName !== 'تعال' && i.commandName !== 'اطلع') return false;
  const eph = { flags: MessageFlags.Ephemeral };

  if (!i.guild) {
    await i.reply({ content: 'هذا الأمر يعمل داخل السيرفر فقط 🎧', ...eph });
    return true;
  }

  if (i.commandName === 'اطلع') {
    delete desired[i.guild.id];
    save();
    retries.delete(i.guild.id);
    const c = getVoiceConnection(i.guild.id);
    if (c) c.destroy();
    await i.reply(c ? 'طلعت من الروم 👋' : 'أنا مو في روم صوتي أصلاً 😄');
    return true;
  }

  // /تعال
  const channel = i.member?.voice?.channel;
  if (!channel) {
    await i.reply({ content: 'ادخل روم صوتي أول، وبعدين اكتب /تعال 🎧', ...eph });
    return true;
  }
  if (!channel.joinable) {
    await i.reply({ content: 'ما عندي صلاحية **Connect** لهذا الروم 😕', ...eph });
    return true;
  }
  await i.deferReply();
  try {
    await connect(i.guild, channel.id);
    desired[i.guild.id] = channel.id;
    save();
    await i.editReply(`جيت وبقعد معكم في **${channel.name}** 🍪🎧`);
  } catch (e) {
    console.error('[voice] join failed:', e?.message ?? e);
    getVoiceConnection(i.guild.id)?.destroy();
    await i.editReply('ما قدرت أدخل الروم الصوتي 😕 جرّب مرة ثانية.');
  }
  return true;
}
