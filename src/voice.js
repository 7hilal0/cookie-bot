import fs from 'node:fs';
import path from 'node:path';
import { joinVoiceChannel, getVoiceConnection, VoiceConnectionStatus, entersState } from '@discordjs/voice';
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
    selfMute: true,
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
